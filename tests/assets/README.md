# Test Assets

[English](README.md) | [中文](README_CN.md)

Test images etc. (spritesheet PNGs). Under `res://tests/assets/`, so `get_image_png` / `slice_sprite_sheet` can `load("res://tests/assets/...")` directly.

## Spritesheet naming convention

All test assets share the `spritesheet_<name>` prefix. Derivative files of a multi-action spritesheet (atlas workflow):

- `spritesheet_<name>.png` — **source spritesheet** (single row of frames, or any layout)
- `spritesheet_<name>_sheet.png` — **multi-row sheet exported by the atlas workflow** (one row per tag/action; `slice` mode=auto/atlas both cut it)
- `spritesheet_<name>_sheet.json` — **atlas JSON** (`meta.frameTags` holds tag name/from/to; used by `slice` mode=atlas)
- `spritesheet_<name>_sheet.png.frames.tres` — **slice output** (SpriteFrames resource)
- `spritesheet_<name>.aseprite` — **(optional)** ASE source file, if you use Aseprite to produce the atlas. Other tools (TexturePacker / a custom script) work too — just produce an equivalent atlas JSON.
- `spritesheet_<name>.expected.json` — **(optional)** expected slice result, for `describe_sprite` verification.

> The atlas workflow is **not tied to a specific tool**: anything that emits a `frames` + `meta.frameTags` JSON works. ASE is one option, not required.

## Spritesheet requirements (for auto transparency-based cutting)

- **Transparent background** (PNG with alpha) — prerequisite for auto mode detecting bounds
- **Transparent gaps between frames** (not tightly packed) — easy for auto to separate frames
- **Uniform grid** (each frame same size, regular columns × rows) — both grid and auto work
- **One animation per row** (row = animation, column = frame) — `describe_sprite` can suggest animation names

## After placing

Godot's EditorFileSystem auto-detects and imports them (as `.ctex`). Then `list_assets(type_filter="texture")` sees them, and `get_image_png` / `slice_sprite_sheet` work.
