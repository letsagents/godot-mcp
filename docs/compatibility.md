# Compatibility

Verified Godot ↔ plugin version pairing. To support a new Godot version, add a row.

| Godot version | Plugin version | Status |
|---|---|---|
| **4.7.2 stable** | 1.0.0 | ✅ Verified — check.sh (compile + syntax + 79 unit tests), editor bridge, runtime play/scene-tree e2e |
| **4.7.1 stable** | 1.0.0 | ✅ Verified — full e2e, all 41 tools |

**Expected range:** Godot 4.0–4.7.x — the debug-protocol API this plugin depends
on (`EngineDebugger` / `EditorDebuggerPlugin` / message captures) has had zero
deprecations or signature changes across 4.0 → 4.7; other 4.x versions are
expected to work, but only the row above is continuously tested.
