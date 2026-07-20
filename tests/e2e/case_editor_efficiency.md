# case_editor_efficiency:磁盘/资源同步 + 引用查找 + 清理 + 状态

验证效能族(模式③,editor 期,不用 Play):磁盘→编辑器同步、单资源/场景重载、反向引用、临时文件清理、game 状态查询。让 AI 改磁盘后编辑器跟上,并回答"谁引用了这个资源"。

**覆盖工具**(模式 ③ editor 期):
- `refresh_filesystem` / `reload_scene` / `reload_resource` / `find_references` / `clean_temp` / `get_play_status`

> `reload_plugin` 不在此 case —— 它重载自己会断 MCP,在跨版本流程里单独用(见 `e2e/README.md`,pitfalls #20)。

---

## 前置

1. godot-mcp 插件启用 + Claude Code `/mcp` 连上。
2. **不用 Play**(纯 editor 期;`get_play_status` 查状态,game 跑不跑都行)。

---

## 步骤 + 预期

### 1. refresh_filesystem — scan 同步磁盘

**场景 A:改 `.import` 参数 → 重导入**(实测验证过,见 `docs/tools.md`):
1. 读 `tests/assets/spritesheet_player.png.import` 的 `[params]`,把 `mipmaps/generate=false` 改 `true`。
2. `refresh_filesystem(mode="full")`。
3. 查 `.godot/imported/spritesheet_player.png-*.ctex` —— **mtime 更新 + size 变**(6994→24826B,mipmap 链)。
4. **还原**(`mipmaps/generate=false`)+ 再 `refresh_filesystem`(产物回 6994B)。

**预期**:scan 检测 `.import` 的 `[params]` 变化,按新参数重导入(= 参数化 reimport,**无需专门工具**)。

**场景 B:新建文件 → 发现**:在 `res://` 下造新 `.gd` → `refresh_filesystem()` → `list_assets(path_filter="新文件")` 出现 + 有 uid。

**mode**:`full`(全量,默认,最稳)/ `changes`(`scan_sources` 增量,更快)。scan 异步,返回时未必扫完,稍后再 `list_assets`。

### 2. reload_scene — 重载已打开场景

1. 确认 `main.tscn` 在编辑器里**已打开**。
2. (模拟)改 `main.tscn` 磁盘内容(加节点 / 改 text)。
3. `reload_scene(path="res://main.tscn")`。

**预期**:编辑器里打开的场景刷新到磁盘新版。**自带 `CACHE_MODE_REPLACE`,不用先 `refresh_filesystem`**。⚠️ 必须**已打开**;没打开用 `refresh_filesystem`。

### 3. reload_resource — 单 .tres 强制重读

1. 改某 `.tres` 磁盘内容。
2. `reload_resource(path="res://.../xxx.tres")`。

**预期**:`ResourceLoader.load(path,"",CACHE_MODE_REPLACE)` —— 读新版 `copy_from` 进缓存 `Ref`,已引用处看到新内容。⚠️ 改 `.png/.wav` **内容**用 `refresh_filesystem`(本工具不重跑 importer)。

### 4. find_references — 反向引用

**调用**:`find_references(target="res://tests/assets/spritesheet_player_sheet.png")`

**预期**:`{count: 0, referenced_by: []}` —— **count=0 是对的**。`slice_sprite_sheet` 的产物 `*.frames.tres` 是**自包含**的(帧像素内联成 `Image` sub_resource,**不引用源 png**),所以 `get_dependencies(frames.tres)` 不含 png。这也解释 `frames.tres` 为什么 3MB(内联像素)+ 改源 png 后 frames.tres 不会自动更新。

**验证 find_references 能找到引用**(造一个真引用关系):写个临时 `.tres` 用 `ext_resource` 引用某资源,或查项目里真有 `ext_resource` 依赖的资源。`target` 也接受 `uid://`(`_normalize_res_path` 归一)。

### 5. clean_temp — 清临时文件

**调用**:`clean_temp()`

**预期**:`{deleted: [...], deleted_count: N, kept: 20}`。清 `user://mcp_*`(screenshot JPEG / image PNG / audio 波形 PNG),滚动保留最近 20。

### 6. get_play_status — game 状态

**调用**:`get_play_status()`

**预期**:`{is_playing: bool, scene_path: "..."}`。game 没跑 → `is_playing=false`;跑了 → `true` + 场景路径。

---

## 跨版本关注点

- `EditorFileSystem.scan()`/`scan_sources()`(`refresh_filesystem`)—— 检测 mtime 变 → importer 资源重导入、`.tres`/`.tscn` `reload_from_file`。
- `EditorInterface.reload_scene_from_path`(`reload_scene`,`CACHE_MODE_REPLACE` + `replace_state`)。
- `ResourceLoader.load(path,"",CACHE_MODE_REPLACE)`(`reload_resource`)。
- `ResourceLoader.get_dependencies`(`find_references`,GDScript 只 bind 1 参 path)。
- `EditorInterface.is_playing_scene`(`get_play_status`)。

## 已知行为

- `reimport_files` 对 `.tres`/`.tscn` **无效**(pitfalls #15)—— 参数化重导入走"改 `.import` + `refresh_filesystem`"。
- 无"单资源 reload"API(`Resource.reload_from_file` 未 bind,pitfalls #16)—— 用 `reload_resource`。
- `reload_scene` 仅限**已打开**场景;`refresh_filesystem` 刷不了已打开场景的实例(pitfalls #17)。
