# Godot MCP Bridge

[English](README.md) | [中文](README_CN.md)

> 让 AI 拿到 Godot **运行时反馈**,实现 AI 自纠闭环。

AI 写 Godot 代码 → 运行游戏 → 拿到**错误 / 场景树 / 节点属性 / 画面** → 据此改代码 → 再跑。现有 Godot × AI 工具大多只做**静态分析**(读项目文件、扫场景结构),看不到"代码跑起来到底对不对"——本项目补上运行时这一层。

基于 Godot 内置 debug 协议,**零侵入用户项目**(只装一个 EditorPlugin,不动 project.godot、不加 autoload)。已验证的 Godot ↔ 插件版本对应关系见[兼容性矩阵](docs/compatibility.md)。

---

## AI 自纠闭环

AI 写 Godot 代码 → 运行游戏 → 拿到**运行时反馈** → 据此改代码 → 再跑。核心是一条**观测闭环**:

```
  get_runtime_errors      看运行时报错(file / line / backtrace)
         ↓
  get_scene_tree          定位节点(运行时场景树 + object_id)
         ↓
  inspect_node            查节点运行时属性(position / text / 变量值)
         ↓
  set_node_property       运行时改属性 + 回读验证(不用改文件重跑)
         ↓
  call_node_method        运行时调方法 + 拿返回值(触发动作 / 查询)
         ↓
  screenshot              看游戏画面(诊断渲染 / UI / 布局)
         ↓
       改代码 → ▶ 重跑 → 再验证
```

### 进阶:交互式断点调试

上面的闭环是"运行时观测"(game 跑着看状态)。当这不够 —— 比如要知道某行代码执行时**临时变量的值**(`inspect_node` / `eval` 够不到的盲区)—— 用断点**下钻**:set 断点 → play → 命中暂停 → 读**调用栈 + 帧的局部变量** → `continue` / 单步。

> ⚠️ 断点打在 `_ready` 上 set→play→wait 可能同步来不及(`_ready` 瞬间跑完);持续代码(`_process` / 事件 / 循环)正常,调 `_ready` 用 `break_execution`。详见 `docs/pitfalls.md` #25。
>
> ⚠️ 引擎层不支持(Godot **4.8** —— 已对照 4.8 stable 核查,无 debugger API 变化;下个大版本再重查):**多线程步进**、**修改函数局部变量**(member / global / autoload 变量已能用 `set_node_property` 改)。详见 `docs/pitfalls.md` #26/#27。

---

## 工具一览

| 工具 | 反馈维度 | 说明 |
|---|---|---|
| `get_runtime_errors` | **错误** | GDScript 异常 / `push_error` / `SCRIPT ERROR`,结构化 file/line/backtrace |
| `get_scene_tree` | **结构** | 运行时场景树(含 autoload、运行时添加的节点),带 object_id |
| `inspect_node` | **状态** | 按 object_id 查节点运行时属性值 |
| `set_node_property` | **状态(写)** | 运行时改节点属性并回读验证(inspect_node 的写对偶) |
| `call_node_method` | **动作** | 运行时调用节点方法并返回结果(有返回值 + 错误检测) |
| `screenshot` | **视觉** | 截取游戏画面,JPEG,AI 直接可看 |
| `list_assets` | **资产** | 列项目 res:// 资源(编辑期,不用 Play),素材工具族入口 |
| `get_image_png` | **资产(视觉)** | 读 res:// 纹理返回 PNG(AI 可看,Vision;编辑期,不用 Play) |
| `slice_sprite_sheet` | **资产(切帧)** | 精灵表 → SpriteFrames(atlas 读标准 JSON 命名+精确帧 / auto 投影法;编辑期,不用 Play,不绑定 ASE) |
| `describe_sprite` | **资产(描述)** | 描述 SpriteFrames(动画/帧/fps/尺寸,验证 slice;编辑期,不用 Play) |
| `refresh_filesystem` | **效能(扫描)** | AI 改/建磁盘文件后让编辑器 scan 同步(发现+导入+UID+缓存刷新;改 .import 参数触发按新参数重导入=参数化 reimport;编辑期,不用 Play) |
| `reload_scene` | **效能(场景)** | 重载已打开的 .tscn(scan 的唯一盲区;自带 REPLACE,不用先 scan;编辑期,不用 Play) |
| `reload_resource` | **效能(资源)** | 强制重读单个 .tres(CACHE_MODE_REPLACE;编辑期,不用 Play) |
| `reload_plugin` | **效能(插件)** | 重载插件代码(自助,免手动关再开;重载自己会断 MCP 需 reconnect;编辑期,不用 Play) |
| `find_references` | **资产(反向引用)** | 找哪些 .tscn/.tres 引用某资源(get_dependencies 反向建表;编辑期,不用 Play) |
| `describe_audio` | **资产(音频元)** | 音频元数据(WAV: 格式/采样率/声道/loop;Ogg/MP3: length/mono;编辑期,不用 Play) |
| `get_audio_pcm` | **资产(音频波形)** | 音频 PCM→降采样波形 PNG(mix_audio 解码 WAV/Ogg/MP3/QOA;Vision 看;编辑期,不用 Play) |
| `eval` | **运行时(eval)** | 在 game 里求值 GDScript 单表达式(Expression;比 set/call 灵活的探针;要 Play) |
| `simulate_input` | **运行时(操作)** | 注入 InputEvent(按键/鼠标/action),让 AI 能操作 game —— 闭合自测闭环(观测+操作);要 Play |
| `await_condition` | **运行时(等待)** | 轮询 GDScript 表达式直到真或超时 —— simulate_input/play_scene 后等 game 状态变化;server 端编排(复用 eval) |
| `set_breakpoint` / `remove_breakpoint` / `clear_breakpoints` | **调试(断点)** | 设/删/清断点(res:// 路径;持久跨 re-Play,`started` 信号自动同步给新进程;要 Play) |
| `wait_for_breakpoint` | **调试(等命中)** | 阻塞等断点命中,返回 debug_enter 信息(已暂停则立即返回) |
| `get_stack_dump` | **调试(调用栈)** | 暂停时的调用栈(frame 0 = 当前函数) |
| `get_stack_frame_vars` | **调试(帧变量)** | 帧的局部/成员/全局变量(**局部变量是 inspect/eval 的盲区**;要 Play) |
| `continue_execution` | **调试(继续)** | 恢复运行(等 debug_exit) |
| `step_into` / `step_over` / `step_out` | **调试(单步)** | 单步执行(等下一个 debug_enter;中间那条 debug_exit 自动忽略) |
| `evaluate_debug` | **调试(帧求值)** | 暂停帧作用域求值(比 eval 多帧作用域) |
| `break_execution` | **调试(主动暂停)** | 运行中主动暂停(调 `_ready` 用它;不用预设断点) |
| `get_console_output` | **运行时(print 日志)** | 抓 game 的 print 输出(print/print_rich/printerr;时序调试;与 get_runtime_errors 不同流;要 Play) |
| `get_diagnostics` | **编辑期诊断** | GDScript 静态诊断(语法错+类型错+warning;走 Godot LSP 独立通道,不经 bridge;编辑期,要 editor 开着) |
| `clean_temp` | **效能(清理)** | 按需清空 user://mcp_* 临时文件(screenshot/img/audio;自动滚动兜底 20 个;编辑期,不用 Play) |
| `play_scene` | **效能(启动 game)** | AI 控制 Play(启 game 子进程,新代码自动生效,无需 build;scene: main/current/custom;编辑期,不用 Play) |
| `stop_scene` | **效能(停止 game)** | AI 控制 Stop(杀 game 子进程;reload_plugin 前必须先 stop;编辑期,不用 Play) |
| `get_play_status` | **效能(game 状态)** | 查 game 是否在跑 + 跑哪个场景(编辑期,不用 Play) |
| `ping_game` | 链路 | 探活 |
| `collector_status` | 诊断 | 调试用 |
| `list_tools` | 诊断 | 调试用 |

---

## Quick Start

### 1. 装并启用 Godot 插件

**推荐 — Godot AssetLib**:Godot 编辑器 → **AssetLib** 标签 → 搜 "Godot MCP Bridge" → **Install**,再 **Project Settings → Plugins** 勾选启用。[商店页面](https://store.godotengine.org/asset/letsagents/godot-mcp-bridge/) —— 欢迎评分与评论。

**手动 — zip 解压**:从 [Releases](releases) 下 `godot-mcp-<version>.zip`,解压到你的 Godot 项目根(zip 顶层即 `addons/godot-mcp/`,直接落到项目的 `addons/`),再勾选启用。

> autoload 由插件**自动注册**,无需手动改 `project.godot`。

### 2. 装 MCP server

> 需要 **Node.js ≥ 20**(`@modelcontextprotocol/server` v2 要求)。装失败先查 `node -v`。

```bash
npm install -g @letsagents/godot-mcp
```

> 开发(从源码):`cd mcp-server && npm install && npm run build && npm link`。

### 3. 配置你的 MCP 客户端

标准 MCP server(stdio),支持 Claude Code / Codex / DeepSeek Harness。各客户端的具体配置(Claude `.mcp.json` / Codex `config.toml` / DeepSeek Harness `cordis.yml`)和 `GODOT_MCP_BRIDGE_PORT` 端口说明,详见 [`mcp-server/README.md`](mcp-server/README.md)。

### 4. 跑起来

Godot 项目里启 game(editor **▶ Play** 或让 AI 调 `play_scene`)→ 在 Claude Code 里调工具(如 `ping_game` / `get_scene_tree`)。

---

## 测试

**快速测试(单元测试,脚本调用,不用大模型)** —— 覆盖纯逻辑(wire 解析 + variant 编解码):

```bash
# 一键:编译 server + 语法检查所有 .gd + headless 跑单元测试(62 断言)
GODOT=/path/to/godot ./check.sh    # Linux/macOS
check.bat                          # Windows(设 GODOT 环境变量指向 Godot 二进制)
# 或单独跑单元测试:
godot --headless --path . --script res://tests/gdscript/run_all.gd
```

**完整测试(e2e,大模型控制)** —— 单元测试覆盖不到完整链路(editor ↔ game ↔ MCP 交互)。这部分要**大模型(如 Claude)根据 `tests/e2e/case_*.md` 驱动**:AI 读 case 文档,用 MCP 工具(含 `play_scene`/`stop_scene` 全自动控制启停)逐步执行,对照预期。**这不是脚本能跑的,要 AI 理解 + 判断。**

详见 [`tests/README.md`](tests/README.md)。

---

## 深入

| 文档 | 内容 |
|---|---|
| [`docs/architecture.md`](docs/architecture.md) | 链路、组件、**三类捕获模式**(本项目核心方法论) |
| [`docs/tools.md`](docs/tools.md) | 工具用法(41 个)+ wire 格式 + 源码行号 |
| [`docs/adding-a-tool.md`](docs/adding-a-tool.md) | 加新工具的 cookbook(三类模式判断 + 改动清单 + 代码骨架) |
| [`docs/pitfalls.md`](docs/pitfalls.md) | 25 条踩坑详解(改代码前扫一眼) |
| [`AGENTS.md`](AGENTS.md) | 跨工具项目指令(Codex/Cursor/Copilot/Gemini 共用;红线 + 速查) |
| [`CLAUDE.md`](CLAUDE.md) | Claude Code 入口(import AGENTS.md + Claude Code 专属) |

---

## 状态 & Roadmap

**已完成**(41 个工具,端到端验证通过):
- **运行时反馈**:`get_runtime_errors` / `get_scene_tree` / `inspect_node` / `set_node_property`(写+回读) / `call_node_method` / `screenshot` / `eval`(单表达式) / `get_console_output`(print 日志) / `simulate_input`(注入 InputEvent,AI 操作 game) / `await_condition`(轮询等状态) / `ping_game`
- **断点调试(要 Play,交互式)**:`set_breakpoint`/`remove_breakpoint`/`clear_breakpoints` / `wait_for_breakpoint` / `get_stack_dump` / `get_stack_frame_vars`(**局部变量**,inspect/eval 的盲区) / `continue_execution` / `step_into`/`step_over`/`step_out` / `evaluate_debug`(帧作用域) / `break_execution` —— AI 真实断点调试,补全"代码跑到某行时临时变量什么值"
- **编辑期诊断(LSP 独立通道,不经 bridge)**:`get_diagnostics`(语法+类型+warning,server 直连 LSP,要 editor 开着)
- **素材族(编辑期,不用 Play)**:`list_assets` / `get_image_png`(Vision) / `slice_sprite_sheet`(auto/grid/atlas) / `describe_sprite`(+loop_mode) / `describe_audio` / `get_audio_pcm`(波形 PNG) / `find_references`(反向引用)
- **效能/控制(编辑期,不用 Play)**:`refresh_filesystem` / `reload_scene` / `reload_resource` / `reload_plugin` / `clean_temp`(+滚动) / `play_scene` / `stop_scene` / `get_play_status`(AI 全自动控制 game 启停)
- **诊断**:`collector_status` / `list_tools`
- **测试**:GDScript 单元测试(79 断言)+ e2e case(含断点调试)+ `check.sh`/`check.bat`(本地一键 CI)

**Roadmap**:
- 打包发布(私服托管:插件 .zip + server 分发文档)
- 更多反馈(video / 性能 profiling)—— 可选

---

## 背景

本项目源自一个调研项目,核心假设是"让 AI 拿到运行时反馈能让 AI 自纠"。调研验证了可行性并沉淀了两大捕获模式 + wire 格式 + 踩坑清单(见 `docs/pitfalls.md` 踩坑详解)。

---

## 商标

Godot MCP Bridge 未隶属于 Godot Foundation、也未经其认可。GODOT® 名称的使用遵循 Godot Foundation 针对 GODOT ENGINE 衍生产品的宽松商标许可。详见[商标政策](https://godot.foundation/policies-and-procedures/trademark-policy)。
