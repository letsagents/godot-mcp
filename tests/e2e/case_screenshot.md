# case_screenshot:截图看画面

验证 `screenshot` 能截 game 当前画面返回 image(AI 可直接看)。诊断 error 抓不到的视觉/渲染/布局问题。

**覆盖工具**:`screenshot`(模式 ② mcp: capture)

---

## 前置

1. 调 `play_scene(mode="main")` 启 game(**AI 全自动控制启停,无需手动 Play**)。
2. godot-mcp 插件启用 + Claude Code `/mcp` 连上。

---

## 步骤 + 预期

### screenshot

**调用**:`screenshot()`

**预期**:返回一张 JPEG image(AI 可直接看)。
- **方案 C**:game 截图存 `user://mcp_shot_<call_id>.jpg` → 回绝对路径 → `server.ts` 读文件 → base64 → image content。
- 降采样到 1024 宽,JPEG 质量 0.85。

### 配合 set_node_property 验证视觉效果

`set_node_property` 改了属性后,`screenshot` 看变化(error 抓不到的视觉验证):

```
set_node_property(object_id=<root_label_id>, property="position", value="Vector2(200, 250)")
screenshot()
```
→ 能看到 Root Label 移位(从 180,240 → 200,250)。

也可以改 `modulate`(颜色)/ `text`(内容)后截图对照。

---

## 跨版本关注点

- `Viewport.get_texture().get_image()` → `Image.resize` → `Image.save_jpg`。
- debug 协议 8 MiB 单消息上限 → 大图走"存文件传路径",**不 base64 过 debug 协议**(pitfalls #8);base64 只在 `server.ts → Claude` 的本地 stdio 段。
- game 侧 `mcp_runtime._take_screenshot`。

## 已知行为

- 截图是 **game 进程的 viewport** → game 必须在跑(Play);截的是运行时画面,非 editor 编辑视图。
- 临时文件 `user://mcp_shot_*.jpg` 按 call_id 命名,留作人工排查"黑匣子";清理策略待实现(滚动删除最老的)。
