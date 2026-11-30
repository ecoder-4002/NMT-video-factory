# Colab H3 口播动画

把一张首帧图片、一段 WAV、这句台词和一句动作描述交给 MiniMax H3，输出一条带原声的 24 fps MP4。把这个目录交给 Claude Code 或 Codex，从 [SKILL.md](SKILL.md) 开始配置 OAuth、申请 L4 并试跑一镜。作业收尾只释放本次开的 Colab GPU。

## 单镜与批量

[SKILL.md](SKILL.md) 提供单镜命令。批量共用同一 L4、分辨率、步数、种子及显存选项。每项可指定不同的素材、动作、台词和输出，可选键 `scene`、`lang`、`raw_prompt` 同单镜参数。把下面的内容保存为 `jobs.json`，相对路径按清单所在目录解析。

```json
[
  {
    "image": "first-frame.png",
    "audio": "voice.wav",
    "prompt": "calm explanatory tone, gentle open-palm hand gesture, slight head tilt",
    "text": "这句台词的原文",
    "output": "outputs/shot-01.mp4"
  }
]
```

```bash
bash run.sh --batch jobs.json --steps 8 --lowvram
bash interp30.sh outputs/shot-01.mp4 outputs/shot-01-30fps.mp4
```

`run.sh` 在批量推理全部成功后下载成片。同一路径已有的 MP4 会在成功下载后被替换。可选的 `interp30.sh` 依赖本机 FFmpeg 和 FFprobe，输出需使用新路径。

## GPU 释放

每次运行创建独立的 Colab 会话，`--session NAME` 自定义会话名前缀。自动收尾使用输出旁的 `.h3_run_state.<运行 ID>.json`，批量时以第一条输出为准。清理成功后移除本次状态文件，清理失败或进程被强杀则保留供手动恢复。若开卡成功但没有直接记录，仅在开卡前后的 endpoint 差集恰好有一个时采用该结果。

`release_gpus.py --dry-run` 查看账号下活动会话，`--state FILE` 按已有状态释放，`--endpoint ID` 指定单个目标。确需清空账号时用 `--all --yes`，交互命令和恢复步骤见 [SKILL.md](SKILL.md)。

## 上游与改造

- [Comfy-Org/ComfyUI](https://github.com/Comfy-Org/ComfyUI) 提供工作流及 H3 节点。
- [Comfy-Org/MiniMax-H3](https://huggingface.co/Comfy-Org/MiniMax-H3) 提供基座、文本编码器及视频和音频 VAE。脚本按 GPU/CUDA 选择前两种扩散权重之一。
  - `minimax_h3_fl2va_pruned_int8_convrot.safetensors`
  - `minimax_h3_fl2va_pruned_fp8_scaled.safetensors`
  - `qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors`
  - `minimax_h3_video_vae_fp16.safetensors`
  - `minimax_h3_audio_vae_fp32.safetensors`
- [drbaph/MiniMax-H3-Turbo-Lora-ComfyUI](https://huggingface.co/drbaph/MiniMax-H3-Turbo-Lora-ComfyUI) 提供 Turbo LoRA，使用 `minimax_h3_turbo_v4_step600_ema_pruned_comfyui.safetensors`。
- [google-colab-cli](https://github.com/googlecolab/google-colab-cli) 用于 OAuth、开卡、文件传输和远端执行。[ComfyUI-VideoHelperSuite](https://github.com/Kosinkadink/ComfyUI-VideoHelperSuite) 用于 ComfyUI 里的视频封装。

我们加入了锁镜头提示词模板与跑后切镜自检、短镜头补静音与按帧裁回、CLI 进程组看门狗、按本次 endpoint 释放并复查 GPU，以及可选的 24 → 30 fps 光流补帧。具体场景见 [PITFALLS.md](PITFALLS.md)。
