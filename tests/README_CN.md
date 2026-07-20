# 测试

[English](README.md) | [中文](README_CN.md)

本项目测试分三层,核心目标是**跨 Godot 版本兼容性验证**(4.7.1 → 4.8 / 4.9 ...)。
升级 Godot 时跑一遍测试,看哪些功能因 API 变化而挂,快速定位维护。

## 结构

```
tests/
├── assets/      # 测试素材(精灵表 PNG 等;在 res:// 下,get_image_png/slice 能 load)
├── gdscript/    # GDScript 单元测试(headless 自动跑,跨版本核心)
└── e2e/         # 端到端 case(需 editor + MCP,文档 + 半自动)
```

(TypeScript 测试暂不做 —— server.ts 纯逻辑少,价值低。后续需要再加 `mcp-server/tests/` + Vitest。)

## 跨版本验证流程

### 1. GDScript 单元测试(自动,最有效)

测 wire 解析(`SceneDebuggerTree` / `OutputError` / `SceneDebuggerObject`)+ variant 编码(`_variant_to_jsonable` / `_jsonable_to_variant`)—— 纯逻辑,最易因 Godot 版本 API 变化而挂。

**已实现**:`test_wire_parse.gd`(38 断言)+ `test_variant_codec.gd`(24 断言),`run_all.gd` 串联,共 **62 断言全过**。⚠️ wire 解析逻辑提取到了 `addons/godot-mcp/mcp_wire.gd`(`extends RefCounted`)—— 它原在 `mcp_debugger.gd`(`extends EditorDebuggerPlugin`),后者 headless 实例化不了(pitfalls #18)。`mcp_debugger` 转发给 `_wire`,外部接口不变。

```bash
# 换 Godot 二进制就重跑(改 $GODOT_PATH 或下面的二进制名)
"$GODOT_PATH/Godot_v4.7.1-stable_win64_console.exe" --path . --headless --script res://tests/gdscript/run_all.gd
```

失败立即定位"哪个解析/编码挂了"。

**回归脚本**(也放 `tests/gdscript/`,但**不进 `run_all.gd`**):`verify_slice_atlas.gd` —— atlas slice 帧错位 bug(`_slice_atlas` 旧用 idx 推网格 → 改读 `frames[idx].frame` 精确坐标)的回归测试。**依赖 `tests/assets/` 素材**(sheet PNG + atlas JSON),且做**像素级核对**(`attack_down[0]` == 源图 (0,448) 区域、≠ `attack_left[0]`),性质偏集成,所以独立跑:

```bash
"$GODOT_PATH/Godot_v4.7.1-stable_win64_console.exe" --path . --headless --script res://tests/gdscript/verify_slice_atlas.gd
```

### 2. 端到端 case(半自动)

换 Godot 版本 → 开 editor → (改了插件代码: `stop_scene` → `reload_plugin` → `/mcp` reconnect) → `play_scene` → 按 `e2e/case_*.md` 步骤调 MCP 工具,对照预期。**AI 全自动控制启停**(`play_scene`/`stop_scene`),覆盖完整链路(editor / game / MCP 交互)。**e2e case 现覆盖全部 27 工具**(运行时反馈 / 编辑期诊断 / 素材族 / 效能族,按族归类,见 `e2e/README.md`)。

## 设计原则

- GDScript 测试用**自写脚本**(`extends SceneTree`,无依赖),不引入 GUT 插件 —— 避免依赖,跨版本时 GUT 自己也可能不兼容。
- 测试素材在 `res://tests/assets/`(`get_image_png`/`slice` 要 `load(res://...)`,必须在 res:// 下)。
- 照 `docs/pitfalls.md` 的踩坑避坑(@tool quirk、未绑定 API 等),测试也不例外。
