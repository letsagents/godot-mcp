# Godot MCP Bridge

[English](README.md) | [中文](README_CN.md)

> Give AI **runtime feedback from Godot** for an AI self-correction loop.

AI writes Godot code → runs the game → gets **errors / scene tree / node properties / screenshots** → fixes code based on that → runs again. Most Godot × AI tools only do **static analysis** (reading project files, scanning scene structure) — they can't see "whether the code actually works when it runs." This project fills that runtime layer.

Built on Godot's built-in debug protocol — **zero intrusion into the user's project** (just one EditorPlugin, no `project.godot` edits, no manual autoload). See the [compatibility matrix](docs/compatibility.md) for verified Godot ↔ plugin versions.

---

## AI self-correction loop

AI writes Godot code → runs the game → gets **runtime feedback** → fixes code → runs again. The core is an **observation loop**:

```
  get_runtime_errors      see runtime errors (file / line / backtrace)
         ↓
  get_scene_tree          locate nodes (runtime scene tree + object_id)
         ↓
  inspect_node            read runtime node properties (position / text / var values)
         ↓
  set_node_property       mutate properties at runtime + read back to verify (no file edit + rerun)
         ↓
  call_node_method        call node methods at runtime + get return values (trigger / query)
         ↓
  screenshot              see the game frame (diagnose rendering / UI / layout)
         ↓
       fix code → ▶ rerun → verify again
```

### Advanced: interactive breakpoint debugging

The loop above is "runtime observation" (watching state while the game runs). When that's not enough — e.g. you need the **value of a temporary variable when a given line executes** (a blind spot for `inspect_node` / `eval`) — **drill down** with breakpoints: set a breakpoint → play → hit & pause → read the **call stack + frame locals** → `continue` / step.

> ⚠️ A breakpoint on `_ready` (set→play→wait) can race the sync (`_ready` runs instantly); persistent code (`_process` / events / loops) is fine — for `_ready`, use `break_execution`. See `docs/pitfalls.md` #25.
>
> ⚠️ Not supported at the engine level (all Godot **4.7.x** — checked against 4.7.2, no debugger API changes; re-check on the next major version): **multi-thread stepping**, **modifying function locals** (member / global / autoload vars can already be changed via `set_node_property`). See `docs/pitfalls.md` #26/#27.

---

## Tools

| Tool | Dimension | Description |
|---|---|---|
| `get_runtime_errors` | **Errors** | GDScript exceptions / `push_error` / `SCRIPT ERROR`, structured file/line/backtrace |
| `get_scene_tree` | **Structure** | Runtime scene tree (incl. autoloads, runtime-added nodes), with object_id |
| `inspect_node` | **State** | Read a node's runtime property values by object_id |
| `set_node_property` | **State (write)** | Mutate a node property at runtime and read it back to verify (write dual of inspect_node) |
| `call_node_method` | **Action** | Call a node method at runtime and return the result (return value + error detection) |
| `screenshot` | **Visual** | Capture the game frame as JPEG, directly viewable by AI |
| `list_assets` | **Assets** | List project `res://` assets (editor-time, no Play) — entry to the asset tool family |
| `get_image_png` | **Assets (visual)** | Read a `res://` texture and return a PNG (AI-viewable, Vision; editor-time, no Play) |
| `slice_sprite_sheet` | **Assets (slicing)** | Spritesheet → SpriteFrames (atlas reads standard JSON names + exact frames / auto projection; editor-time, no Play, ASE-agnostic) |
| `describe_sprite` | **Assets (describe)** | Describe a SpriteFrames (anims/frames/fps/size, verify slice; editor-time, no Play) |
| `refresh_filesystem` | **Efficiency (scan)** | After AI edits/creates files on disk, make the editor scan to sync (discover+import+UID+cache refresh; editing `.import` params triggers re-import with new params = parameterized reimport; editor-time, no Play) |
| `reload_scene` | **Efficiency (scene)** | Reload an open `.tscn` (the one blind spot of scan; built-in REPLACE, no need to scan first; editor-time, no Play) |
| `reload_resource` | **Efficiency (resource)** | Force-reload a single `.tres` (CACHE_MODE_REPLACE; editor-time, no Play) |
| `reload_plugin` | **Efficiency (plugin)** | Reload the plugin code (self-service, no manual disable/enable; reloading itself drops MCP, needs reconnect; editor-time, no Play) |
| `find_references` | **Assets (reverse refs)** | Find which `.tscn`/`.tres` reference a resource (reverse table via get_dependencies; editor-time, no Play) |
| `describe_audio` | **Assets (audio meta)** | Audio metadata (WAV: format/sample-rate/channels/loop; Ogg/MP3: length/mono; editor-time, no Play) |
| `get_audio_pcm` | **Assets (audio waveform)** | Audio PCM → downsampled waveform PNG (mix_audio decodes WAV/Ogg/MP3/QOA; Vision-viewable; editor-time, no Play) |
| `eval` | **Runtime (eval)** | Evaluate a GDScript single expression in the game (Expression class; a more flexible probe than set/call; needs Play) |
| `simulate_input` | **Runtime (act)** | Inject a synthetic InputEvent (key/mouse/action) so the AI can operate the game — closes the self-test loop (observe + act, not just observe); needs Play |
| `await_condition` | **Runtime (wait)** | Poll a GDScript expression until truthy or timeout — wait for a game state change after simulate_input/play_scene; server-side orchestration over eval |
| `set_breakpoint` / `remove_breakpoint` / `clear_breakpoints` | **Debug (breakpoints)** | Set/remove/clear breakpoints (`res://` paths; persist across re-Play, `started` signal auto-syncs to new processes; needs Play) |
| `wait_for_breakpoint` | **Debug (wait)** | Block until a breakpoint hits, returns debug_enter info (returns immediately if already paused) |
| `get_stack_dump` | **Debug (call stack)** | The call stack when paused (frame 0 = current function) |
| `get_stack_frame_vars` | **Debug (frame vars)** | Frame locals/members/globals (**locals are a blind spot for inspect/eval**; needs Play) |
| `continue_execution` | **Debug (continue)** | Resume execution (waits for debug_exit) |
| `step_into` / `step_over` / `step_out` | **Debug (step)** | Single-step execution (waits for the next debug_enter; the intervening debug_exit is auto-ignored) |
| `evaluate_debug` | **Debug (frame eval)** | Evaluate in the paused frame's scope (more scope than eval) |
| `break_execution` | **Debug (manual pause)** | Manually pause a running game (use it for `_ready`; no preset breakpoint needed) |
| `get_console_output` | **Runtime (print logs)** | Capture the game's print output (print/print_rich/printerr; timing debugging; a separate stream from get_runtime_errors; needs Play) |
| `get_diagnostics` | **Editor-time diagnostics** | GDScript static diagnostics (syntax+type errors+warnings; via Godot LSP independent channel, not via bridge; editor-time, needs the editor open) |
| `clean_temp` | **Efficiency (cleanup)** | On-demand cleanup of `user://mcp_*` temp files (screenshot/img/audio; auto-rolling floor of 20; editor-time, no Play) |
| `play_scene` | **Efficiency (start game)** | AI-controlled Play (starts a game subprocess, new code takes effect with no build; scene: main/current/custom; editor-time, no Play) |
| `stop_scene` | **Efficiency (stop game)** | AI-controlled Stop (kills the game subprocess; must stop before reload_plugin; editor-time, no Play) |
| `get_play_status` | **Efficiency (game status)** | Check whether the game is running + which scene (editor-time, no Play) |
| `ping_game` | Link | Liveness probe |
| `collector_status` | Diagnostics | For debugging |
| `list_tools` | Diagnostics | For debugging |

---

## Quick Start

### 1. Install & enable the Godot plugin

**Recommended — Godot AssetLib**: Godot editor → **AssetLib** tab → search "Godot MCP Bridge" → **Install**, then **Project Settings → Plugins** → enable. [Store page](https://store.godotengine.org/asset/letsagents/godot-mcp-bridge/) — ratings & reviews welcome.

**Manual — zip extract**: download `godot-mcp-<version>.zip` from [Releases](releases), extract it into your Godot project root (the zip's top level is `addons/godot-mcp/`, landing directly in the project's `addons/`), then enable it.

> The autoload is **registered automatically** by the plugin — no need to edit `project.godot` by hand.

### 2. Install the MCP server

> Requires **Node.js ≥ 20** (`@modelcontextprotocol/server` v2 needs it). If install fails, check `node -v` first.

```bash
npm install -g @letsagents/godot-mcp
```

> Development (from source): `cd mcp-server && npm install && npm run build && npm link`.

### 3. Configure your MCP client

Standard MCP server over stdio, supporting Claude Code / Codex / DeepSeek Harness. For the per-client config (Claude `.mcp.json` / Codex `config.toml` / DeepSeek Harness `cordis.yml`) and `GODOT_MCP_BRIDGE_PORT` port notes, see [`mcp-server/README.md`](mcp-server/README.md).

### 4. Run

Start the game in your Godot project (editor **▶ Play**, or let the AI call `play_scene`) → invoke tools from your MCP client (e.g. `ping_game` / `get_scene_tree`).

---

## Testing

**Quick tests (unit tests, scripted, no LLM)** — covers pure logic (wire parsing + variant codec):

```bash
# One-shot: build server + syntax-check all .gd + headless unit tests (62 assertions)
GODOT=/path/to/godot ./check.sh    # Linux/macOS
check.bat                          # Windows (set the GODOT env var to your Godot binary)
# Or run unit tests alone:
godot --headless --path . --script res://tests/gdscript/run_all.gd
```

**Full tests (e2e, LLM-driven)** — unit tests can't cover the full chain (editor ↔ game ↔ MCP interaction). This part is driven by an **LLM (e.g. Claude) following `tests/e2e/case_*.md`**: the AI reads the case doc, uses the MCP tools (incl. `play_scene`/`stop_scene` for fully-automated start/stop), step by step, checking against expectations. **This is not something a script can run — it needs an AI to understand + judge.**

See [`tests/README.md`](tests/README.md).

---

## Deep dive

| Doc | Contents |
|---|---|
| [`docs/architecture.md`](docs/architecture.md) | The link, the components, the **three capture modes** (this project's core methodology) |
| [`docs/tools.md`](docs/tools.md) | Tool usage (41 tools) + wire format + source line numbers |
| [`docs/adding-a-tool.md`](docs/adding-a-tool.md) | Cookbook for adding a tool (three-mode decision + change checklist + code skeleton) |
| [`docs/pitfalls.md`](docs/pitfalls.md) | 25 pitfalls in detail (skim before changing code) |
| [`AGENTS.md`](AGENTS.md) | Cross-tool project instructions (shared by Codex/Cursor/Copilot/Gemini; red lines + quick ref) |
| [`CLAUDE.md`](CLAUDE.md) | Claude Code entry (imports AGENTS.md + Claude Code specifics) |

---

## Status & Roadmap

**Done** (41 tools, end-to-end verified):
- **Runtime feedback**: `get_runtime_errors` / `get_scene_tree` / `inspect_node` / `set_node_property` (write+readback) / `call_node_method` / `screenshot` / `eval` (single expression) / `get_console_output` (print logs) / `simulate_input` (inject InputEvent, AI operates the game) / `await_condition` (poll until state) / `ping_game`
- **Breakpoint debugging (needs Play, interactive)**: `set_breakpoint`/`remove_breakpoint`/`clear_breakpoints` / `wait_for_breakpoint` / `get_stack_dump` / `get_stack_frame_vars` (**locals**, the blind spot of inspect/eval) / `continue_execution` / `step_into`/`step_over`/`step_out` / `evaluate_debug` (frame scope) / `break_execution` — real AI breakpoint debugging, covering "what value a temporary variable has when a line runs"
- **Editor-time diagnostics (LSP independent channel, not via bridge)**: `get_diagnostics` (syntax+type+warning, server connects to LSP directly, needs the editor open)
- **Asset family (editor-time, no Play)**: `list_assets` / `get_image_png` (Vision) / `slice_sprite_sheet` (auto/grid/atlas) / `describe_sprite` (+loop_mode) / `describe_audio` / `get_audio_pcm` (waveform PNG) / `find_references` (reverse refs)
- **Efficiency/control (editor-time, no Play)**: `refresh_filesystem` / `reload_scene` / `reload_resource` / `reload_plugin` / `clean_temp` (+rolling) / `play_scene` / `stop_scene` / `get_play_status` (AI fully controls game start/stop)
- **Diagnostics**: `collector_status` / `list_tools`
- **Testing**: GDScript unit tests (79 assertions) + e2e cases (incl. breakpoint debugging) + `check.sh`/`check.bat` (local one-shot CI)

**Roadmap**:
- Package release (npm + Godot Asset Library)
- More feedback (video / performance profiling) — optional

---

## Background

This project grew out of a research effort whose core hypothesis was "giving AI runtime feedback enables AI self-correction." The research verified feasibility and produced the capture modes + wire format + pitfall list (see `docs/pitfalls.md`).

---

## Trademark

Godot MCP Bridge is not affiliated with or endorsed by the Godot Foundation. The GODOT® name is used under the Godot Foundation's permissive trademark license for products made for GODOT ENGINE. See the [trademark policy](https://godot.foundation/policies-and-procedures/trademark-policy).
