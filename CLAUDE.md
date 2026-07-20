# CLAUDE.md

本项目的跨工具指令在 [`AGENTS.md`](AGENTS.md)(Codex / Cursor / Copilot / Gemini 等共用同一份)。Claude Code 通过 import 自动读到全文:

@AGENTS.md

## Claude Code 专属

以下操作在其他 MCP 客户端里命令/位置不同(Cursor / Cline / Codex 没有 `/mcp` 斜杠命令):

- **重连 MCP**:改了插件 `.gd` 后调 `reload_plugin` 工具会断开 MCP 连接。Claude Code 里用 `/mcp reconnect` 重连;其他客户端重启客户端即可。
- **配置文件**:项目根 `.mcp.json`(模板 `.mcp.json.example`)。其他客户端配置见 README。
