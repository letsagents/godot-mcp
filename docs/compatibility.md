# Compatibility

Verified Godot ↔ plugin version pairing. To support a new Godot version, add a row.

| Godot version | Plugin version | Status |
|---|---|---|
| **4.8 stable** | 1.1.0 | ✅ Verified — check.sh (compile + syntax + 79 unit tests), full e2e (all 41 tools): editor assets/LSP, runtime probes, screenshot/input, breakpoints |
| **4.7.2 stable** | 1.0.0 | ✅ Verified — check.sh (compile + syntax + 79 unit tests), editor bridge, runtime play/scene-tree e2e |
| **4.7.1 stable** | 1.0.0 | ✅ Verified — full e2e, all 41 tools |

**Expected range:** Godot 4.0–4.8.x — the debug-protocol API this plugin depends
on (`EngineDebugger` / `EditorDebuggerPlugin` / message captures) has had zero
deprecations or signature changes across 4.0 → 4.8; other 4.x versions are
expected to work, but only the rows above are continuously tested.

## 4.8 differences handled by the plugin

Two engine changes required code adjustments (both covered by the 4.8 e2e run):

1. **GDScript LSP diagnostics** — warnings now carry their type in the
   `code` field (`UNUSED_VARIABLE`, …) and the message no longer has the
   `(WARNING_NAME):` prefix. `lsp_client.ts` prefers `code` and falls back to
   the prefix (4.7-).
2. **`wait_for_breakpoint` timing** — 4.8's first Play takes slightly longer to
   connect the debugger session, so `play_scene → wait_for_breakpoint` raced
   the session start. The bridge now registers the wait and lets the future
   `debug_enter` resolve it (times out after the usual 60 s).

Engine-level limitations (#26 multi-thread stepping, #27 modifying locals) were
re-checked against the 4.8 source and are unchanged — see `pitfalls.md`.
