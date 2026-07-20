# 加新工具 Cookbook

加一个运行时反馈工具的完整步骤。先读 `docs/architecture.md` 的两大捕获模式。

## Step 1:判断捕获模式

```
新工具的数据 = game 主动发的现成 debug 消息?
  (查 parse_message_handlers,script_editor_debugger.cpp:1003-1036)
  是(error / scene:*) → 模式 ①
  否(要在 game 执行/采集) → 模式 ②
```

---

## 模式 ① 工具(三处改动)

以"收 game 发来的 `xxx:yyy` 消息"为例(如新的 `scene:*` 消息)。

### 1. `mcp_debugger.gd` — `_on_debug_data` 加分支 + 解析

```gdscript
func _on_debug_data(msg: String, data: Array) -> void:
    match msg:
        # ...existing cases...
        "xxx:yyy":
            if bridge != null:
                bridge.on_xxx_yyy(_parse_xxx(data))

func _parse_xxx(data: Array) -> Dictionary:
    # 按 wire 格式解析,参照 parse_scene_tree / parse_inspect_objects
    ...
```

### 2. `mcp_bridge.gd` — 分发 + 响应处理

`_handle_call` 加 case + 请求方法(game 响应不带 call_id,按 tool 名匹配 pending):

```gdscript
match tool:
    # ...
    "get_xxx":
        _handle_get_xxx(call_id)

func _handle_get_xxx(call_id: int) -> void:
    if debugger == null or not debugger.has_active_session():
        _send_json({"type": "result", "id": call_id, "error": "no active game session..."})
        return
    _pending[call_id] = {"time": Time.get_ticks_msec(), "tool": "get_xxx"}
    debugger.request_xxx()  # session.send_message("xxx:request", ...)

func on_xxx_yyy(parsed: Dictionary) -> void:
    var match_id := -1
    for id in _pending:
        if String(_pending[id].get("tool", "")) == "get_xxx":
            match_id = int(id); break
    if match_id >= 0:
        _pending.erase(match_id)
        _send_json({"type": "result", "id": match_id, "result": {"data": parsed}})
```

### 3. `server.ts` — 暴露 MCP 工具

```ts
server.tool("get_xxx", "描述...", { /* zod 参数 */ }, async (args) => {
    const result = await bridge.call("get_xxx", args);
    return { content: [{ type: "text" as const, text: format(result) }] };
});
```

---

## 模式 ② 工具(四处改动)

以"在 game 里执行操作 Z"为例(如截图)。

### 1. `mcp_runtime.gd` — game 侧 `_capture` 加处理(多出来的那一处)

```gdscript
func _capture(message: String, data: Array) -> bool:
    match message:
        # ...
        "do_z":
            if data.size() >= 1:
                _do_z(int(data[0]))  # call_id
                return true

func _do_z(call_id: int) -> void:
    var result := ...  # 在 game 里执行 Z
    EngineDebugger.send_message("mcp:do_z_result", [call_id, result])
```

### 2. `mcp_debugger.gd` — 不用改

`send_to_game` 和 `_capture` 已经通用,模式 ② 工具不用动 editor 侧 capture 逻辑。

### 3. `mcp_bridge.gd` — 分发 + `on_game_message`

call_id 嵌入 payload,game 回时带回(和 scene 系列不同,mcp: 工具靠 call_id 匹配):

```gdscript
match tool:
    # ...
    "do_z":
        if debugger == null or not debugger.has_active_session():
            _send_json({"type": "result", "id": call_id, "error": "no active game session..."})
            return
        _pending[call_id] = {"time": Time.get_ticks_msec(), "tool": "do_z"}
        debugger.send_to_game("do_z", [call_id])

# on_game_message 加 case:
"do_z_result":
    if data.size() >= 2:
        var call_id := int(data[0])
        if _pending.has(call_id):
            _pending.erase(call_id)
            _send_json({"type": "result", "id": call_id, "result": {"data": data[1]}})
            return
```

### 4. `server.ts` — 暴露(同模式 ① Step 3)

---

## 模式 ③ 工具(editor 期 API,不经 game)

以"在 editor 里查询/操作项目资源"为例(如 `list_assets` / `get_image_png` / `slice_sprite_sheet` / `describe_sprite`)。

### 1. editor 侧组件(`mcp_assets.gd` 等)— 核心逻辑

```gdscript
@tool
extends Node

func my_query(args: Dictionary) -> Dictionary:
	# 直接调 editor API(EditorInterface / ResourceLoader / Image / SpriteFrames)
	# ⚠️ @tool 防坑:typed cast(避 #11)、避 Dictionary values/keys/索引(避 #13)、
	#    读"刚被别的工具写的资源"用 ResourceLoader.load CACHE_MODE_IGNORE(避 #14)
	...
	return {"result": ...}
```

### 2. `plugin.gd` — 装配(仿 `_collector` / `_assets`)

`_enter_tree`:`_assets = McpAssets.new()` → `add_child` → `_bridge.assets = _assets`。
`_exit_tree`:`_bridge.assets = null` → `queue_free`。

### 3. `mcp_bridge.gd` — 分发(editor 本地,不经 session)

```gdscript
"my_tool":
	if assets == null:
		_send_json({"type": "result", "id": call_id, "error": "assets module not available"})
	else:
		_send_json({"type": "result", "id": call_id, "result": assets.my_query(args)})
```

### 4. `server.ts` — 暴露(同模式 ① Step 3,用 `registerTool`)

**关键**:不经 debug 协议、不碰 autoload、**不用 re-Play、不用 Play**。

---

## Step N:三处对齐 + 验证

- **`list_tools`** 数组加新工具名(`mcp_bridge.gd::_handle_call` 的 `list_tools` case)。
  - **例外:内部辅助 case**(供 server.ts 内部调,不暴露给 AI)只加 `_handle_call` case,**不** `registerTool` / **不**进 `list_tools`。如 `get_project_root`(X3:server.ts 拿项目根,见 `tools.md`)。
- **超时**:响应类工具靠 `_check_timeouts`(默认 10s)兜底;慢操作(截图)调大 `_CALL_TIMEOUT_MS`。
- **验证**:GDScript `--check-only` → TS `npm run build` → 重载插件 → ▶ Play(模式 ② 改了 mcp_runtime **必须 re-Play**)→ `/mcp` reconnect → 调工具。

## 常见 wire 格式

详见 `docs/tools.md`。解析时对照源码行号(`debugger_marshalls.cpp` / `scene_debugger_object.cpp`),别凭记忆。

---

## 模式①特例:断点调试类工具

断点调试(set_breakpoint / wait / get_stack / step / evaluate_debug / break 等)走模式①(`debug_data` 信号),但比普通模式①工具复杂 —— 有 3 个特殊点。要加这类工具,除上面的三处改动外,还要注意:

1. **stock 无前缀消息**(不是 `mcp:` / `scene:`):断点命令的 key 是裸 `"breakpoint"` / `"get_stack_dump"` / `"step"` / `"continue"` 等,**不加前缀**。所以用 `mcp_debugger.send_debug_command(key, data)`(直接 `session.send_message(key, data)`),**不能**用 `send_to_game`(它拼 `mcp:`)或 `request_scene_tree`(拼 `scene:`)。
2. **回复不带 call_id + 多消息流**:`debug_enter` / `stack_dump` / `stack_frame_vars` / `stack_frame_var` 回复都**没有 call_id**,不能像 `mcp:` 工具那样嵌入匹配。正解:pending 带 **`wait_for` 字段**(事件类型 `debug_enter`/`debug_exit`/`stack_dump`/`stack_frame_vars`/`evaluation_return`),`on_X` 回调按 `wait_for` 找 pending(**每类至多一个**,冲突就拒绝);帧变量是 `stack_frame_vars`(头,给总数)+ N×`stack_frame_var`(逐个)的多消息流,pending entry 带 `expected` + `vars[]` 累积,收齐或超时(返部分)resolve。
3. **per-Play 同步(关键坑,pitfalls #23/#24)**:断点要发给新 game 进程,但 `_setup_session` 在 4.7.1 **Play 时不触发**(只 editor 启动 / 插件注册)。正解:连 `ScriptEditorDebugger` 的 **`started` 信号**(`_connect_error_sniffer` 里 `sed.connect("started", _on_debugger_started)`),game 连接时同步断点;bridge `_process` 边沿检测 `has_active_session()` 作备份。

**状态机**(step vs continue 各等什么消息,源码 `remote_debugger.cpp:444-650`):`continue` 等 `debug_exit`;`step/next/out` 等**下一个 `debug_enter`**(中间那条 `debug_exit` 靠 `wait_for` 分桶忽略,这是分桶设计的核心价值)。详见 `docs/tools.md` 断点调试族 + `docs/pitfalls.md` #23/#24/#25。
