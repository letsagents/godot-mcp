# 测试素材

[English](README.md) | [中文](README_CN.md)

测试用的图片等(精灵表 PNG)。在 `res://tests/assets/` 下,`get_image_png` / `slice_sprite_sheet` 能直接 `load("res://tests/assets/...")`。

## 精灵表命名约定

所有测试素材统一 `spritesheet_<name>` 前缀。一套多动作精灵表(atlas 工作流)的衍生文件:

- `spritesheet_<name>.png` —— **源精灵表**(单行多帧,或任意布局)
- `spritesheet_<name>_sheet.png` —— **atlas 工作流导出的多行表**(每 tag/动作一行;`slice` mode=auto/atlas 都能切)
- `spritesheet_<name>_sheet.json` —— **atlas JSON**(`meta.frameTags` 含 tag name/from/to;`slice` mode=atlas 用)
- `spritesheet_<name>_sheet.png.frames.tres` —— **slice 产物**(SpriteFrames 资源)
- `spritesheet_<name>.aseprite` —— **(可选)ASE 源文件**,若用 Aseprite 产出 atlas。换别的工具(TexturePacker / 自写脚本)不用,只要产出等价 atlas JSON。
- `spritesheet_<name>.expected.json` —— **(可选)** 预期切帧结果,给 `describe_sprite` 验证用。

> atlas 工作流**不绑定特定工具**:任何能产出 `frames` + `meta.frameTags` 格式 JSON 的工具都行。ASE 是一种,非必须。

## 精灵表要求(便于 auto 透明度切帧)

- **透明背景**(PNG 带 alpha)—— auto 模式检测边界的前提
- **每帧之间有透明间隙**(不要紧贴)—— auto 容易分帧
- **均匀网格**(每帧同尺寸,规则列×行排列)—— grid 和 auto 都工作
- **每行一个动画**(行 = 动画,列 = 帧)—— `describe_sprite` 能给动画命名提示

## 放入后

Godot editor 的 EditorFileSystem 会自动检测并导入(成 `.ctex`)。之后 `list_assets(type_filter="texture")` 能看到,`get_image_png` / `slice_sprite_sheet` 能用。
