# case_simulate_input:模拟输入注入

验证 `simulate_input` —— 往运行中的 game 注入 InputEvent(按键/鼠标/action),让 AI 能**操作** game(不只观测)。闭合"自测"闭环:AI 按键 → game `_input` 触发 → AI 验证。模式 ②(game 侧 `Input.parse_input_event`)。

**覆盖工具**(模式 ② mcp:capture):
- `simulate_input`(配合 `get_console_output` / `eval` 验证)

---

## 前置

1. 改 plugin `.gd` → `stop_scene` → `reload_plugin` → `/mcp reconnect`(改了 mcp_runtime.gd/bridge;红线 6/20)。
2. `play_scene` 启 game。
3. godot-mcp 插件启用 + Claude Code `/mcp` 连上。

## 测试脚本(临时,必须 `_input` 版)

`main.tscn` 是无脚本的 Label,收不到输入。临时造 demo:

`res://test_input.gd`:
```gdscript
extends Node

var last_event := "(none)"

func _input(event: InputEvent) -> void:
	if event is InputEventKey and event.pressed and not event.echo:
		last_event = "key:%d" % event.keycode
		print("got %s" % last_event)
	elif event is InputEventMouseButton and event.pressed:
		last_event = "mouse:%d@%s" % [event.button_index, event.position]
		print("got %s" % last_event)

# 步骤3的验证 helper(Input 类静态方法不在 Expression 白名单,走 call_node_method)
func is_accept_pressed() -> bool:
	return Input.is_action_pressed("ui_accept")
```
`res://test_input.tscn`(Root: Node,挂 test_input.gd),用 `play_scene(mode="custom", scene_path="res://test_input.tscn")`。

> ⚠️ 用 `_input`(持续接收),不要 `_ready`(瞬间跑完)。仿 `case_breakpoint.md` 的临时 demo 模式(用完删)。

## 步骤 + 预期

### 1. key 注入(触发 _input)
**调用**:`get_scene_tree()` 拿 Root id(记为 `<id>`)。
**调用**:`simulate_input(event={type:"key", keycode:32})` (32 = KEY_SPACE)。
**预期**:`{injected:"key"}`。`get_console_output(clear=false)` 含 `got key:32`。`eval(code="last_event", object_id=<id>)` == `"key:32"`。

### 2. mouse_button 注入
**调用**:`simulate_input(event={type:"mouse_button", button_index:1, position:"Vector2(100, 200)"})`。
**预期**:`{injected:"mouse_button"}`。console 含 `got mouse:1@(100, 200)`。`eval` `last_event` 含 mouse。

### 3. action 切状态(不触发 _input)
**调用**:`simulate_input(event={type:"action", action:"ui_accept", pressed:true})`。
**预期**:`{injected:"action"}`。⚠️ **不触发 _input**(console 无新 `got`,因为 `Input.action_press` 不产生事件)。验证状态:**不能**用 `eval(code="Input.is_action_pressed(...)")` —— `Input` 是类静态方法不在 Expression 白名单(报 `self can't be used...`,同 case_await_condition 的 `Time.get_ticks_msec()` 教训);给 demo 脚本加 helper(如 `func is_accept_pressed() -> bool: return Input.is_action_pressed("ui_accept")`),用 `call_node_method` 调它 == `true`。
**再调用**:`simulate_input(event={type:"action", action:"ui_accept", pressed:false})` → helper == `false`。

### 4. tap(完整按下抬起)= 两次调用
**调用**:`simulate_input(event={type:"key", keycode:65, pressed:true})` (KEY_A) → `eval` `last_event`=="key:65"
**调用**:`simulate_input(event={type:"key", keycode:65, pressed:false})` → release(_input 收到 pressed=false)
> tap 的典型用法:press → `await_condition` 等效果 → release。见 `case_await_condition.md` 步骤 4。

### 5. 错误路径
**调用**:`simulate_input(event={type:"key"})` (缺 keycode)。
**预期**:error "key event requires keycode or physical_keycode"。
**调用**:`simulate_input(event={type:"unknown"})`。
**预期**:在 **server.ts 的 zod 枚举校验层**就被拒(Input validation error: expected one of "key"|"mouse_button"|"action"),到不了 game 侧的 "unknown input type" 分支(game 侧兜底仍在,防非 MCP 客户端直调 bridge)。

## 跨版本关注点

- `Input.parse_input_event`(`core/input/input.cpp`)—— 注入入口。版本升级若改名(讨论中的 `Input.feed`)需改。
- `InputEventKey` 字段(`keycode`/`physical_keycode`/`pressed`/`shift_pressed` 等)—— 4.x 稳定;`physical_keycode` 是 4.x 新增。
- `Input.action_press`/`action_release` —— 直接切状态,不走事件。

## 已知行为

- **action 类型不触发 _input**:`Input.action_press` 只改 `is_action_pressed`,不产生 InputEvent。要触发 `_input` handler 用 `key` 类型。
- **单事件语义**:每次 `simulate_input` 发一个事件。tap(按下抬起)= 两次调用(press + release),中间可 `await_condition` 等效果。
- **pressed 默认 true**:要 release 须显式传 `pressed:false`。
