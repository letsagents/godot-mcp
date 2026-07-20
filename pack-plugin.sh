#!/usr/bin/env bash
# Pack the Godot plugin (addons/godot-mcp/) into a zip for the Godot Asset
# Library submission. The zip's top level is addons/godot-mcp/ so it lands
# correctly when extracted into a project root.
#
# Uses `git archive` (cross-platform, ships with git) — packs the COMMITTED
# tree, so commit plugin changes before running. Version is read from plugin.cfg.
#
# Usage:  ./pack-plugin.sh
set -euo pipefail

CFG="addons/godot-mcp/plugin.cfg"
VERSION="$(grep '^version=' "$CFG" | head -1 | cut -d'"' -f2)"
if [ -z "$VERSION" ]; then
	echo "ERROR: could not read version from $CFG" >&2
	exit 1
fi

OUT="godot-mcp-${VERSION}.zip"
rm -f "$OUT"
git archive --format=zip -o "$OUT" HEAD -- addons/godot-mcp
echo "Packed $OUT (plugin version $VERSION)"
echo "Top-level entries (should start with addons/godot-mcp/):"
unzip -l "$OUT" 2>/dev/null | sed -n '4,15p' || true
