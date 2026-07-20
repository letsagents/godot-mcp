extends SceneTree

# godot-mcp GDScript unit test runner.
#
# Run (headless, any Godot version):
#   "D:/Godot/Godot_vX.Y.exe" --path "E:/WorkSpace/godot-mcp" --headless --script res://tests/gdscript/run_all.gd
#
# Each test_*.gd extends SceneTree with a static run() -> {pass, fail}. This
# runner calls them in sequence and aggregates. These tests are the cross-version
# guardrail — wire parsing + variant codec are the most likely things to break
# across Godot versions (changing debug wire formats, Variant::Type reordering,
# var_to_str formatting). Swap the Godot binary and re-run; a failure pinpoints
# which parse/encode path drifted.

func _init() -> void:
	print("=== godot-mcp GDScript unit tests ===")
	var tests = [
		"res://tests/gdscript/test_wire_parse.gd",
		"res://tests/gdscript/test_variant_codec.gd",
	]
	var total_pass := 0
	var total_fail := 0
	for path in tests:
		var T = load(path)
		print("--- %s ---" % path)
		var r: Dictionary = T.run()
		var p: int = int(r.get("pass", 0))
		var f: int = int(r.get("fail", 0))
		print("  -> %d pass, %d fail" % [p, f])
		total_pass += p
		total_fail += f
	print("=== TOTAL: %d pass, %d fail ===" % [total_pass, total_fail])
	quit(0 if total_fail == 0 else 1)
