#!/usr/bin/env node
// Godot MCP Bridge server (TypeScript) — bridges an MCP client (e.g. Claude Code,
// over stdio) to the Godot editor via a local TCP connection to the in-editor
// bridge (addons/godot-mcp). The bridge then uses Godot's built-in debug
// protocol (EditorDebuggerPlugin + EngineDebugger, "mcp:" namespace) to talk
// to the running game.
//
// POC tool: ping_game — verifies the full round trip.
// See docs/architecture.md for the architecture rationale.

import net from "node:net";
import fs from "node:fs";
import { McpServer } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";
import path from "node:path";
import { getDiagnostics as lspGetDiagnostics } from "./lsp_client.js";

const BRIDGE_HOST = process.env.GODOT_MCP_BRIDGE_HOST ?? "127.0.0.1";
const BRIDGE_PORT = Number(process.env.GODOT_MCP_BRIDGE_PORT ?? 6510);
const CALL_TIMEOUT_MS = Number(process.env.GODOT_MCP_CALL_TIMEOUT_MS ?? 10000);
// Breakpoint waits need a larger window than a normal call: the bridge holds
// wait_for_breakpoint open for 60s and step_*/break_execution for 15s while the
// game runs. The server timeout must be >= the bridge timeout, or the server
// rejects first while the bridge is still waiting on the game.
const BP_WAIT_TIMEOUT_MS = 62000;
const STEP_TIMEOUT_MS = 17000;

type Pending = {
  resolve: (msg: unknown) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
};

/**
 * Async client for the in-editor TCP bridge (newline-delimited JSON).
 * The bridge only starts listening once the Godot MCP Bridge plugin is active, so
 * connect() retries until it appears.
 */
class BridgeClient {
  private socket: net.Socket | null = null;
  private buffer = "";
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private connecting: Promise<void> | null = null;

  async connect(): Promise<void> {
    if (this.socket && !this.socket.destroyed) return;
    if (this.connecting) return this.connecting;
    this.connecting = this.doConnect();
    try {
      await this.connecting;
    } finally {
      this.connecting = null;
    }
  }

  private doConnect(): Promise<void> {
    return new Promise((resolve, reject) => {
      let attempts = 0;
      const maxAttempts = 60; // ~30s of retries
      const tryOnce = () => {
        attempts += 1;
        const sock = net.connect(BRIDGE_PORT, BRIDGE_HOST);
        let settled = false;

        sock.once("connect", () => {
          settled = true;
          this.socket = sock;
          // @types/node 26 types data as Buffer | string; normalize (no encoding set).
          sock.on("data", (chunk) =>
            this.onData(typeof chunk === "string" ? Buffer.from(chunk) : chunk)
          );
          sock.on("close", () => this.onClose());
          sock.on("error", () => {
            /* post-connect errors are handled via 'close' */
          });
          console.error(`[godot-mcp] connected to bridge ${BRIDGE_HOST}:${BRIDGE_PORT}`);
          resolve();
        });

        sock.once("error", (err: Error) => {
          if (settled) return;
          if (attempts >= maxAttempts) {
            reject(
              new Error(
                `could not connect to Godot bridge at ${BRIDGE_HOST}:${BRIDGE_PORT} ` +
                  `(is the editor open with the Godot MCP Bridge plugin enabled? last error: ${err.message})`
              )
            );
            return;
          }
          setTimeout(tryOnce, 500);
        });
      };
      tryOnce();
    });
  }

  private onData(chunk: Buffer): void {
    this.buffer += chunk.toString("utf8");
    let idx: number;
    while ((idx = this.buffer.indexOf("\n")) !== -1) {
      const line = this.buffer.slice(0, idx).trim();
      this.buffer = this.buffer.slice(idx + 1);
      if (!line) continue;
      let msg: any;
      try {
        msg = JSON.parse(line);
      } catch {
        console.error(`[godot-mcp] bad json from bridge: ${line}`);
        continue;
      }
      const id = msg.id;
      if (id != null && this.pending.has(id)) {
        const p = this.pending.get(id)!;
        this.pending.delete(id);
        clearTimeout(p.timer);
        if (msg.error != null) {
          // Bridge reported an error for this call — surface it as a rejection
          // so the tool handler (and thus the AI) sees a real failure instead
          // of silently-empty fields.
          p.reject(new Error(String(msg.error)));
        } else {
          // Unwrap: bridge sends {type:"result", id, result:{...}}. Callers
          // want the inner `result`, not the whole envelope.
          p.resolve(msg.result ?? {});
        }
      } else {
        console.error(`[godot-mcp] bridge event: ${JSON.stringify(msg)}`);
      }
    }
  }

  private onClose(): void {
    this.socket = null;
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(new Error("bridge connection lost"));
    }
    this.pending.clear();
  }

  async call(tool: string, args: Record<string, unknown> = {}, timeoutMs: number = CALL_TIMEOUT_MS): Promise<any> {
    await this.connect();
    const id = this.nextId++;
    const req = JSON.stringify({ type: "call", id, tool, args }) + "\n";
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`bridge call '${tool}' timed out`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.socket!.write(req);
    });
  }
}

const bridge = new BridgeClient();

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
// Truthiness for await_condition's polled eval results: null/false/0/""/empty container = false.
function isTruthy(v: unknown): boolean {
  if (v == null) return false;
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v !== 0;
  if (typeof v === "string") return v.length > 0;
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === "object") return Object.keys(v as object).length > 0;
  return true;
}

// Project root for get_diagnostics (LSP needs an absolute workspace root to
// resolve res:// and send initialize rootUri). NOT inferred from server.js's
// location — that breaks under `npm i -g` / `npm link` (server.js then lives
// in the global node_modules, not the project). Instead we ask the bridge
// (get_project_root), which runs inside the editor and knows the real path.
// Env override GODOT_PROJECT_ROOT wins (e.g. headless use without the editor).
// Cached after first fetch.
let _projectRoot: string | null = null;
async function ensureProjectRoot(): Promise<string> {
  if (_projectRoot !== null) return _projectRoot;
  const env = process.env.GODOT_PROJECT_ROOT;
  if (env) {
    _projectRoot = env;
    return _projectRoot;
  }
  const res = await bridge.call("get_project_root", {});
  _projectRoot = String(res?.project_root ?? "");
  return _projectRoot;
}

const server = new McpServer({
  name: "godot-mcp",
  version: "1.1.0",
});

server.registerTool(
  "ping_game",
  {
    description:
      "Ping the running Godot game over the debug protocol; return its pong. Run the game from the editor first (Play).",
    inputSchema: z.object({ message: z.string().default("hello") }),
    annotations: { readOnlyHint: true, openWorldHint: false },
    outputSchema: z.object({ pong: z.string(), session_id: z.number() }),
  },
  async ({ message }) => {
    const result = await bridge.call("ping_game", { message });
    const pong = result?.pong ?? "";
    const sid = result?.session_id ?? -1;
    return {
      content: [{ type: "text" as const, text: `pong from game (session ${sid}): ${pong}` }],
      structuredContent: { pong: String(pong), session_id: Number(sid) },
    };
  }
);

server.registerTool(
  "get_runtime_errors",
  {
    description:
      "Fetch runtime errors captured from the running game's output since the last call (GDScript exceptions, push_error, etc.). Each call drains the buffer by default (clear=true), so it returns only newly-seen errors — run the game, trigger the error, then call this. Errors are structured with file/line/backtrace. The game must have been launched from the editor (Play) for errors to be captured.",
    inputSchema: z.object({
      include_warnings: z.boolean().default(false),
      clear: z.boolean().default(true),
    }),
    annotations: { readOnlyHint: true, idempotentHint: false, openWorldHint: false },
    outputSchema: z.object({
      errors: z.array(z.object({
        level: z.string(),
        message: z.string(),
        file: z.string().optional(),
        line: z.number().optional(),
        function: z.string().optional(),
        condition: z.string().optional(),
        backtrace: z.array(z.object({ file: z.string(), function: z.string(), line: z.number() })).optional(),
      })).default([]),
      count: z.number(),
    }),
  },
  async ({ include_warnings, clear }) => {
    const result = await bridge.call("get_runtime_errors", { include_warnings, clear });
    const errors: any[] = Array.isArray(result?.errors) ? result.errors : [];
    if (errors.length === 0) {
      return {
        content: [{ type: "text" as const, text: "No new runtime errors." }],
        structuredContent: { errors: [], count: 0 },
      };
    }
    const errList = errors.map((e: any) => ({
      level: String(e.level ?? "error"),
      message: String(e.message ?? ""),
      file: String(e.file ?? ""),
      line: Number(e.line ?? 0),
      function: String(e.function ?? ""),
      condition: String(e.condition ?? ""),
      backtrace: Array.isArray(e.backtrace) ? e.backtrace.map((f: any) => ({ file: String(f.file ?? ""), function: String(f.function ?? ""), line: Number(f.line ?? 0) })) : [],
    }));
    const lines: string[] = [`${errors.length} runtime error(s):`];
    for (const e of errors) {
      const level = String(e.level ?? "error").toUpperCase();
      const loc = e.file ? ` at ${e.file}:${e.line}` : "";
      lines.push(`[${level}] ${e.message ?? "(no message)"}${loc}`);
      if (e.function) lines.push(`  in ${e.function}()`);
      if (Array.isArray(e.backtrace) && e.backtrace.length > 0) {
        lines.push("  backtrace (most recent first):");
        for (const f of e.backtrace) {
          lines.push(`    ${f.function} (${f.file}:${f.line})`);
        }
      }
    }
    return {
      content: [{ type: "text" as const, text: lines.join("\n") }],
      structuredContent: { errors: errList, count: errList.length },
    };
  }
);

server.registerTool(
  "get_console_output",
  {
    description:
      "Fetch print() output captured from the running game since the last call (print / print_rich / printerr). Use it for timing/sequence debugging — the normal-log counterpart to get_runtime_errors (which catches push_error/SCRIPT ERROR, a SEPARATE stream; pitfalls #1).\n" +
      "Each call drains the buffer by default (clear=true), so the next call returns only newly-printed lines.\n" +
      "Each line: {seq, text, type(0/1/2), type_name(log/rich/error)}. NOTE: type_name='error' here means printerr (the print-family error print), NOT push_error — that's in get_runtime_errors.\n" +
      "types (optional): filter by type_name, e.g. ['log'] for plain prints only. The game throttles to 32k chars/s and batches one frame's prints into a message, so high-frequency prints are coalesced. Run the game (Play) first.",
    inputSchema: z.object({
      types: z.array(z.string()).optional(),
      clear: z.boolean().default(true),
    }),
    annotations: { readOnlyHint: true, idempotentHint: false, openWorldHint: false },
    outputSchema: z.object({
      lines: z.array(z.object({ seq: z.number(), text: z.string(), type: z.number(), type_name: z.string() })).default([]),
      count: z.number(),
    }),
  },
  async ({ types, clear }) => {
    const result = await bridge.call("get_console_output", { types: types ?? [], clear });
    const lines: any[] = Array.isArray(result?.lines) ? result.lines : [];
    if (lines.length === 0) {
      return { content: [{ type: "text" as const, text: "No new console output." }], structuredContent: { lines: [], count: 0 } };
    }
    const lineList = lines.map((l: any) => ({ seq: Number(l.seq ?? 0), text: String(l.text ?? ""), type: Number(l.type ?? 0), type_name: String(l.type_name ?? "") }));
    const out = lines.map((l) => `[${l.type_name}] ${l.text}`).join("\n");
    return { content: [{ type: "text" as const, text: `${lines.length} line(s):\n${out}` }], structuredContent: { lines: lineList, count: lineList.length } };
  }
);

server.registerTool(
  "collector_status",
  {
    description:
      "Diagnostic snapshot of the editor-side error collector: whether it located the Output panel (panel_found), how many errors are buffered, the tail of the text it's reading, and — if the panel wasn't found — an inventory of every RichTextLabel under the editor base control. Use this to debug get_runtime_errors returning no errors.",
    annotations: { readOnlyHint: true, openWorldHint: false },
    outputSchema: z.object({
      capture: z.string(),
      buffered_errors: z.number(),
      last_error: z.record(z.string(), z.unknown()).optional(),
    }),
  },
  async () => {
    const result = await bridge.call("collector_status", {});
    return {
      content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }],
      structuredContent: { capture: String(result?.capture ?? ""), buffered_errors: Number(result?.buffered_errors ?? 0), last_error: result?.last_error },
    };
  }
);

// Render the nested scene-tree dict (from bridge get_scene_tree) as an indented
// text tree: "name (type) [id=N] <scene_file> (hidden)". The id is the runtime
// ObjectID a future inspect_node tool will take as input.
function renderTree(node: any, depth: number, out: string[]): void {
  const indent = "  ".repeat(depth);
  let line = `${indent}${node.name} (${node.type}) [id=${node.id}]`;
  if (node.scene_file_path) line += ` <${node.scene_file_path}>`;
  // Only mark hidden for nodes that actually have a visibility concept
  // (CanvasItem etc.); Node/Window-root report view_flags=0 and aren't hidden.
  if (node.has_visible_method && node.visible_in_tree === false) line += " (hidden)";
  out.push(line);
  if (Array.isArray(node.children)) {
    for (const c of node.children) renderTree(c, depth + 1, out);
  }
}

// Recursive schema for scene-tree nodes (get_scene_tree outputSchema).
interface TreeNode {
  name: string;
  type: string;
  id: number;
  scene_file_path?: string;
  has_visible_method?: boolean;
  visible_in_tree?: boolean;
  children?: TreeNode[];
}
const TreeNodeSchema: z.ZodType<TreeNode> = z.lazy(() =>
  z.object({
    name: z.string(),
    type: z.string(),
    id: z.number(),
    scene_file_path: z.string().optional(),
    has_visible_method: z.boolean().optional(),
    visible_in_tree: z.boolean().optional(),
    children: z.array(TreeNodeSchema).optional(),
  })
);

server.registerTool(
  "get_scene_tree",
  {
    description:
      "Get the running game's live scene tree — every node instantiated at runtime, including autoloads and nodes added in code. Each node shows name, type, runtime object id (use it with a future inspect_node tool), scene file path, and visibility. Run the game from the editor (Play) first.",
    annotations: { readOnlyHint: true, openWorldHint: false },
    outputSchema: z.object({ available: z.boolean(), tree: TreeNodeSchema.nullable() }),
  },
  async () => {
    const result = await bridge.call("get_scene_tree", {});
    const tree = result?.tree;
    if (!tree) {
      return { content: [{ type: "text" as const, text: "No scene tree available." }], structuredContent: { available: false, tree: null } };
    }
    const lines: string[] = ["Live scene tree:"];
    renderTree(tree, 0, lines);
    return { content: [{ type: "text" as const, text: lines.join("\n") }], structuredContent: { available: true, tree } };
  }
);

// Format an inspected property value for display. The bridge already made it
// JSON-friendly: primitives as-is, compound types as their var_to_str string.
function formatValue(v: any): string {
  if (v === null || v === undefined) return "null";
  if (typeof v === "string") return v;
  return JSON.stringify(v);
}

server.registerTool(
  "inspect_node",
  {
    description:
      "Inspect a single node's runtime properties by its object id (the [id=N] shown by get_scene_tree). Returns the node's class name and every property with its live value (position, text, visibility, script variables, etc.). Run the game from the editor (Play) first.",
    inputSchema: z.object({ object_id: z.number() }),
    annotations: { readOnlyHint: true, openWorldHint: false },
    outputSchema: z.object({
      object_id: z.number(),
      found: z.boolean(),
      class_name: z.string().optional(),
      properties: z.array(z.object({ name: z.string(), value: z.unknown() })).default([]),
    }),
  },
  async ({ object_id }) => {
    const result = await bridge.call("inspect_node", { object_id });
    const objs: any[] = Array.isArray(result?.objects) ? result.objects : [];
    if (objs.length === 0) {
      return { isError: true, content: [{ type: "text" as const, text: `No object found for id ${object_id} (it may have been freed).` }] };
    }
    const o = objs[0];
    const lines: string[] = [`${o.class_name} (id=${o.id}):`];
    for (const p of o.properties) {
      lines.push(`  ${p.name} = ${formatValue(p.value)}`);
    }
    return {
      content: [{ type: "text" as const, text: lines.join("\n") }],
      structuredContent: {
        object_id,
        found: true,
        class_name: String(o.class_name ?? ""),
        properties: Array.isArray(o.properties) ? o.properties : [],
      },
    };
  }
);

server.registerTool(
  "set_node_property",
  {
    description:
      "Set a runtime property on a node by its object id (the [id=N] from get_scene_tree), then read it back to confirm it landed — the write counterpart to inspect_node. Use it to hot-patch a value and immediately screenshot the effect, without editing files or restarting the game.\n" +
      "Value encoding is symmetric with inspect_node: pass numbers/booleans as-is (true, 42, 3.14); pass strings as-is; pass compound types in their var_to_str form exactly as inspect_node showed them, e.g. Vector2(180, 240) or Color(1, 0, 0, 1). Caveat: a bare numeric string like \"42\" parses as a number. Run the game from the editor (Play) first.",
    inputSchema: z.object({
      object_id: z.number(),
      property: z.string(),
      value: z.unknown(),
    }),
    annotations: { destructiveHint: true, openWorldHint: false },
    outputSchema: z.object({ object_id: z.number(), property: z.string(), new_value: z.unknown(), applied: z.boolean(), note: z.string() }),
  },
  async ({ object_id, property, value }) => {
    const result = await bridge.call("set_node_property", { object_id, property, value });
    const applied = Boolean(result?.applied);
    const newVal = formatValue(result?.new_value);
    const note = result?.note ? ` (${String(result.note)})` : "";
    return {
      content: [
        {
          type: "text" as const,
          text: `${property} on object ${object_id} -> ${newVal}${note}\napplied=${applied}`,
        },
      ],
      structuredContent: { object_id, property, new_value: result?.new_value, applied, note: String(result?.note ?? "") },
    };
  }
);

server.registerTool(
  "call_node_method",
  {
    description:
      "Call a method on a node by its object id (the [id=N] from get_scene_tree) at runtime, and return the method's result. Use it to trigger behavior (add_child, play, queue_free, a custom spawn/take_damage) or to query computed values inspect_node doesn't show (get_index, get_children, a custom getter).\n" +
      "Unlike set_node_property this CAN return a value. The game side checks has_method first, so an unknown method comes back as a clear error (not a silent failure). arg encoding is symmetric with inspect_node: pass numbers/booleans/strings as-is; compound types in their var_to_str form, e.g. Vector2(10, 0). Run the game from the editor (Play) first.",
    inputSchema: z.object({
      object_id: z.number(),
      method: z.string(),
      args: z.array(z.unknown()).default([]),
    }),
    annotations: { destructiveHint: true, openWorldHint: false },
    outputSchema: z.object({ return_value: z.unknown() }),
  },
  async ({ object_id, method, args }) => {
    let result: any;
    try {
      result = await bridge.call("call_node_method", { object_id, method, args });
    } catch (e: any) {
      return { isError: true, content: [{ type: "text" as const, text: `call ${method}(${JSON.stringify(args)}) failed: ${e.message}` }] };
    }
    const retVal = formatValue(result?.return_value);
    return {
      content: [
        { type: "text" as const, text: `${method}(${JSON.stringify(args)}) -> ${retVal}` },
      ],
      structuredContent: { return_value: result?.return_value },
    };
  }
);

server.registerTool(
  "screenshot",
  {
    description:
      "Capture the running game's current screen and return it as an image you can see. Use this to diagnose visual, rendering, or layout problems that runtime errors won't reveal. The game saves a JPEG (downscaled to ~1024px wide) and the server reads it back as an image. Run the game from the editor (Play) first.",
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async () => {
    let result: any;
    try {
      result = await bridge.call("screenshot", {});
    } catch (e: any) {
      return { content: [{ type: "text" as const, text: `Screenshot failed: ${e.message}` }] };
    }
    const path: string = result?.path;
    if (!path) {
      return { content: [{ type: "text" as const, text: "Screenshot failed: no path returned from the game." }] };
    }
    try {
      const bytes = await fs.promises.readFile(path);
      return {
        content: [{ type: "image" as const, data: bytes.toString("base64"), mimeType: "image/jpeg" }],
      };
    } catch (e: any) {
      return { content: [{ type: "text" as const, text: `Screenshot was saved to ${path} but the server couldn't read it back: ${e.message}` }] };
    }
  }
);

server.registerTool(
  "list_assets",
  {
    description:
      "List project assets under res:// (editor-time — no need to run the game). " +
      "Each entry is {path, type, uid}. Filter by type substring (e.g. 'texture', 'audio', 'Scene', 'SpriteFrames') and/or path substring (e.g. 'assets/'). " +
      "This is the entry point for the asset tool family — call it first to discover what assets exist, then use the path with describe/get_image tools (coming later).",
    inputSchema: z.object({
      type_filter: z.string().optional(),
      path_filter: z.string().optional(),
    }),
    annotations: { readOnlyHint: true, openWorldHint: false },
    outputSchema: z.object({
      assets: z.array(z.object({ path: z.string(), type: z.string(), uid: z.string() })).default([]),
      count: z.number(),
    }),
  },
  async ({ type_filter, path_filter }) => {
    const result = await bridge.call("list_assets", {
      type_filter: type_filter ?? "",
      path_filter: path_filter ?? "",
    });
    const assets: any[] = Array.isArray(result?.assets) ? result.assets : [];
    const assetList = assets.map((a: any) => ({ path: String(a.path ?? ""), type: String(a.type ?? ""), uid: String(a.uid ?? "") }));
    if (assets.length === 0) {
      return { content: [{ type: "text" as const, text: "No assets match the filter." }], structuredContent: { assets: [], count: 0 } };
    }
    const lines: string[] = [`${assets.length} asset(s):`];
    for (const a of assets) {
      lines.push(`  ${a.path}  [${a.type}]  uid=${a.uid}`);
    }
    return { content: [{ type: "text" as const, text: lines.join("\n") }], structuredContent: { assets: assetList, count: assetList.length } };
  }
);

server.registerTool(
  "get_image_png",
  {
    description:
      "Read a texture at a res:// path (from list_assets) and return it as a PNG image you can see (Vision). " +
      "Use it to inspect sprite/art content that list_assets only shows as metadata. " +
      "max_size downsamples the width (default 1024) to keep the payload sane. Editor-time — no need to run the game.",
    inputSchema: z.object({
      path: z.string(),
      max_size: z.number().default(1024),
    }),
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async ({ path, max_size }) => {
    let result: any;
    try {
      result = await bridge.call("get_image_png", { path, max_size });
    } catch (e: any) {
      return { content: [{ type: "text" as const, text: `get_image_png failed: ${e.message}` }] };
    }
    const p: string = result?.path;
    if (!p) {
      return { content: [{ type: "text" as const, text: `get_image_png failed: ${String(result?.error ?? "no path returned")}` }] };
    }
    try {
      const bytes = await fs.promises.readFile(p);
      return { content: [{ type: "image" as const, data: bytes.toString("base64"), mimeType: "image/png" }] };
    } catch (e: any) {
      return { content: [{ type: "text" as const, text: `PNG saved to ${p} but server couldn't read it back: ${e.message}` }] };
    }
  }
);

server.registerTool(
  "slice_sprite_sheet",
  {
    description:
      "Slice a sprite sheet PNG into a SpriteFrames resource (.tres). " +
      "mode='atlas' (BEST for ASE-exported sheets: pass atlas_path = the JSON from ASE's spritesheet_export; uses frameTags for animation NAMES + exact frame coords, no empty frames — closes ASE->Godot loop). " +
      "mode='auto' (transparent-gap projection — no cols/rows needed, but animations named anim_0..N and uniform frame count per row). " +
      "mode='grid' (give cols/rows for a known uniform grid). " +
      "Returns the .tres path + animations + frames_per_anim + frame_size. Editor-time — no need to run the game.",
    inputSchema: z.object({
      path: z.string(),
      mode: z.enum(["atlas", "auto", "grid"]).default("auto"),
      cols: z.number().optional(),
      rows: z.number().optional(),
      fps: z.number().default(12),
      out_path: z.string().optional(),
      atlas_path: z.string().optional(),
    }),
    annotations: { destructiveHint: true, openWorldHint: false },
    outputSchema: z.object({
      path: z.string(),
      animations: z.array(z.string()).default([]),
      frames_per_anim: z.number(),
      frame_size: z.tuple([z.number(), z.number()]),
    }),
  },
  async ({ path, mode, cols, rows, fps, out_path, atlas_path }) => {
    let result: any;
    try {
      result = await bridge.call("slice_sprite_sheet", { path, mode, cols, rows, fps, out_path, atlas_path });
    } catch (e: any) {
      return { isError: true, content: [{ type: "text" as const, text: `slice_sprite_sheet failed: ${e.message}` }] };
    }
    if (result?.error) {
      return { isError: true, content: [{ type: "text" as const, text: `slice_sprite_sheet failed: ${result.error}` }] };
    }
    const anims: any[] = Array.isArray(result?.animations) ? result.animations : [];
    const fs: any[] = Array.isArray(result?.frame_size) ? result.frame_size : [];
    const fpa = result?.frames_per_anim;
    const fpaStr = fpa === -1 ? "(per-tag, see animations)" : `${fpa} frame(s)/anim`;
    return {
      content: [{
        type: "text" as const,
        text: `sliced ${result?.path} -> ${anims.length} animation(s), ${fpaStr}, frame_size=${fs[0]}x${fs[1]}\n  animations: ${anims.join(", ")}`,
      }],
      structuredContent: { path: String(result?.path ?? ""), animations: anims.map(String), frames_per_anim: Number(fpa ?? 0), frame_size: [Number(fs[0] ?? 0), Number(fs[1] ?? 0)] },
    };
  }
);

server.registerTool(
  "describe_sprite",
  {
    description:
      "Describe a SpriteFrames resource (.tres): list each animation with frame_count, fps, and frame_size. " +
      "Use it to verify a slice_sprite_sheet result (did it cut the right number of frames at the right size?), or to understand any hand-authored SpriteFrames. Editor-time — no need to run the game.",
    inputSchema: z.object({
      path: z.string(),
    }),
    annotations: { readOnlyHint: true, openWorldHint: false },
    outputSchema: z.object({
      animations: z.array(z.object({
        name: z.string(), fps: z.number(), frame_count: z.number(),
        loop_mode: z.string(), frame_size: z.tuple([z.number(), z.number()]),
      })).default([]),
    }),
  },
  async ({ path }) => {
    let result: any;
    try {
      result = await bridge.call("describe_sprite", { path });
    } catch (e: any) {
      return { isError: true, content: [{ type: "text" as const, text: `describe_sprite failed: ${e.message}` }] };
    }
    if (result?.error) {
      return { isError: true, content: [{ type: "text" as const, text: `describe_sprite failed: ${result.error}` }] };
    }
    const anims: any[] = Array.isArray(result?.animations) ? result.animations : [];
    const animList = anims.map((a: any) => {
      const fs: any[] = Array.isArray(a.frame_size) ? a.frame_size : [0, 0];
      return { name: String(a.name ?? ""), fps: Number(a.fps ?? 0), frame_count: Number(a.frame_count ?? 0), loop_mode: String(a.loop_mode ?? ""), frame_size: [Number(fs[0] ?? 0), Number(fs[1] ?? 0)] };
    });
    if (anims.length === 0) {
      return { content: [{ type: "text" as const, text: "No animations." }], structuredContent: { animations: [] } };
    }
    const lines: string[] = [`${anims.length} animation(s):`];
    for (const a of anims) {
      const fs: any[] = Array.isArray(a.frame_size) ? a.frame_size : [0, 0];
      lines.push(`  ${a.name}: ${a.frame_count} frame(s), ${a.fps} fps, loop=${a.loop_mode ?? "?"}, frame_size=${fs[0]}x${fs[1]}`);
    }
    return { content: [{ type: "text" as const, text: lines.join("\n") }], structuredContent: { animations: animList } };
  }
);

server.registerTool(
  "refresh_filesystem",
  {
    description:
      "Tell the Godot editor to rescan its project filesystem (EditorFileSystem.scan). " +
      "Call this AFTER you create/modify files on disk under res:// so the editor picks them up: new files get discovered + imported + assigned a uid://; modified .png get re-imported; modified .tres/.tscn get their cached version refreshed in place (scan triggers reload_from_file on mtime change); editing a resource's `.import` file `[params]` section (importer parameters like compress/mode, mipmaps/generate, process/*) also re-imports the resource with the new parameters — so parameterized reimport needs no separate tool, just edit the .import then call refresh. " +
      "This is the main 'resync disk -> editor' tool and covers MOST cases — the one exception is reloading an already-open scene (use reload_scene for that, scan can't refresh the live instance). " +
      "mode='full' (default) = full scan; 'changes' = incremental (scan_sources, faster, still detects new files via parent-dir mtime). " +
      "Note: scan is asynchronous (threaded) and may not be finished when this returns — call list_assets again shortly after to see new uids. Editor-time — no need to run the game.",
    inputSchema: z.object({
      mode: z.enum(["full", "changes"]).default("full"),
    }),
    annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: false },
    outputSchema: z.object({ status: z.string(), mode: z.string() }),
  },
  async ({ mode }) => {
    const result = await bridge.call("refresh_filesystem", { mode });
    return { content: [{ type: "text" as const, text: JSON.stringify(result) }], structuredContent: { status: String(result?.status ?? ""), mode: String(result?.mode ?? "") } };
  }
);

server.registerTool(
  "reload_scene",
  {
    description:
      "Reload a scene in the Godot editor from disk — the ONE case refresh_filesystem can't handle: an already-OPEN scene whose .tscn you modified on disk. " +
      "reload_scene_from_path internally uses CACHE_MODE_REPLACE + replace_state, so it reads the new version directly — NO need to refresh_filesystem first. " +
      "If the scene isn't currently open, it just opens it. Discards unsaved edits to that scene (expected: you changed the file on disk). " +
      "Editor-time — no need to run the game.",
    inputSchema: z.object({
      path: z.string(),
    }),
    annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: false },
    outputSchema: z.object({ action: z.string(), path: z.string() }),
  },
  async ({ path }) => {
    const result = await bridge.call("reload_scene", { path });
    return { content: [{ type: "text" as const, text: JSON.stringify(result) }], structuredContent: { action: String(result?.action ?? ""), path: String(result?.path ?? "") } };
  }
);

server.registerTool(
  "reload_resource",
  {
    description:
      "Force the Godot editor to re-read a single resource file from disk (ResourceLoader.load with CACHE_MODE_REPLACE) — a lighter, targeted alternative to refresh_filesystem when you only changed one .tres/.res. " +
      "Reads the new version and copy_from's it into the cached Ref (same mechanism reload_scene uses), so existing references see the new content. " +
      "For .png/.wav CONTENT changes use refresh_filesystem instead (this does not re-run the importer). Editor-time — no need to run the game.",
    inputSchema: z.object({
      path: z.string(),
    }),
    annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: false },
    outputSchema: z.object({ action: z.string(), path: z.string(), type: z.string() }),
  },
  async ({ path }) => {
    const result = await bridge.call("reload_resource", { path });
    return { content: [{ type: "text" as const, text: JSON.stringify(result) }], structuredContent: { action: String(result?.action ?? ""), path: String(result?.path ?? ""), type: String(result?.type ?? "") } };
  }
);

server.registerTool(
  "reload_plugin",
  {
    description:
      "Reload a Godot editor plugin (equivalent to toggling it off then on in Project Settings -> Plugins) — use it after editing the plugin's .gd code so the new code takes effect without a manual toggle. " +
      "name defaults to 'godot-mcp'. Reload is done via set_plugin_enabled(false) then (true), scheduled with call_deferred (reloading THIS plugin would otherwise self-destruct mid-call, since false immediately runs _exit_tree and frees the bridge). " +
      "IMPORTANT: reloading the godot-mcp plugin itself tears down and rebuilds the bridge, so the MCP connection drops — you MUST /mcp reconnect afterward. Editor-time — no need to run the game.",
    inputSchema: z.object({
      name: z.string().optional(),
    }),
    annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: false },
    outputSchema: z.object({ status: z.string(), plugin: z.string(), note: z.string() }),
  },
  async ({ name }) => {
    const result = await bridge.call("reload_plugin", { name: name ?? "" });
    return { content: [{ type: "text" as const, text: JSON.stringify(result) }], structuredContent: { status: String(result?.status ?? ""), plugin: String(result?.plugin ?? ""), note: String(result?.note ?? "") } };
  }
);

server.registerTool(
  "find_references",
  {
    description:
      "Find which scenes (.tscn) and resources (.tres) reference a given resource — reverse dependency lookup. " +
      "Scans all res:// files via EditorFileSystem and ResourceLoader.get_dependencies, returns the owners that reference the target. " +
      "Use it to answer 'where is this asset used?' before deleting/renaming, or to trace dependency chains. " +
      "target is a res:// path (uid:// also accepted). Editor-time — no need to run the game.",
    inputSchema: z.object({
      target: z.string(),
    }),
    annotations: { readOnlyHint: true, openWorldHint: false },
    outputSchema: z.object({
      target: z.string(),
      referenced_by: z.array(z.string()).default([]),
      count: z.number(),
    }),
  },
  async ({ target }) => {
    const result = await bridge.call("find_references", { target });
    const refs: any[] = Array.isArray(result?.referenced_by) ? result.referenced_by : [];
    return {
      content: [{ type: "text" as const, text: JSON.stringify(result) }],
      structuredContent: { target, referenced_by: refs.map(String), count: refs.length },
    };
  }
);

server.registerTool(
  "describe_audio",
  {
    description:
      "Describe an audio stream's metadata: length / mono + format-specific (WAV: mix_rate / stereo / format / loop). " +
      "Pairs with get_audio_pcm (waveform). Ogg/MP3 only expose length/mono (mix_rate/stereo/format aren't bound). " +
      "Editor-time — no need to run the game.",
    inputSchema: z.object({
      path: z.string(),
    }),
    annotations: { readOnlyHint: true, openWorldHint: false },
    outputSchema: z.object({
      path: z.string(),
      class: z.string(),
      length: z.number(),
      monophonic: z.boolean(),
      mix_rate: z.number().optional(),
      stereo: z.boolean().optional(),
      format: z.string().optional(),
      loop_mode: z.string().optional(),
      loop_begin: z.number().optional(),
      loop_end: z.number().optional(),
    }),
  },
  async ({ path }) => {
    const result = await bridge.call("describe_audio", { path });
    return {
      content: [{ type: "text" as const, text: JSON.stringify(result) }],
      structuredContent: {
        path: String(result?.path ?? path), class: String(result?.class ?? ""),
        length: Number(result?.length ?? 0), monophonic: Boolean(result?.monophonic),
        mix_rate: result?.mix_rate, stereo: result?.stereo, format: result?.format,
        loop_mode: result?.loop_mode, loop_begin: result?.loop_begin, loop_end: result?.loop_end,
      },
    };
  }
);

server.registerTool(
  "get_audio_pcm",
  {
    description:
      "Get an audio stream's PCM as a downsampled waveform PNG you can SEE (Vision) — the audio equivalent of get_image_png. " +
      "Mixes the full stream via instantiate_playback + mix_audio (works for WAV/Ogg/MP3), downsamples to a min/max envelope, draws a waveform image. " +
      "Use it to understand audio content (attack envelope, rhythm, silence) that metadata alone can't show. " +
      "width = image width in px (default 800, max 2000). Returns path + stats (length/frames/mix_rate/sample_count). Editor-time — no need to run the game.",
    inputSchema: z.object({
      path: z.string(),
      width: z.number().default(800),
    }),
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async ({ path, width }) => {
    let result: any;
    try {
      result = await bridge.call("get_audio_pcm", { path, width });
    } catch (e: any) {
      return { content: [{ type: "text" as const, text: `get_audio_pcm failed: ${e.message}` }] };
    }
    const p: string = result?.path;
    if (!p) {
      return { content: [{ type: "text" as const, text: `get_audio_pcm failed: ${String(result?.error ?? "no path returned")}` }] };
    }
    try {
      const bytes = await fs.promises.readFile(p);
      return { content: [{ type: "image" as const, data: bytes.toString("base64"), mimeType: "image/png" }] };
    } catch (e: any) {
      return { content: [{ type: "text" as const, text: `waveform saved to ${p} but server couldn't read it back: ${e.message}` }] };
    }
  }
);

server.registerTool(
  "eval",
  {
    description:
      "Evaluate a GDScript EXPRESSION in the running game and return its value — a flexible runtime probe (more flexible than set_node_property/call_node_method for inline computation: `instance_from_id(id).get_children().size()`, `lerp(a, b, 0.5)`, `get_tree().root.get_child(0).position`).\n" +
      "SINGLE EXPRESSION ONLY (Godot Expression class): arithmetic/logic/comparison, property access (`node.position`), method calls (`node.get_index()`), builtin functions (`sin`, `Vector2(...)`, `instance_from_id`), `self`. NOT supported: statements (`var`/`if`/`for`/`while`/`return`), assignment, multiline, `await`. For complex logic use call_node_method (existing method) or edit game code + re-Play.\n" +
      "object_id (optional): use that runtime object as the expression's base — bare identifiers/methods resolve to it (`position` == base.position, `get_tree()` == base.get_tree()). Omit for global-only expressions.\n" +
      "SECURITY: the expression's builtin white-list has NO file/network/resource access (no load/FileAccess/HTTP). But via base, an expression CAN call arbitrary methods on that object and its reachable graph (queue_free, get_tree().quit, etc.) — it can MUTATE game state. The AI is responsible; a bridge timeout guards against infinite loops. Run the game (Play) first.",
    inputSchema: z.object({
      code: z.string(),
      object_id: z.number().optional(),
    }),
    annotations: { destructiveHint: true, openWorldHint: false },
    outputSchema: z.object({ return_value: z.unknown() }),
  },
  async ({ code, object_id }) => {
    const result = await bridge.call("eval", { code, object_id: object_id ?? 0 });
    return { content: [{ type: "text" as const, text: JSON.stringify(result) }], structuredContent: { return_value: result?.return_value } };
  }
);

server.registerTool(
  "await_condition",
  {
    description:
      "Poll a GDScript EXPRESSION in the running game until it's truthy or the timeout elapses — a polling wrapper over eval. Use after simulate_input / play_scene to wait for a game state change (scene loaded, animation finished, node appeared, score reached). SINGLE EXPRESSION (same Expression-class limits as eval). Returns {met:true, value} on success or {met:false, timeout:true} on timeout. Note: the total wait is also bounded by the MCP client's tool-call timeout.",
    inputSchema: z.object({
      code: z.string(),
      object_id: z.number().optional(),
      timeout_ms: z.number().default(5000),
      poll_interval_ms: z.number().default(100),
    }),
    annotations: { readOnlyHint: true, openWorldHint: false },
    outputSchema: z.object({ met: z.boolean(), value: z.unknown().optional(), timeout: z.boolean().optional() }),
  },
  async ({ code, object_id, timeout_ms, poll_interval_ms }) => {
    try {
      const deadline = Date.now() + timeout_ms;
      while (Date.now() < deadline) {
        const r = await bridge.call("eval", { code, object_id: object_id ?? 0 });
        if (isTruthy(r?.return_value)) {
          return { content: [{ type: "text" as const, text: JSON.stringify({ met: true, value: r.return_value }) }], structuredContent: { met: true, value: r.return_value } };
        }
        await sleep(poll_interval_ms);
      }
      return { content: [{ type: "text" as const, text: JSON.stringify({ met: false, timeout: true }) }], structuredContent: { met: false, timeout: true } };
    } catch (e: any) {
      return { isError: true, content: [{ type: "text" as const, text: `await_condition failed: ${e.message}` }] };
    }
  }
);

server.registerTool(
  "simulate_input",
  {
    description:
      "Inject a synthetic InputEvent into the running game so the AI can operate it (simulate key presses / mouse clicks / action toggles) — closes the self-test loop (observe + act, not just observe). The game's _input/_unhandled_input handlers fire for key/mouse_button; action flips Input.is_action_pressed directly. SINGLE event per call: a key tap = two calls (pressed:true then pressed:false), optionally with await_condition in between. Run the game (Play) first.",
    inputSchema: z.object({
      event: z.object({
        type: z.enum(["key", "mouse_button", "action"]),
        keycode: z.number().optional(),
        physical_keycode: z.number().optional(),
        pressed: z.boolean().default(true),
        shift: z.boolean().optional(),
        ctrl: z.boolean().optional(),
        alt: z.boolean().optional(),
        button_index: z.number().optional(),
        position: z.string().optional().describe('"Vector2(x, y)" — var_to_str string'),
        action: z.string().optional(),
        strength: z.number().optional(),
      }),
    }),
    annotations: { destructiveHint: true, openWorldHint: false },
    outputSchema: z.object({ injected: z.string() }),
  },
  async ({ event }) => {
    const result = await bridge.call("simulate_input", { event });
    return { content: [{ type: "text" as const, text: JSON.stringify(result) }], structuredContent: { injected: result?.injected } };
  }
);

server.registerTool(
  "clean_temp",
  {
    description:
      "On-demand cleanup of ALL temp files this plugin wrote under user:// (mcp_shot_*.jpg screenshots, mcp_img_*.png image reads, mcp_audio_*.png waveforms). Returns {deleted, deleted_count, kept}. The automatic rolling window (_TEMP_KEEP=20) already prevents unbounded growth; this is for an explicit clean-up (e.g. after a long session). Editor-time — no need to run the game.",
    annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: false },
    outputSchema: z.object({ deleted: z.array(z.string()).default([]), deleted_count: z.number(), kept: z.array(z.string()).default([]) }),
  },
  async () => {
    const result = await bridge.call("clean_temp", {});
    const deleted: any[] = Array.isArray(result?.deleted) ? result.deleted : [];
    const kept: any[] = Array.isArray(result?.kept) ? result.kept : [];
    return { content: [{ type: "text" as const, text: JSON.stringify(result) }], structuredContent: { deleted: deleted.map(String), deleted_count: Number(result?.deleted_count ?? deleted.length), kept: kept.map(String) } };
  }
);

server.registerTool(
  "play_scene",
  {
    description:
      "Launch the game (Play) — starts a fresh game SUBPROCESS that reads .gd from disk, so new code takes effect WITHOUT any build step (GDScript has no build; the subprocess always reads the latest files; Play auto-runs call_build internally which is a no-op for GDScript). " +
      "If a game is already running, stop it first (a new subprocess is the only way to pick up .gd changes — the running process has the old code in memory). " +
      "mode: 'main' (project main scene, default) / 'current' (focused editor scene) / 'custom' (use scene_path). " +
      "NOTE: the subprocess takes ~1s to connect its debugger session; call ping_game to confirm before eval/screenshot/get_console_output. " +
      "Correct flows — after editing game .gd: stop_scene (if running) → play_scene; after editing plugin .gd: stop_scene → reload_plugin → /mcp reconnect → play_scene (reload_plugin must NOT run while the game is up, pitfalls #20). Editor-time — no need to already be playing.",
    inputSchema: z.object({
      mode: z.enum(["main", "current", "custom"]).default("main"),
      scene_path: z.string().optional(),
    }),
    annotations: { destructiveHint: true, openWorldHint: false },
    outputSchema: z.object({ status: z.string(), mode: z.string(), scene_path: z.string(), was_restarted: z.boolean(), note: z.string() }),
  },
  async ({ mode, scene_path }) => {
    const result = await bridge.call("play_scene", { mode, scene_path: scene_path ?? "" });
    return { content: [{ type: "text" as const, text: JSON.stringify(result) }], structuredContent: { status: String(result?.status ?? ""), mode: String(result?.mode ?? ""), scene_path: String(result?.scene_path ?? ""), was_restarted: Boolean(result?.was_restarted), note: String(result?.note ?? "") } };
  }
);

server.registerTool(
  "stop_scene",
  {
    description:
      "Stop the running game (kills the subprocess). No-op if not playing. Editor-time. Use it before play_scene to force a fresh subprocess (picks up .gd changes), and ALWAYS before reload_plugin (pitfalls #20: reloading the plugin while the game runs severs the debugger session, only an editor restart recovers).",
    annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: false },
    outputSchema: z.object({ status: z.string(), was_playing: z.boolean(), note: z.string() }),
  },
  async () => {
    const result = await bridge.call("stop_scene", {});
    return { content: [{ type: "text" as const, text: JSON.stringify(result) }], structuredContent: { status: String(result?.status ?? ""), was_playing: Boolean(result?.was_playing), note: String(result?.note ?? "") } };
  }
);

server.registerTool(
  "get_play_status",
  {
    description:
      "Query whether the game is currently playing and which scene. Returns {is_playing, scene_path}. Editor-time.",
    annotations: { readOnlyHint: true, openWorldHint: false },
    outputSchema: z.object({ is_playing: z.boolean(), scene_path: z.string() }),
  },
  async () => {
    const result = await bridge.call("get_play_status", {});
    return {
      content: [{ type: "text" as const, text: JSON.stringify(result) }],
      structuredContent: { is_playing: Boolean(result?.is_playing), scene_path: String(result?.scene_path ?? "") },
    };
  }
);

server.registerTool(
  "get_diagnostics",
  {
    description:
      "Get GDScript editor-time diagnostics (syntax errors + type errors + warnings) for a file via Godot's built-in LSP — an INDEPENDENT CHANNEL (this tool talks to the LSP directly on port 6005, NOT via the bridge). " +
      "Input: a res:// path (or absolute path). Returns {diagnostics:[{line,column,severity,message,code}],count}. " +
      "These are STATIC checks by the GDScript parser+analyzer without running the game — call it right after editing a .gd to catch mistakes BEFORE Play (the editor-time counterpart to get_runtime_errors). " +
      "Requires the Godot editor to be OPEN (the LSP is an editor plugin, auto-started). Editor-time — no need to run the game.",
    inputSchema: z.object({
      path: z.string(),
    }),
    annotations: { readOnlyHint: true, openWorldHint: false },
    outputSchema: z.object({
      diagnostics: z.array(z.object({
        line: z.number(), column: z.number(), severity: z.string(), code: z.string(), message: z.string(),
      })).default([]),
      count: z.number(),
    }),
  },
  async ({ path: resPath }) => {
    const projectRoot = await ensureProjectRoot();
    const abs = resPath.startsWith("res://")
      ? path.join(projectRoot, resPath.slice("res://".length))
      : resPath;
    let result;
    try {
      result = await lspGetDiagnostics(abs, projectRoot);
    } catch (e: any) {
      return {
        isError: true,
        content: [{ type: "text" as const, text: `get_diagnostics failed: ${e.message}` }],
      };
    }
    const diags = result.diagnostics;
    const diagList = diags.map((d: any) => ({ line: Number(d.line ?? 0), column: Number(d.column ?? 0), severity: String(d.severity ?? ""), code: String(d.code ?? ""), message: String(d.message ?? "") }));
    if (diags.length === 0) {
      return { content: [{ type: "text" as const, text: "No diagnostics (file is clean)." }], structuredContent: { diagnostics: [], count: 0 } };
    }
    const lines = [`${diags.length} diagnostic(s):`];
    for (const d of diags) {
      const codeTag = d.code ? ` [${d.code}]` : "";
      lines.push(`[${d.severity}] ${d.line}:${d.column}${codeTag} ${d.message}`);
    }
    return { content: [{ type: "text" as const, text: lines.join("\n") }], structuredContent: { diagnostics: diagList, count: diagList.length } };
  }
);

// Format one scope (locals/members/globals) of a paused frame's variables for
// display. Each var: {name, value, type_hint, truncated}.
function formatScopeVars(vars: any, label: string, out: string[]): void {
  if (!Array.isArray(vars) || vars.length === 0) return;
  out.push(`  ${label}:`);
  for (const v of vars) {
    const trunc = v.truncated ? " <truncated, value too large>" : "";
    const hint = v.type_hint ? ` (${v.type_hint})` : "";
    out.push(`    ${v.name} = ${formatValue(v.value)}${hint}${trunc}`);
  }
}

// Shared outputSchema for debug_enter-shaped results (wait_for_breakpoint / step_* / break_execution).
const DebugEnterSchema = z.object({
  paused: z.boolean(),
  can_continue: z.boolean(),
  error: z.string(),
  has_frames: z.boolean(),
  thread_id: z.number(),
  already_paused: z.boolean().optional(),
});

// Shared handler for step_into/step_over/step_out — same shape, different key.
async function stepTool(tool: string) {
  let result: any;
  try {
    result = await bridge.call(tool, {}, STEP_TIMEOUT_MS);
  } catch (e: any) {
    return { isError: true, content: [{ type: "text" as const, text: `${tool} failed: ${e.message}` }] };
  }
  return {
    content: [{ type: "text" as const, text: `stepped; now paused: ${JSON.stringify(result)}` }],
    structuredContent: {
      paused: Boolean(result?.paused), can_continue: Boolean(result?.can_continue),
      error: String(result?.error ?? ""), has_frames: Boolean(result?.has_frames),
      thread_id: Number(result?.thread_id ?? 0), already_paused: Boolean(result?.already_paused),
    },
  };
}

server.registerTool(
  "set_breakpoint",
  {
    description:
      "Set a breakpoint at a line of a GDScript file for interactive debugging. file MUST be a res:// path (e.g. res://player.gd) — an absolute path never hits and fails silently. The breakpoint persists across stop+re-Play (replayed to each new game session). " +
      "Typical flow: set_breakpoint -> play_scene -> wait_for_breakpoint -> get_stack_dump -> get_stack_frame_vars -> continue_execution / step_*. Set is editor-time, but it only HITS in a running game.",
    inputSchema: z.object({ file: z.string(), line: z.number().int() }),
    annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: false },
    outputSchema: z.object({ file: z.string(), line: z.number(), enabled: z.boolean(), applied_now: z.boolean(), note: z.string() }),
  },
  async ({ file, line }) => {
    const result = await bridge.call("set_breakpoint", { file, line });
    const note = result?.note ? ` (${result.note})` : "";
    return { content: [{ type: "text" as const, text: `breakpoint set: ${file}:${line}${note}` }], structuredContent: { file, line, enabled: Boolean(result?.enabled), applied_now: Boolean(result?.applied_now), note: String(result?.note ?? "") } };
  }
);

server.registerTool(
  "remove_breakpoint",
  {
    description:
      "Remove a breakpoint previously set with set_breakpoint. file is a res:// path.",
    inputSchema: z.object({ file: z.string(), line: z.number().int() }),
    annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: false },
    outputSchema: z.object({ file: z.string(), line: z.number(), enabled: z.boolean(), applied_now: z.boolean(), note: z.string() }),
  },
  async ({ file, line }) => {
    const result = await bridge.call("remove_breakpoint", { file, line });
    return { content: [{ type: "text" as const, text: `breakpoint removed: ${file}:${line}` }], structuredContent: { file, line, enabled: Boolean(result?.enabled), applied_now: Boolean(result?.applied_now), note: String(result?.note ?? "") } };
  }
);

server.registerTool(
  "clear_breakpoints",
  {
    description: "Remove every breakpoint set via set_breakpoint.",
    annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: false },
    outputSchema: z.object({ cleared: z.number(), applied_now: z.boolean() }),
  },
  async () => {
    const result = await bridge.call("clear_breakpoints", {});
    return { content: [{ type: "text" as const, text: `cleared ${result?.cleared ?? 0} breakpoint(s)` }], structuredContent: { cleared: Number(result?.cleared ?? 0), applied_now: Boolean(result?.applied_now) } };
  }
);

server.registerTool(
  "wait_for_breakpoint",
  {
    description:
      "Block until the running game hits a breakpoint (set one with set_breakpoint, then play_scene). Returns the debug_enter info {paused, can_continue, error, has_frames, thread_id} when hit. If the game is ALREADY paused at a breakpoint, returns immediately. Times out after ~60s if no breakpoint is hit (the game keeps running — set more breakpoints and call again). " +
      "IMPORTANT: after a hit the game stays PAUSED until continue_execution / step_* — don't forget to resume it. Run the game (Play) first.",
    annotations: { readOnlyHint: true, openWorldHint: false },
    outputSchema: DebugEnterSchema,
  },
  async () => {
    let result: any;
    try {
      result = await bridge.call("wait_for_breakpoint", {}, BP_WAIT_TIMEOUT_MS);
    } catch (e: any) {
      return { isError: true, content: [{ type: "text" as const, text: `wait_for_breakpoint failed: ${e.message}` }] };
    }
    return {
      content: [{ type: "text" as const, text: `paused at breakpoint: ${JSON.stringify(result)}` }],
      structuredContent: {
        paused: Boolean(result?.paused), can_continue: Boolean(result?.can_continue),
        error: String(result?.error ?? ""), has_frames: Boolean(result?.has_frames),
        thread_id: Number(result?.thread_id ?? 0), already_paused: Boolean(result?.already_paused),
      },
    };
  }
);

server.registerTool(
  "get_stack_dump",
  {
    description:
      "Get the call stack of the paused game (pause first with wait_for_breakpoint). Returns frames newest-first: #0 = current function. Each frame: {file, line, function, frame_level}. Use it to see WHERE execution paused and the call chain that got there.",
    annotations: { readOnlyHint: true, openWorldHint: false },
    outputSchema: z.object({
      frames: z.array(z.object({ file: z.string(), line: z.number(), function: z.string(), frame_level: z.number() })).default([]),
      count: z.number(),
    }),
  },
  async () => {
    let result: any;
    try {
      result = await bridge.call("get_stack_dump", {});
    } catch (e: any) {
      return { isError: true, content: [{ type: "text" as const, text: `get_stack_dump failed: ${e.message}` }] };
    }
    const frames: any[] = Array.isArray(result?.frames) ? result.frames : [];
    const frameList = frames.map((f: any) => ({ file: String(f.file ?? ""), line: Number(f.line ?? 0), function: String(f.function ?? ""), frame_level: Number(f.frame_level ?? 0) }));
    if (frames.length === 0) {
      return { content: [{ type: "text" as const, text: "No stack frames." }], structuredContent: { frames: [], count: 0 } };
    }
    const lines = [`${frames.length} frame(s):`];
    for (const f of frames) lines.push(`  #${f.frame_level} ${f.function}() at ${f.file}:${f.line}`);
    return { content: [{ type: "text" as const, text: lines.join("\n") }], structuredContent: { frames: frameList, count: frameList.length } };
  }
);

server.registerTool(
  "get_stack_frame_vars",
  {
    description:
      "Get the local/member/global variables of a paused stack frame (pause first with wait_for_breakpoint). frame=0 is the current (top) frame — use get_stack_dump to see all frames and pick a deeper one. Returns {locals, members, globals}, each var {name, value, type_hint, truncated}. " +
      "This is the core debug payload: it exposes function-LOCAL variables that inspect_node / eval cannot reach. A value marked <truncated> was too large (>1MiB) to send over the debug protocol. NOTE: frame=0 is safest; deeper frames without a script instance may not respond.",
    inputSchema: z.object({ frame: z.number().int().min(0).default(0) }),
    annotations: { readOnlyHint: true, openWorldHint: false },
    outputSchema: z.object({
      frame: z.number(),
      locals: z.array(z.object({ name: z.string(), value: z.unknown(), type_hint: z.string(), truncated: z.boolean() })).default([]),
      members: z.array(z.object({ name: z.string(), value: z.unknown(), type_hint: z.string(), truncated: z.boolean() })).default([]),
      globals: z.array(z.object({ name: z.string(), value: z.unknown(), type_hint: z.string(), truncated: z.boolean() })).default([]),
      expected: z.number(),
      received: z.number(),
      complete: z.boolean(),
    }),
  },
  async ({ frame }) => {
    let result: any;
    try {
      result = await bridge.call("get_stack_frame_vars", { frame });
    } catch (e: any) {
      return { isError: true, content: [{ type: "text" as const, text: `get_stack_frame_vars failed: ${e.message}` }] };
    }
    const toVars = (v: any) => Array.isArray(v) ? v.map((x: any) => ({ name: String(x.name ?? ""), value: x.value, type_hint: String(x.type_hint ?? ""), truncated: Boolean(x.truncated) })) : [];
    const complete = result?.complete ? "" : ", PARTIAL";
    const lines = [`frame ${result?.frame ?? frame} (received ${result?.received}/${result?.expected}${complete})`];
    formatScopeVars(result?.locals, "locals", lines);
    formatScopeVars(result?.members, "members", lines);
    formatScopeVars(result?.globals, "globals", lines);
    return {
      content: [{ type: "text" as const, text: lines.join("\n") }],
      structuredContent: {
        frame: Number(result?.frame ?? frame),
        locals: toVars(result?.locals),
        members: toVars(result?.members),
        globals: toVars(result?.globals),
        expected: Number(result?.expected ?? 0),
        received: Number(result?.received ?? 0),
        complete: Boolean(result?.complete),
      },
    };
  }
);

server.registerTool(
  "continue_execution",
  {
    description:
      "Resume the paused game (call after wait_for_breakpoint). The game runs free until the next breakpoint or end. Returns {resumed: true}. Call this once you've finished inspecting at a breakpoint — otherwise the game stays paused.",
    annotations: { destructiveHint: true, openWorldHint: false },
    outputSchema: z.object({ resumed: z.boolean() }),
  },
  async () => {
    try {
      await bridge.call("continue_execution", {});
    } catch (e: any) {
      return { isError: true, content: [{ type: "text" as const, text: `continue_execution failed: ${e.message}` }] };
    }
    return { content: [{ type: "text" as const, text: "execution resumed" }], structuredContent: { resumed: true } };
  }
);

server.registerTool(
  "step_into",
  {
    description:
      "Step INTO the next line (descends into function calls), then re-pause. Requires the game to be paused (wait_for_breakpoint first). Returns the new debug_enter state; follow up with get_stack_dump / get_stack_frame_vars to inspect the new position.",
    annotations: { destructiveHint: true, openWorldHint: false },
    outputSchema: DebugEnterSchema,
  },
  async () => stepTool("step_into")
);

server.registerTool(
  "step_over",
  {
    description:
      "Step OVER the next line (skips function calls, re-pauses on the next line of the current frame). Requires the game to be paused. Returns the new debug_enter state.",
    annotations: { destructiveHint: true, openWorldHint: false },
    outputSchema: DebugEnterSchema,
  },
  async () => stepTool("step_over")
);

server.registerTool(
  "step_out",
  {
    description:
      "Step OUT of the current function (runs until it returns, then re-pauses at the caller). Requires the game to be paused. Returns the new debug_enter state.",
    annotations: { destructiveHint: true, openWorldHint: false },
    outputSchema: DebugEnterSchema,
  },
  async () => stepTool("step_out")
);

server.registerTool(
  "evaluate_debug",
  {
    description:
      "Evaluate a GDScript EXPRESSION in the scope of a PAUSED stack frame (unlike eval, which is global scope). Use it to inspect derived values at a breakpoint (e.g. `enemy.hp`, `items.size()`). frame=0 (current frame) by default. Single expression only (same Expression limits as eval). Requires the game to be paused (wait_for_breakpoint first).",
    inputSchema: z.object({ expression: z.string(), frame: z.number().int().min(0).default(0) }),
    annotations: { destructiveHint: true, openWorldHint: false },
    outputSchema: z.object({ expression: z.string(), value: z.unknown(), type_hint: z.string(), truncated: z.boolean() }),
  },
  async ({ expression, frame }) => {
    let result: any;
    try {
      result = await bridge.call("evaluate_debug", { expression, frame });
    } catch (e: any) {
      return { isError: true, content: [{ type: "text" as const, text: `evaluate_debug failed: ${e.message}` }] };
    }
    const trunc = result?.truncated ? " <truncated>" : "";
    const hint = result?.type_hint ? ` (${result.type_hint})` : "";
    return { content: [{ type: "text" as const, text: `${expression} = ${formatValue(result?.value)}${hint}${trunc}` }], structuredContent: { expression, value: result?.value, type_hint: String(result?.type_hint ?? ""), truncated: Boolean(result?.truncated) } };
  }
);

server.registerTool(
  "break_execution",
  {
    description:
      "Pause a running (not yet paused) game at the next script line — a manual break with no preset breakpoint. Returns the debug_enter state when paused. If the game is ALREADY paused, returns immediately. Useful to interrupt a runaway loop. Run the game (Play) first.",
    annotations: { destructiveHint: true, openWorldHint: false },
    outputSchema: DebugEnterSchema,
  },
  async () => {
    let result: any;
    try {
      result = await bridge.call("break_execution", {}, STEP_TIMEOUT_MS);
    } catch (e: any) {
      return { isError: true, content: [{ type: "text" as const, text: `break_execution failed: ${e.message}` }] };
    }
    return {
      content: [{ type: "text" as const, text: `paused (manual break): ${JSON.stringify(result)}` }],
      structuredContent: {
        paused: Boolean(result?.paused), can_continue: Boolean(result?.can_continue),
        error: String(result?.error ?? ""), has_frames: Boolean(result?.has_frames),
        thread_id: Number(result?.thread_id ?? 0), already_paused: Boolean(result?.already_paused),
      },
    };
  }
);

server.registerTool(
  "list_tools",
  {
    description: "List the tools currently implemented in the Godot bridge.",
    annotations: { readOnlyHint: true, openWorldHint: false },
    outputSchema: z.object({ tools: z.array(z.string()).default([]) }),
  },
  async () => {
    const result = await bridge.call("list_tools", {});
    const toolsList: any[] = Array.isArray(result?.tools) ? result.tools : [];
    return {
      content: [{ type: "text" as const, text: JSON.stringify(result) }],
      structuredContent: { tools: toolsList.map(String) },
    };
  }
);

async function main(): Promise<void> {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("[godot-mcp] fatal:", err);
  process.exit(1);
});
