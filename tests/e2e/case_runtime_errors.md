# case_runtime_errors:运行时错误捕获

验证 `get_runtime_errors` 能抓到 game 的运行时错误(GDScript 异常 / `push_error` / SCRIPT ERROR),结构化(file / line / backtrace)。

**覆盖工具**:`get_runtime_errors`(模式 ① debug_data)

---

## 前置

1. 调 `play_scene(mode="main")` 启 game(**AI 全自动控制启停,无需手动 Play**)。
2. godot-mcp 插件启用 + Claude Code `/mcp` 连上。

---

## 步骤 + 预期

### 触发一个错误

dev 项目(`main.tscn`)默认无自定义脚本,没有自然错误源。**最简单的触发方式:调一个无效 object id**,game 侧 `instance_from_id` 的 C++ 防御会 push error。

**调用**:`inspect_node(object_id=99999999)`(无效 id)

这本身会返回引导错误(见 case_scene_tree 的"无效 id"),**同时** game 侧触发:
```
[ERROR] Condition "slot >= slot_max" is true. Returning: nullptr at ./core/object/object.h:920
  in get_instance()
```

### get_runtime_errors 捕获

**调用**:`get_runtime_errors(include_warnings=true, clear=true)`

**预期**(刚被无效 id 触发):
```
1 runtime error(s):
[ERROR] Condition "slot >= slot_max" is true. Returning: nullptr at ./core/object/object.h:920
  in get_instance()
```
- `clear=true`(默认)拉取即清空,下次只看新增。
- 无错误时返回 `No new runtime errors.`。

### 想触发 GDScript 错误(可选,更贴近真实)

在 game 场景加一个脚本,`_ready` 里写 `push_error("test")` 或故意 null access(`var x = null; x.foo()`),Play 后调 `get_runtime_errors` 能看到带 file / line / backtrace 的结构化错误(实测:`instance_from_id` 的 C++ error 没有 GDScript backtrace,因为是引擎内部)。

---

## 跨版本关注点

- ⚠️ `object.h` 的行号随版本漂移(4.7.2 = `:912`,4.8 = `:920`)—— 断言「`slot >= slot_max` / `get_instance` 出现在错误里」即可,别硬编码行号。

- error 走 **debug 协议 `"error"` 消息**(不是 editor Output 面板,见 pitfalls #1)。
- wire 格式 `OutputError`(`debugger_marshalls.cpp:101-149`):`[hr,min,sec,msec, file, func, line, error_cond, error_descr, warning, stack_elems*3, frames...]`。字段顺序变了 → `error_collector.push_error_data` 解析挂(有 `test_wire_parse.gd` 守门)。
- `debug_data` 信号能连(pitfalls #3 勘误了旧调研的"不可连")。

## 已知行为(非 bug,不用修)

- **error 时间戳是 game 运行时长,非墙上时钟**:Godot 在 `remote_debugger.cpp:183` 用 `OS::get_ticks_msec()`(game 启动后毫秒)填 OutputError 的 hr/min/sec/msec。所以 `get_runtime_errors` 返回的 `time` 是"game 启动后跑了多久",不是墙上时钟(墙上 8:40 时 `time` 可能显示 `0:02:26`)。和 Godot Debugger 面板一致,符合引擎设计。
- `instance_from_id` 的 `slot >= slot_max` C++ 报错**无法从 GDScript 规避**,但 `call_node_method` / `inspect_node` 会先检测无效 id 并返回明确引导(见 case_scene_tree),不依赖这个 C++ error。
- `@tool` 脚本(mcp_assets / bridge / debugger / plugin)的 error **不进** `get_runtime_errors`,进 editor Output 面板(pitfalls #10)。
