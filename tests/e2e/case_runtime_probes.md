# case_runtime_probes:运行时表达式求值 + print 日志

验证运行时"灵活探针"链路:`eval`(单表达式求值,模式②)+ `get_console_output`(print 日志,模式①)。前者比 `set_node_property`/`call_node_method` 更灵活(内联算术/属性/方法链/白名单函数),后者抓 game 的 print(时序调试,与 `get_runtime_errors` 是不同流)。

**覆盖工具**(模式 ② mcp:capture / ① debug_data):
- `eval` / `get_console_output`

---

## 前置

1. 调 `play_scene(mode="main")` 启 game。
2. godot-mcp 插件启用 + Claude Code `/mcp` 连上。

---

## 步骤 + 预期

### 1. eval — 算术 / 白名单函数(无 base)

**调用**:`eval(code="1 + 2 * 3")`

**预期**:`7`(`Expression` 支持算术/逻辑/比较)。

**调用**:`eval(code="Vector2(3, 4).length()")`

**预期**:`5`(构造 + 方法 + 白名单函数)。

### 2. eval — 以节点为 base(bare 标识符解析到 base)

先 `get_scene_tree()` 拿 Root Label 的 `<id>`。

**调用**:`eval(code="get_class()", object_id=<id>)`

**预期**:`"Label"`(`get_class()` 解析为 `base.get_class()`)。

**调用**:`eval(code="text", object_id=<id>)`(属性访问)

**预期**:Label 的 text(`"Godot MCP POC ..."`)。

### 3. eval — 限制(不支持语句)

**调用**:`eval(code="var x = 5")`

**预期**:error —— `Expression` 是纯表达式求值器,不支持 `var`/`if`/`for`/赋值/多行/`await`(tokenizer 把 `var` 当普通标识符 → `base.var` → null/self error)。复杂逻辑用 `call_node_method` 或改代码重 Play(pitfalls #19)。

### 4. get_console_output — 抓 print

**调用**:`get_console_output()`(默认 `clear=true`)

**预期**(main.tscn,game 启动后):至少 1 行 —— 引擎启动 banner(`Godot Engine v4.7...` + `Vulkan ... - Forward+`,一条 print 含两行文本)。⚠️ 旧版预期的 `[mcp-runtime] registered mcp: capture` 在 2026-08-13 日志门控(`mcp_log.gd`,`VERBOSE=false` 发布静默)后**不再输出**,别等它。**main.tscn 本身无脚本**,但 game 进程启动时 Godot 引擎自己会 print banner(实测验证)。

**在"有 print 的 game"上验证抓取**(用户项目 / 给 main.tscn 加脚本):
- game 脚本 `print("hello")` → `get_console_output()` → 含 `[log] hello`。
- `types=["error"]` → 只 `printerr`,不含 `print`(type_name 过滤)。
- `clear=false` 累积;`clear=true` 拉取即清(下次只返回新的)。

---

## 跨版本关注点

- `Expression` 类(`core/math/expression`):AST 节点类型 + 白名单函数(`variant_utility.cpp`)。版本升级若白名单变,`eval` 能力变。
- print capture:`EngineDebugger` 把 game 的 print 传到 editor 的 `output_collector`(与 error 走 `"error"` 消息不同流,pitfalls #1)。若 debug 协议 print 消息变,`get_console_output` 挂。

## 已知行为

- `eval` 是**单表达式** GDScript(`Expression`),**非**完整 REPL —— 不支持语句(pitfalls #19)。
- `eval` 的 base CALL 能改 game 状态(`queue_free`/`get_tree().quit()`)—— AI 负责 + bridge 30s 超时兜底。
- `get_console_output` 抓的是 **game 进程**的 print,**不是** editor 的(@tool 脚本的 print 不进;那要看 editor Output 面板)。
