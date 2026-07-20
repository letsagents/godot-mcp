# 端到端测试 case

[English](README.md) | [中文](README_CN.md)

每个 case 一个 `.md`,含:**前置**(editor 开 / 素材)、**步骤**(调哪些 MCP 工具,含 `play_scene` 启 game)、**预期结果**。**AI(大模型)全自动跑** —— 按 .md 调工具(`play_scene`/`stop_scene` 控制启停),对照预期。

## case 列表

**运行时反馈(需 game 在跑 —— 用 `play_scene`)**:
- ✅ [`case_ping.md`](case_ping.md) —— `ping_game` 全链路探活,**已验证(pong session 0)**
- ✅ [`case_runtime_errors.md`](case_runtime_errors.md) —— `get_runtime_errors` 抓 runtime error,**已验证(无效 id 触发 slot>=slot_max)**
- ✅ [`case_scene_tree.md`](case_scene_tree.md) —— `get_scene_tree` → `inspect_node` → `set_node_property`(compound 写+回读) → `call_node_method` → 无效 id 引导,**全链路已验证**(原计划的 `case_set_call` 合并于此)
- ✅ [`case_screenshot.md`](case_screenshot.md) —— `screenshot` 截图看画面,**已验证(JPEG 返回)**
- ✅ [`case_runtime_probes.md`](case_runtime_probes.md) —— `eval`(单表达式求值)+ `get_console_output`(print 日志),**已验证(eval 1+2*3=7;get_class()="Label";`var`→error;console 含引擎 banner + mcp-runtime)**
- ✅ [`case_simulate_input.md`](case_simulate_input.md) —— `simulate_input`(注入 InputEvent,让 AI 操作 game:key/mouse/action;配 `await_condition`),**已验证(key:32 → `_input` 触发,last_event="key:32")**
- ✅ [`case_await_condition.md`](case_await_condition.md) —— `await_condition`(轮询表达式直到真/超时;配 simulate_input 闭合自测闭环),**已验证(true→met,randf() 轮询→met,false→timeout)**

**断点调试(需 game 在跑)**:
- ✅ [`case_breakpoint.md`](case_breakpoint.md) —— 12 个断点调试工具,完整闭环(set→play→wait→stack→帧变量→step→evaluate→continue),**已验证(12 工具全测,见 case 文档)**

**编辑期诊断(LSP,不用 Play)**:
- ✅ [`case_diagnostics.md`](case_diagnostics.md) —— `get_diagnostics`(语法+类型+warning,走 LSP 独立通道),**已验证(clean 文件→0;错误文件→2 error + 2 UNUSED_VARIABLE warning)**

**素材族(不用 Play)**:
- ✅ [`case_image_assets.md`](case_image_assets.md) —— 图像链路(list → get_image → slice → describe),用 `tests/assets/spritesheet_player.png`,**已验证(60帧64×64)**
- ✅ [`case_audio_assets.md`](case_audio_assets.md) —— 音频链路(`describe_audio` + `get_audio_pcm`),用 `tests/assets/Hit.wav`(QOA),**已验证(format=qoa,mix_rate=44100;波形 PNG 返回)**

**效能族(不用 Play)**:
- ✅ [`case_editor_efficiency.md`](case_editor_efficiency.md) —— `refresh_filesystem`/`reload_scene`/`reload_resource`/`find_references`/`clean_temp`/`get_play_status`(`reload_plugin` 在跨版本流程里),**已验证(6 工具全通:scan 启动、场景重载、资源重载、find_references count=0、临时文件已清、play 状态读取)**

**诊断**(`collector_status` / `list_tools`):不单独 case —— `list_tools` 在跨版本流程(reload_plugin 后验证工具数)+ 各 case 探活时隐含用;`collector_status` 调试 `get_runtime_errors` 返回空时用。

> 覆盖:41 个工具全部有对应 case 或隐含覆盖。

## 跨版本跑法

1. 用目标 Godot 版本开 dev 项目(本项目根目录)
2. (改了插件代码)`stop_scene` → `reload_plugin` → `/mcp` reconnect —— **AI 全自动**(reload_plugin 必须 game 停时,pitfalls #20;game 没跑时直接 reload_plugin)
3. `play_scene`(改了 mcp_runtime 的工具需要;纯 editor 期工具 list_assets/get_image_png 不用)
4. 按 `case_*.md` 步骤调 MCP 工具,对照预期

## case 模板

```markdown
# case_<name>

**前置**: ...
**步骤**:
1. 调 `<tool>` ...
**预期**: ...
**跨版本关注点**: 哪个 API/字段如果变了会挂(对照 docs/tools.md 的 wire 格式)
```
