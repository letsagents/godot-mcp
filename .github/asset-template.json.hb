{{!-- Godot Asset Library asset edit 模板
  -- 由 deep-entertainment/godot-asset-lib-action 渲染,输出 POST /asset/{id} 的 body。
  -- 全字段(对齐 action 官方示例)——AssetLib API 只保证 null=unchanged,省略字段
  -- 行为不保证,所以用全字段最稳。
  --
  -- download_commit 用 {{ env.GITHUB_SHA }}(commit hash):AssetLib 新政策不再支持
  -- tag/branch,要 40/64 位 hex commit hash。release 事件里 GITHUB_SHA = tag 指向的 commit。
  --
  -- ⚠️ category_id 需填 Tools 分类的真实数字 id(见下方查询方法)。
  --}}
{
  "title": "Godot MCP Bridge",
  "description": "Let AI coding agents (Claude Code, Cursor, Codex, Gemini, ...) see Godot runtime feedback — errors, scene tree, node properties, screenshots, interactive breakpoints — and act on it, closing the AI self-correction loop. An MCP bridge over the Godot debug protocol + editor APIs.\n\nTwo parts: (1) this editor addon — copy addons/godot-mcp/ into your project; (2) npm package @letsagents/godot-mcp — 'npm install -g @letsagents/godot-mcp', the MCP server your AI client spawns. When installing from Asset Library, only check the addons/ folder.",
  "category_id": "5",
  "godot_version": "4.8",
  "version_string": "{{ context.release.tag_name }}",
  "cost": "MIT",
  "download_provider": "GitHub",
  "download_commit": "{{ env.GITHUB_SHA }}",
  "browse_url": "{{ context.repository.html_url }}",
  "issues_url": "{{ context.repository.html_url }}/issues",
  "icon_url": "https://raw.githubusercontent.com/letsagents/godot-mcp/main/addons/godot-mcp/icon.png"
}
