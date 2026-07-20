# 工具

## 工具一览

| 工具 | 反馈维度 | 捕获模式 | 参数 |
|---|---|---|---|
| `get_runtime_errors` | 错误(file/line/backtrace) | ① debug_data | `include_warnings?=false`, `clear?=true` |
| `get_scene_tree` | 结构(节点树 + object_id) | ① debug_data | — |
| `inspect_node` | 状态(运行时属性值) | ① debug_data | `object_id`(来自 get_scene_tree) |
| `set_node_property` | 状态(运行时写属性) | ① debug_data | `object_id`, `property`, `value` |
| `call_node_method` | 状态(运行时调方法) | ② mcp: capture | `object_id`, `method`, `args?=[]` |
| `screenshot` | 视觉(画面 JPEG) | ② mcp: capture | — |
| `ping_game` | 链路探活 | ② mcp: capture | `message?="hello"` |
| `collector_status` | 诊断(error collector 状态) | — | — |
| `list_assets` | 资产(项目资源枚举) | ③ editor 期 | `type_filter?`, `path_filter?` |
| `get_image_png` | 资产(纹理→PNG,Vision) | ③ editor 期 | `path`, `max_size?=1024` |
| `slice_sprite_sheet` | 资产(精灵表→SpriteFrames) | ③ editor 期 | `path`, `mode?=auto`, `cols?`, `rows?` |
| `describe_sprite` | 资产(SpriteFrames 元数据) | ③ editor 期 | `path` |
| `refresh_filesystem` | 效能(磁盘→编辑器同步) | ③ editor 期 | `mode?=full` |
| `reload_scene` | 效能(重载已打开场景) | ③ editor 期 | `path` |
| `reload_resource` | 效能(重载单个 .tres) | ③ editor 期 | `path` |
| `reload_plugin` | 效能(重载插件代码) | ③ editor 期 | `name?="godot-mcp"` |
| `find_references` | 资产(反向引用图) | ③ editor 期 | `target` |
| `describe_audio` | 资产(音频元数据) | ③ editor 期 | `path` |
| `get_audio_pcm` | 资产(音频波形 PNG) | ③ editor 期 | `path`, `width?=800` |
| `eval` | 运行时(表达式求值) | ② mcp: capture | `code`, `object_id?` |
| `simulate_input` | 运行时(注入输入,AI 操作 game) | ② mcp: capture | `event`(type/keycode/...) |
| `await_condition` | 运行时(轮询条件直到真) | server.ts 编排(复用 eval) | `code`, `object_id?`, `timeout_ms?=5000`, `poll_interval_ms?=100` |
| `get_console_output` | 运行时(print 日志) | ① debug_data | `types?`, `clear?=true` |
| `set_breakpoint` / `remove_breakpoint` / `clear_breakpoints` | 调试(断点管理) | ① debug_data | `file`(res://), `line` |
| `wait_for_breakpoint` | 调试(等命中) | ① debug_data | — |
| `get_stack_dump` | 调试(调用栈) | ① debug_data | — |
| `get_stack_frame_vars` | 调试(帧变量) | ① debug_data | `frame?=0` |
| `continue_execution` | 调试(继续) | ① debug_data | — |
| `step_into` / `step_over` / `step_out` | 调试(单步) | ① debug_data | — |
| `evaluate_debug` | 调试(帧求值) | ① debug_data | `expression`, `frame?=0` |
| `break_execution` | 调试(主动暂停) | ① debug_data | — |
| `get_diagnostics` | 编辑期(静态诊断) | ④ LSP 独立通道 | `path` |
| `clean_temp` | 效能(清临时文件) | ③ editor 期 | — |
| `play_scene` | 效能(启动 game) | ③ editor 期 | `mode?="main"`, `scene_path?` |
| `stop_scene` | 效能(停止 game) | ③ editor 期 | — |
| `get_play_status` | 效能(game 状态) | ③ editor 期 | — |
| `list_tools` | 诊断(bridge 工具列表) | — | — |

---

## get_runtime_errors

拉取 game 运行时错误(GDScript 异常、`push_error`、`SCRIPT ERROR`),结构化:file/line/function/backtrace/time。

- **默认** `include_warnings=false`(只 error)、`clear=true`(拉取即清空,下次只看新增)。
- **用法**:先 Play 触发错误,再调本工具。

**wire**(`OutputError::serialize`,见 `error_collector.gd::push_error_data`,源码 `debugger_marshalls.cpp:101-122`):
```
data[0..3] = hr, min, sec, msec
data[4]    = source_file (res://)
data[5]    = source_func
data[6]    = source_line
data[7]    = error       (条件串,如 "Invalid access to property...")
data[8]    = error_descr (push_error 文本;原生错误常为空 → 此时用 [7])
data[9]    = warning     (bool)
data[10]   = 帧数 × 3    (元素总数,帧数 = data[10]/3)
data[11..] = 每帧 3 元素 (file, func, line)
```

**示例输出**:
```
[ERROR] Invalid access to property or key 'name' on a base object of type 'Nil'. at res://foo.gd:15
  in _boom()
  backtrace (most recent first):
    _boom (res://foo.gd:15)
    _ready (res://foo.gd:9)
```

---

## get_scene_tree

返回 game 运行时场景树(含 autoload、运行时 `add_child` 的节点),每个节点带 name/type/**id(ObjectID)**/scene_file_path/可见性。

- **用法**:了解运行时结构;`id` 用于后续 `inspect_node`。

**wire**(`SceneDebuggerTree::serialize`,见 `mcp_debugger.gd::parse_scene_tree`,源码 `scene_debugger_object.cpp:329`):扁平深度优先,每节点 6 元素
```
[child_count:int, name:String, type:String, id:int(ObjectID),
 scene_file_path:String, view_flags:int]
```
靠 `child_count` 重建嵌套(递归读 N 个子节点)。

**view_flags 位**(`scene_debugger_object.h:72-76`):`2=has_visible_method, 4=visible, 8=visible_in_tree`。⚠️ 只在 `has_visible_method` 置位时才判可见性(Node/Window-root 无 is_visible → flags=0,见 pitfalls #4)。

**示例输出**:
```
root (Window) [id=34376517068]
  McpRuntime (res://addons/godot-mcp/mcp_runtime.gd) [id=34913387991]
  Root (Label) [id=35081160154] <res://main.tscn>
```

---

## inspect_node

按 `object_id`(来自 get_scene_tree)查一个节点的**运行时属性值**(position/text/visible/脚本变量等)。

- **用法**:`get_scene_tree` 拿 id → `inspect_node(object_id)`。

**请求**:editor 发 `scene:inspect_objects`,data = `[[object_id], false]`。
- `false` = `update_selection`,保持纯查询(回 `scene:inspect_objects`);若 `true` 会回 `remote_objects_selected` 并**改变 editor 选中**(副作用,不用)。

**wire**(`SceneDebuggerObject::serialize`,见 `mcp_debugger.gd::parse_inspect_objects`,源码 `scene_debugger_object.cpp:189`):data = 对象数组,每个 `[id, class_name, props]`,每个 prop:
```
[name:String, type:int(Variant::Type), hint:int, hint_string:String, usage:int, value:Variant]
```
- ⚠️ `value` 是 Variant,`JSON.stringify` 会炸 → 用 `_variant_to_jsonable`(基本类型原样,其余 `var_to_str`,如 `Vector2(100, 200)`,见 pitfalls #5)。
- ⚠️ 过滤分组标题:`usage & (PROPERTY_USAGE_CATEGORY|GROUP|SUBGROUP)` 跳过(见 pitfalls #7)。

---

## set_node_property

按 `object_id`(来自 get_scene_tree)**运行时写**一个节点属性,然后立刻回读验证。是 `inspect_node` 的写对偶 —— AI 可以 hot-patch 一个值并马上 `screenshot` 看效果,不用改文件、不用重跑。

- **用法**:`get_scene_tree` 拿 id → `set_node_property(id, "text", "Hello")` → 看返回 `applied` + 回读新值。
- **value 编码**(与 `inspect_node` 序列化**对称**):基本类型(number/bool/string)原样传;复合类型(Vector2/Color/Vector3)用 `var_to_str` 形式,即 `inspect_node` 显示的样子,如 `"Vector2(180, 240)"`、`"Color(1, 0, 0, 1)"`。⚠️ 纯数字串 `"42"` 会被解析成数字。

**为什么需要回读**:`scene:set_object_property` 是 **fire-and-forget** —— `_msg_set_object_property`(源码 `scene_debugger.cpp:287-292`)处理完直接 `return OK`,**不发任何响应**;`_set_object_property`(`:747-751`)在对象不存在/属性无效时**静默返回**。所以 bridge 发完 set 立刻连发 `scene:inspect_objects` 回读目标属性,对比新值,返回 `applied`(回读值是否与传入一致)+ `new_value`。失败(属性不存在、对象已释放、类型不匹配)反映为 `applied=false`。

**请求**(editor 连发两条):
- `scene:set_object_property`,data = `[object_id:int, property:String, value:Variant]`(源码 `scene_debugger.cpp:631, 287`)。
- `scene:inspect_objects`,data = `[[object_id], false]`(回读验证,复用 inspect 通道)。

**响应**:复用 `scene:inspect_objects` 回包,bridge 按 pending tool 名 `set_node_property` 匹配(`on_inspect_objects` 同时认 `inspect_node` / `set_node_property`),从回读对象提取目标属性:
```
{object_id, property, new_value, applied, note}
```
- value Variant 的反向编码用 `_jsonable_to_variant`(string 走 `str_to_var`),与 `_variant_to_jsonable` 对偶。

---

## call_node_method

按 `object_id`(来自 get_scene_tree)**运行时调用**节点方法,并返回方法的返回值。是 `set_node_property` 的"执行"对偶 —— AI 可以触发行为(`add_child` / `play` / `queue_free` / 自定义 `spawn`)或查询 `inspect_node` 看不到的计算值(`get_index` / `get_children` / 自定义 getter)。

- **用法**:`get_scene_tree` 拿 id → `call_node_method(id, "get_index")` → 看返回值。
- **args 编码**(同 `set_node_property` value):基本类型原样传;复合类型用 `var_to_str` 形式,如 `"Vector2(10, 0)"`。
- **与 `set_node_property` 的区别**:它**有返回值**,且 game 侧先 `has_method` 检查,方法不存在/对象已释放会回显式 error(不像 set 那样静默失败)。

**为什么自造 `mcp:call` 而不用 stock `scene:live_node_call`**:后者的第一个参数是 editor 分配的 `p_id`(要先发 `scene:live_node_path` 注册 NodePath→p_id 映射,`LiveEditor::_node_call_func` `scene_debugger.cpp:930`),不是 object_id;且 fire-and-forget **无返回值** —— 对"调方法拿结果"是硬伤。自造的 `mcp:call` 用 object_id(和 inspect/set 一致)+ 返回值 + 错误检测,代价是改 autoload(模式②,需 re-Play)。

**链路**(模式 ②):
```
editor: session.send_message("mcp:call", [call_id, object_id, method, args])
   → game: mcp_runtime._do_call → instance_from_id(object_id).callv(method, args)
   → game: EngineDebugger.send_message("mcp:call_result", [call_id, return_value, error_msg])
   → editor: _capture → bridge.on_game_message("call_result", ...)
```

**返回值序列化**:game 侧 `_serialize_ret`(基本类型原样,复合 `var_to_str`,如 `Vector2(100, 100)`),与 `_variant_to_jsonable` 同规则。

**错误检测**:
- 对象无效/已释放 → `"no live object for id N — invalid or freed; call get_scene_tree for a fresh id"`(明确引导重新拿 id;`instance_from_id` 自身的 C++ `slot >= slot_max` 防御报错无法从 GDScript 规避,但可操作信号在这里)
- 方法不存在 → `"<class> has no method 'xxx'"`
- 参数数量/类型不匹配 → GDScript `push_error`(走 `get_runtime_errors`,本工具返回值 null)

---

## screenshot

截取 game 当前画面,返回 JPEG image(AI 可直接看)。用于诊断渲染/UI/布局问题(error 抓不到的视觉问题)。

- **方案 C**:game 截图存 `user://mcp_shot_<call_id>.jpg` → 回绝对路径 → `server.ts` 读文件 → base64 → image content。debug 协议不传大图(避开 8 MiB 上限,见 pitfalls #8)。
- **格式**:JPEG 质量 0.85 + 降采样到 1024 宽。
- **临时文件**:按 call_id 命名,留作人工排查"黑匣子"(AI 视觉判断可疑时人眼看);清理策略待实现。

**实现**(`mcp_runtime.gd::_take_screenshot`):
```gdscript
var img := get_viewport().get_texture().get_image()
if img.get_width() > 1024:
    img.resize(1024, int(img.get_height() * 1024.0 / img.get_width()), Image.INTERPOLATE_LANCZOS)
img.save_jpg("user://mcp_shot_%d.jpg" % call_id, 0.85)
EngineDebugger.send_message("mcp:screenshot_result", [call_id, ProjectSettings.globalize_path(...), ""])
```

---

## list_assets

列项目 `res://` 下的所有资源(editor 期,**模式③** —— 不经 game、不用 Play)。每个资源返回 `{path, type, uid}`。是素材工具族的入口 —— AI 先用它发现项目有什么,再用 path 调后续素材工具(`get_image_png` 等)。

- **用法**:`list_assets(type_filter="texture")` 看所有纹理;`list_assets(path_filter="assets/")` 限定目录。
- **filter**(子串匹配,大小写不敏感,可选):`type_filter` 匹配资源类型(如 `"texture"` 命中 `CompressedTexture2D`/`ImageTexture`,`"Scene"` 命中 `PackedScene`,`"GDScript"` 命中脚本);`path_filter` 匹配 `res://` 路径。
- **模式③**:bridge 直接调 `mcp_assets.list_assets`(`EditorInterface.get_resource_filesystem()` 内存缓存遍历),不经 debug 协议、不经 game。和 `collector_status`/`list_tools`/`get_runtime_errors` 同类(editor 本地执行)。
- **uid**:用 `ResourceUID.path_to_uid(path)` 填的 "uid://..." 格式。⚠️ 不能用 `EditorFileSystemDirectory.get_file_uid`(有 C++ 实现但**没 bind 到 GDScript**,见 pitfalls #12)。

**实现**(`mcp_assets.gd::list_assets` + `_walk`):typed cast `EditorFileSystemDirectory` 后递归遍历。⚠️ 实现时踩了 3 个 @tool 静默失败陷阱(untyped String 返回 / StringName / enum in Dictionary)—— **后续素材工具务必照此避坑**,见 pitfalls #10/#11/#12。

---

## get_image_png

读 `res://` 纹理,返回 PNG image(AI 可直接看,Vision)。是素材族的核心价值 —— AI 从"知道有这个纹理"(list_assets)升级到"看清纹理画了什么"。

- **用法**:`list_assets(type_filter="texture")` 拿 path → `get_image_png("res://foo.png")` → image。
- **max_size**:降采样宽度(默认 1024),控制 payload。
- **模式③**:editor 期 `load(path) → Texture2D.get_image() → resize → save_png(文件) → 返回路径 → server.ts 读 base64 → image content`。不经 game、不用 Play。和 screenshot 同款"存文件传路径"(避开大 payload TCP)。
- **失败**:`load` 失败 / 非 Texture2D / `get_image()` 返回 null(压缩/GPU-only 纹理解码失败)→ 返回明确 error。

**实现**(`mcp_assets.gd::get_image_png`):typed cast `Texture2D`/`Image`,只用 int 返回的 API(`get_width`/`resize`/`save_png`),避开 enum 返回(pitfalls #11/#12)。API 全 bind(调研确认,非 get_file_uid 那种坑)。

---

## slice_sprite_sheet

把精灵表 PNG 切成 `SpriteFrames` 动画资源(.tres)。素材族"PNG → 动画"的关键步骤 —— 配合 `get_image_png`(看图)+ `describe_sprite`(描述,后续)完成链路。

- **mode**:
  - `atlas`(**推荐,多动作精灵表**):传 `atlas_path`(标准 atlas JSON:`frames` 每帧坐标 + `meta.frameTags` 每个 tag 的 name/from/to;**任何工具产出都行** —— ASE / TexturePacker / 自写脚本),用 frameTags 给动画**命名**(tag 名 → Godot 动画名)+ from/to 精确切帧(各动作帧数准确,无空帧)。见下方"atlas 模式工作流"。
  - `auto`(默认):**投影法自动检测帧数** —— 水平/垂直投影数非透明段(= 帧数/动画行数),再用帧数均匀 grid 切。不依赖 cols/rows。**局限**:动画名 `anim_0..N`、每行帧数统一(帧数不一的动作会有空帧)。
  - `grid`:AI 给 cols/rows(均匀网格)。同 auto 局限。
- **每行 = 一个动画**(单行 → `default`)。
- **模式③**:editor 期 `Image.load_from_file → get_region(每帧) → ImageTexture → SpriteFrames → ResourceSaver.save(.tres)`。不经 game、不用 Play。
- **返回**:`{path, animations, frames_per_anim, frame_size}`。

**auto 投影法**(`mcp_assets.gd::_detect_counts`):每列/行是否有非透明像素 → 数连续非透明段 = 帧数/行数 → `_grid_bounds` 均匀切。**教训**:精确数帧别用 Vision(不准),用像素投影。

**atlas 模式工作流**(多动作精灵表,动作命名 + 精确帧):
```
单行多动作 PNG(动作混在一起)
  → 加 tag(任意工具:人定方向/动作名,如 walk_right)
  → 导出多行表 PNG + atlas JSON(meta.frameTags 含 tag name/from/to)
  → slice_sprite_sheet(mode=atlas, atlas_path=.json)
  → SpriteFrames: tag 名 = Godot 动画名, 各动作帧数精确(walk 6/attack 4/roll 5)
```
**不绑定特定工具** —— atlas JSON 是标准格式(ASE / TexturePacker / 自写脚本都能产出)。tag 的方向/动作语义 → Godot 动画名,一步到位。`describe_sprite` 验证。实测:60 帧单行表 → 12 动画(walk/attack/roll × 4 方向),命名 + 精确帧全对。

---

## describe_sprite

描述 `SpriteFrames` 资源(.tres):每个动画的帧数 / fps / 帧尺寸。是 slice 的"验证搭子" —— 切完后用它确认帧数/尺寸对不对;也能描述手工建的 SpriteFrames。

- **用法**:`describe_sprite("res://foo.frames.tres")` → `{animations: [{name, fps, frame_count, loop_mode, frame_size}]}`。
- **模式③**:editor 期 `ResourceLoader.load(path, "", CACHE_MODE_IGNORE)`(**必须 ignore cache** —— slice 刚覆盖 .tres,默认 `load()` 读旧缓存,见 pitfalls #14)→ `SpriteFrames.get_animation_names()` → 每动画 get_frame_count/get_animation_speed/get_frame_texture(尺寸)/get_animation_loop_mode。不经 game、不用 Play。
- **loop_mode**:`int(get_animation_loop_mode())` 拿 enum 映射成 `none`/`linear`/`pingpong`(int 返回 @tool 安全,pitfalls #11)。SpriteFrames `add_animation` 默认 `linear`。

**素材链路闭环**:`list_assets`(发现)→ `get_image_png`(看)→ `slice_sprite_sheet`(切)→ `describe_sprite`(验证)。

---

## refresh_filesystem

让编辑器重新扫描项目文件系统(`EditorFileSystem.scan`)。**AI 在 `res://` 下新建/修改文件后调它**,编辑器才会发现并处理:新文件被发现 + 导入 + 分配 `uid://`;改了 .png 自动重导入;改了 .tres/.tscn 缓存原地刷新(scan 检测 mtime 变 → `reload_from_file`);**改资源的 `.import` 文件 `[params]` 段(importer 参数:compress/mode、mipmaps/generate、process/*)→ 按新参数重新导入,即参数化 reimport(实测可逆,无需专门工具)**。

- **mode**:`full`(默认,全量,最稳)/ `changes`(`scan_sources` 增量,更快,仍能检测新文件 —— 靠父目录 mtime)。
- **这是"磁盘 → 编辑器"同步的主力**,覆盖大多数情况。**唯一例外**:已打开的场景实例 scan 刷不了 → 用 `reload_scene`。
- **非阻塞**:scan 是线程化的,返回时未必扫完;稍后再 `list_assets` 才看到新 uid。
- **模式③**:editor 期,不经 game、不用 Play。

**机制**(`mcp_assets.gd::refresh_filesystem`):`EditorInterface.get_resource_filesystem().scan()` / `scan_sources()`。scan 本身不调 `ResourceLoader::load`,只通过 `reload_from_file` / `set_import_path` 让缓存对象原地刷新(pitfalls #16)。⚠️ 刷新 `.tres`/`.tscn` **别用** `reimport_files`(对原生资源无效,打印 BUG 错误,pitfalls #15)。

---

## reload_scene

从磁盘重载编辑器里**已打开**的场景 —— 这是 `refresh_filesystem` 搞不定的唯一情况:scan 只刷新 PackedScene **缓存**,不重建编辑器里那个 Node 树实例。

- **用法**:AI 改了某 `.tscn`(加节点/改属性)→ `reload_scene(path)` → 编辑器里打开的场景刷新到新版。
- **不用先 `refresh_filesystem`**:`reload_scene_from_path` 内部用 `CACHE_MODE_REPLACE` + `replace_state` 双保险,直接读磁盘新版(pitfalls #17)。
- 场景没打开 → 直接打开它(`open_scene_from_path`)。会丢弃该场景未保存修改(AI 改的是磁盘文件,预期如此)。
- **模式③**:editor 期。

**机制**:`if path in EditorInterface.get_open_scenes(): reload_scene_from_path(path) else open_scene_from_path(path)`。

---

## reload_resource

强制编辑器从磁盘重读**单个**资源(`.tres`/`.res`) —— `refresh_filesystem` 的轻量精确版,只改了一个资源时用。

- **机制**:`ResourceLoader.load(path, "", ResourceLoader.CACHE_MODE_REPLACE)` —— 读磁盘新版 `copy_from` 进缓存 `Ref`(身份不变,`reload_scene` 内部同款机制)。已引用该资源的地方看到新内容。
- **改 .png/.wav 内容用 `refresh_filesystem`**(本工具不重跑 importer,pitfalls #15)。
- **限制**:inspector/dock 的 UI 不保证自动重绘(缓存内容刷新了,但 UI 可能要手动触发)。
- **模式③**:editor 期。

---

## reload_plugin

重载编辑器插件(等效 Project Settings → Plugins 关再开)。AI 改了插件 `.gd` 代码后调它,新代码立即生效,免手动切换。

- **name**:默认 `godot-mcp`(重载自己)。
- **⚠️ 重载本插件会断 MCP 连接**:bridge 被 stop+free 再重建 → AI 必须 `/mcp reconnect`(响应赶在重载前发回)。
- **死锁陷阱**:直接 `set_plugin_enabled(false)` 会立即 `_exit_tree` 销毁 plugin+bridge,第二行 `true` 到不了。解法:`EditorInterface.call_deferred` 排到本帧后(deferred 挂 editor 单例,不随插件销毁)。
- **bootstrap**:`reload_plugin` 本身要插件重载一次才生效 —— 第一次必须手动(Project Settings → Plugins),之后就能自助。
- **模式③**:editor 期。

**机制**(`mcp_assets.gd::reload_plugin`):`call_deferred("set_plugin_enabled", name, false)` + `call_deferred("set_plugin_enabled", name, true)`。返回 `{status: "reload scheduled", note: reconnect}`。

---

## find_references

反向依赖查询 —— 找哪些场景(.tscn)/资源(.tres)引用某资源。回答"这个素材被谁用了?",删/改名前排查、追踪依赖链。

- **用法**:`find_references(target="res://foo.png")` → `{target, referenced_by: [...], count}`。
- **机制**:扫所有 res:// 文件(`EditorFileSystem` 遍历),对每个调 `ResourceLoader.get_dependencies(path)`,uid↔res 归一后匹配 target。每个 owner 只记一次。
- **⚠️ `get_dependencies` GDScript 只 bind 1 个参数**(`path`),没有 C++ 的 `editable_only`。
- **模式③**:editor 期,不经 game。

---

## describe_audio

音频元数据。`describe_sprite` 的音频对偶。

- **用法**:`describe_audio("res://sfx/hit.wav")` → `{class, length, monophonic, [WAV: mix_rate, stereo, format, loop_mode, loop_begin/end]}`。
- **WAV 特有**:`mix_rate` / `stereo` / `format`(`8_bits`/`16_bits`/`ima_adpcm`/`qoa`)/ `loop_mode`(`none`/`forward`/`pingpong`)。
- **Ogg/MP3 只有 `length` / `monophonic`**(mix_rate/stereo/format 没 bind)。
- **实测发现**:Godot 4 导入 WAV 默认转 **QOA**(压缩)—— `format` 字段揭示真实存储格式,而不只是"wav 文件"。
- **模式③**:editor 期,`CACHE_MODE_IGNORE` 读。

---

## get_audio_pcm

音频 PCM → 降采样波形 PNG(AI 可看,Vision)。`get_image_png` 的音频对偶 —— 让 AI 从"知道有这个音频"升级到"看到波形"(包络 / 节奏 / 静音)。

- **用法**:`get_audio_pcm("res://sfx/hit.wav", width=800)` → PNG image + `{length, frames, mix_rate, sample_count, width}`。
- **机制**(统一 PCM 路径):`instantiate_playback().mix_audio(1.0, frames)` 解码整段(WAV/Ogg/MP3/**QOA 压缩**都走这条)→ 降采样成 min/max 包络 → `Image` 画波形 → PNG 存 `user://`。
- **width**:波形图宽度(默认 800,最大 2000)。
- **模式③**:editor 期,不经 game(只解码 PCM 画图,不实际播放)。

---

## eval

在运行中的 game 里求值一个 GDScript **表达式**,返回结果。比 `set_node_property`/`call_node_method` 灵活的运行时探针(组合 + 内联计算):`instance_from_id(id).get_children().size()`、`lerp(a, b, 0.5)`、`get_tree().root.get_child(0).position`。

- **单表达式**(Godot `Expression` 类):算术/逻辑/比较、属性 `node.position`、方法 `node.get_index()`、白名单函数 `sin`/`Vector2(...)`/`instance_from_id`、`self`。**不支持**语句(`var`/`if`/`for`)、赋值、多行、`await`。复杂逻辑用 `call_node_method` 或改代码 + 重 Play。
- **object_id**(可选):作 base,裸标识符/方法解析到它(`position` == base.position)。不传则只能全局函数。
- **安全**:表达式白名单无文件/网络/资源加载(`load`/`FileAccess`/`HTTP` 是 GDScript-only utility,Expression 看不到);但 base 的 CALL 能调 base 可达对象的任意方法(`queue_free`/`get_tree().quit`)—— 能改 game 状态。AI 负责 + bridge 超时(`_EVAL_TIMEOUT_MS`=30s)。**不做**多行 eval(避免文件/网络/shell)。见 pitfalls #19。
- **模式②**:editor 发 `mcp:eval [call_id, code, object_id]` → game `Expression.parse` + `execute([], base)` → 回 `mcp:eval_result [call_id, ret, err]`。要 Play。

**实测**:`eval("2+3")`→5、`eval("Vector2(1,2)*2")`→`Vector2(2,4)`、`eval("sin(PI/2)")`→1、`eval("position", object_id)`→`Vector2(180,240)`、`eval("get_tree().root.get_child_count()", object_id)`→2、`eval("var x=5")`→error(单表达式限制)。

---

## simulate_input

往运行中的 game 注入一个合成 `InputEvent`(按键/鼠标/action),让 AI 能**操作** game(不只观测)—— 闭合"自测"闭环:AI 按键 → game `_input` 触发 → AI 用 `eval`/`get_console_output` 验证。模式②(game 侧 `Input.parse_input_event`)。

- **event**:`{type, ...字段}`。`type` 选 `key`/`mouse_button`/`action`:
  - `key`:`InputEventKey` —— `keycode` 或 `physical_keycode`、`pressed`?=true、`shift`?/`ctrl`?/`alt`?。**触发 `_input`/`_unhandled_input`**(测交互 handler 用这个)。
  - `mouse_button`:`InputEventMouseButton` —— `button_index`、`pressed`?=true、`position`?(`"Vector2(x,y)"` 字符串)。
  - `action`:`Input.action_press/release` —— `action`、`pressed`?=true、`strength`?=1.0。⚠️ **直接切 `Input.is_action_pressed` 状态,不触发 `_input`**(只用于查 action 状态)。
- **单事件语义**:每次调用注入一个事件。**tap(按下抬起)= 两次调用**(`pressed:true` 然后 `pressed:false`),中间可 `await_condition` 等效果。
- **Vector2 编码**:`position` 用 `var_to_str` 字符串 `"Vector2(x, y)"`(JSON 边界不保复合类型,约定)。
- **模式②**:editor 发 `mcp:simulate_input [call_id, event_dict]` → game `_do_simulate_input` 按 type 构造 InputEvent + `Input.parse_input_event(event)` → 回 `mcp:simulate_input_result [call_id, kind, err]`。要 Play。

**实测**:`simulate_input({type:"key",keycode:32})`(空格)→ game `_input` 收到 → `eval("last_event")`=="key:32" + console 出 `got key:32`;`simulate_input({type:"action",action:"ui_accept"})` → `eval("Input.is_action_pressed(\"ui_accept\")")`==true。

---

## await_condition

在运行中的 game 轮询一个表达式直到为真(或超时)。用于**模拟操作后等 game 状态变化**(场景加载/动画完成/分数达标)。**server.ts 端编排**(复用 `eval` + 轮询循环),不经 game/bridge 新代码 —— 组合架构"编排能力落 server 层"的典型(见 `docs/architecture.md` 设计哲学)。

- **code** + **object_id?**:同 `eval` 的表达式(单表达式,`Expression` 限制)。
- **timeout_ms**?=5000:最大等待。⚠️ 受 MCP 客户端工具调用超时上限约束(通常 60s),长等待分多次。
- **poll_interval_ms**?=100:轮询间隔(下限受 IPC 延迟 ~50-100ms,设太小无益)。
- **返回**:`{met:true, value}` 或 `{met:false, timeout:true}`。
- **真值判断**:null/false/0/""/空容器 = false,其余 true。
- **不阻塞 game/server**:server.ts 端 `while + await sleep`(非阻塞),game 正常跑。
- **闭环典型用法**:`simulate_input`(按键)→ `await_condition(code="last_event == \"key:32\"")`(等 `_input` 更新)→ 验证。

**实测**:`await_condition(code="true")`→`{met:true,value:true}`;`await_condition(code="false",timeout_ms:300)`→`{met:false,timeout:true}`;配 `simulate_input` 等状态更新 → `{met:true}`。

---

## get_console_output

拉取 game 运行时的 **print 日志**(print / print_rich / printerr),结构化。`get_runtime_errors` 的"正常日志"对偶 —— 后者抓 `push_error`/SCRIPT ERROR(走 `"error"` 消息),本工具抓 print(走 `"output"` 消息,**两条独立的流**,pitfalls #1)。用于时序调试。

- **默认** `clear=true`(拉取即清空,下次只看新 print)、`types` 可选过滤(`["log"]`/`["rich"]`/`["error"]`,空=全部)。
- 每行:`{seq, text, type(0/1/2), type_name}`。⚠️ `type_name="error"` 是 **printerr**(print 家族的错误打印),**不是** `push_error` —— 那个在 `get_runtime_errors`。别混淆。
- **game 侧已节流**(32k 字符/秒 + 每帧合并一条 wire + 队列 2048),MCP 侧只需环形缓冲(`_BUFFER_CAP=500`)防长期累积。
- **模式①**:`debug_data` 信号收 `"output"` 消息(无条件触发,pitfalls #3)→ `output_collector.push_output_data` 拆 per-index 入缓冲。要 Play。

**实测**:抓到 game 启动 banner(Godot Engine + Vulkan)+ McpRuntime 注册 print + eval 触发的 print,全 `[log]`。

---

## 断点调试族(set_breakpoint / wait_for_breakpoint / get_stack_dump / get_stack_frame_vars / continue_execution / step_* / evaluate_debug / break_execution)

让 AI 做**真实交互式断点调试** —— `inspect_node`/`eval` 只能查"此刻全局可访问的状态",够不到**函数局部变量**和**某个执行瞬间的状态**;本族补上:set 断点 → play → 命中暂停 → 读调用栈 + 帧的局部/成员/全局变量 → continue / 单步。

**12 个工具**:
- **断点管理**:`set_breakpoint(file, line)` / `remove_breakpoint(file, line)` / `clear_breakpoints()`。`file` **必须 `res://`**(绝对路径永不命中且静默)。
- **wait_for_breakpoint**:阻塞等命中,返回 `{paused, can_continue, error, has_frames, thread_id}`(已暂停则立即返回)。命中后 game **保持暂停**直到 continue/step。
- **get_stack_dump**:暂停时调用栈(frame 0 = 当前函数,`{file, line, function, frame_level}`)。
- **get_stack_frame_vars(frame=0)**:帧的 `{locals, members, globals}`,每变量 `{name, value, type_hint, truncated}`。**locals 是 inspect/eval 的盲区**(函数局部变量)。`truncated=true` 表示值 >1MiB 被截断为 nil。
- **continue_execution**:恢复运行(resolve 等 `debug_exit`)。
- **step_into / step_over / step_out**:单步(resolve 等**下一个 `debug_enter`**;中间那条 `debug_exit` 靠 `wait_for` 分桶自动忽略)。
- **evaluate_debug(expression, frame=0)**:暂停帧作用域求值(比 `eval` 多帧作用域;单表达式,同 Expression 限制)。
- **break_execution**:运行中主动暂停(不用预设断点;调 `_ready` 用它)。

**模式①**:全走 `debug_data` 信号。断点消息(`breakpoint`/`debug_enter`/`debug_exit`/`stack_dump`/`stack_frame_vars`/`stack_frame_var`/`step`/`next`/`out`/`continue`/`break`/`evaluate`)都是 **stock 无前缀消息**,回复不带 call_id → bridge 用 pending 的 `wait_for` 字段按事件类型分桶匹配(每类至多一个 pending)。`mcp_debugger._on_debug_data` 加 6 分支转发给 `mcp_bridge.on_*`。

**状态机核心(源码核实 `remote_debugger.cpp:444-650`)**:`continue` 等 `debug_exit`(跳循环 + 发 exit,自由跑);`step/next/out` 等**下一个 `debug_enter`**(跳循环发 exit → 执行 1 行 → 再 enter)。`get_stack_dump`/`get_stack_frame_vars`/`evaluate` 在循环内回复(不跳出,保持暂停)。

**断点同步(per-Play,关键,pitfalls #23/#24)**:`set_breakpoint` 记录到 `_breakpoints`(Array);`play_scene` 后靠 `ScriptEditorDebugger` 的 **`started` 信号**(game 连接 `set_pid` 后 emit,`script_editor_debugger.cpp:436`)→ `_on_debugger_started` → `_replay_breakpoints` 发给新进程;bridge `_process` 边沿检测 `has_active_session()` inactive→active → `sync_breakpoints_to_game()` 作备份。⚠️ `_setup_session` 在 4.7.1 **Play 时不触发**(只 editor 启动 / 插件注册),断点重放**别挂它**。

**超时**:wait 60s / step+break 15s / 普通调试命令 10s;server.ts 的 `bridge.call` 加 `timeoutMs`(server 超时 > bridge 超时)。

**实测**(`_process` 场景):set→play→wait 命中 `debug_enter`;`get_stack_dump` → `#0 _process() at :11`;`get_stack_frame_vars` → locals(`_delta`)+ members(`_count`)+ globals;`step_over` → `_count`+1;`evaluate_debug` → `_count*2`;`continue_execution` → resumed。

**⚠️ `_ready` 限制(pitfalls #25)**:断点打在 `_ready`(瞬间执行完)上,set→play→wait 同步可能来不及(消息到 game 时 `_ready` 已跑完,Godot 源码自嘲 *"Will arrive too late"*)。持续代码(`_process`/事件/循环)正常;调 `_ready` 用 `break_execution` 或 play 后运行中 `set_breakpoint`。MVP 只支持主线程。

---

## get_diagnostics

取一个 .gd 文件的**编辑期静态诊断**(语法错误 + 类型错误 + warning)—— `get_runtime_errors` 的编辑期对偶。AI 写完代码、Play 前调它,提前抓错(不用跑游戏)。

- **path**:`res://` 路径(或绝对路径)。
- **返回**:`{diagnostics:[{line,column,end_line?,end_column?,severity,message,code}],count}`。severity = `error`/`warning`;`code` 是 warning 类型名(`UNUSED_VARIABLE`/`INTEGER_DIVISION` 等,从 message 的 `(NAME):` 前缀解析),error 时为空。
- **⚠️ 独立通道(模式④)**:server.ts **直连 Godot LSP**(`127.0.0.1:6005`),**不经 bridge**。只改了 `server.ts` + 新增 `lsp_client.ts`,没碰 GDScript 插件。
- **依赖**:要 **editor 开着**(LSP 是 editor plugin,打开 editor 自动启 6005)。编辑期,**不用 Play**。
- **为什么走 LSP 而非 `--check-only` 子进程**:`--check-only` 能拿语法+类型 error 但**拿不到 warning**(warning 被 `gdscript.cpp:872` 的 `EngineDebugger::is_active()` 门控,子进程里 EngineDebugger 不 active);LSP 在 editor 进程内,warning 能产出。

**机制**(`mcp-server/lsp_client.ts`):每次调用新建短连接 → LSP handshake(`initialize`→`initialized`→`didOpen` 传全文)→ 等 `textDocument/publishDiagnostics` push → `didClose` → 断连。range 从 LSP 的 0-based 转 1-based;warning message 的 `(NAME):` 前缀解析成 `code`。⚠️ 短连接用完即断(LSP workspace 是单例,长连接会干扰用户自己的 LSP client 如 VS Code)。

**项目根来源(X3,2026-07-22)**:LSP `initialize` 需要 workspace root。server.ts **不从自己位置推断**(`npm i -g`/`npm link` 后 server.js 在全局 node_modules,位置错位)—— `ensureProjectRoot()` 调 bridge 的 `get_project_root`(`ProjectSettings.globalize_path("res://")`)拿项目绝对路径并缓存(env `GODOT_PROJECT_ROOT` 可覆盖,如 headless 无 editor)。**诊断数据仍不经 bridge**(模式④),只有项目根一次性经 bridge 取。

---

## clean_temp

按需清理 `user://` 下所有 `mcp_*` 临时文件(screenshot 的 `mcp_shot_*.jpg` + get_image_png 的 `mcp_img_*.png` + get_audio_pcm 的 `mcp_audio_*.png`)。返回 `{deleted, deleted_count, kept}`。

- **自动滚动兜底**:每次生成临时文件时调 `_prune_temp`,保留最近 `_TEMP_KEEP=20` 个(按 mtime),删最旧。所以即使用户从不调 clean_temp,也不会无限堆积。
- **clean_temp 是主动清空**(全删),用于长会话后清理或排查。
- **模式③**:editor 期 `DirAccess` 遍历 `user://`。editor 和 game 共享同一 `user://`(同项目),所以 editor 能清 game 生成的 screenshot。

---

## play_scene / stop_scene / get_play_status

AI 全自动控制 game 启停 —— `EditorInterface.play_*` / `stop_playing_scene` / `is_playing_scene` / `get_playing_scene` 的包装。解决"改代码后手动 re-Play"的痛点。

- **`play_scene(mode="main"|"current"|"custom", scene_path?)`**:启 game 子进程(`OS::create_instance`,全新读盘 → 新 .gd 代码自动生效,**无需 build**)。若 game 在跑先 stop(新子进程才能用新代码)。⚠️ 子进程连 debugger 需 ~1s,后续 `ping_game` 确认再用 eval/screenshot。
- **`stop_scene()`**:杀 game 子进程(`OS::kill`,硬杀)。no-op if not playing。**reload_plugin 前必须先 stop**(pitfalls #20)。
- **`get_play_status()`**:`{is_playing, scene_path}`。
- **模式③**:editor 期 `EditorInterface` 直接调。

**关键机制**:GDScript 无 build —— Play 起独立子进程,每次从磁盘读 `.gd`,所以改代码 + 新 Play = 新代码(`call_build` 在 Play 流程自动调,对 GDScript 是空操作,只 C#/.NET 有意义)。

**正确流程**(改代码后,AI 全自动):
- 改 **game .gd** → `stop_scene`(若跑)→ `play_scene`
- 改 **.tscn** → `reload_scene`(已有)
- 改 **插件 .gd** → `stop_scene` → `reload_plugin` → `/mcp reconnect` → `play_scene`(⚠️ reload_plugin 必须在 game 停时,pitfalls #20)

---

## 辅助工具

- **ping_game**:链路探活。`message` → game → pong。验证 Claude↔server↔bridge↔game 全链路。
- **collector_status**:诊断 error collector(capture 方式 / buffered_errors / last_error)。调试用。
- **list_tools**:列 bridge 注册的工具。
- **get_project_root**(内部,非 AI 工具):返项目绝对路径(`ProjectSettings.globalize_path("res://")`)。server.ts 的 `ensureProjectRoot` 调它(X3:让 server 全局 bin 后位置无关,见 get_diagnostics)。**不暴露给 AI**(server 没 `registerTool`),不进 `list_tools` / 工具一览表。
