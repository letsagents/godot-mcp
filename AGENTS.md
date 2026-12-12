# AGENTS.md — 跨工具项目指令(给 AI 助手)

本项目是 **Godot MCP Bridge**:让 AI 客户端拿到 Godot **运行时反馈**(错误 / 场景树 / 节点属性 / 截图),实现 AI 自纠闭环。你(AI 助手)在这个项目里改代码时,遵守本文件。本文件是跨工具指令(Codex / Cursor / Copilot / Gemini 等共用);Claude Code 经 `CLAUDE.md` 的 `@AGENTS.md` import 读到。

> 深度原理见 `docs/`。本文件是**红线 + 速查**,不是教程。

## 项目结构(改代码前先认路)

```
addons/godot-mcp/        # Godot editor 插件(GDScript, @tool)
  plugin.gd             # EditorPlugin 入口;装配四件套 + 自注册 autoload
  plugin.cfg            # 插件元数据(name/version)
  mcp_debugger.gd       # EditorDebuggerPlugin;模式①②的 editor 侧枢纽(连 debug_data 信号)
  mcp_bridge.gd         # TCP hub(127.0.0.1:<port>);连 TS server,分发工具调用。port 由 plugin.gd::_resolve_bridge_port 定(env GODOT_MCP_BRIDGE_PORT > ProjectSettings godot_mcp/bridge_port > 默认 6510)
  mcp_wire.gd           # wire 解析(parse_scene_tree/inspect_objects/error_data + variant 编解码);RefCounted,从 debugger 提取供单测
  error_collector.gd    # 结构化 error 缓冲区(get_runtime_errors 数据源)
  output_collector.gd   # print 日志缓冲区(get_console_output 数据源,对标 error_collector)
  mcp_runtime.gd        # game 侧 mcp: capture(模式②,被 plugin.gd 自注册为 autoload)
  mcp_assets.gd         # editor 期 API 大本营(模式③:素材族 list/get/slice/describe + 效能族 reload_*/refresh/play_scene 等,不经 game)
mcp-server/server.ts    # MCP server(TypeScript);暴露工具给 MCP 客户端,转发到 bridge(改完 npm run build)
tests/                  # 测试:gdscript/ 单元(run_all.gd 入口)+ e2e/ 大模型驱动 case + assets/ 测试素材
check.sh / check.bat    # 本地一键 CI:build server + 语法检查所有 .gd + run_all.gd 单测(LF/CRLF 各自正确)
.mcp.json               # MCP 客户端配置(Claude Code 用,进 git;command: godot-mcp + GODOT_MCP_BRIDGE_PORT 匹配 bridge 端口;Codex / DeepSeek Harness 配置见 mcp-server/README)
docs/                   # 深度文档(架构 / 工具 / 加工具 / 踩坑)
project.godot + main.tscn  # dev 测试项目(测插件用)
```

链路(模式①② 运行时反馈):`MCP client ←stdio→ server.ts ←TCP:<port>→ mcp_bridge ←debug 协议→ game`。
模式③(editor 期 API):`MCP client ←stdio→ server.ts ←TCP:<port>→ mcp_bridge → mcp_assets(editor API)`,**不经 game、不用 Play**。
(<port> 可配,见"环境 → 端口与多 editor 隔离")

## ⭐ 架构红线:加任何工具,先判走哪条捕获模式

本项目最容易搞错的地方。**三类模式,适用场景不同:**

### 模式 ① — editor 侧 `debug_data` 信号(被动收 game 发来的消息)

- **适用**:game 主动发、editor 收的**硬编码无前缀**消息。`"error"`、`"scene:scene_tree"`、`"scene:inspect_objects"`。
- **做法**:在 `mcp_debugger.gd::_on_debug_data` 的 `match` 加分支 → 解析 → 推给 collector 或 bridge。
- **拿 sed 句柄**:`_setup_session` 已用 `add_session_tab` + 两层 `get_parent()` 拿到 `ScriptEditorDebugger` 并连了 `debug_data`。**新消息直接在 `_on_debug_data` 加分支,不用重新连信号。**

### 模式 ② — `mcp:` capture(需要在 game 进程执行)

- **适用**:必须在 game 里做的操作(如截图,要 game 的 viewport)。
- **做法**:① `mcp_bridge.gd::_handle_call` 加分发;② `mcp_debugger.gd::send_to_game`(已通用)发 `mcp:<kind>`;③ **改 `mcp_runtime.gd::_capture`**(game 侧处理);④ game `EngineDebugger.send_message("mcp:<kind>_result", ...)` 回;⑤ `mcp_bridge.gd::on_game_message` 收。

### 模式 ③ — editor 期 API(不经 game)

- **适用**:编辑期操作 —— 查询/操作项目资源(素材工具族 `list_assets` 等),数据来自 editor 单例(`EditorFileSystem` / `ResourceLoader`),不需要 game 运行。
- **做法**:`mcp_bridge.gd::_handle_call` 加 case → 直接调 editor 侧组件(`mcp_assets` 等)→ 返回。和 `collector_status` / `list_tools` / `get_runtime_errors` 同类(bridge 本地执行)。**不经 debug 协议、不碰 autoload、不用 re-Play、不用 Play。**
- **⚠️ @tool 脚本调 editor API 必须 typed cast**(`var dir: EditorFileSystemDirectory = d`)—— untyped 返回 String/StringName 静默失效、enum in Dictionary 静默失败。见 `docs/pitfalls.md` #10/#11/#12。

### 模式 ④ — LSP 独立通道(特例,仅 `get_diagnostics`)

- **适用**:编辑期静态诊断(语法+类型+warning)。数据源是 Godot 内置 GDScript LSP(127.0.0.1:6005),**不经 bridge、不经 game、不走 debug 协议**。
- **做法**:**server.ts 直连 LSP**(`mcp-server/lsp_client.ts`),不走 mcp_bridge。只改 server.ts(registerTool + LSP client),**不动 bridge / autoload / plugin**。
- **为什么独立**:@tool 拿不到 `GDScriptParser`/`Analyzer`(全没 bind),唯一能拿 warning 的现成通道是 LSP(它在 editor 进程、`EngineDebugger` active);warning 被 `gdscript.cpp:872` 的 `EngineDebugger::is_active()` 门控,子进程 / `--check-only` 都拿不到。
- **依赖**:要 editor 开着(LSP 是 editor plugin,自动启)。

### 决策树

```
新工具的数据 = game 主动发的现成 debug 消息?(error / scene:*)
  是 → 模式 ①(_on_debug_data 加分支,不改 autoload)
  否,要在 game 里执行/采集 → 模式 ②(改 mcp_runtime.gd,走 mcp: capture)
  否,数据来自 editor(项目资源/编辑期) → 模式 ③(bridge 直接调 editor API,不经 game)
```

### 改动清单

- 模式 ① 工具:`mcp_debugger.gd`(_on_debug_data 分支 + 解析)+ `mcp_bridge.gd`(_handle_call + on_xxx)+ `server.ts`(工具)= **三处**
- 模式 ② 工具:上述三处 **+ `mcp_runtime.gd`** = **四处**
- 模式 ③ 工具:editor 侧组件(如 `mcp_assets.gd`)+ `plugin.gd`(装配)+ `mcp_bridge.gd`(_handle_call case)+ `server.ts`(工具)。**不改 mcp_runtime/autoload,不用 re-Play。**

## ⭐ 
(改代码时一眼避坑)

1. **❌ 别用"读 editor Output 面板"抓 error** → ✅ error 走 `"error"` 消息进 **Debugger 面板**,不进 Output(Output 只有 print)。用 `debug_data` 信号收 `"error"`。
2. **❌ 别指望 `_capture` 抓 error / scene:*** → ✅ 这些是硬编码无前缀消息,有专属 handler,`_capture` 永远拦不到。用 `debug_data` 信号。
3. **✅ `debug_data` 信号能连** —— `ScriptEditorDebugger` 的 `debug_data` 信号是稳定的 C++ 绑定(详见 `docs/pitfalls.md` #3)。通过 `add_session_tab` + 两层 `get_parent()` 拿 sed。
4. **❌ 别把 `view_flags=0` 当 hidden** → ✅ Node / Window-root 无 `is_visible`,flags 恒 0。只在 `has_visible_method`(bit 2)置位时才判可见性。
5. **❌ 别直接 `JSON.stringify` 属性 Variant 值** → ✅ Vector2 / Color / NodePath 等会炸。用 `var_to_str`(见 `mcp_wire._variant_to_jsonable`)。
6. **⚠️ 改了 `mcp_runtime.gd` 必须 re-Play** → autoload 只在 game 启动加载;重载插件不够,要停 game 重跑。
7. **❌ 别输出 inspector 分组标题** → ✅ 过滤 `usage & (PROPERTY_USAGE_CATEGORY | GROUP | SUBGROUP)`(否则 "Label = null" 误导)。
8. **⚠️ debug 协议单消息 8 MiB 硬上限,超限静默丢** → 大 payload(截图等)走"存文件传路径",别 base64 过 debug 协议(见 screenshot 方案 C)。
9. **⚠️ editor 中文界面节点名会本地化** → 定位 UI 节点用内容 / 类型匹配,别 `find_child("Output")`。
10. **⚠️ @tool 脚本的 error 不进 `get_runtime_errors`** → 调试 @tool(mcp_assets/bridge/debugger/plugin)看 **editor Output 面板**。见 pitfalls #10。
11. **⚠️ @tool 下 untyped 方法返回 String/StringName 静默失效** → typed cast(`var dir: EditorFileSystemDirectory = d`)。int 返回正常,String/StringName 不正常。见 pitfalls #11。
12. **⚠️ `EditorFileSystemDirectory.get_file_uid` 没 bind 到 GDscript**(有 C++ 但未暴露) → 调它静默失败(4 方案全挂,Parse Error 是信号)。用 `ResourceUID.path_to_uid(path)` 绕过(path → "uid://...")。见 pitfalls #12。
13. **⚠️ @tool 下 Dictionary `values()`/`keys()`/`dict[key]` 静默失效**(不只 String/StringName,Dictionary 容器方法也中) → 避开遍历,用 `get(key)` 逐个或换 Array。见 pitfalls #13。
14. **⚠️ `ResourceLoader.load` 缓存**:同 session 工具 A 写、工具 B 读同 .tres,B 读到旧缓存 → 用 `ResourceLoader.load(path, "", CACHE_MODE_IGNORE)`。见 pitfalls #14。
15. **⚠️ `reimport_files` 对 .tres/.tscn 无效**(只对 importer 资源 .png/.wav/.glb) → 打印 BUG 错误静默跳过。刷 .tres 用 scan / reload_resource。见 pitfalls #15。
16. **⚠️ 无"单资源 reload"API**(`Resource.reload_from_file` 未 bind) → 用 `load(path,"",CACHE_MODE_REPLACE)` 或 `EditorFileSystem.update_file`。见 pitfalls #16。
17. **✅ `reload_scene` 自带 `CACHE_MODE_REPLACE`+`replace_state`** → 改已打开的 .tscn 直接 reload,不用先 scan(⚠️ 仅限已打开场景)。见 pitfalls #17。
18. **⚠️ `EditorDebuggerPlugin` 不能 headless `new()`**(要 editor) → 纯逻辑提取到 `mcp_wire.gd`(RefCounted) 供单测;换 Godot 二进制重跑 run_all.gd 跨版本守门。见 pitfalls #18。
19. **❌ 别做多行 eval / 完整语句** → `Expression` 只支持表达式(无 var/if/赋值);`GDScript.new()+reload` 会加文件/网络/shell 风险。复杂逻辑用 call_node_method 或改代码重 Play。见 pitfalls #19。
20. **⚠️ `reload_plugin` 绝不在 game 跑着时用** → 断 debugger session + reload 不完整(重启编辑器才恢复)。流程:stop_scene → reload_plugin → reconnect → play_scene。见 pitfalls #20。
21. **✅ 客户端重连 MCP(如 Claude Code 的 `/mcp reconnect`)后 bridge 卡已修(新连接抢占)** → 旧:单 peer + `_peer == null` 才 accept,僵尸 peer 阻塞新连接(reconnect 后经 bridge 的工具全 timeout,只有直连 LSP 的 `get_diagnostics` 正常);新:`is_connection_available()` 时无条件丢旧 peer(`disconnect_from_host` + clear `_pending`/`_recv`)接新的。MCP 单 client,新连接接管永远正确。见 pitfalls #21。
22. **⚠️ `stop_scene`/`play_scene` 必须用 `call_deferred`** → 同步调 `EditorInterface.stop/play_*_scene` 在 `_process` 栈上改 SceneTree(`hide_bottom_panel` + 关浮动 Window)→ use-after-free → **editor SIGSEGV(进程崩)**。和 `reload_plugin` 同坑(`mcp_assets.gd:274` 先例已用 call_deferred,stop/play 漏改)。见 pitfalls #22。
23. **⚠️ `_setup_session` 在 4.8 Play 时不触发** → 只 editor 启动 / 插件注册时触发一次(`create_session` 只在新建 debugger tab `editor_debugger_node.cpp:151` / `add_debugger_plugin :935` 时调;Play 时 game 连**现有** debugger 不新建 session)。断点重放 / per-Play 初始化**别挂 `_setup_session`**。见 pitfalls #23。
24. **✅ per-Play 同步挂 `ScriptEditorDebugger` 的 `started` 信号** → game 连接 `set_pid` 后 emit(`script_editor_debugger.cpp:436`),早于 main loop。在 `_connect_error_sniffer` 里 `sed.connect("started", _on_debugger_started)`;备份:bridge `_process` 边沿检测 `has_active_session()` inactive→active → `sync_breakpoints_to_game()`。⚠️ 断点 `_ready` 同步可能来不及(见 pitfalls #25);`EditorDebuggerNode.set_breakpoint` 没 bind GDScript 走不通,`ScriptEditorDebugger.set_breakpoint` 内部即 `_put_msg`,与 `send_message` 等价;断点 `file` 必须 `res://`,payload `[file,line,enabled]` file 在前。见 pitfalls #24。
25. **🚫 多线程步进 + 修改局部变量:Godot **4.8** 引擎不支持,插件层做不了** → 多线程:thread_id 信号丢弃(`script_editor_debugger.cpp:1020`)+ `send_message` 固定主线程 + `_put_msg`/`debug_step` private 未 bind(pitfalls #26);修改 local:协议无 set 消息 + 接口无 set 虚函数 + editor 面板伪对象 id=0 假象(member/global 能改用 `set_node_property`,pitfalls #27)。⚠️ **Godot 升级后必须重查**(新版若 bind thread API / 加 set 协议消息则作废)。✅ 4.8 已重查(源码 4.8-stable:`debug_data` 仍无 thread_id、`send_message` 仍固定 MAIN_ID、无 locals 写接口),结论沿用;下次重查 = 4.9。

## 验证流程(每次改完代码)

**一键自检**(编译 server + 语法检查所有 .gd + 单元测试,改完代码先跑):
```bash
GODOT="$GODOT_PATH/Godot_v4.8-stable_win64_console.exe" ./check.sh        # Linux/macOS(LF)
set "GODOT=%GODOT_PATH%\Godot_v4.8-stable_win64_console.exe" && check.bat   # Windows(CRLF)
```
⚠️ check.sh 必须 LF、check.bat 必须 CRLF,别交叉用(换行符错脚本会跑挂)。

**手动单步**(脚本挂了 / 只想跑某一步):
- TS 编译:`cd mcp-server && npm run build`
- 单文件语法检查:`<godot> --headless --check-only --script res://addons/godot-mcp/<file>.gd`
- 单元测试:`<godot> --headless --path . --script res://tests/gdscript/run_all.gd`

**启动 editor(AI 自动,不用手动开 + 不用说"已打开")**:
```bash
"$GODOT_PATH/Godot_v4.8-stable_win64_console.exe" --path "E:/WorkSpace/godot-mcp" -e   # 配 run_in_background
```
- `--path <项目目录>` + `-e`(=`--editor`):打开**编辑器**(非运行游戏)。console 版后台跑(能看插件 print/error,排查 @tool 红线 #10);日常可用 GUI 版(同目录无 `_console` 后缀的可执行,无控制台窗口)。
- **editor 一开即就绪(三件自动)**:`project.godot` 已 `enabled` godot-mcp → 插件自动启用 → bridge 自动 listen 6510 → server.ts 自动重连(不用手动重连)。
- **AI 流程**:启动(background)→ `sleep 7` → `list_tools` 验证连上(返回工具列表即 ready)→ 接"端到端"验证。

**端到端**(MCP 链路真跑,脚本覆盖不到):editor 开着(见上)→ 改了插件 `.gd` 用 `reload_plugin` 工具(会断 MCP,Claude Code 用 `/mcp reconnect` 重连,其他客户端重启即可;红线 20/21)→ 测运行时工具先 `play_scene`(改了 `mcp_runtime` 必须重 Play,红线 6)→ 调工具验证。详见 `tests/e2e/`。

## 代码风格(照搬现有代码)

- **GDScript**:`@tool` 用于 editor 进程脚本(plugin/debugger/bridge/collector/**assets**);`mcp_runtime.gd` 非 @tool(game 进程)。tab 缩进。注释讲"为什么"不是"是什么"。跨脚本引用不强制类型(避免循环 preload,duck-typing)。
- **TypeScript**:`server.ts` 单文件;`zod` 定义工具参数;工具返回 `{content:[{type:"text"|"image", ...}]}`。
- **新增工具对齐**:`mcp_bridge.gd::_handle_call` 的 `match` 加 case → `list_tools` 数组加工具名 → `server.ts` 加 `server.registerTool(...)`(⚠️ MCP SDK **v2 已移除** `server.tool(...)` 变参 API,必须用 `registerTool`;import:`McpServer` 来自 `@modelcontextprotocol/server`、`StdioServerTransport` 来自 `@modelcontextprotocol/server/stdio`)。

## wire 格式速查(解析时对照源码)

- **error**(`OutputError`):`data[4]file [5]func [6]line [7]error条件 [8]descr(空用[7]) [9]warning [10]帧数×3 [11..]每帧3元素` — 见 `error_collector.gd::push_error_data`
- **scene_tree**:扁平深度优先,每节点 `[child_count, name, type, id(ObjectID), scene_file_path, view_flags]`,靠 child_count 重建 — 见 `mcp_wire.gd::parse_scene_tree`(mcp_debugger 转发)
- **inspect_objects**:对象数组,每个 `[id, class_name, props]`,prop `[name, type, hint, hint_string, usage, value]` — 见 `mcp_wire.gd::parse_inspect_objects`
- **set_object_property**(模式①):`scene:set_object_property [id, prop, value]` **fire-and-forget**(无响应 + 静默失败)→ bridge 连发 `scene:inspect_objects` 回读验证。无效 id 发 `remote_selection_invalidated`(bridge 监听,引导重拿 id) — 见 `mcp_bridge._handle_set_node_property`
- **call**(模式②):`mcp:call [call_id, object_id, method, args]` → game `instance_from_id.callv` → `mcp:call_result [call_id, ret, err]` — 见 `mcp_runtime._do_call`

## 关键 API 速查

- 拿 `ScriptEditorDebugger`:`session.add_session_tab(Control)` → `tab.get_parent().get_parent()`(参考 `script_editor_debugger.cpp:2114-2115`)
- editor → game 发消息:`session.send_message("mcp:<kind>", [data])` 或 `"scene:request_scene_tree"` / `"scene:inspect_objects"`
- autoload 自注册:`ProjectSettings.set_setting("autoload/McpRuntime", "*res://addons/godot-mcp/mcp_runtime.gd")` + `save()`(`plugin.gd` 已做)
- 模式③ editor API:**素材族** `EditorInterface.get_resource_filesystem()`(list_assets)、`Image.load_from_file(globalize(res://))` + `get_image`/`get_region`/`save_png`(get_image_png/slice)、`SpriteFrames` API(describe)、`ResourceSaver.save`(slice 产物)、`ResourceLoader.load(path, "", CACHE_MODE_IGNORE)`(describe 读 slice 产物);**效能族** `EditorFileSystem.scan()`(refresh)、`EditorInterface.reload_scene_from_path`(reload_scene)、`ResourceLoader.load(path,"",CACHE_MODE_REPLACE)`(reload_resource)、`set_plugin_enabled`(reload_plugin)、`play_main_scene`/`stop_playing`(play/stop_scene)。**@tool 下先 typed cast,避 #11/#13**。

## 环境

- Godot 安装目录:`$GODOT_PATH`(如 `D:\Godot`,全局环境变量,配好重启终端生效);可执行:`$GODOT_PATH/Godot_v4.8-stable_win64_console.exe`(版本号随 Godot,升级改 AGENTS.md 对应处)
- Godot 源码(参考):本地 git 完整克隆的 godotengine/godot 仓库(路径因人而异,不在此写死,问用户或看会话记忆)。master 跟踪 upstream,要最新变更直接 `git pull`;查 4.8.x 精确行为可 checkout `4.8-stable` tag。⚠️ 文档/注释内的源码行号多为 4.7.1 时标注,master(4.9 dev) 比 4.8 漂移大,以符号名搜索为准
- 用户 Godot 是**中文界面**
- **端口与多 editor 隔离**:bridge 的 TCP 端口可配,解析在 `plugin.gd::_resolve_bridge_port`(优先级:env `GODOT_MCP_BRIDGE_PORT` > `ProjectSettings godot_mcp/bridge_port` > 默认 `6510`)。`server.ts` 读同名 env 决定连哪个端口。**多 editor 并行**(如本项目 dev `6511` + 真实游戏项目 `6510`):每个项目在 `project.godot` 设不同 `[godot_mcp] bridge_port`,各自的 MCP 客户端配置(Claude Code 用 `.mcp.json`)用匹配的 `GODOT_MCP_BRIDGE_PORT` env。⚠️ bridge 是**单 client**(新连接抢占旧 peer,红线 21),一个端口同一时刻只服务一个客户端。

## 不要做

- 不要为了"抓 error"去读 Output 面板或注册 capture(红线 1、2)
- 不要把截图 base64 塞进 debug 协议消息(8 MiB 上限,红线 8)
- 不要在没 re-Play 的情况下测 mcp_runtime 改动(红线 6)
- @tool 下不要遍历 Dictionary(`values`/`keys`/索引静默失效,红线 13);模式③工具 A 写、B 读同资源,B 用 `CACHE_MODE_IGNORE`(红线 14)
- 不要在 game 跑着时 reload_plugin(断 debugger session + reload 不完整,重启编辑器才恢复,红线 20);reload 前先 stop_scene
