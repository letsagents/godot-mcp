# 踩坑参考

调研中实打实踩过的坑。每条:**现象 / 根因 / 正解**。改代码前扫一眼,避免重踩。

---

## #1 Output 面板抓不到 error

**现象**:`get_runtime_errors` 返回 `count: 0`,但 editor 里明明有 `SCRIPT ERROR`。

**根因**:`print()` 走 `"output"` 消息进**主 Output 面板**;`SCRIPT ERROR` / `push_error` / `push_warning` 走 `"error"` 消息进 **Debugger 面板**。两条不同的路。盯着主 Output 面板永远抓不到 error。

**误导来源**:headless 跑(`--headless`)时所有日志合流到 stdout,让人以为 error 也在 Output。editor 里面板是分流的。

**正解**:用 `debug_data` 信号收 `"error"` 消息(模式 ①)。

---

## #2 `_capture` 拦不到 error

**现象**:想注册一个 capture 接收 error,收不到。

**根因**:`"error"` 是硬编码无前缀消息,有专属 `_msg_error` handler(`script_editor_debugger.cpp:1022`)。`_capture` 只在"无硬编码 handler **且** 消息含 `:`"时才被调(`:986-997`)。**没有任何 capture 字符串名能拦到 error。** 这是 Godot 架构硬限制。

**正解**:`debug_data` 信号。

---

## #3 `debug_data` 信号怎么连(拿 `ScriptEditorDebugger` 句柄)

**问题**:要收 game 发来的 `"error"` / `"scene:scene_tree"` / `"scene:inspect_objects"` 等硬编码无前缀消息(模式①),需要 `ScriptEditorDebugger` 的 `debug_data` 信号,但它不暴露引用。

**根因**:`ScriptEditorDebugger` 的 `debug_data(msg, data)` 信号是稳定的 C++ 绑定(`script_editor_debugger.cpp:2075` 声明,`:984` emit),`Object.has_signal("debug_data")` 返回 true,`connect` 正常工作。难点只是拿不到它的引用——`EditorDebuggerSession.debugger` 是私有的。

**正解**:`add_session_tab(Control)` + 两层 `get_parent()` 拿到 `ScriptEditorDebugger` 句柄,`sed.connect("debug_data", _on_debug_data)`。这是拿结构化 error/scene 数据的**唯一**稳定机制。

---

## #4 `view_flags=0` 不等于 hidden

**现象**:`get_scene_tree` 把 `root` 和所有 autoload 标成 `(hidden)`。

**根因**:`Node`、`Window`(root)没有 `is_visible` 方法(那是 `CanvasItem` 的),`SceneDebuggerTree` 构造时它们的 `view_flags` 恒为 0(`scene_debugger_object.cpp:294-310`,`is_root` 还会跳过)。直接判 `visible_in_tree=false` 就误标。

**正解**:`view_flags & 2`(`has_visible_method`)置位时才输出可见性判断。

---

## #5 Variant 不能直接 `JSON.stringify`

**现象**:`inspect_node` 返回时 bridge 报错或丢数据。

**根因**:属性 `value` 是 Variant,可能是 `Vector2` / `Vector3` / `Color` / `NodePath` / `StringName` / 节点引用……这些不是 JSON 原生类型,`JSON.stringify` 失败。

**正解**:`_variant_to_jsonable`——基本类型(bool/int/float/String/NIL)原样透传,其余用 `var_to_str`(如 `"Vector2(100, 200)"`、`"Color(1, 1, 1, 1)"`、`"&\"Root\""`)。AI 仍能看到类型 + 值。

---

## #6 改 autoload 必须 re-Play

**现象**:改了 `mcp_runtime.gd`,重载插件后模式 ② 工具(ping/screenshot)不工作。

**根因**:autoload 只在 game 进程启动时加载。重载 editor 插件**不影响** game 进程已加载的 autoload。

**正解**:停 game 重新 Play。(模式 ① 工具不受影响,因为它们在 editor 侧。)

---

## #7 inspector 分组标题混入属性

**现象**:`inspect_node` 输出 `"Label = null"`、`"Control = null"`、`"Visibility = null"` 等奇怪行。

**根因**:这些是 inspector 的 category / group / subgroup 分组标题(`PropertyInfo.usage` 标记),不是真属性,value=null,会渲染成 `"<Group> = null"` 误导。

**正解**:过滤 `usage & (PROPERTY_USAGE_CATEGORY | PROPERTY_USAGE_GROUP | PROPERTY_USAGE_SUBGROUP)` 跳过。`CATEGORY = 1<<7 = 128`(`property_info.h:96`),均为 GDScript 全局常量。

---

## #8 debug 协议 8 MiB 单消息上限

**现象**:大 payload(截图 base64)过 debug 协议丢失,且**无报错**(发送方无感知)。

**根因**:`remote_debugger_peer.cpp:116`,单消息 8 MiB 硬上限,超限静默丢弃。

**正解**:大 payload 走"存文件传路径"(screenshot 方案 C)——game 存文件,debug 协议只传几十字节的路径字符串,base64 只在 `server.ts → Claude` 的本地 stdio 段。详见 `docs/tools.md` 的 screenshot。

---

## #9 editor 中文界面节点名本地化

**现象**:`find_child("Output")` 在中文 Godot 找不到(节点名是"输出")。

**根因**:editor 的 UI 节点名随界面语言本地化。

**正解**:定位 editor UI 节点用**内容 / 类型匹配**(如 `_find_rtl_with` 找含特定文本的 RichTextLabel),不靠节点名。注意:本项目的四大工具已经不依赖 editor UI 节点定位(debug_data 信号 + scene: 协议都是数据通道),这条主要在需要读 editor 面板时才踩到。

---

## #10 ⚠️ @tool 脚本的 error 不进 get_runtime_errors

**现象**:`mcp_assets.gd`(@tool)里某段代码不工作,但 `get_runtime_errors` 返回空,看不出哪里错了。

**根因**:`get_runtime_errors` 收的是 **game** 经 debug 协议的 `"error"` 消息;`@tool` 脚本(`mcp_assets.gd` / `mcp_bridge.gd` / `mcp_debugger.gd` / `plugin.gd`)跑在 **editor 进程**,它们的 `push_error` / 运行时错误进 **editor 的 Output 面板**(底部),**不进 game 的 error 流**。

**正解**:调试 @tool 脚本时看 **Godot editor 的 Output 面板**(不是 `get_runtime_errors`);或临时 `print()` 看 editor Output。本项目所有 editor 侧脚本的 bug 都只进 editor Output。

---

## #11 ⚠️ @tool 下 untyped 方法返回 String/StringName 静默失效

**现象**:`mcp_assets.gd::_walk` 里 `d.get_file_path(i)`(`d` untyped)调用后,后续代码**静默不执行** —— 无 error、无 append,循环体像没进过。但同样 untyped 的 `d.get_file_count()`(返回 int)正常。

**根因**:GDScript @tool 下,**untyped 对象的方法调用,返回 String/StringName 时静默失效**(调用"消失")。返回 int 的方法不受影响。非 @tool 脚本里 untyped 调用正常 —— 这是 @tool 特有的怪异行为。

**正解**:**typed cast** —— `var dir: EditorFileSystemDirectory = d`,然后 `dir.get_file_path(i)`(typed 调用正常返回)。任何 editor 期 API(`EditorFileSystem` / `ResourceLoader` / `EditorInterface` 等)在 @tool 里都先 typed cast 再调用。

---

## #12 ⚠️ EditorFileSystemDirectory.get_file_uid 未绑定 GDScript(用 ResourceUID.path_to_uid 绕过)

**现象**:在 @tool 里 `dir.get_file_uid(i)` 怎么调都失败 —— raw / `int()` / `str()` / `ResourceUID.id_to_text()` 4 种方案全让 `_walk` 静默中断,无 error。一度误判为"enum 返回的 @tool quirk"。

**根因(查源码确认)**:`EditorFileSystemDirectory::get_file_uid` 有 C++ 实现(`editor_file_system.cpp:138`,返回 `ResourceUID::ID` = `int64_t` typedef,**根本不是 enum**),但 **ClassDB 只 bind 了 `get_file_count`/`get_file_path`/`get_file_type`(`editor_file_system.cpp:219-222`),`get_file_uid` 从未 bind 到 GDScript**。所以 GDScript 根本调不了它 —— typed `:=` 推断会 Parse Error(`Cannot infer the type ... value doesn't have a set type`),untyped/`int()`/`str()` 包裹则运行时静默失败。**和 @tool quirk 无关,是 Godot 的绑定遗漏。**

**正解**:用 `ResourceUID.path_to_uid(path)`(`resource_uid.cpp:430` bind 的 static 方法,path → "uid://..." string)绕过。`list_assets` 的 uid 就这么填的。

**教训**:GDScript 调不通某 API 时,**先查 ClassDB `bind_methods` 确认它是否真的暴露给 GDScript**,别只猜 @tool quirk。`--check-only` 的 Parse Error(`Cannot infer the type`)是无绑定方法的有力信号。

---

## #13 ⚠️ @tool 下 Dictionary.values()/keys()/索引 静默失效

**现象**:`_slice_atlas` 里 `frames_dict.values()`(或 `.keys()`、`dict[key]`)调用后,后续代码**静默不执行** —— 无 error、无 return,函数像没跑到这。但 `frames_dict.size()`、`frames_dict.get(key)` 正常。

**根因**:#11(untyped String 返回)的扩展 —— @tool 下,**Dictionary 的容器方法(`values`/`keys`,返回 Array)和 Variant-key 索引(`dict[key]`)也静默失效**,不只 String/StringName 返回。`.get(key)` 和 `.size()` 不受影响。

**正解**:**避开 Dictionary 遍历**。要按顺序取值:换数据结构(优先 **Array**,@tool 下索引安全),或用 `.get(key)` 逐个取 —— `.get(key)`/`.size()` 不受影响。`_slice_atlas` 直接索引 `atlas.frames`(**Array**,JSON 数组解析出来即 Array):`from`/`to` 是其全局下标,`frames[idx].frame` 取精确 `{x,y,w,h}`。⚠️ 旧版误把 frames 当 dict 去"绕开"、改用 frameTags from/to 推 grid 坐标(idx→row/col),结果在 tag 帧数不一(walk 6/attack 4/roll 5)时帧错位(向下攻击显示成向左攻击)—— frames 本就是 Array,直接索引即可,别绕。

---

## #14 ⚠️ ResourceLoader.load 缓存:同 session 改了 .tres 后读到旧版

**现象**:`slice_sprite_sheet` 刚写入新 `.tres`(12 动画带方向名),紧接着 `describe_sprite` 读它却返回**旧版**(anim_0..11)。

**根因**:`@GlobalScope load(path)` 默认 `CACHE_MODE_REUSE` —— Godot 的 ResourceLoader 缓存了之前加载的同路径资源,slice 写了新文件但**缓存没失效**,describe 拿到缓存里的旧对象。

**正解**:`ResourceLoader.load(path, "", ResourceLoader.CACHE_MODE_IGNORE)` —— 强制从磁盘重读。`describe_sprite` 改用这个(它读 slice 刚覆盖的 .tres)。凡是"工具 A 写、工具 B 读同一路径"的组合,B 都要用 `CACHE_MODE_IGNORE`。

---

## #15 ⚠️ `reimport_files` 对 .tres/.tscn 无效(打印 BUG 错误)

**现象**:对 `.tres`/`.res`/`.tscn` 调 `EditorFileSystem.reimport_files([path])` 想刷新,结果打印 `"BUG: File queued for import, but can't be imported, importer for type '...' not found."`,**静默跳过、啥也不做**。

**根因(查源码)**:`.tres`/`.res`/`.tscn` 由 `ResourceFormatLoader` 处理,**不是** `ResourceImporter`。`reimport_files` 推队列时不检查 importer 是否存在(`editor_file_system.cpp:3303-3310`,`get_import_order_threads_and_importer` 返回值丢弃);`_reimport_file` 找不到 importer(`get_importer_by_file` 对 `.tres` 返回 null,`resource_importer.cpp:522-539`)直接 `ERR_FAIL_V_MSG(ERR_FILE_CANT_OPEN, "BUG: ...")`(`editor_file_system.cpp:2892-2906`),**不 fallback** 到 `ResourceFormatLoader`,外层也不检查返回值(`:3393-3400`)。

**正解**:刷新 `.tres`/`.tscn` 用 `EditorFileSystem.scan()`(检测 mtime 变 → `reload_from_file`)或 `update_file(path)` 或 `load(path, "", CACHE_MODE_REPLACE)`(见 #16)。`reimport_files` **只对 importer 资源**(.png/.wav/.glb)用。

---

## #16 ⚠️ 无"单资源 reload" API(reload_from_file 未 bind)

**现象**:想"从磁盘强制重读单个 `.tres` 并替换缓存",找不到 API。`EditorInterface` 没有 `reload_resource`/`refresh_resource`;`Resource.reload_from_file()` 调不了。

**根因(查源码)**:
- `EditorInterface` bind_methods(`editor_interface.cpp:844-950`)只有 `reload_scene_from_path`(场景专属),无通用 reload_resource。
- `Resource::reload_from_file()`(`resource.cpp:263-276`,用 `CACHE_MODE_IGNORE`+`copy_from`)存在,但 `_bind_methods`(`:733-762`)**未暴露** → GDScript 调不到。
- `ResourceLoader`(GDScript 侧,`core/core_bind.cpp:145-172`)只有 `has_cached`/`get_cached_ref`(只读)+ `load`(带 cache_mode),无"按 path 删缓存";`ResourceCache::clear()` 是 friend-only(`resource.h:197-215`),没 bind。

**正解**:用 `ResourceLoader.load(path, "", ResourceLoader.CACHE_MODE_REPLACE)` —— 读磁盘新版 `copy_from` 进旧 `Ref`(身份不变,reload_scene 内部同款机制,`resource_loader.cpp:559-594`)。或 `EditorFileSystem.update_file(path)` 触发 `resources_reload` 信号 → `reload_from_file`(让编辑器各持有者刷新)。⚠️ `load(CACHE_MODE_IGNORE)`(#14)只对**本次读**绕缓存、**不替换**缓存条目(其他持有者仍读旧版);要全局同步用 `REPLACE` 或 `update_file`。

---

## #17 ⚠️ `reload_scene_from_path` 自带 CACHE_MODE_REPLACE,不用先 scan

**现象**:AI 改了已打开的 `.tscn`,担心 `reload_scene` 读旧缓存,想先 `scan` 失效缓存再 reload —— 多此一举。

**根因(查源码)**:`EditorInterface.reload_scene_from_path` → `EditorNode::reload_scene` → `load_scene(p_path, true, ...)` 内部用 `ResourceLoader::load(lpath, "", ResourceFormatLoader::CACHE_MODE_REPLACE)`(`editor_node.cpp:4879`)—— 强制读磁盘新版 + `copy_from` 进旧 PackedScene(`resource_loader.cpp:590-593`)。第二道保险:若 `ResourceCache::has(lpath)`,`ps->replace_state(sdata->get_state())` + 同步 `last_modified_time`(`editor_node.cpp:4904-4911`)。

**正解**:改了**已打开**的 `.tscn` → 直接 `reload_scene_from_path(path)`,一步到位,别先 scan。⚠️ 仅限场景且必须**已打开**(`editor_node.cpp:7134` 未打开 `ERR_FAIL`);未打开的 `.tscn` 用 `scan`(走 `reload_from_file`)。

---

## #18 ⚠️ EditorDebuggerPlugin 不能 headless 实例化(纯逻辑要提取)

**现象**:想 headless `--script` 单元测试 `mcp_debugger.gd` 的 `parse_scene_tree` 等纯解析函数,`load("...mcp_debugger.gd").new()` 失败返回 null。

**根因(查源码)**:`EditorDebuggerPlugin`(及 `EditorPlugin` 等 editor 专属类)在 `class_db.cpp:603` `_instantiate_internal` 检查 editor 归属,headless 进程不是 editor,报 `Class 'EditorDebuggerPlugin' can only be instantiated by editor.`。`load` 本身成功(脚本编译 OK),但 `.new()` 拿不到实例。

**正解**:把要 headless 测的纯逻辑提取到独立脚本(`extends RefCounted` / `Node` —— 核心类实例化无限制)。godot-mcp 的 wire 解析提到了 `mcp_wire.gd`,`mcp_debugger` preload + 持有 `_wire` 实例 + 转发(`parse_scene_tree` / `parse_inspect_objects` 外部接口不变,`_on_debug_data` 和 `plugin.gd` 都不用改)。判断某 addon 脚本能否 headless new,先看它 `extends` 的是不是 editor 专属类。

---

## #19 ⚠️ Expression 是单表达式求值器(不支持语句)+ base CALL 安全风险

**现象**:eval 工具想执行 `var x = 5` / `if cond: ...` / 多行,报错;或担心 eval 安全。

**根因(查源码)**:`Expression` 类(`core/math/expression.{h,cpp}`)是**纯表达式求值器**,AST 只有 11 种节点(INPUT/CONSTANT/SELF/OPERATOR/INDEX/NAMED_INDEX/ARRAY/DICTIONARY/CONSTRUCTOR/BUILTIN_FUNC/CALL),**无赋值/变量声明/控制流**。`var`/`if`/`for` 等关键字被 tokenizer 当普通 IDENTIFIER → 当 base 的属性/方法访问(`var` → `base.var`),base=null 时报 "self can't be used because instance is null"。

**能力**:
- ✅ 算术/逻辑/比较、属性 `node.x`、方法 `node.foo()`、白名单函数(`sin`/`abs`/`Vector2()`/`instance_from_id` 等 ~100 个 Variant utility,`variant_utility.cpp`)、构造、`self`
- ❌ 赋值、`var`/`if`/`for`/`while`/`return`、多行、`await`

**安全**:
- 白名单**干净** —— `load`/`FileAccess`/`DirAccess`/`ResourceLoader`/`HTTP` 是 **GDScript-only** utility(`gdscript_utility_functions.cpp`),Expression **看不到** → 表达式本身**无文件/网络/资源加载**。
- 风险在 **CALL 节点**:`base.foo()` 或裸 `foo()`(=base.foo)能调 base 任意方法(`expression.cpp:1450-1455`,默认 `const_calls_only=false`)。base=Node 时能 `queue_free()`/`get_tree().quit()`/`get_node(...)`。`instance_from_id(id)` 在白名单(AI 知道任何 id 就能拿引用调方法)。
- 接受"改 game 状态"风险(AI 负责 + 超时),**不做**多行 eval(`GDScript.new()+reload` 会加文件/网络/shell,风险不值)。

**正解**:单表达式 eval 满足"灵活探针"。复杂逻辑 fallback:`call_node_method`(调现成方法)或 AI 改 game 代码 + 重 Play(自纠闭环),全程自动不手动。`const_calls_only=true` 只允许 const 方法(Node 上极少,能力削弱到没用,不推荐)。

---

## #20 ⚠️ reload_plugin 在 game 跑着时用会断 debugger session + reload 不完整(重启编辑器恢复)

**现象**:game 运行中调 `reload_plugin`(重载插件),之后 `ping_game`/`eval`/`screenshot`(模式②)全 timeout,**且新代码没生效**(`list_tools` 还是旧的)—— 即 `reload_plugin` 在 game 跑时**双重故障**。重启 game 不解决。

**根因**:`reload_plugin` 热重载 editor 插件时重建了 `EditorDebuggerPlugin`,但:
1. **撕断 debugger 连接**:正在跑的 game 的 RemoteDebugger peer 连旧(已销毁)session,模式①②全 timeout。
2. **reload 不完整**:plugin 重载了,但新 `.gd`(McpAssets/McpBridge)没真正加载(ResourceLoader 缓存 + debugger 断影响 reload 流程),`list_tools` 还是旧工具集。

**正解**:`reload_plugin` **绝不在 game 跑着时用**。正确流程(用新工具 `stop_scene`):`stop_scene`(停 game)→ `reload_plugin`(game 已停,安全 + 完整 reload)→ `/mcp reconnect` → `play_scene`(启 game)。如果已经在 game 跑时 reload 了(双重故障),**重启编辑器**是唯一恢复方式(plugin 全新 `_enter_tree` + 新代码加载 + debugger session 全新)。重启 game 不够。

---

## #21 ⚠️ `/mcp reconnect` 后 bridge 卡(旧 peer 僵尸)— 新连接抢占已修

**现象**:`/mcp reconnect` 重启 server.ts 后,所有经 bridge 的工具(`get_play_status` / `ping_game` / `list_tools` ...)全部 timeout;但直连 LSP 的 `get_diagnostics` 正常(editor 开着、LSP 在跑)—— 据此可快速判定是 bridge 通道(6510)问题,而非 editor 没开。

**根因**(查 `mcp_bridge.gd::_process`):bridge 是**单 peer** 设计(`_peer: StreamPeerTCP`),原 accept 逻辑是 `if _peer == null and _server.is_connection_available()` —— **只有 `_peer == null` 才 accept 新连接**。reconnect 重启 server.ts 时:
1. 旧 server.ts 的 socket 关闭,但 `StreamPeerTCP.get_status()` **不一定及时反映静默断开**(Godot 的 StreamPeerTCP 无内置 keepalive,FIN 半关/丢失都可能让 status 暂留 `CONNECTED`)。
2. `_peer` 还指向旧(僵尸)连接,`_peer != null` → 新 server.ts 的连接卡在 `TCPServer` 的 listen backlog,永远不被 `take_connection()`。
3. bridge 用僵尸 `_peer` 收发,所有 bridge call 在 server.ts 端 10s 超时。

**临时恢复**(未修时):`reload_plugin` —— 彻底重建 bridge(`_exit_tree` 停 TCP server + `_enter_tree` 重启,`_peer` 清空,新连接能 accept)。注意 game 跑着时别用(见 #20)。

**根治(已修)**:`mcp_bridge.gd::_process` 的 accept 改为**新连接抢占** —— `if _server.is_connection_available()` 时,无论 `_peer` 是否 null,都丢弃旧 peer(`disconnect_from_host` + `_pending.clear()` + `_recv.clear()`),再 `take_connection()` 接新的。MCP 单 client,新连接来 = 旧 client 走了/死了,接管永远正确。修复后 `/mcp reconnect` 不再卡。

---

## #22 ⚠️ `stop_scene`/`play_scene` 必须用 `call_deferred`(同步调 `EditorInterface.stop/play_*_scene` 崩 editor)

**现象**:调 `stop_scene` 后 **editor 进程整个崩**(bridge 6510 + LSP 6005 双 ECONNREFUSED),`stop_scene` 调用本身超时 10s。`play_scene` 在 game 已跑时(内部 stop+play)同样风险。

**根因**(查源码):`m_assets.stop_scene`/`play_scene` 原在 `@tool Node._process` 的**同步栈**上调 `EditorInterface.stop_playing_scene()` / `play_*_scene()`。这些调用**修改 editor 的 SceneTree**(`EditorNode::_project_run_stopped` → `hide_bottom_panel`、`GameView::_stop_pressed` → 关浮动 Window、`EmbeddedProcess::reset`),在主循环迭代节点列表时同步 free/remove 节点 → **use-after-free → editor SIGSEGV**(进程级死亡,不是 hang)。

**正解**:全改 `EditorInterface.call_deferred("stop_playing_scene")` / `call_deferred("play_main_scene")` 等。`call_deferred` 把调用推到本帧后(不在 `_process` 迭代中),FIFO 保证 stop 先于 play。**和 `reload_plugin`(`mcp_assets.gd:274`)同模式** —— `reload_plugin` 已为同类问题吃过亏并改用 `call_deferred`,`stop_scene`/`play_scene` 当时漏改。

**验证**:修复后 `play_scene`(重启 game,`was_restarted=true`)+ `stop_scene` 都不崩 editor;`get_play_status` 确认 game 停(`is_playing=false`)。

---

## #23 ⚠️ `_setup_session` 在 4.8 Play 时**不触发**(断点重放陷阱)

**现象**:断点重放挂 `_setup_session`(新 session 建立 → 重放),`set_breakpoint` 后 `play_scene`,但 game 拿不到断点(`_ready` 直跑完,`wait_for_breakpoint` 超时)。

**根因**(查源码):`_setup_session` 由 `create_session` 调(`editor_debugger_plugin.cpp:157`),而 `create_session` 只在 ① 新建 debugger tab(`editor_debugger_node.cpp:151`)② `add_debugger_plugin`(`:935`)时调。**Play 时 game 连的是现有 debugger(不新建 session)** —— `editor_debugger_node.cpp:405-410` 找一个 inactive debugger 复用并 `start()`。所以 `_setup_session` 不重新触发,挂在那里的重放/初始化对每次 Play **完全无效**。✅ 4.8 已核对:`setup_session` 仍只由 `create_session` 调(`editor_debugger_plugin.cpp:153/156`),行为不变。

**正解**:per-Play 同步改挂 `started` 信号(见 #24)。

---

## #24 ✅ per-Play 同步挂 `started` 信号(+ bridge 边沿检测备份)

**现象**:需要在每次 Play 时把数据(断点)同步给新 game 进程。

**根因**:`_setup_session` 不可靠(#23)。`ScriptEditorDebugger` 有 `started` 信号(`script_editor_debugger.cpp:2055`),game 连接、`set_pid` 处理完后 emit(`:436`),时机早于 game main loop。⚠️ 想走编辑器全局断点 map 的路**走不通**:`EditorDebuggerNode.set_breakpoint`(`:656`,进全局 map,play 时 `:433` 自动同步)**没 bind 到 GDScript**(`_bind_methods` 只 bind 了 `live_debug_*`,见 `:220-228`);而 `ScriptEditorDebugger.set_breakpoint`(`:1730`)内部就是 `_put_msg("breakpoint", [file, line, enabled])`,和手动 `session.send_message("breakpoint", ...)` **等价**(没有进全局 map 的魔法)。

**正解**:① `_connect_error_sniffer` 里 `sed.connect("started", _on_debugger_started)`,在 `_on_debugger_started` 里 `_replay_breakpoints`(发所有记录的断点)。② 备份:bridge `_process` 边沿检测 `debugger.has_active_session()` 从 inactive→active → `debugger.sync_breakpoints_to_game()`(防 `started` 偶发不触发)。⚠️ 断点 `file` 必须 `res://`(绝对路径永不命中且**静默**);`breakpoint` payload 顺序 `[file, line, enabled]`(file 在前),game 侧 `insert_breakpoint(data[1], data[0])` = `insert_breakpoint(line, file)`。

---

## #25 ⚠️ 断点打在 `_ready` 上,set→play→wait 同步来不及(用 break_execution / 运行中 set)

**现象**:`set_breakpoint` 打在 `_ready` 某行 → `play_scene` → `wait_for_breakpoint` 超时(`_ready` 已跑完)。

**根因**:`started` 信号同步的断点消息到达 game 时,`_ready`(一次性、瞬间执行完)可能已经跑完。Godot 源码自己都注释 *"Will arrive too late, how does the regular run work?"*(`editor_debugger_node.cpp:436`)。

**正解**:持续执行代码(`_process` / 事件处理 / 循环)`set→play→wait` 正常。调试 `_ready`:① `break_execution`(game 跑起来后主动暂停,再 step 进 `_ready` 调用栈);或 ② `play` 后**运行中** `set_breakpoint`(session active,立即发送)。⚠️ `_ready` 只跑一次,若已过则只能用 ①。

---

## #26 🚫 多线程步进不支持(Godot **4.8** 引擎层,纯 GDScript 插件绕不过)

**想做的事**:断点命中在非主线程(`WorkerThreadPool` / `Thread`)时,step into/over/out 步进那个线程。

**结论**:**Godot 4.8 引擎内部(C++)支持,但所有关键 API 都没 bind 到 GDScript,godot-mcp 作为纯 GDScript 插件无法实现。** ⚠️ **Godot 升级后此处必须重新核实** —— 若新版本给 `debug_data` 信号加了 thread_id 参数、或 bind 了 `send_message_threaded` / `select_thread`,本结论作废。✅ 4.8 已核对(源码 4.8-stable:`debug_data` 仍只 emit `(msg, data)`、`send_message` 仍固定 `Thread::MAIN_ID`、thread 选择仍是 private 未 bind),结论沿用;4.7.2 为维护版无变化;下次核实 = 4.9。

**根因(4.7.1 源码)**:
- **读端(拿命中线程 thread_id)**:`ScriptEditorDebugger::_parse_message(msg, p_thread_id, data)` 参数里有 thread_id,但 `emit_signal("debug_data", msg, data)` 时**丢弃了**(`script_editor_debugger.cpp:984`);`breaked`/`stack_dump`/`stack_frame_vars`/`stack_frame_var` 信号**全部无 thread 参数`;`EditorDebuggerPlugin::_capture(message, data, session_id)` 也无 thread。→ GDScript 无法知道命中线程。
- **写端(发带 thread 的命令)**:`EditorDebuggerSession::send_message(msg, data)` 只 bind 2 参,固定路由 `Thread::MAIN_ID`(`editor_debugger_plugin.cpp:54`);带 thread 的 `_put_msg(msg, data, thread_id)` 是 **private 未 bind**(`script_editor_debugger.h:290`);`debug_step/next/out/continue` 用 `debugging_thread_id` 路由但也都 **private 未 bind**(`script_editor_debugger.cpp:120-160`)。→ GDScript 发不出带 thread 的命令。
- **死结**:非主线程命中断点时只轮询自己的消息队列(`remote_debugger.cpp:439-442`,命中线程才建队列);`send_message` 默认路由主线程队列 → 主线程没在断点 → 命中线程死等空队列 → **死锁**。

**正解**:MVP 只支持主线程(单线程游戏全覆盖)。要支持必须改 Godot C++ 源码(`_bind_methods` 给 `debug_data` 加 thread_id + bind `send_message_threaded`,或 bind `get_debugging_thread_id`/`select_thread`)+ 重新编译,提 PR 或自定义 build。

---

## #27 🚫 运行时修改局部变量不支持(Godot **4.8** 协议+接口+marshalling 三层都缺)

**想做的事**:断点暂停时改某个函数 local 变量的值,继续跑看效果。

**结论**:**Godot 4.8 没有任何写回暂停帧 local 变量的路径,纯 GDScript 插件无法实现** —— 连 Godot 自己的编辑器 Local 面板都改不了(伪对象 id=0)。⚠️ **Godot 升级后此处必须重新核实** —— 若新版本加了 `set_stack_frame_variable` 协议消息 / `ScriptLanguage::debug_set_stack_level_*` 虚函数,本结论作废。✅ 4.8 已核对(源码 4.8-stable:仍无 `set_stack_frame_variable` 协议消息、无 `debug_set_stack_level_*` 虚函数),结论沿用;4.7.2 为维护版无变化;下次核实 = 4.9。

**根因(4.7.1 源码,三层全缺)**:
- **协议层**:stock debug 消息只有 13 个(`step`/`next`/`out`/`continue`/`break`/`get_stack_dump`/`get_stack_frame_vars`/`reload_scripts`/`reload_all_scripts`/`breakpoint`/`set_skip_breakpoints`/`set_ignore_error_breaks`/`evaluate`,`remote_debugger.cpp:459-618`),**没有任何 `set_*` 变量消息**。
- **接口层**:`ScriptLanguage` 只暴露 `debug_get_stack_level_locals/members/globals`(纯虚**只读**),**没有 `debug_set_stack_level_*` 对偶**(`script_language.h:429-436`)。GDScript 内部能读 VM 栈(`CallLevel::stack[]`)但没暴露写接口。
- **editor UI 假象**:Local/Member 面板的变量塞进**伪对象**(`ObjectID=0` 硬编码,`editor_debugger_inspector.cpp:161-164`);编辑发 `scene:set_object_property [0, "Locals/x", value]` → game 端 `ObjectDB::get_instance(0)` 找不到 → **静默丢弃**(`scene_debugger.cpp:747-771`)。
- **evaluate** 受 Expression 限制(Token 列表无赋值 `=`,不支持语句,`expression.h:61-82`)。

**正解/折中**:
- 函数 **local 变量**:**无法改**。
- 对象 **member / global / autoload** 变量:**能改**,走 `set_node_property`(真实 ObjectID,现有工具)—— 这条路 Godot 支持(`SceneDebugger::_set_object_property` 对真实 ObjectID 生效)。
- 要改 local 必须改 Godot C++ 源码(新协议消息 + `ScriptLanguage` set 虚函数 + GDScript 写 `CallLevel::stack[]`)+ 重新编译。

---

## #28 ⚠️ Godot 4.8 把 LSP warning 类型从消息前缀移到 `code` 字段

**现象**:升级 4.8 后 `get_diagnostics` 的 warning 行不再显示 `[UNUSED_VARIABLE]` 标签,structuredContent 里 `code` 为空(4.7 正常)。

**根因**:4.7 及更早的 GDScript LSP 把 warning 类型拼在 message 前缀(`"(WARNING_NAME): human text"`),LSP 的 `code` 字段为空;4.8 反过来 —— `code` 填类型名,message 变成纯人类可读文本。

**正解**:`lsp_client.ts::convertDiagnostic` 先取 `d.code`,取不到再回退解析 `(NAME):` 前缀 —— 两种版本都能拿到 code。以后大版本升级再核对一次 LSP 字段语义(见 `tests/e2e/case_diagnostics.md`)。

---

## #29 ⚠️ `DirAccess.get_modified_time` 在 Godot 4.x 不存在(静默中止整个函数)

**现象**:editor Output 面板出现 `SCRIPT ERROR: Invalid call. Nonexistent function 'get_modified_time' in base 'DirAccess'`(来自 `mcp_assets.gd::_prune_temp`);工具本身仍返回成功,所以从 MCP 返回值看不出来 —— 但临时文件的滚动清理实际一直没生效。

**根因**:`FileAccess.get_modified_time(path)` 才是 ClassDB 绑定的静态方法(`core/io/file_access.cpp`,`ClassDB::bind_static_method("FileAccess", …)`);`DirAccess` 没有该方法(Godot 4.x 都没有)。GDScript 调不存在的方法会抛 SCRIPT ERROR 并**中止当前函数**,不会让调用方报错。

**正解**:用 `FileAccess.get_modified_time("user://" + fname)`(`mcp_runtime.gd::_prune_temp` 一直是这么写的)。排查 `@tool` 静默失败先看 editor Output(红线 #10)。

---

## 调试技巧

- **看真实格式**:headless 跑场景抓 game 输出,对照解析逻辑 —— `--headless --quit-after N`(注意 headless 的 stdout 合流,见 #1 的误导)。
- **collector_status**:调它看 error collector 当前状态(capture 方式 / buffered_errors / last_error)。
- **ping_game**:链路探活,排除"是不是 game 没连上"。
