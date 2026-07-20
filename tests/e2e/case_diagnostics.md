# case_diagnostics:编辑期静态诊断(LSP)

验证 `get_diagnostics` —— 编辑期 GDScript 诊断(语法错 + 类型错 + warning),走 Godot LSP 独立通道(模式④,**不经 bridge**)。`get_runtime_errors` 的编辑期对偶:AI 写完代码、Play **前**抓错。

**覆盖工具**(模式 ④ LSP 独立通道):
- `get_diagnostics`

---

## 前置

1. **Godot editor 开着**(LSP 是 editor plugin,打开 editor 自动启 `127.0.0.1:6005`)。
2. godot-mcp 插件启用 + Claude Code `/mcp` 连上。
3. **不用 Play**(编辑期诊断,与 game 运行无关)。

---

## 步骤 + 预期

### 1. clean 文件 — 0 诊断

**调用**:`get_diagnostics(path="res://addons/godot-mcp/mcp_wire.gd")`

**预期**:`No diagnostics (file is clean).`(生产代码无错无 warning)。

### 2. 错误文件 — error + warning

临时造 `tests/gdscript/_tmp_diag.gd`:
```gdscript
extends RefCounted
func check() -> void:
    var x: int = "hello"   # 类型错 (error);x 赋值后从未读取 → 也 UNUSED_VARIABLE
    var unused := 5        # UNUSED_VARIABLE
```

**调用**:`get_diagnostics(path="res://tests/gdscript/_tmp_diag.gd")`

**预期**(4 条 —— 2 error + 2 warning;`var x` 赋值后从未被读取,也算 UNUSED_VARIABLE):
```
[error]   3:15 Cannot assign a value of type "String" as "int".
[error]   3:15 Cannot assign a value of type String to variable "x" with specified type int.
[warning] 3:2  [UNUSED_VARIABLE] (UNUSED_VARIABLE): The local variable "x" is declared but never used...
[warning] 4:2  [UNUSED_VARIABLE] (UNUSED_VARIABLE): The local variable "unused" is declared but never used...
```
(行号对应上面代码块 var x=3 / var unused=4;实际行号随 `_tmp_diag.gd` 的空行/注释 layout 变。类型错报 2 条 error 是 analyzer 标准 —— 泛型 + 具体,见下面"已知行为"。)
- severity = `error`/`warning`(LSP 1/2 映射)。
- 行列号 **1-based**(LSP range 0-based +1)。
- warning 的 `code` 从 message 的 `(NAME):` 前缀解析(`UNUSED_VARIABLE`)。

**用完删** `_tmp_diag.gd`(避免污染项目)。

### 3. 路径解析 — res:// 与绝对路径

**调用**:`get_diagnostics(path="res://addons/godot-mcp/plugin.gd")`,再传绝对路径(如 `<项目根>/addons/godot-mcp/plugin.gd`)。

**预期**:两者等价(server.ts 用 `PROJECT_ROOT` 把 `res://` 解析成绝对路径给 LSP)。

---

## 跨版本关注点

- **LSP 协议**(`initialize`/`initialized`/`didOpen` 传全文/`publishDiagnostics`/`didClose`)—— `mcp-server/lsp_client.ts` 实现。GDScript LSP 是 **push 模式**(无 `textDocument/diagnostic` pull)。
- 诊断填充(`gdscript_extend_parser.cpp::update_diagnostics`):`ParserError` → severity=1,`GDScriptWarning` → severity=2。版本升级若 warning 类型清单变,`code` 解析变。
- `gdscript_warning.h` 的 warning 类型(40+:`UNUSED_VARIABLE`/`INTEGER_DIVISION`/`SHADOWED_VARIABLE`/`UNSAFE_CAST`/`MISSING_AWAIT`/...)—— 默认多数 WARN,少数 IGNORE/ERROR。

## 已知行为

- `code` 字段:**error 时为空,warning 时是类型名**(LSP `diagnostic.code` 恒为 0,server.ts 从 message `(NAME):` 前缀解析)。
- 一次类型错可能报 **2 条 error**(analyzer 对同一错报泛型 + 具体两条)。
- LSP 在 editor 进程、`EngineDebugger` active → **能拿 warning**(`--check-only` 子进程拿不到,因其 EngineDebugger 不 active —— 这是走 LSP 而非子进程的根本原因)。
- `lsp_client.ts` 短连接:每次调用新建连接(handshake → didOpen → 等 publishDiagnostics → didClose → 断),避免干扰用户自己的 LSP client(VS Code 等)。
