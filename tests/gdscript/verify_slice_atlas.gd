extends SceneTree

# Headless verification for the _slice_atlas fix (bug: animation frames were
# sliced at wrong grid coords when tags had differing frame counts).
#
# Run from project root:
#   "D:/Godot/Godot_v4.7.2-stable_win64_console.exe" --headless --script res://tests/gdscript/verify_slice_atlas.gd
#
# It re-runs the fixed slice, then proves correctness three ways:
#   1. slice returns no error + 12 animations
#   2. each animation's frame count matches its tag (walk=6, attack=4, roll=5)
#   3. PIXEL-level: attack_down[0] equals the source region (0,448,64,64) AND
#      differs from attack_left[0] (region 0,384) — the exact pair the bug made
#      identical. This is the strongest check: it can't be fooled by counts.
#
# Not @tool — this is a plain headless process, so Dictionary [] indexing and
# property access work normally (the @tool quirks in pitfalls #11/#13 don't
# apply here; they only affect the editor process).

const SHEET := "res://tests/assets/spritesheet_player_sheet.png"
const ATLAS := "res://tests/assets/spritesheet_player_sheet.json"
const OUT := "res://tests/assets/spritesheet_player_sheet.png.frames.tres"

func _init() -> void:
	var Assets = load("res://addons/godot-mcp/mcp_assets.gd")
	var assets = Assets.new()

	var img: Image = Image.load_from_file(ProjectSettings.globalize_path(SHEET))
	assert(img != null, "could not load source sheet")

	# 1. Re-run the fixed slice (overwrites the buggy .tres).
	var r: Dictionary = assets._slice_atlas(img, ATLAS, 12.0, OUT)
	if r.has("error"):
		print("FAIL slice: ", r)
		quit(1)
		return
	print("OK slice -> ", r)

	# 2. Reload the freshly written .tres and check per-anim frame counts.
	var sf: SpriteFrames = load(OUT)
	assert(sf != null, "could not reload output")
	var expected := {
		"player_walk_right": 6, "player_walk_up": 6, "player_walk_left": 6, "player_walk_down": 6,
		"player_attack_right": 4, "player_attack_up": 4, "player_attack_left": 4, "player_attack_down": 4,
		"player_roll_right": 5, "player_roll_up": 5, "player_roll_left": 5, "player_roll_down": 5,
	}
	var anim_count := 0
	for anim in sf.get_animation_names():
		anim_count += 1
		var fc := sf.get_frame_count(anim)
		var want: int = int(expected[anim])
		if fc != want:
			print("FAIL frame count: %s = %d (want %d)" % [anim, fc, want])
			quit(1)
			return
	print("OK frame counts (%d anims, all walk=6/attack=4/roll=5)" % anim_count)

	# 3. PIXEL check: attack_down[0] must be region (0,448) — under the bug it
	#    was region (0,384) = attack_left's first frame. Compare both ways.
	var ad0: Image = sf.get_frame_texture("player_attack_down", 0).get_image()
	var al0: Image = sf.get_frame_texture("player_attack_left", 0).get_image()
	var ref_down: Image = img.get_region(Rect2(0, 448, 64, 64))
	var ref_left: Image = img.get_region(Rect2(0, 384, 64, 64))

	if not _images_equal(ad0, ref_down):
		print("FAIL attack_down[0] != source region (0,448)")
		quit(1)
		return
	print("OK attack_down[0] == source region (0,448)")

	if _images_equal(ad0, al0):
		print("FAIL attack_down[0] == attack_left[0] (bug still present: identical)")
		quit(1)
		return
	print("OK attack_down[0] != attack_left[0] (distinct, as they should be)")

	print("\nALL CHECKS PASSED")
	quit(0)


func _images_equal(a: Image, b: Image) -> bool:
	if a.get_width() != b.get_width() or a.get_height() != b.get_height():
		return false
	var y := 0
	while y < a.get_height():
		var x := 0
		while x < a.get_width():
			if a.get_pixel(x, y) != b.get_pixel(x, y):
				return false
			x += 1
		y += 1
	return true
