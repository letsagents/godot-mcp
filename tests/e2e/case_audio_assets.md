# case_audio_assets:音频元数据 + 波形

验证音频素材链路:`describe_audio`(元数据)+ `get_audio_pcm`(波形 PNG,Vision 看)。素材族(模式③,不用 Play),`get_image_png` 的音频对偶。

**覆盖工具**(模式 ③ editor 期):
- `describe_audio` / `get_audio_pcm`

---

## 前置

1. godot-mcp 插件启用 + Claude Code `/mcp` 连上。
2. `tests/assets/Hit.wav` 存在(已导入)。
3. **不用 Play**。

---

## 步骤 + 预期

### 1. describe_audio — WAV 元数据

**调用**:`describe_audio(path="res://tests/assets/Hit.wav")`

**预期**:
```json
{"class":"AudioStreamWAV", "format":"qoa", "length":0.114,
 "loop_mode":"none", "mix_rate":44100, "stereo":false, "monophonic":false,
 "path":"res://tests/assets/Hit.wav"}
```
- WAV 暴露 `format`(这里是 `qoa` — QOA 压缩)/`mix_rate`(44100)/`stereo`(false)/`loop_mode`(none)。
- ⚠️ **Ogg/MP3 只暴露 `length`/`monophonic`**(`mix_rate`/`stereo`/`format` 没 bind)。

### 2. get_audio_pcm — 波形 PNG

**调用**:`get_audio_pcm(path="res://tests/assets/Hit.wav", width=800)`

**预期**:返回 PNG image(Vision 可看):
- Hit.wav 是短促打击音(0.114s),波形应是一个**快速 attack + 衰减**包络。
- 返回含 `path`(`user://mcp_audio_*.png`)+ stats(`length`/`frames`/`mix_rate`/`sample_count`)。
- 解码路径:`instantiate_playback` + `mix_audio`(统一解码 WAV/Ogg/MP3/**QOA**)。

### 3. 宽度参数

**调用**:`get_audio_pcm(path="res://tests/assets/Hit.wav", width=400)` vs `width=2000`

**预期**:`width` 控制图像像素宽(1..2000);窄宽压缩包络,宽宽展开。

---

## 跨版本关注点

- `AudioStreamWAV` API:`get_format`/`get_mix_rate`/`is_stereo`/`get_loop_mode`(用 int 避 enum)。版本升级若 AudioStream 属性变,`describe_audio` 挂。
- `AudioStream.instantiate_playback` + `AudioStreamPlayback.mix_audio` —— `get_audio_pcm` 的解码路径。若 mix_audio API 变,PCM 解码挂。
- QOA 解码(`AudioStreamWAV` `format=qoa` 走 QOA 解码器)。

## 已知行为

- **OggVorbis/MP3 元数据缺失**:`mix_rate`/`stereo`/`format` 没 bind,只有 `length`/`monophonic`。
- `get_audio_pcm` 波形是**降采样包络**(每列 min/max),非逐采样 —— 看节奏/包络够,非精确波形。
- 产物存 `user://mcp_audio_*.png`(`clean_temp` 可清,滚动保留 20)。
