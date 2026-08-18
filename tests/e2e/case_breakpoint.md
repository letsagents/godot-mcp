# e2e: 断点调试工具族

验证 12 个断点调试工具的完整闭环。脚本/单测覆盖不到协议层,必须真跑 MCP 链路。**已全部实测通过。**

## 前置

- 改 plugin `.gd` → `reload_plugin`(会断 MCP)+ `/mcp reconnect`。
- 改 server.ts → `cd mcp-server && npm run build` + `/mcp reconnect`。
- editor 开着、bridge listen 6511、`list_tools` 含 12 个新工具。

## 测试脚本(临时,**必须 `_process` 版**)

⚠️ 不要用 `_ready`(一次性、瞬间执行完,同步来不及 —— 见"已知限制")。

`res://test_bp.gd`:
```gdscript
extends Node
var _count := 0
func _ready() -> void:
	print("ready")
func _process(_delta: float) -> void:
	_count += 1     # 断点打这行(持续执行,同步后来得及命中)
```
`res://test_bp.tscn`(Root: Node,挂 test_bp.gd),用 `play_scene` mode="custom" scene_path="res://test_bp.tscn"。

## 同步机制(实测确认)

`set_breakpoint` 后 `play_scene`,断点靠 **ScriptEditorDebugger 的 `started` 信号**同步给新 game 进程(game 连接、`set_pid` 之后 emit,`script_editor_debugger.cpp:436`)。⚠️ **`_setup_session` 在 4.7.1 只在 editor 启动 / 插件注册时触发一次,Play 时不再触发**(create_session 只在新建 debugger tab / add_debugger_plugin 时调,`editor_debugger_plugin.cpp:151/935`)—— 所以断点重放不能挂 `_setup_session`。bridge `_process` 的边沿检测(session inactive→active)是 `started` 不触发时的备份。

## 步骤(已全部实测命中)

1. `set_breakpoint(file="res://test_bp.gd", line=<_process 那行>)` → 记录(`applied_now=false`,未 Play)。
2. `play_scene(mode="custom", scene_path="res://test_bp.tscn")` → `started` 同步断点 → `_process` 命中。
3. `wait_for_breakpoint` → `{paused:true, can_continue:true, has_frames:true, thread_id:1}`。
4. `get_stack_dump` → `#0 _process() at res://test_bp.gd:<line>`。
5. `get_stack_frame_vars(frame=0)` → **locals**(`_delta`)/ **members**(`_count`, `self`)/ **globals**(`McpRuntime`)。locals 正是 inspect_node/eval 够不到的盲区。
6. `step_over` → 新 debug_enter(`_count` +1)。
7. `evaluate_debug(expression="_count * 2")` → 帧作用域求值。
8. `continue_execution` → `{resumed:true}`(注:`_process` 每帧命中,continue 后下帧又暂停;要真正自由跑先 `clear_breakpoints`)。
9. `stop_scene` 结束。

## 已知限制

- **`_ready`(瞬间执行完)不适合 set→play→wait**:`started` 同步的断点消息到达 game 时,`_ready` 可能已经跑完(Godot 源码注释自嘲 *"Will arrive too late, how does the regular run work?"*,L436)。调试 `_ready` 用 `break_execution`(运行中主动暂停)或 play 后运行中 `set_breakpoint`(session active,立即发送)。持续执行代码(`_process`/事件/循环)set→play→wait 正常。
- 多线程:MVP 只主线程(`_on_debug_data` 拿不到 thread_id)。
- **多线程步进:Godot 4.7.x 不支持**(引擎层 — thread_id 信号丢弃 + `send_message` 固定主线程 + `_put_msg`/`debug_step` private 未 bind)。⚠️ 4.7.2 已核对(changelog 无 debugger API 变化);下个大版本要重查,见 `docs/pitfalls.md` #26。
- **修改函数局部变量:Godot 4.7.x 不支持**(协议无 set 消息 + `ScriptLanguage` 无 set 虚函数 + editor 面板伪对象 id=0 假象)。**member / global / autoload 变量能改**(用 `set_node_property`,真实 ObjectID)。⚠️ 4.7.2 已核对(changelog 无协议 API 变化);下个大版本要重查,见 `docs/pitfalls.md` #27。
- `stack_frame_var.value` >1MiB 静默截断为 nil(标 `truncated`)。

## 边界验证

- 命中后 `stop_scene` → `_cleanup_dead_debug_state` 清 `_debug_paused`;重新 play + wait 不受陈旧状态干扰。
- 未暂停读栈 → error「game is not paused」(`_require_paused`)。
- 并发 wait → error「a debug_enter wait is already in flight」。
