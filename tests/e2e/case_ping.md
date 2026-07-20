# case_ping:链路探活(Claude ↔ server ↔ bridge ↔ game)

验证 MCP 全链路连通 + game 在跑。最简单的 case,也是跑其他 case 前的前置检查。

**覆盖工具**:`ping_game`(模式 ② mcp: capture)

---

## 前置

1. **环境**:Godot editor 开 + godot-mcp 插件启用(Project Settings → Plugins)。
2. **game**:调 `play_scene(mode="main")` 启 game(game 必须在跑 —— ping 走 debug 协议)。**AI 全自动控制启停,无需手动 Play**(play_scene/stop_scene/get_play_status)。
3. **MCP**:Claude Code 已 `/mcp` 连上 godot-mcp。

---

## 步骤 + 预期

### ping_game

**调用**:`ping_game(message="hello")`

**预期**:
```
pong from game (session 0): pong: hello
```
- 返回 `pong` + 你发的 message(说明 game 收到 + 回了)。
- `session 0` 是 game 的 debug session id(Play 后分配)。

**失败症状**:`bridge call 'ping_game' timed out` → game 没跑或 debugger 没连上。调 `play_scene` 启 game(game 子进程需 ~1s 连 debugger,稍等再 ping)。

---

## 链路(模式 ②)

```
Claude → server.ts → bridge (TCP:6510) → mcp_debugger.send_to_game("ping", [id, msg])
   → game mcp_runtime._capture → EngineDebugger.send_message("mcp:pong", [id, msg])
   → editor _capture → bridge.on_game_message("pong", ...) → server → Claude
```

## 跨版本关注点

- `EngineDebugger.send_message` / debug 协议的 `mcp:` capture 命名空间。
- `ScriptEditorDebuggerSession.send_message` 传 `[call_id, message]`;game 侧 `mcp_runtime._capture` 回 `mcp:pong`。
- 任一环 API 变化 → ping 超时。

## 已知行为

- ping_game 是模式 ②(要 game 进程执行),所以**必须 game 在跑**(用 `play_scene` 启);不像模式 ③ 工具(list_assets 等)editor 期就能跑。
