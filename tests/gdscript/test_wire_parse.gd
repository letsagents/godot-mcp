extends SceneTree

# Tests for wire-format parsing: parse_scene_tree / parse_inspect_objects
# (mcp_wire.gd) + push_error_data (error_collector.gd). These formats are the
# most likely thing to break across Godot versions — the cross-version guardrail.
#
# Standalone:
#   "D:/Godot/...exe" --headless --path "E:/WorkSpace/godot-mcp" --script res://tests/gdscript/test_wire_parse.gd
# Via runner: run_all.gd calls static run().

static var _pass := 0
static var _fail := 0


static func _check(name: String, cond: bool) -> void:
	if cond:
		_pass += 1
	else:
		_fail += 1
		print("  FAIL: %s" % name)


static func run() -> Dictionary:
	_pass = 0
	_fail = 0
	var Wire = load("res://addons/godot-mcp/mcp_wire.gd")
	var w = Wire.new()
	var EC = load("res://addons/godot-mcp/error_collector.gd")
	var ec = EC.new()

	# === parse_scene_tree ===
	# Root(2 children) -> Child1(leaf, view_flags=6=has_visible+visible)
	#                  + Child2(1 child -> Grandchild leaf)
	# 6 elems/node: [child_count, name, type, id, scene_file_path, view_flags]
	var arr = [
		2, "Root", "Node", 100, "", 0,
		0, "Child1", "Label", 101, "res://a.tscn", 6,
		1, "Child2", "Node", 102, "res://b.tscn", 0,
		0, "Grandchild", "Label", 103, "res://c.tscn", 6,
	]
	var tree = w.parse_scene_tree(arr)
	_check("scene root.name", tree.get("name", "") == "Root")
	_check("scene root.type", tree.get("type", "") == "Node")
	_check("scene root.id", tree.get("id", 0) == 100)
	_check("scene root no child_count key", not tree.has("child_count"))
	var kids = tree.get("children", [])
	_check("scene root children.size==2", kids.size() == 2)
	_check("scene child1.name", kids[0].get("name", "") == "Child1")
	_check("scene child1 has_visible (flags=6 bit2)", bool(kids[0].get("has_visible_method", false)) == true)
	_check("scene child1 visible (flags=6 bit4)", bool(kids[0].get("visible", false)) == true)
	_check("scene child1 not visible_in_tree (flags=6 no bit8)", bool(kids[0].get("visible_in_tree", true)) == false)
	_check("scene child2.name", kids[1].get("name", "") == "Child2")
	_check("scene child2 has no visible method (flags=0)", bool(kids[1].get("has_visible_method", true)) == false)
	var grand = kids[1].get("children", [])
	_check("scene child2 children.size==1", grand.size() == 1)
	_check("scene grandchild.name", grand[0].get("name", "") == "Grandchild")

	# === parse_inspect_objects ===
	# 1 object, 3 props: text(normal), Visibility(CATEGORY header, filtered),
	# visible(normal).
	var data = [[100, "Label", [
		["text", TYPE_STRING, 0, "", PROPERTY_USAGE_DEFAULT, "Hello"],
		["Visibility", TYPE_NIL, 0, "", PROPERTY_USAGE_CATEGORY, null],
		["visible", TYPE_BOOL, 0, "", PROPERTY_USAGE_DEFAULT, true],
	]]]
	var objs = w.parse_inspect_objects(data)
	_check("inspect objects.size==1", objs.size() == 1)
	_check("inspect obj.id", objs[0].get("id", 0) == 100)
	_check("inspect obj.class_name", objs[0].get("class_name", "") == "Label")
	var props = objs[0].get("properties", [])
	_check("inspect props.size==2 (CATEGORY filtered)", props.size() == 2)
	_check("inspect prop0.name==text", props[0].get("name", "") == "text")
	_check("inspect prop0.value==Hello", props[0].get("value", "") == "Hello")
	_check("inspect prop0.type==STRING", props[0].get("type", -1) == TYPE_STRING)
	_check("inspect prop1.name==visible", props[1].get("name", "") == "visible")
	_check("inspect prop1.value==true", bool(props[1].get("value", false)) == true)

	# === push_error_data ===
	# [hr,min,sec,msec, file, func, line, error_cond, error_descr, warning,
	#  stack_elems*3, frame(file,func,line) ...]
	ec.push_error_data([12, 30, 45, 500, "res://foo.gd", "_boom", 15,
		"Invalid access to property 'name'", "custom push_error text", false, 6,
		"res://foo.gd", "_boom", 15, "res://main.gd", "_ready", 9])
	_check("ec count==1", ec.count() == 1)
	var e = ec.take(false, true)[0]
	_check("err.file", e.get("file", "") == "res://foo.gd")
	_check("err.line", e.get("line", 0) == 15)
	_check("err.function", e.get("function", "") == "_boom")
	_check("err.message (descr priority)", e.get("message", "") == "custom push_error text")
	_check("err.condition", e.get("condition", "") == "Invalid access to property 'name'")
	_check("err.level==error", e.get("level", "") == "error")
	_check("err.time", e.get("time", "") == "12:30:45:500")
	var bt = e.get("backtrace", [])
	_check("err.backtrace.size==2", bt.size() == 2)
	_check("err.bt0.file", bt[0].get("file", "") == "res://foo.gd")
	_check("err.bt0.line", bt[0].get("line", 0) == 15)
	_check("err.bt1.function", bt[1].get("function", "") == "_ready")

	# error_descr empty -> message falls back to condition
	ec.push_error_data([0, 0, 0, 0, "res://x.gd", "f", 1, "the condition", "", false, 0])
	var e2 = ec.take(false, true)[0]
	_check("err message fallback to condition", e2.get("message", "") == "the condition")

	# malformed (size<11) -> ignored, no crash
	ec.push_error_data([1, 2, 3])
	_check("err malformed ignored (count==0)", ec.count() == 0)

	# warning flag -> level=warning (filtered out by default, seen with include_warnings)
	ec.push_error_data([0, 0, 0, 0, "res://w.gd", "g", 2, "warn cond", "warn msg", true, 0])
	_check("warning filtered out by default take", ec.take(false, true).is_empty())
	ec.push_error_data([0, 0, 0, 0, "res://w.gd", "g", 2, "warn cond", "warn msg", true, 0])
	var w_arr = ec.take(true, true)
	_check("warning included with include_warnings", w_arr.size() == 1 and w_arr[0].get("level", "") == "warning")

	# === parse_stack_dump ===
	# [field_total(=frames*3), file,line,func, file,line,func, ...] — frame 0 = top
	var sd = [6, "res://a.gd", 10, "_ready", "res://b.gd", 22, "_process"]
	var frames = w.parse_stack_dump(sd)
	_check("stack frames.size==2", frames.size() == 2)
	_check("stack frame0.file", frames[0].get("file", "") == "res://a.gd")
	_check("stack frame0.line", frames[0].get("line", 0) == 10)
	_check("stack frame0.function", frames[0].get("function", "") == "_ready")
	_check("stack frame0.frame_level==0", frames[0].get("frame_level", -1) == 0)
	_check("stack frame1.function", frames[1].get("function", "") == "_process")
	_check("stack frame1.frame_level==1", frames[1].get("frame_level", -1) == 1)
	# malformed: claims 3 frames (field_total=9) but only 1 trio present — no crash, 1 frame
	var sd_bad = [9, "res://a.gd", 1, "f"]
	_check("stack malformed returns 1 frame (no crash)", w.parse_stack_dump(sd_bad).size() == 1)
	_check("stack empty input no crash", w.parse_stack_dump([]).is_empty())

	# === parse_stack_frame_var ===
	# [name, scope, variant_type, value, type_hint]
	var sfv = w.parse_stack_frame_var(["hp", 0, TYPE_INT, 100, "int"])
	_check("framevar.name", sfv.get("name", "") == "hp")
	_check("framevar.scope==0 local", sfv.get("scope", -1) == 0)
	_check("framevar.value==100", sfv.get("value", 0) == 100)
	_check("framevar.not truncated", bool(sfv.get("truncated", true)) == false)
	# truncated: variant_type != NIL but value is null (>1MiB dropped to nil)
	var sfv_trunc = w.parse_stack_frame_var(["big", 0, TYPE_STRING, null, ""])
	_check("framevar truncated (non-NIL type, null value)", bool(sfv_trunc.get("truncated", false)) == true)
	# genuine nil: variant_type == NIL, value null -> NOT truncated
	var sfv_nil = w.parse_stack_frame_var(["x", 0, TYPE_NIL, null, ""])
	_check("framevar genuine nil not truncated", bool(sfv_nil.get("truncated", true)) == false)
	# compound value rendered via var_to_str (Vector2 -> "Vector2(...)")
	var sfv_vec = w.parse_stack_frame_var(["pos", 0, TYPE_VECTOR2, Vector2(3, 4), ""])
	var vec_val = sfv_vec.get("value", 0)
	_check("framevar compound value is var_to_str string", typeof(vec_val) == TYPE_STRING and String(vec_val).begins_with("Vector2"))
	# malformed (<5) -> empty dict, no crash
	_check("framevar malformed returns empty", w.parse_stack_frame_var(["a", 0]).is_empty())

	ec.free()  # Node never added to a tree — free explicitly to avoid leak spam
	return {"pass": _pass, "fail": _fail}


func _init() -> void:
	print("=== test_wire_parse ===")
	var r: Dictionary = run()
	print("test_wire_parse: %d pass, %d fail" % [int(r["pass"]), int(r["fail"])])
	quit(0 if int(r["fail"]) == 0 else 1)
