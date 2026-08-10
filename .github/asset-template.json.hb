{{!-- Godot Asset Library asset edit 模板
  -- 由 deep-entertainment/godot-asset-lib-action 渲染,输出 POST /asset/{id} 的 body。
  -- 渲染时注入 context(github webhook)和 env,见 action 文档。
  --
  -- ⚠️ 首次在网页手动提交 AssetLib 后,需要你回填一次:
  --   category_id : 换成你那个 asset 的真实分类 id(整数,在 AssetLib 网页编辑表单的
  --                 分类下拉里能看到,或问 me)。其余字段已填好,一般不用动。
  --   godot_version: 按你首次提交时选的引擎版本调整(默认 4.4)。
  --
  -- version_string / download_commit 自动取 release tag,每次发版无需手动改。
  --}}
{
  "title": "Godot MCP Bridge",
  "description": "Let AI coding agents (Claude Code, Cursor, Codex, Gemini, ...) see Godot runtime feedback — errors, scene tree, node properties, screenshots, interactive breakpoints — and act on it, closing the AI self-correction loop. An MCP bridge over the Godot debug protocol + editor APIs.\n\nTwo parts: (1) this editor addon — copy addons/godot-mcp/ into your project; (2) npm package @letsagents/godot-mcp — 'npm install -g @letsagents/godot-mcp', the MCP server your AI client spawns. When installing from Asset Library, only check the addons/ folder.",
  "category_id": "REPLACE_WITH_REAL_CATEGORY_ID",
  "godot_version": "4.4",
  "version_string": "{{ context.release.tag_name }}",
  "cost": "MIT",
  "download_provider": "GitHub",
  "download_commit": "{{ context.release.tag_name }}",
  "browse_url": "{{ context.repository.html_url }}",
  "issues_url": "{{ context.repository.html_url }}/issues",
  "icon_url": "https://raw.githubusercontent.com/letsagents/godot-mcp/main/addons/godot-mcp/icon.png"
}
