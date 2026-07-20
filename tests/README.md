# Testing

[English](README.md) | [中文](README_CN.md)

This project's tests have three layers. The core goal is **cross-Godot-version compatibility verification** (4.7.1 → 4.8 / 4.9 …). When upgrading Godot, run the tests to see which features break due to API changes, and locate maintenance work fast.

## Structure

```
tests/
├── assets/      # test assets (spritesheet PNGs, etc.; under res:// so get_image_png/slice can load them)
├── gdscript/    # GDScript unit tests (headless, automated — the cross-version core)
└── e2e/         # end-to-end cases (need editor + MCP; docs + semi-manual)
```

(No TypeScript tests yet — server.ts has little pure logic, so the value is low. Add `mcp-server/tests/` + Vitest later if needed.)

## Cross-version verification flow

### 1. GDScript unit tests (automated, most effective)

Tests wire parsing (`SceneDebuggerTree` / `OutputError` / `SceneDebuggerObject`) + variant encoding (`_variant_to_jsonable` / `_jsonable_to_variant`) — pure logic, most likely to break across Godot versions.

**Implemented**: `test_wire_parse.gd` (38 assertions) + `test_variant_codec.gd` (24 assertions), wired by `run_all.gd` — **62 assertions, all passing**. ⚠️ The wire-parsing logic was extracted into `addons/godot-mcp/mcp_wire.gd` (`extends RefCounted`) — it originally lived in `mcp_debugger.gd` (`extends EditorDebuggerPlugin`), which can't be instantiated headless (pitfalls #18). `mcp_debugger` delegates to `_wire`; the external interface is unchanged.

```bash
# Re-run with a different Godot binary (change $GODOT_PATH or the binary name below)
"$GODOT_PATH/Godot_v4.7.1-stable_win64_console.exe" --path . --headless --script res://tests/gdscript/run_all.gd
```

On failure it immediately tells you which parse/encode broke.

**Regression script** (also under `tests/gdscript/`, but **not** in `run_all.gd`): `verify_slice_atlas.gd` — a regression test for the atlas-slice frame-misalignment bug (`_slice_atlas` used to derive grid coords from idx → now reads exact `frames[idx].frame`). It **depends on `tests/assets/`** (sheet PNG + atlas JSON) and does **pixel-level checks** (`attack_down[0]` == source region (0,448), ≠ `attack_left[0]`), so it's more integration-flavored and runs standalone:

```bash
"$GODOT_PATH/Godot_v4.7.1-stable_win64_console.exe" --path . --headless --script res://tests/gdscript/verify_slice_atlas.gd
```

### 2. End-to-end cases (semi-manual)

Switch Godot version → open editor → (if plugin code changed: `stop_scene` → `reload_plugin` → `/mcp` reconnect) → `play_scene` → follow `e2e/case_*.md`, calling MCP tools and checking expectations. **AI controls start/stop fully** (`play_scene`/`stop_scene`), covering the full chain (editor / game / MCP interaction). **e2e cases now cover all 27 tools** (runtime feedback / editor-time diagnostics / asset family / efficiency family, grouped by family — see `e2e/README.md`).

## Design principles

- GDScript tests use **hand-written scripts** (`extends SceneTree`, no deps) rather than the GUT plugin — avoids a dependency that could itself break across versions.
- Test assets live under `res://tests/assets/` (`get_image_png`/`slice` need `load("res://...")`, so they must be under res://).
- Follow `docs/pitfalls.md` (@tool quirks, unbound APIs, etc.) — tests are no exception.
