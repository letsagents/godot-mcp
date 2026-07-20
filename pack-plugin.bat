@echo off
REM Pack the Godot plugin (addons\godot-mcp\) into a zip for the Godot Asset
REM Library. The zip's top level is addons/godot-mcp/ so it installs correctly
REM when extracted into a project root.
REM
REM Uses `git archive` (cross-platform, ships with git) — packs the COMMITTED
REM tree, so commit plugin changes before running. Version is read from plugin.cfg.
REM
REM Usage:  pack-plugin.bat
setlocal

set CFG=addons\godot-mcp\plugin.cfg
set VERSION=
for /f "tokens=2 delims==" %%v in ('findstr /b "version=" "%CFG%"') do set VERSION=%%v
if "%VERSION%"=="" (
	echo ERROR: could not read version from %CFG% >&2
	exit /b 1
)
set VERSION=%VERSION:"=%

set OUT=godot-mcp-%VERSION%.zip
if exist "%OUT%" del "%OUT%"
git archive --format=zip -o "%OUT%" HEAD -- addons/godot-mcp
echo Packed %OUT% (plugin version %VERSION%)
echo Verify the zip: top level should be addons\godot-mcp\
endlocal
