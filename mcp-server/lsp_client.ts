// Minimal LSP client for Godot's GDScript language server (push-mode
// diagnostics, default 127.0.0.1:6005). Used by the get_diagnostics tool.
//
// Why a separate client (NOT via the in-editor mcp_bridge): the GDScript LSP
// is an "independent channel" — server.ts talks to it directly
// over TCP, the bridge is not involved. Diagnostics (incl. warnings) are only
// produced inside the editor process (EngineDebugger active); the only
// GDScript-reachable surface that emits them is the LSP's
// textDocument/publishDiagnostics push.

import net from "node:net";
import fs from "node:fs";

const LSP_HOST = process.env.GODOT_LSP_HOST ?? "127.0.0.1";
const LSP_PORT = Number(process.env.GODOT_LSP_PORT ?? 6005);
const DIAG_TIMEOUT_MS = Number(process.env.GODOT_LSP_DIAG_TIMEOUT_MS ?? 15000);

export type Diagnostic = {
  line: number; // 1-based
  column: number; // 1-based
  end_line?: number; // 1-based
  end_column?: number; // 1-based
  severity: "error" | "warning";
  code: string; // warning type name (e.g. UNUSED_VARIABLE), else ""
  message: string;
};

type PendingRequest = {
  resolve: (result: unknown) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
};

/**
 * One short-lived LSP client per getDiagnostics() call. We deliberately do NOT
 * keep a persistent connection: Godot's LSP workspace is a singleton shared
 * across clients, so a long-lived client could interfere with the user's own
 * LSP client (e.g. VS Code). Connect → handshake → fetch → disconnect.
 */
class LspClient {
  private socket: net.Socket | null = null;
  private buffer = Buffer.alloc(0);
  private nextId = 1;
  private pending = new Map<number, PendingRequest>();
  private notificationHandler: ((method: string, params: any) => void) | null = null;

  /** Full handshake + fetch diagnostics for one file, then disconnect. */
  async getDiagnostics(absPath: string, projectRoot: string): Promise<Diagnostic[]> {
    await this.connect();
    try {
      const rootUri = pathToUri(projectRoot);
      await this.request("initialize", {
        processId: process.pid,
        rootUri,
        rootPath: projectRoot,
        capabilities: {},
      });
      this.notify("initialized", {});

      const uri = pathToUri(absPath);

      // Subscribe to publishDiagnostics BEFORE didOpen so we don't race the
      // (asynchronous) push. We wait for the FIRST matching notification —
      // safe because this is a short single-file connection: the server only
      // pushes diagnostics for the file we just didOpen. Godot pushes even
      // when clean (empty array), so a timeout means a real LSP problem.
      const diagsPromise = new Promise<any[]>((resolve, reject) => {
        const timer = setTimeout(() => {
          this.notificationHandler = null;
          reject(
            new Error(
              `LSP did not publish diagnostics within ${DIAG_TIMEOUT_MS}ms ` +
                `(editor may be busy indexing; retry, or check the LSP is running on ${LSP_HOST}:${LSP_PORT})`
            )
          );
        }, DIAG_TIMEOUT_MS);
        this.notificationHandler = (method, params) => {
          if (method === "textDocument/publishDiagnostics") {
            clearTimeout(timer);
            this.notificationHandler = null;
            resolve(Array.isArray(params?.diagnostics) ? params.diagnostics : []);
          }
        };
      });

      const text = fs.readFileSync(absPath, "utf8");
      this.notify("textDocument/didOpen", {
        textDocument: { uri, languageId: "gdscript", version: 1, text },
      });

      const rawDiags = await diagsPromise;

      this.notify("textDocument/didClose", { textDocument: { uri } });
      return rawDiags.map(convertDiagnostic);
    } finally {
      this.disconnect();
    }
  }

  private connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      const sock = net.connect(LSP_PORT, LSP_HOST);
      const onError = (err: Error) => {
        sock.removeAllListeners();
        reject(
          new Error(
            `could not connect to Godot LSP at ${LSP_HOST}:${LSP_PORT} ` +
              `(is the editor open? GDScript LSP is an editor plugin, auto-started. ` +
              `last error: ${err.message})`
          )
        );
      };
      sock.once("connect", () => {
        sock.removeListener("error", onError);
        this.socket = sock;
        // @types/node 26 types data as Buffer | string; normalize (no encoding set).
        sock.on("data", (chunk) =>
          this.onData(typeof chunk === "string" ? Buffer.from(chunk) : chunk)
        );
        sock.on("close", () => {
          // Only treat as "our" close if this is still the current socket —
          // a previously-ended socket's delayed close event must not wipe a
          // newer connection's state (LspClient is a module singleton reused
          // across getDiagnostics calls).
          if (this.socket === sock) this.onClose();
        });
        sock.on("error", () => {
          /* post-connect errors surface via 'close' */
        });
        resolve();
      });
      sock.once("error", onError);
    });
  }

  // LSP wire framing: "Content-Length: N\r\n\r\n" + N bytes of JSON.
  private onData(chunk: Buffer): void {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    for (;;) {
      const headerEnd = this.buffer.indexOf("\r\n\r\n");
      if (headerEnd === -1) return;
      const header = this.buffer.subarray(0, headerEnd).toString("utf8");
      const m = /Content-Length:\s*(\d+)/i.exec(header);
      if (!m) {
        // Unrecognized frame; drop the header and try to resync.
        this.buffer = this.buffer.subarray(headerEnd + 4);
        continue;
      }
      const len = parseInt(m[1], 10);
      const bodyStart = headerEnd + 4;
      if (this.buffer.length < bodyStart + len) return; // wait for full body
      const body = this.buffer.subarray(bodyStart, bodyStart + len).toString("utf8");
      this.buffer = this.buffer.subarray(bodyStart + len);
      let msg: any;
      try {
        msg = JSON.parse(body);
      } catch {
        continue;
      }
      this.handleMessage(msg);
    }
  }

  private handleMessage(msg: any): void {
    if (msg.id != null && msg.method == null && this.pending.has(msg.id)) {
      // Response to one of our requests.
      const p = this.pending.get(msg.id)!;
      this.pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.error != null) {
        p.reject(new Error(`LSP error: ${JSON.stringify(msg.error)}`));
      } else {
        p.resolve(msg.result);
      }
    } else if (msg.method != null) {
      if (msg.id != null) {
        // Server-initiated request — reply with an empty result to be polite
        // (Godot sends e.g. gdscript/client::changeWorkspace). We don't act on it.
        this.send({ jsonrpc: "2.0", id: msg.id, result: null });
      } else if (this.notificationHandler) {
        this.notificationHandler(msg.method, msg.params ?? {});
      }
    }
  }

  private onClose(): void {
    this.socket = null;
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(new Error("LSP connection lost"));
    }
    this.pending.clear();
  }

  private send(msg: any): void {
    if (!this.socket) throw new Error("LSP not connected");
    const body = JSON.stringify(msg);
    this.socket.write(`Content-Length: ${Buffer.byteLength(body, "utf8")}\r\n\r\n${body}`);
  }

  private request(method: string, params: any): Promise<unknown> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`LSP request '${method}' timed out`));
      }, DIAG_TIMEOUT_MS);
      this.pending.set(id, { resolve, reject, timer });
      this.send({ jsonrpc: "2.0", id, method, params });
    });
  }

  private notify(method: string, params: any): void {
    this.send({ jsonrpc: "2.0", method, params });
  }

  private disconnect(): void {
    if (this.socket) {
      this.socket.end();
      this.socket = null;
    }
    this.buffer = Buffer.alloc(0); // clear any leftover framed data
  }
}

/** Absolute filesystem path → file:// URI (Windows: file:///E:/...). */
function pathToUri(absPath: string): string {
  let p = absPath.replace(/\\/g, "/");
  if (p.startsWith("/")) return "file://" + p; // unix
  return "file:///" + p; // windows drive letter
}

/** Convert an LSP Diagnostic (0-based range, int severity) to our 1-based form. */
function convertDiagnostic(d: any): Diagnostic {
  const start = d.range?.start ?? {};
  const end = d.range?.end ?? {};
  const message = String(d.message ?? "");
  // 4.8+ puts the warning type in `code`, dropping the "(NAME):" prefix;
  // 4.7- only has the prefix (its `code` is 0). Prefer `code`, else prefix.
  const rawCode = typeof d.code === "string" ? d.code.trim() : "";
  const lspCode = rawCode !== "" && rawCode !== "0" ? rawCode : "";
  const wm = /^\(([^)]+)\)/.exec(message);
  const code = lspCode || (wm ? wm[1] : "");
  return {
    line: (start.line ?? 0) + 1,
    column: (start.character ?? 0) + 1,
    end_line: end.line != null ? end.line + 1 : undefined,
    end_column: end.character != null ? end.character + 1 : undefined,
    severity: d.severity === 2 ? "warning" : "error", // 1 or anything else → error
    code,
    message,
  };
}

const client = new LspClient();

/** Public entry: fetch GDScript diagnostics for a file via the LSP. */
export async function getDiagnostics(
  absPath: string,
  projectRoot: string
): Promise<{ diagnostics: Diagnostic[]; count: number }> {
  const diagnostics = await client.getDiagnostics(absPath, projectRoot);
  return { diagnostics, count: diagnostics.length };
}
