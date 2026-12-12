# 架构

## 目标

让 AI(Claude Code)拿到 Godot **运行时反馈**,实现 AI 自纠闭环:

```
看错误 → 定位节点 → 查属性 → 看画面 → 改代码 → 重跑
```

现有 Godot × AI 方案大多只做静态分析(读项目文件),看不到"代码跑起来到底对不对"。本项目补上运行时这一层。

## 链路

模式 ①②(运行时反馈,经 game):
```
Claude Code ←─stdio─→ server.ts ←─TCP:6510─→ [Godot editor] mcp_bridge ←─debug 协议─→ running game
```
模式 ③(editor 期素材,不经 game):
```
Claude Code ←─stdio─→ server.ts ←─TCP:6510─→ [Godot editor] mcp_bridge → mcp_assets(EditorInterface/ResourceLoader)
```

四个独立角色,两个进程边界:

| 角色 | 进程 | 语言 | 职责 |
|---|---|---|---|
| `server.ts` | Node(Claude Code 侧) | TypeScript | MCP server,暴露工具给 Claude,stdio ↔ TCP 翻译 |
| `mcp_bridge.gd` | Godot editor | GDScript(@tool) | TCP hub(127.0.0.1:6510),分发工具调用,关联请求-响应 |
| `mcp_debugger.gd` | Godot editor | GDScript(@tool) | EditorDebuggerPlugin,两大捕获模式的 editor 侧枢纽 |
| `mcp_runtime.gd` | Godot game | GDScript | game 侧 `mcp:` capture 处理器(模式②,被自注册为 autoload) |
| `mcp_assets.gd` | Godot editor | GDScript(@tool) | editor 期素材查询(模式③:list_assets/get_image_png/slice/describe) |

辅助:`plugin.gd`(装配四件套 + 自注册 autoload)、`error_collector.gd`(error 缓冲)。

## 三类捕获模式 ⭐(核心方法论)

工具按数据来源分三类。模式 ①② 经 debug 协议与 game 交互(运行时反馈);模式 ③ 直接调 editor API(编辑期,不经 game、不用 Play)。前两类由 Godot debug 协议消息的两类决定:

| 消息类 | 例子 | editor 侧怎么收 |
|---|---|---|
| **(a) 硬编码无前缀** | `error`、`scene:scene_tree`、`scene:inspect_objects` | `_parse_message` 路由到专属 `_msg_*` handler;自定义 plugin 的 `_capture` **拦不到** |
| **(b) capture 前缀** | `mcp:*`、`scene:click_ctrl` 等 | 无硬编码 handler 时走 `plugins_capture`,声明了 `has_capture` 的 plugin 能收 |

关键洞察:类 (a) 消息虽然 `_capture` 拦不到,但 `ScriptEditorDebugger._parse_message` 在**第一行**就 `emit_signal("debug_data", msg, data)`(`script_editor_debugger.cpp:984`)——**所有**消息都过这里。这就是两条捕获模式的来源:

### 模式 ① — editor 侧 `debug_data` 信号(收 game 发来的类 (a) 消息)

适用:game 主动发、editor 收的现成 debug 消息(error / scene_tree / inspect_objects)。

实现:
- `_setup_session` 里 `add_session_tab(Control)` → 两层 `get_parent()` 拿到 `ScriptEditorDebugger`(它不暴露引用,这是唯一途径)→ `connect("debug_data", _on_debug_data)`。
- `_on_debug_data(msg, data)` 按 `msg` 分发:解析 wire → 推给 collector(error)或 bridge(scene_tree/inspect)。
- **不用碰 autoload**。

### 模式 ② — `mcp:` capture(在 game 进程执行)

适用:必须在 game 里做的操作(截图要 game 的 viewport)。

实现:
- editor `session.send_message("mcp:<kind>", [call_id, ...])` → game `mcp_runtime._capture(<kind>, data)`(前缀已 strip)处理 → `EngineDebugger.send_message("mcp:<kind>_result", [call_id, result])` 回 → editor `_capture` → `bridge.on_game_message`。
- **必须改 `mcp_runtime.gd`**(game 侧)。

### 模式 ③ — editor 期 API(不经 game)

适用:编辑期操作 —— 查询/操作项目资源(素材工具族 `list_assets` 等),数据来自 editor 单例(`EditorFileSystem` / `ResourceLoader` / `EditorInterface`),不需要 game 运行。

实现:
- `mcp_bridge.gd::_handle_call` 加 case → 直接调 `mcp_assets` 等 editor 侧组件 → 返回结果。和 `collector_status` / `list_tools` / `get_runtime_errors` 同类(bridge 本地执行,不经 session/game)。
- **不经 debug 协议,不碰 autoload,不用 re-Play,不用 Play**。
- ⚠️ @tool 脚本调 editor API 必须 **typed cast**(`var dir: EditorFileSystemDirectory = d`)—— untyped 方法返回 String/StringName 会静默失效;enum 返回值在 Dictionary 里也静默失败。见 pitfalls #10/#11/#12。

### 决策树

三类模式的完整判断决策树见 `AGENTS.md`(架构红线段)。一句话:game 主动发的现成消息 → 模式 ①;要在 game 里执行/采集 → 模式 ②(改 `mcp_runtime.gd`);数据来自 editor(项目资源/编辑期) → 模式 ③(bridge 直接调 editor API,不经 game)。

## 请求-响应关联(三种)

| 工具类型 | 关联方式 | 例 |
|---|---|---|
| `mcp:` 工具 | call_id 嵌入 payload,game 回时带回 | ping、screenshot |
| scene 系列 | game 响应不带 call_id,bridge 按 `_pending` 的 tool 名匹配 | get_scene_tree、inspect_node |
| 错误 | 无往返,editor 被动收 + 缓冲,AI 主动拉取 | get_runtime_errors |

## Transport 决策:debug 协议(非 socket)

要点:debug 协议是 socket 的严格上位集——scene tree / 错误 / 双向命令全是现成的,socket 要全自造;且零侵入用户项目(只装 EditorPlugin),4.0→4.8 API 零破坏。

## 设计哲学:组合架构(为什么不是单体)

本项目是 **Node server(server.ts)+ GDScript bridge/probe** 的组合,不是"一个 addon 全包"的单体。这是有意识的架构选择,不是妥协:

| 维度 | 组合(本项目) | 单体(一个 GDScript addon 全包) |
|---|---|---|
| 关注点分离 | MCP 协议层(TS)↔ Godot 适配层(GDScript),职责清晰 | 协议 + 适配 + HTTP server 全揉进 GDScript |
| 各用最合适的工具 | 协议用 TS(MCP SDK + zod + 类型);适配用 GDScript(@tool + editor API) | 全 GDScript(含不擅长的 HTTP/JSON-RPC/并发) |
| 韧性 | server 崩了 editor 不死;editor 重载 plugin 不影响 server | editor 关 = MCP 死;@tool 异常炸 server |
| 可替换 | server.ts 未来可换语言,bridge 不变(协议稳定) | 协议层和 Godot 死绑 |

**代价**:多一个进程(Node)、多一跳 IPC(TCP)、多一份配置(端口)。换来协议层成熟(MCP SDK)、解耦、zod 校验。这是"部署便利 vs 工程稳健"的取舍 —— 单体对非开发用户更友好(装 addon 即用),组合对长期可维护、可测试、可演进更扎实。

**组合的核心红利:能力按类型分层落位**(以 `simulate_input` / `await_condition` 为例):
- **game 侧能力**(要碰 game 的 `Input`/Viewport/节点)→ 走模式②,落 `mcp_runtime.gd`(probe)。例:`simulate_input` 调 `Input.parse_input_event`。
- **编排能力**(组合已有能力的时序/控制流)→ 落 `server.ts`,不动 game/bridge。例:`await_condition` 复用 `eval` + 轮询循环。

这种分层让每个能力落到最合适的层、改动最小 —— `await_condition` 只改 server.ts 一处,`simulate_input` 复用现有 `mcp:` capture 通道。这是组合方式相对单体的根本优势:扩展时不必动整个协议栈。

## 版本兼容

debug 协议 API(`EngineDebugger` / `EditorDebuggerPlugin` / `register_message_capture` / `_capture`)从 4.0 到 4.8 无 deprecation、无签名变化。插件用 GDScript 写(96.7% 版本兼容率),不用 C#/native。

## 安装(正式)

- **Godot 插件**:拷 `addons/godot-mcp/` + Project Settings → Plugins 启用。autoload 由 `plugin.gd::_enter_tree` 自动注册(无需手动改 project.godot)。
- **MCP server**:`cd mcp-server && npm install && npm run build`,Claude Code 配置 `.mcp.json` 指向 `server.js`。

开发环境详见 `AGENTS.md` 的验证流程。
