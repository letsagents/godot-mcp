# case_image_assets:素材链路(list → get_image → slice → describe)

验证素材工具族的完整链路:**发现 PNG → 看图 → 切帧成 SpriteFrames → 验证元数据**。
素材族的核心 case,用 `tests/assets/spritesheet_player.png` 作为长期、跨版本可重复的测试素材。

**覆盖工具**(都是模式③,editor 期,**不用 Play**):
- `list_assets` / `get_image_png` / `slice_sprite_sheet` / `describe_sprite`

---

## 前置

1. **素材**:`tests/assets/spritesheet_player.png` 存在 —— 3840×64 单行精灵表,透明背景。Godot editor 已导入(成 `CompressedTexture2D`)。
2. **环境**:Godot editor 开 + Godot MCP Bridge 插件启用(Project Settings → Plugins 勾选)。
3. **MCP**:Claude Code 已 `/mcp` 连上 godot-mcp。

---

## 步骤 + 预期

### 1. list_assets — 确认素材已导入

**调用**:`list_assets(path_filter="tests/assets")`

**预期**:
- `res://tests/assets/spritesheet_player.png`,type=`CompressedTexture2D`,uid=`uid://...`(**非空** —— `ResourceUID.path_to_uid` 填的)
- (若之前跑过 slice)`res://tests/assets/spritesheet_player.png.frames.tres`,type=`SpriteFrames`

**跨版本关注点**:`EditorFileSystemDirectory.get_file_type` 返回的类型名(如 `CompressedTexture2D`)—— Godot 改类型名会变。

### 2. get_image_png — Vision 看图(理解内容,不精确测量)

**调用**:`get_image_png(path="res://tests/assets/spritesheet_player.png", max_size=1024)`

**预期**:返回 PNG image(AI 可看)。Vision 能描述"单行多帧角色精灵表,透明背景",但**列数估计不准**(实测会说 45-50,实际 60)。这是**预期的** —— Vision 不擅长精确测量,精确数帧靠下一步 slice 的 auto 投影。

**跨版本关注点**:`Texture2D.get_image()`(压缩纹理解码)、`Image.resize`/`save_png` API。

### 3. slice_sprite_sheet(auto) — 像素投影精确切帧

**调用**:`slice_sprite_sheet(path="res://tests/assets/spritesheet_player.png", mode="auto")`

**预期**(基于 3840×64):
- `animations`: `["default"]`(单行 → default)
- `frames_per_anim`: `60`
- `frame_size`: `[64, 64]`(3840 / 60 = 64)
- 生成 `res://tests/assets/spritesheet_player.png.frames.tres`

**机制**:auto 投影法(每列是否有非透明像素 → 数连续非透明段 = 60 帧)→ 用帧数均匀 grid 切(64×64,帧统一尺寸适合 SpriteFrames)。

**跨版本关注点**:`Image.load_from_file` / `get_region` / `get_pixel`、`ImageTexture.create_from_image`、`SpriteFrames.add_animation`/`add_frame`/`set_animation_speed`、`ResourceSaver.save`。任一变化会挂。

### 4. describe_sprite — 独立验证 slice 结果

**调用**:`describe_sprite(path="res://tests/assets/spritesheet_player.png.frames.tres")`

**预期**(**必须和 step 3 的 slice 报告一致**):
```
1 animation(s):
  default: 60 frame(s), 12 fps, frame_size=64x64
```

**验证点**:`describe_sprite` 的 `frame_count`(60)/`frame_size`(64×64)必须和 `slice_sprite_sheet` 的 `frames_per_anim`/`frame_size` **一致**。不一致 → slice 或 describe 有 bug,或 Godot 版本的 SpriteFrames API 行为变了。

**跨版本关注点**:`SpriteFrames.get_animation_names`/`get_frame_count`/`get_animation_speed`/`get_frame_texture`。

---

## 跨版本升级时怎么跑(4.7.1 → 4.8 / 4.9)

1. 换 Godot 二进制开 dev 项目(本项目根目录)
2. (改了插件代码)`reload_plugin` 重载(game 没跑时安全;在跑要先 `stop_scene`,pitfalls #20)
3. Claude Code `/mcp` reconnect
4. 按 step 1-4 调工具,对照"预期"
5. 哪步和预期不符 → 看那步的"跨版本关注点"列的 API,查 Godot changelog 确认是否变了

## 已知行为(非 bug,不用修)

- **Vision 列数估计不准**(45-50 vs 实际 60)—— auto 投影法绕开它,这是设计如此(Vision 负责理解,像素投影负责精确)。
- **describe_sprite 不含 loop_mode** —— `get_animation_loop_mode` 返回 `LoopMode` enum,避 @tool enum 风险(pitfalls #11/#12)。MVP 默认 LOOP_NONE。
- **slice 的 grid 模式**需手动给 cols/rows;auto 不用(自动检测)。
- **.uid 字段**:用 `ResourceUID.path_to_uid`(bind),不能用 `EditorFileSystemDirectory.get_file_uid`(有 C++ 但**未 bind 到 GDScript**,pitfalls #12)。

---

## 进阶:atlas 模式(多动作精灵表,动作命名 + 精确帧)

上面 step 1-4 是简单 case(单行表 → default 动画)。**多动作精灵表**(walk/attack/roll × 4 方向)用 **atlas 模式** —— 读一个 atlas JSON(标准格式:`frames` 每帧坐标 + `meta.frameTags` 每个 tag 的 name/from/to),按 tag 命名动画 + 精确切帧。**不绑定任何特定工具**:任何能产出这种 atlas JSON 的工具都行(ASE / TexturePacker / ShoeBox / 自写脚本 ...)。

**素材**(本 case 用 ASE 产出的作示例):
- `tests/assets/spritesheet_player.aseprite`(ASE 源,60 帧 + 12 tag:walk/attack/roll × right/up/left/down)
- `tests/assets/spritesheet_player_sheet.png`(导出的 12 行表,每 tag 一行)
- `tests/assets/spritesheet_player_sheet.json`(atlas JSON)

**步骤**(本 case 用 aseprite-mcp 做 1-2 步;换成别的工具,产出等价 atlas JSON 即可):
1. **加 tag**(若源文件无 tag):定义每个动作的帧范围 + 名(如 walk_right 1-6, walk_up 7-12, walk_left 13-18, walk_down 19-24, attack_right 25-28, ... roll_down 56-60)。方向顺序 right/up/left/down。
2. **导出 atlas**:产出多行精灵表 PNG + atlas JSON(`meta.frameTags` 含 tag name/from/to)。
3. **Godot 导入**:切 Godot editor 检测 PNG(成 CompressedTexture2D)。
4. **slice(atlas)**:`slice_sprite_sheet(path=res://tests/assets/spritesheet_player_sheet.png, mode=atlas, atlas_path=res://tests/assets/spritesheet_player_sheet.json)` → 12 动画(`player_walk_right` 等)+ 精确帧(walk 6/attack 4/roll 5,无空帧)。
5. **describe 验证**:`describe_sprite(res://tests/assets/spritesheet_player_sheet.png.frames.tres)` → 12 动画带方向名,帧数精确。

**预期**(describe):
```
12 animation(s):
  player_walk_right/up/left/down:  6 frame(s) each
  player_attack_right/up/left/down: 4 frame(s) each
  player_roll_right/up/left/down:   5 frame(s) each
```

**跨版本关注点**:atlas JSON 格式(`meta.frameTags`);slice atlas 读 JSON(`FileAccess`+`JSON.parse_string`);describe 用 `CACHE_MODE_IGNORE`(pitfalls #14)。

**已知坑**(atlas 调试踩的,记进 pitfalls):
- `atlas.frames` 是 **Array**(@tool 下索引安全;pitfalls #13 失效的是 Dictionary 容器方法 values/keys/索引,Array 索引没事)。`from`/`to` 是该 Array 全局下标,slice atlas 直接 `frames[idx].frame` 取精确 `{x,y,w,h}`。⚠️ 旧版误把它当 dict 绕开、改用 frameTags from/to 推 grid 坐标(idx→row/col),在 tag 帧数不一(walk 6/attack 4/roll 5)时帧错位(向下攻击显示成向左攻击等),已修(见 `tests/gdscript/verify_slice_atlas.gd` 像素级回归)。
- `describe` 读 slice 刚覆盖的 .tres 要 `CACHE_MODE_IGNORE`(pitfalls #14),否则读旧缓存。

## 清理(可选)

slice 生成的 `.frames.tres` 是测试产物。要重跑 slice 前可删 `tests/assets/spritesheet_player.png.frames.tres`(及 `.import`),避免 EditorFileSystem 缓存旧资源。但保留也无妨(slice 会覆盖)。
