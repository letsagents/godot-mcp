#!/usr/bin/env bash
# godot-mcp local check — compile server + syntax-check all addon .gd + run
# GDScript unit tests. Run before committing / packaging.
# Linux/macOS version (LF line endings). For Windows use check.bat.
# Override the Godot binary via the GODOT env var (default: "godot" on PATH).
set -e

GODOT="${GODOT:-godot}"
ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"

echo "=== 1. Compile MCP server (tsc) ==="
( cd mcp-server && npm run build )

echo "=== 2. Syntax-check all addon .gd ==="
for f in mcp_runtime mcp_debugger mcp_bridge mcp_assets output_collector plugin error_collector mcp_wire mcp_log; do
	echo "  $f.gd"
	"$GODOT" --headless --path "$ROOT" --check-only --script "res://addons/godot-mcp/$f.gd"
done

echo "=== 3. Run GDScript unit tests (run_all.gd) ==="
"$GODOT" --headless --path "$ROOT" --script res://tests/gdscript/run_all.gd

echo "=== ALL CHECKS PASSED ==="
