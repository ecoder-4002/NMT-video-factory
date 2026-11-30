#!/usr/bin/env python3
"""在 Colab L4 上用 MiniMax H3 将首帧、WAV 和动作描述生成 MP4。"""
import argparse
import json
import math
import shutil
import subprocess
import sys
import time
import uuid
from fractions import Fraction
from pathlib import Path

COMFY = Path("/content/ComfyUI")
VHS = COMFY / "custom_nodes" / "ComfyUI-VideoHelperSuite"
LOG_PATH = Path("/content/comfyui_h3.log")
SETUP_MARKER = Path("/content/.h3_comfyui_setup_v1")
BASE_URL = "http://127.0.0.1:8188"
FPS = 24
MIN_FRAMES = 124


def setup_env():
    import torch
    if not torch.cuda.is_available():
        raise RuntimeError("当前 Colab 运行时没有可用的 CUDA GPU")
    gpu_name = torch.cuda.get_device_name(0)
    vram_gb = torch.cuda.get_device_properties(0).total_memory / 2**30
    free_gb = shutil.disk_usage("/content").free / 2**30
    print(f"[ENV] GPU={gpu_name} VRAM={vram_gb:.1f} GiB CUDA={torch.version.cuda} FreeDisk={free_gb:.1f} GiB", flush=True)

    if not SETUP_MARKER.exists():
        if free_gb < 55:
            raise RuntimeError(f"冷启动磁盘空间不足: {free_gb:.1f} GiB，建议至少 55 GiB")
        if not COMFY.exists():
            subprocess.run(["git", "clone", "--depth", "1", "https://github.com/Comfy-Org/ComfyUI.git", str(COMFY)], check=True)
        subprocess.run([sys.executable, "-m", "pip", "install", "-q", "-r", str(COMFY / "requirements.txt"),
                        "huggingface_hub", "hf_xet", "pillow", "requests", "soundfile"], check=True)
        if not VHS.exists():
            subprocess.run(["git", "clone", "--depth", "1", "https://github.com/Kosinkadink/ComfyUI-VideoHelperSuite.git", str(VHS)], check=True)
        subprocess.run([sys.executable, "-m", "pip", "install", "-q", "-r", str(VHS / "requirements.txt")], check=True)
        SETUP_MARKER.touch()
    print("[ENV] ComfyUI ready.", flush=True)


def download_models():
    import torch
    from huggingface_hub import hf_hub_download

    base_repo = "Comfy-Org/MiniMax-H3"
    lora_repo = "drbaph/MiniMax-H3-Turbo-Lora-ComfyUI"
    cuda_major = int((torch.version.cuda or "0").split(".", 1)[0])
    cap = torch.cuda.get_device_capability(0)
    if cuda_major >= 13 and cap >= (8, 0):
        diffusion = "minimax_h3_fl2va_pruned_int8_convrot.safetensors"
    elif cap >= (8, 9):
        diffusion = "minimax_h3_fl2va_pruned_fp8_scaled.safetensors"
    else:
        # A100 (sm_80) with CUDA 12.x supports fp8_scaled via ComfyUI weight casting
        diffusion = "minimax_h3_fl2va_pruned_fp8_scaled.safetensors"
    text_encoder = "qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors"
    video_vae = "minimax_h3_video_vae_fp16.safetensors"
    audio_vae = "minimax_h3_audio_vae_fp32.safetensors"
    lora_remote = "minimax_h3_turbo_v4_step600_ema_pruned_comfyui.safetensors"

    files = [
        (base_repo, "diffusion_models/" + diffusion, "diffusion_models"),
        (base_repo, "text_encoders/" + text_encoder, "text_encoders"),
        (base_repo, "vae/" + video_vae, "vae"),
        (base_repo, "vae/" + audio_vae, "vae"),
        (lora_repo, lora_remote, "loras"),
    ]
    for repo, remote, folder in files:
        target = COMFY / "models" / folder / Path(remote).name
        target.parent.mkdir(parents=True, exist_ok=True)
        if not target.is_file() or target.stat().st_size == 0:
            local_dir = COMFY / "models" if repo == base_repo else COMFY / "models" / "loras"
            print(f"[DL] {repo}/{remote} ...", flush=True)
            hf_hub_download(repo_id=repo, filename=remote, local_dir=str(local_dir))
    print("[DL] All models ready:", diffusion, flush=True)
    return {
        "diffusion": diffusion,
        "text_encoder": text_encoder,
        "video_vae": video_vae,
        "audio_vae": audio_vae,
        "lora": Path(lora_remote).name,
    }


def ensure_comfy(lowvram):
    import requests
    try:
        requests.get(BASE_URL + "/system_stats", timeout=2).raise_for_status()
    except requests.RequestException:
        start_comfy(lowvram)
    else:
        print("[COMFY] Reusing running server.", flush=True)

    response = requests.get(BASE_URL + "/object_info", timeout=30)
    response.raise_for_status()
    info = response.json()
    needed = {
        "UNETLoader", "CLIPLoader", "VAELoader", "LoraLoaderModelOnly",
        "LoadImage", "MiniMaxH3ImageToVideo", "MiniMaxH3AddGuide", "BasicGuider",
        "RandomNoise", "KSamplerSelect", "BasicScheduler", "SamplerCustomAdvanced",
        "VAEDecode", "VAEDecodeAudio", "VHS_VideoCombine",
    }
    missing = sorted(needed - info.keys())
    if missing:
        raise RuntimeError(f"ComfyUI 缺少节点: {missing}")
    if not {"LoadAudio", "VHS_LoadAudioUpload"} & info.keys():
        raise RuntimeError("ComfyUI 缺少音频加载节点")
    return info


def start_comfy(lowvram):
    import requests
    import torch

    if lowvram is None:
        lowvram = torch.cuda.get_device_properties(0).total_memory < 48 * 2**30
    cmd = [sys.executable, str(COMFY / "main.py"), "--listen", "127.0.0.1", "--port", "8188", "--disable-auto-launch"]
    if lowvram:
        cmd.append("--lowvram")
    with LOG_PATH.open("a") as log_file:
        proc = subprocess.Popen(
            cmd, cwd=COMFY, stdout=log_file, stderr=subprocess.STDOUT, start_new_session=True,
        )
    for _ in range(180):
        if proc.poll() is not None:
            raise RuntimeError("ComfyUI exited early:\n" + LOG_PATH.read_text()[-4000:])
        try:
            requests.get(BASE_URL + "/system_stats", timeout=2).raise_for_status()
            break
        except requests.RequestException:
            time.sleep(2)
    else:
        raise TimeoutError("ComfyUI startup timeout")


def wav_duration(path):
    response = subprocess.check_output([
        "ffprobe", "-v", "error", "-select_streams", "a:0",
        "-show_entries", "stream=duration_ts,time_base:format=format_name,duration",
        "-of", "json", str(path),
    ], text=True)
    info = json.loads(response)
    if info.get("format", {}).get("format_name") != "wav" or not info.get("streams"):
        raise ValueError(f"需要有音轨的 WAV: {path}")
    stream = info["streams"][0]
    if stream.get("duration_ts") is not None:
        duration = int(stream["duration_ts"]) * Fraction(stream["time_base"])
    else:
        duration = Fraction(info["format"]["duration"])
    if duration <= 0:
        raise ValueError(f"WAV 时长必须大于 0: {path}")
    return duration


def frame_counts(duration):
    original = math.ceil(duration * FPS)
    requested = max(MIN_FRAMES, math.ceil((duration + Fraction(12, 100)) * FPS))
    # 该 H3 工作流接受 17n+5 帧，向上对齐并保留完整原声。
    return original, requested + (5 - requested % 17) % 17


def pad_audio(src, dst, frames):
    subprocess.run([
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
        "-i", str(src), "-af", f"apad=whole_dur={frames / FPS:.6f}",
        "-ar", "32000", "-ac", "2", "-c:a", "pcm_s16le", str(dst),
    ], check=True)


def trim_and_mux(src, original_wav, dst, frames):
    dst.parent.mkdir(parents=True, exist_ok=True)
    temp = dst.with_name(f".{dst.stem}-{uuid.uuid4().hex}.mp4")
    try:
        subprocess.run([
            "ffmpeg", "-hide_banner", "-loglevel", "error",
            "-i", str(src), "-i", str(original_wav), "-map", "0:v:0", "-map", "1:a:0",
            "-vf", f"trim=end_frame={frames},setpts=PTS-STARTPTS",
            "-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", str(temp),
        ], check=True)
        count = subprocess.check_output([
            "ffprobe", "-v", "error", "-select_streams", "v:0",
            "-show_entries", "stream=nb_frames", "-of", "csv=p=0", str(temp),
        ], text=True).strip()
        if count != str(frames):
            raise RuntimeError(f"成片帧数 {count}，预期 {frames}")
        temp.replace(dst)
    finally:
        temp.unlink(missing_ok=True)


def build_prompt(args):
    """把动作描述包进锁镜头、锁场景、带台词的模板。只传动作时 H3 容易自己切到别的场景。"""
    if args.raw_prompt:
        return args.prompt
    who = args.scene.strip() or "the exact character and setting in the opening image"
    parts = [
        f"Single continuous fixed tripod shot of {who}.",
        "Keep the camera completely locked and static with zero zoom, zero pan, zero camera shake and no cuts; "
        "keep the background and every object exactly identical to the opening image for the whole clip. "
        "No on-screen text, no subtitles, no captions.",
        f"Smooth subtle character animation: natural blinking, slight breathing, {args.prompt.strip().rstrip('.')}.",
    ]
    if args.text.strip():
        parts.append(
            f"Speaking directly to camera in {args.lang} with accurate lip-sync matching the anchored dialogue audio: "
            f"<d>[{args.lang}] {args.text.strip()}</d>."
        )
    else:
        parts.append("Speaking directly to camera with accurate lip-sync matching the anchored dialogue audio.")
    return " ".join(parts)


def scene_check(path, threshold):
    """跑后自检：画面突变（疑似切镜）时告警，不中断。"""
    result = subprocess.run([
        "ffmpeg", "-hide_banner", "-nostats", "-i", str(path),
        "-vf", f"select='gt(scene,{threshold})',showinfo", "-an", "-f", "null", "-",
    ], capture_output=True, text=True)
    hits = []
    for line in result.stderr.splitlines():
        if "showinfo" in line and "pts_time:" in line:
            hits.append(line.split("pts_time:", 1)[1].split()[0])
    if hits:
        print(f"[CHECK] 警告：画面在 {', '.join(hits)} 秒处突变（scene>{threshold}），疑似切到别的场景，请换 seed 或补 --scene 重跑", flush=True)
    else:
        print(f"[CHECK] 无场景突变（scene<={threshold}）", flush=True)


def generate(args, models, object_info, duration):
    import requests

    original_frames, frames = frame_counts(duration)
    job = f"h3_{uuid.uuid4().hex}"
    comfy_in = COMFY / "input"
    comfy_in.mkdir(parents=True, exist_ok=True)
    ref_name = f"{job}{args.image.suffix.lower()}"
    padded_name = f"{job}.wav"
    shutil.copy2(args.image, comfy_in / ref_name)
    pad_audio(args.audio, comfy_in / padded_name, frames)
    prompt = build_prompt(args)
    print(f"[PROMPT] {prompt}", flush=True)
    print(f"[RUN] 推理 {frames} 帧，成片 {original_frames} 帧 @ {FPS}fps", flush=True)

    if "LoadAudio" in object_info:
        audio_node = {"class_type": "LoadAudio", "inputs": {"audio": padded_name}}
    else:
        audio_node = {"class_type": "VHS_LoadAudioUpload", "inputs": {"audio": padded_name, "start_time": 0, "duration": 0}}

    graph = {
        "1": {"class_type": "UNETLoader", "inputs": {"unet_name": models["diffusion"], "weight_dtype": "default"}},
        "2": {"class_type": "LoraLoaderModelOnly", "inputs": {"model": ["1", 0], "lora_name": models["lora"], "strength_model": 1.0}},
        "3": {"class_type": "CLIPLoader", "inputs": {"clip_name": models["text_encoder"], "type": "minimax", "device": "default"}},
        "4": {"class_type": "VAELoader", "inputs": {"vae_name": models["video_vae"]}},
        "5": {"class_type": "VAELoader", "inputs": {"vae_name": models["audio_vae"]}},
        "6": {"class_type": "LoadImage", "inputs": {"image": ref_name}},
        "7": {"class_type": "MiniMaxH3ImageToVideo", "inputs": {
            "clip": ["3", 0], "vae": ["4", 0], "first_frame": ["6", 0],
            "prompt": prompt, "width": args.width, "height": args.height, "length": frames}},
        "17": audio_node,
        "18": {"class_type": "MiniMaxH3AddGuide", "inputs": {
            "positive": ["7", 0], "audio_vae": ["5", 0], "latent": ["7", 1],
            "audio": ["17", 0], "frame_idx": 0}},
        "8": {"class_type": "BasicGuider", "inputs": {"model": ["2", 0], "conditioning": ["18", 0]}},
        "9": {"class_type": "RandomNoise", "inputs": {"noise_seed": args.seed}},
        "10": {"class_type": "KSamplerSelect", "inputs": {"sampler_name": "euler"}},
        "11": {"class_type": "BasicScheduler", "inputs": {"model": ["2", 0], "scheduler": "beta", "steps": args.steps, "denoise": 1.0}},
        "12": {"class_type": "SamplerCustomAdvanced", "inputs": {
            "noise": ["9", 0], "guider": ["8", 0], "sampler": ["10", 0],
            "sigmas": ["11", 0], "latent_image": ["7", 1]}},
        "13": {"class_type": "VAEDecode", "inputs": {"samples": ["12", 0], "vae": ["4", 0]}},
        "14": {"class_type": "VAEDecodeAudio", "inputs": {"samples": ["12", 0], "vae": ["5", 0]}},
        "15": {"class_type": "VHS_VideoCombine", "inputs": {
            "images": ["13", 0], "audio": ["14", 0], "frame_rate": FPS,
            "loop_count": 0, "filename_prefix": job,
            "format": "video/h264-mp4", "pix_fmt": "yuv420p", "crf": 18,
            "save_metadata": False, "trim_to_audio": False, "pingpong": False, "save_output": True}},
    }

    r = requests.post(BASE_URL + "/prompt", json={"prompt": graph, "client_id": job}, timeout=60)
    if not r.ok:
        raise RuntimeError(f"ComfyUI submit HTTP {r.status_code}: {r.text}")
    j = r.json()
    if j.get("node_errors"):
        raise RuntimeError("Node validation error: " + json.dumps(j["node_errors"], ensure_ascii=False))
    pid = j["prompt_id"]
    print(f"[RUN] 已入队: {pid}", flush=True)

    t0 = time.monotonic()
    last_log = 0
    while time.monotonic() - t0 < 3600:
        response = requests.get(BASE_URL + f"/history/{pid}", timeout=30)
        response.raise_for_status()
        hist = response.json()
        if pid in hist:
            run = hist[pid]
            if run.get("status", {}).get("status_str") == "error":
                raise RuntimeError("ComfyUI 推理失败: " + json.dumps(run.get("status"), ensure_ascii=False))
            outputs = run.get("outputs", {})
            if "15" in outputs:
                gifs = outputs["15"].get("gifs", [])
                vinfo = next((g for g in gifs if g["filename"].endswith(".mp4")), None)
                if vinfo is None:
                    raise RuntimeError(f"ComfyUI 未输出 MP4: {gifs}")
                src_mp4 = COMFY / "output" / vinfo.get("subfolder", "") / vinfo["filename"]
                trim_and_mux(src_mp4, args.audio, args.output, original_frames)
                scene_check(args.output, args.scene_threshold)
                print(f"[DONE] {args.output}", flush=True)
                return
        if time.monotonic() - last_log >= 15:
            print(f"[WAIT] running ({time.monotonic()-t0:.0f}s)...", flush=True)
            last_log = time.monotonic()
        time.sleep(5)
    raise TimeoutError("ComfyUI 单镜推理超过 3600 秒")


def settings_error(steps, width, height, seed):
    if steps < 1:
        return "步数必须大于 0"
    if width < 32 or height < 32 or width % 32 or height % 32:
        return "宽和高必须是 32 的正整数倍"
    if not 0 <= seed < 2**64:
        return "seed 必须在 0 到 2^64-1 之间"
    return None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--image", required=True, type=Path, help="首帧图片")
    parser.add_argument("--audio", required=True, type=Path, help="原声 WAV")
    parser.add_argument("--prompt", required=True, help="动作描述（英文效果更稳），会被包进锁镜头模板")
    parser.add_argument("--text", default="", help="这句台词原文；用于口型对齐，强烈建议填")
    parser.add_argument("--scene", default="", help="人物和场景的英文描述；留空则写“首帧里的人物和场景”")
    parser.add_argument("--lang", default="Chinese", help="台词语言，默认 Chinese")
    parser.add_argument("--raw-prompt", action="store_true", help="不套模板，原样使用 --prompt")
    parser.add_argument("--scene-threshold", type=float, default=0.3, help="跑后切镜自检阈值")
    parser.add_argument("--output", required=True, type=Path, help="输出 MP4")
    parser.add_argument("--steps", type=int, default=8)
    parser.add_argument("--width", type=int, default=1344)
    parser.add_argument("--height", type=int, default=768)
    parser.add_argument("--seed", type=int, default=42)
    memory = parser.add_mutually_exclusive_group()
    memory.add_argument("--lowvram", dest="lowvram", action="store_true", help="开启低显存模式")
    memory.add_argument("--no-lowvram", dest="lowvram", action="store_false", help="关闭低显存模式")
    parser.set_defaults(lowvram=None)
    args = parser.parse_args()
    error = settings_error(args.steps, args.width, args.height, args.seed)
    if error:
        parser.error(error)

    args.image = args.image.resolve()
    args.audio = args.audio.resolve()
    args.output = args.output.resolve()
    if not args.image.is_file() or not args.audio.is_file() or not args.prompt.strip():
        parser.error("需要有效的图片、音频和非空提示词")
    if args.output.suffix.lower() != ".mp4" or args.output in (args.image, args.audio):
        parser.error("--output 必须是不同于输入文件的 MP4 路径")
    if not shutil.which("ffmpeg") or not shutil.which("ffprobe"):
        parser.error("Colab 运行时需有 ffmpeg 和 ffprobe")
    duration = wav_duration(args.audio)

    setup_env()
    models = download_models()
    object_info = ensure_comfy(args.lowvram)
    generate(args, models, object_info, duration)


if __name__ == "__main__":
    main()
