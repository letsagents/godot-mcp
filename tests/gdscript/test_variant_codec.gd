extends SceneTree

# Tests for variant encode/decode across the MCP bridge boundary:
#   _variant_to_jsonable (mcp_wire, editor->JSON)
#   _to_jsonable          (mcp_bridge, JSON normalize)
#   _jsonable_to_variant  (mcp_bridge, JSON->Godot, for set_node_property value)
# Plus round-trip: Variant -> jsonable -> Variant should equal the original for
# compound types that survive var_to_str/str_to_var.
#
# Standalone:
#   "D:/Godot/...exe" --headless --path "E:/WorkSpace/godot-mcp" --script res://tests/gdscript/test_variant_codec.gd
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
	var MB = load("res://addons/godot-mcp/mcp_bridge.gd")
	var mb = MB.new()

	# === _variant_to_jsonable: primitives pass through ===
	_check("v2j(null)==null", w._variant_to_jsonable(null) == null)
	_check("v2j(true)==true", w._variant_to_jsonable(true) == true)
	_check("v2j(42)==42", w._variant_to_jsonable(42) == 42)
	_check("v2j(3.14)==3.14", w._variant_to_jsonable(3.14) == 3.14)
	_check("v2j('hi')=='hi'", w._variant_to_jsonable("hi") == "hi")
	# compounds -> var_to_str string
	_check("v2j(Vector2)==var_to_str", w._variant_to_jsonable(Vector2(3, 4)) == var_to_str(Vector2(3, 4)))
	_check("v2j(Color)==var_to_str", w._variant_to_jsonable(Color(1, 0, 0)) == var_to_str(Color(1, 0, 0)))

	# === _to_jsonable (mcp_bridge): same shape ===
	_check("tj(null)==null", mb._to_jsonable(null) == null)
	_check("tj(true)==true", mb._to_jsonable(true) == true)
	_check("tj(42)==42", mb._to_jsonable(42) == 42)
	_check("tj(string)==string", mb._to_jsonable("hi") == "hi")
	_check("tj(Vector2)==var_to_str", mb._to_jsonable(Vector2(3, 4)) == var_to_str(Vector2(3, 4)))

	# === _jsonable_to_variant: JSON -> Godot ===
	_check("j2v(Vector2 str)", mb._jsonable_to_variant(var_to_str(Vector2(3, 4))) == Vector2(3, 4))
	_check("j2v(Color str)", mb._jsonable_to_variant(var_to_str(Color(1, 0, 0))) == Color(1, 0, 0))
	_check("j2v(plain str stays str)", mb._jsonable_to_variant("hello") == "hello")
	_check("j2v(bool passthrough)", mb._jsonable_to_variant(true) == true)
	_check("j2v(int passthrough)", mb._jsonable_to_variant(42) == 42)
	_check("j2v(null passthrough)", mb._jsonable_to_variant(null) == null)
	# CAVEAT (documented): a bare numeric string parses as a number
	_check("j2v('42' parses to 42)", mb._jsonable_to_variant("42") == 42)

	# === round-trip: Variant -> jsonable -> Variant ===
	var cases = [Vector2(3, 4), Vector2(-1.5, 2.5), Vector3(1, 2, 3), Color(1, 0.5, 0, 0.5), Rect2(10, 20, 30, 40)]
	for v in cases:
		var enc = w._variant_to_jsonable(v)
		var dec = mb._jsonable_to_variant(enc)
		_check("roundtrip %s" % str(v), dec == v)

	mb.free()  # Node never added to a tree — free explicitly to avoid leak spam
	return {"pass": _pass, "fail": _fail}


func _init() -> void:
	print("=== test_variant_codec ===")
	var r: Dictionary = run()
	print("test_variant_codec: %d pass, %d fail" % [int(r["pass"]), int(r["fail"])])
	quit(0 if int(r["fail"]) == 0 else 1)
