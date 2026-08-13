@echo off
REM godot-mcp local check — compile server + syntax-check all addon .gd + run
REM GDScript unit tests. Run before committing / packaging.
REM Windows version (CRLF line endings). For Linux/macOS use check.sh.
REM Override the Godot binary via the GODOT env var (default: "godot" on PATH).
setlocal enabledelayedexpansion

if "%GODOT%"=="" set GODOT=godot
set ROOT=%~dp0
cd /d "%ROOT%"

echo === 1. Compile MCP server (tsc) ===
pushd mcp-server
call npm run build
if errorlevel 1 ( popd & exit /b 1 )
popd

echo === 2. Syntax-check all addon .gd ===
for %%f in (mcp_runtime mcp_debugger mcp_bridge mcp_assets output_collector plugin error_collector mcp_wire mcp_log) do (
	echo   %%f.gd
	"%GODOT%" --headless --path "%ROOT%" --check-only --script "res://addons/godot-mcp/%%f.gd"
	if errorlevel 1 exit /b 1
)

echo === 3. Run GDScript unit tests (run_all.gd) ===
"%GODOT%" --headless --path "%ROOT%" --script res://tests\gdscript\run_all.gd
if errorlevel 1 exit /b 1

echo === ALL CHECKS PASSED ===
endlocal
