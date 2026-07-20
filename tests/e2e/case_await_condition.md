# case_await_condition:轮询条件等待

验证 `await_condition` —— 在运行中的 game 轮询一个表达式直到为真(或超时)。用于模拟操作后等 game 状态变化(场景加载/动画完成/分数达标)。server.ts 端编排(复用 `eval` + 轮询),不经 game 新代码。

**覆盖工具**(server.ts 编排,复用模式② `eval`):
- `await_condition`(配合 `simulate_input` / `play_scene`)

---

## 前置

1. `play_scene(mode="main")` 启 game。
2. godot-mcp 插件启用 + `/mcp` 连上。
3. **不用** 临时 demo(用 `eval` 合成状态即可)。

## 步骤 + 预期

### 1. 立即为真(met)
**调用**:`await_condition(code="true", timeout_ms=1000)`。
**预期**:`{met:true, value:true}`。

### 2. 轮询直到变真(非立即 —— 演示 poll_interval)
**调用**:`await_condition(code="randf() > 0.3", timeout_ms=2000, poll_interval_ms=100)`。
**预期**:几轮内 `{met:true, value:true}`(`randf()` 是 variant utility,在 Expression 白名单内,**实测可用**;每轮 70% 概率为真,演示 `poll_interval_ms` 轮询机制)。

> ⚠️ **纯表达式(无 base)没有时间函数**:别用 `Time.get_ticks_msec() > 100`——`Time.get_ticks_msec()` 是 **Time 类静态方法,不在 Expression 白名单**(报 `self can't be used because instance is null`)。Expression 白名单只有 variant utility(`sin`/`randf`/`Vector2`/`len`…,见 pitfalls #19)。要轮询**确定性**随时间/状态变化的值,用**节点属性 + object_id**(见步骤 4 的 `last_event`)。

### 3. 超时(timeout)
**调用**:`await_condition(code="false", timeout_ms=300, poll_interval_ms=100)`。
**预期**:`{met:false, timeout:true}`(约 300ms 后返回)。

### 4. 配合 simulate_input(闭环)
(需 `case_simulate_input.md` 的 demo 场景,Root id 记为 `<id>`)
**调用**:`simulate_input(event={type:"key", keycode:32})` → `await_condition(code="last_event == \"key:32\"", object_id=<id>, timeout_ms=1000)` → `{met:true, value:true}`。

> 这是"**操作 → 等效果 → 验证**"全闭环的典型:simulate_input 按 key → await_condition 等 _input 把 last_event 更新 → 验证对得上。

## 跨版本关注点

- 轮询的 `code` 是 `Expression`(白名单函数,见 `case_runtime_probes.md`)。版本升级若白名单变,能轮询的条件变。
- TS 侧 `setTimeout`/`Date.now` 轮询不受 Godot 版本影响。

## 已知行为

- **真值判断**:null/false/0/""/空容器 = false,其余 true(`isTruthy`)。
- **受 MCP 客户端超时限制**:`timeout_ms` 上限受客户端工具调用超时约束(通常 60s)。长等待分多次调用。
- **每轮一次 IPC**:`poll_interval_ms` 下限受 IPC 延迟(~50-100ms),设太小无益。
- **不阻塞 game/server**:server.ts 端 `while + await sleep`(非阻塞),game 正常跑。
