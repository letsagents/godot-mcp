# case_scene_tree:场景树 + 检视 + 写属性 + 调方法 + 无效 id 引导

验证运行时结构/状态反馈的完整链路:`get_scene_tree` → `inspect_node` → `set_node_property`(写+回读) → `call_node_method`(返回值) → 无效 id 引导。运行时反馈工具族的核心 case。

**覆盖工具**(模式 ① debug_data / ② mcp:capture):
- `get_scene_tree` / `inspect_node` / `set_node_property` / `call_node_method`

---

## 前置

1. 调 `play_scene(mode="main")` 启 game(**AI 全自动控制启停,无需手动 Play**)。
2. godot-mcp 插件启用 + Claude Code `/mcp` 连上。

---

## 步骤 + 预期

### 1. get_scene_tree — 拿结构 + object id

**调用**:`get_scene_tree()`

**预期**(main.tscn):
```
Live scene tree:
root (Window) [id=<root_id>]
  McpRuntime (res://addons/godot-mcp/mcp_runtime.gd) [id=<mcp_id>]
  Root (Label) [id=<root_label_id>] <res://main.tscn>
```
- `id` 是运行时 ObjectID(用于后续 inspect/set/call)。**每次 Play 可能不同**,所以 case 里用占位符。
- `McpRuntime` 是插件自注册的 autoload(见 `plugin.gd::_register_autoload`)。

### 2. inspect_node — 看属性

**调用**:`inspect_node(object_id=<root_label_id>)`(用上一步 Root Label 的 id)

**预期**:`Label (id=<id>):` + 一堆属性,关键:
- `name = &"Root"`(StringName 显示成 `&"..."`)
- `text = Godot MCP POC ...`
- `position = Vector2(180, 240)`(compound 显示成 var_to_str)
- `visible = true`

**跨版本关注点**:`SceneDebuggerObject::serialize` wire:`[id, class_name, props[]]`,prop `[name, type, hint, hint_string, usage, value]`。分组标题(CATEGORY/GROUP/SUBGROUP)被过滤(pitfalls #7);value Variant 经 `_variant_to_jsonable`(pitfalls #5)。

### 3. set_node_property — 写 compound + 回读验证

**调用**:`set_node_property(object_id=<root_label_id>, property="position", value="Vector2(200, 250)")`

**预期**:
```
position on object <id> -> Vector2(200, 250)
applied=true
```
- `value` 用 var_to_str 形式(`inspect_node` 显示的样子);bridge 侧 `_jsonable_to_variant` 解析回 Vector2。
- `applied=true` = 写入 + 回读一致。set 是 fire-and-forget 无响应,bridge 连发 `scene:inspect_objects` 回读目标属性对比(pitfalls)。

**验证复合类型**:改 `position`(Vector2)/ `modulate`(Color)/ `scale`(Vector2)都行 —— 正好验证 variant 编解码往返(有 `test_variant_codec.gd` 守门)。

### 4. call_node_method — 调方法 + 返回值

**调用**:`call_node_method(object_id=<root_label_id>, method="get_class", args=[])`

**预期**:`get_class([]) -> Label`

- 返回值能拿到(set_node_property 的"执行"对偶)。
- 方法不存在 → 明确 error(`Label has no method 'xxx'`);对象已释放 → 引导重拿 id。

### 5. 无效 id 引导

**调用**:`inspect_node(object_id=99999999)`(不存在的 id)

**预期**:
```
no live object for id 99999999 — invalid or freed; call get_scene_tree for a fresh id
```
- game 回 `remote_selection_invalidated`(不是 `scene:inspect_objects`),bridge 的 `on_invalid_selection` 立即失败 + 引导重拿 id,**不用等 10s 超时**。
- ⚠️ 这个调用**会触发一个 C++ error**(`instance_from_id` 的 `slot >= slot_max`),被 `get_runtime_errors` 捕获(见 case_runtime_errors)。

---

## 跨版本关注点

- `scene:scene_tree` / `scene:inspect_objects` / `scene:set_object_property` 的 wire 格式(见 `mcp_wire.gd` 注释 + `docs/tools.md`)。
- `set_object_property` 是 fire-and-forget 无响应 → bridge 连发 inspect 回读验证。
- `_variant_to_jsonable` / `_jsonable_to_variant` 的 compound 往返(`test_variant_codec.gd` + `test_wire_parse.gd` 守门)。

## 已知行为

- object id 每次 Play 不同(运行时分配)—— 别硬编码,每轮 `get_scene_tree` 重拿。
- `inspect_node` 不返回分组标题(过滤了 CATEGORY/GROUP/SUBGROUP,否则会混进 "Label = null" 误导)。
