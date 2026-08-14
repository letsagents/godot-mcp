# @letsagents/godot-mcp

[English](README.md) | [中文](README_CN.md)

> 让 AI 客户端拿到 Godot **运行时反馈**(错误 / 场景树 / 节点属性 / 截图)的 MCP server。

本包是 **Godot MCP Bridge** 的 **server 部分**。它在 MCP 客户端(Claude Code / Codex / DeepSeek Harness)和 Godot 编辑器的内置 debug 协议之间做桥接。

> 📦 本包**只是 server**。**Godot 编辑器插件**需要另外安装 —— 见下方[前置条件](#前置条件)。
>
> 完整文档、工具列表、架构说明见[主仓库](https://github.com/letsagents/godot-mcp)。

## 安装

```bash
npm install -g @letsagents/godot-mcp
```

全局注册 `godot-mcp` 命令。

## 前置条件

1. **Node.js ≥ 20** —— 跑 MCP server 用(`@modelcontextprotocol/server` v2 要求)。
2. **Godot 编辑器插件** —— 先在你的 Godot 项目里装好:Godot 编辑器 → **AssetLib** → 搜 "Godot MCP Bridge" → **Install**(或从 [Releases](https://github.com/letsagents/godot-mcp/releases) 下 `.zip` 解压到 `addons/`),在 **Project Settings → Plugins** 勾选启用。
3. **Godot 编辑器开着** 且插件已启用。插件会开一个 TCP bridge(默认端口 `6510`),本 server 连接它。

## 配置你的 MCP 客户端

标准 MCP server(stdio)。`GODOT_MCP_BRIDGE_PORT` 要和插件的 bridge 端口一致(默认 `6510`)。

**Claude Code** —— 项目根 `.mcp.json`:
```json
{
  "mcpServers": {
    "godot-mcp": { "command": "godot-mcp", "env": { "GODOT_MCP_BRIDGE_PORT": "6510" } }
  }
}
```

**DeepSeek Harness** —— 加到工作区(运行 `dsh` 的目录)的 `cordis.yml` 组合文件:
```yaml
- id: mcp-godot
  name: '@deepseek-ai/dsh-mcp-client'
  config:
    serverName: godot
    transport: stdio
    command: godot-mcp
    env:
      GODOT_MCP_BRIDGE_PORT: '6510'
```

**Codex CLI**(`~/.codex/config.toml`,TOML,仅 stdio):
```toml
[mcp_servers.godot-mcp]
command = "godot-mcp"
env = { GODOT_MCP_BRIDGE_PORT = "6510" }
```

> **fallback**(无法全局装时):`command` 换 `"node"`、加 `"args": ["/abs/path/to/server.js"]`。

## 工作原理

```
MCP 客户端 ←stdio→ @letsagents/godot-mcp ←TCP:6510→ [Godot 编辑器] bridge → 运行中的 game
```

server 是个薄翻译层:一边说 MCP(stdio),一边是到编辑器内 bridge 的本地 TCP 协议。bridge 再用 Godot 的 debug 协议和运行中的 game 通信。对用户项目零侵入(一个 EditorPlugin,不用手动加 autoload)。

## 环境变量

| 变量 | 默认 | 用途 |
|---|---|---|
| `GODOT_MCP_BRIDGE_PORT` | `6510` | 插件 bridge 监听的 TCP 端口,两边必须一致。多 editor 并行时,每个项目在 `project.godot` 的 `[godot_mcp] bridge_port` 设不同端口。 |

## 工具

**41 个工具** —— 运行时反馈(`get_runtime_errors` / `get_scene_tree` / `inspect_node` / `screenshot` / …)、交互式断点调试、编辑期素材查询、效能控制。完整列表 + 用法见 [docs/tools.md](https://github.com/letsagents/godot-mcp/blob/main/docs/tools.md)。

## License

MIT © LuoHan
