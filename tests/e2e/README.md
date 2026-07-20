# End-to-End Test Cases

[English](README.md) | [中文](README_CN.md)

Each case is one `.md` with: **prerequisites** (editor open / assets), **steps** (which MCP tools to call, including `play_scene` to start the game), **expected results**. **Run fully by an AI (LLM)** — call tools per the `.md` (`play_scene`/`stop_scene` to control start/stop), check against expectations.

## Case list

**Runtime feedback (needs the game running — use `play_scene`)**:
- ✅ [`case_ping.md`](case_ping.md) — `ping_game` full-chain probe, **verified (pong session 0)**
- ✅ [`case_runtime_errors.md`](case_runtime_errors.md) — `get_runtime_errors` catches runtime errors, **verified (invalid id triggers slot>=slot_max)**
- ✅ [`case_scene_tree.md`](case_scene_tree.md) — `get_scene_tree` → `inspect_node` → `set_node_property` (compound write+readback) → `call_node_method` → invalid-id guidance, **full chain verified** (the planned `case_set_call` was merged in here)
- ✅ [`case_screenshot.md`](case_screenshot.md) — `screenshot` captures the frame, **verified (JPEG returned)**
- ✅ [`case_runtime_probes.md`](case_runtime_probes.md) — `eval` (single-expression eval) + `get_console_output` (print logs), **verified (eval 1+2*3=7; get_class()="Label"; `var`→error; console shows engine banner + mcp-runtime)**
- ✅ [`case_simulate_input.md`](case_simulate_input.md) — `simulate_input` (inject InputEvent so the AI can operate the game: key/mouse/action; pairs with `await_condition`), **verified (key:32 → `_input` fired, last_event="key:32")**
- ✅ [`case_await_condition.md`](case_await_condition.md) — `await_condition` (poll an expression until truthy/timeout; closes the self-test loop with simulate_input), **verified (true→met, randf() poll→met, false→timeout)**

**Breakpoint debugging (needs the game running)**:
- ✅ [`case_breakpoint.md`](case_breakpoint.md) — 12 breakpoint-debugging tools, full loop (set→play→wait→stack→frame vars→step→evaluate→continue), **verified (all 12 tools, per case doc)**

**Editor-time diagnostics (LSP, no Play needed)**:
- ✅ [`case_diagnostics.md`](case_diagnostics.md) — `get_diagnostics` (syntax+type+warning, via the LSP independent channel), **verified (clean file→0; error file→2 errors + 2 UNUSED_VARIABLE warnings)**

**Asset family (no Play needed)**:
- ✅ [`case_image_assets.md`](case_image_assets.md) — image chain (list → get_image → slice → describe), uses `tests/assets/spritesheet_player.png`, **verified (60 frames 64×64)**
- ✅ [`case_audio_assets.md`](case_audio_assets.md) — audio chain (`describe_audio` + `get_audio_pcm`), uses `tests/assets/Hit.wav` (QOA), **verified (format=qoa, mix_rate=44100; waveform PNG returned)**

**Efficiency family (no Play needed)**:
- ✅ [`case_editor_efficiency.md`](case_editor_efficiency.md) — `refresh_filesystem`/`reload_scene`/`reload_resource`/`find_references`/`clean_temp`/`get_play_status` (`reload_plugin` is in the cross-version flow), **verified (all 6 tools: scan started, scene reloaded, resource reloaded, find_references count=0, temp cleaned, play status read)**

**Diagnostics** (`collector_status` / `list_tools`): no separate case — `list_tools` is used in the cross-version flow (verify tool count after reload_plugin) and implicitly during probes in each case; `collector_status` is for debugging when `get_runtime_errors` returns empty.

> Coverage: all 41 tools have a corresponding case or implicit coverage.

## Cross-version run

1. Open the dev project (this repo root) with the target Godot version.
2. (If plugin code changed) `stop_scene` → `reload_plugin` → `/mcp` reconnect — **AI-fully-automated** (reload_plugin requires the game stopped, pitfalls #20; if the game isn't running, just reload_plugin).
3. `play_scene` (needed for tools that touch mcp_runtime; pure editor-time tools like list_assets/get_image_png don't need it).
4. Follow `case_*.md`, calling MCP tools, checking expectations.

## Case template

```markdown
# case_<name>

**Prerequisites**: ...
**Steps**:
1. Call `<tool>` ...
**Expected**: ...
**Cross-version concerns**: which API/field would break if it changed (compare against the wire format in docs/tools.md)
```
