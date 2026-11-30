#!/usr/bin/env bash
set -euo pipefail
DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
usage() {
  cat <<'EOF'
用法: run.sh --image IMAGE --audio WAV --prompt ACTION --text LINE --output MP4 [选项]
      run.sh --batch JOBS.json [选项]
选项: --steps N（8） --width PX（1344） --height PX（768） --seed N（42）
      --text 台词原文（口型对齐用，强烈建议） --scene 人物和场景英文描述
      --lang 台词语言（Chinese） --raw-prompt 不套锁镜头模板
      --lowvram / --no-lowvram（默认按显存选择） --session NAME（会话名前缀）
环境变量: COLAB、COLAB_PYTHON、COLAB_SESSION、H3_STEPS、H3_WIDTH、
  H3_HEIGHT、H3_SEED、H3_IDLE_TIMEOUT、H3_MAX_TIMEOUT。
作业使用 L4 并消耗计算单元。收尾按输出旁的状态文件释放本次开卡的 assignment。
EOF
}
image= audio= prompt= output= batch= memory=
text= scene= lang=Chinese raw=
steps="${H3_STEPS:-8}"
width="${H3_WIDTH:-1344}"
height="${H3_HEIGHT:-768}"
seed="${H3_SEED:-42}"
session_arg="${COLAB_SESSION:-}"
COLAB="${COLAB:-colab}"
while [[ $# -gt 0 ]]; do
  case "$1" in
    -h|--help) usage; exit 0 ;;
    --lowvram|--no-lowvram) memory="$1"; shift; continue ;;
    --raw-prompt) raw=1; shift; continue ;;
    --image|--audio|--prompt|--output|--batch|--steps|--width|--height|--seed|--session|--text|--scene|--lang)
      if [[ $# -lt 2 ]]; then echo "缺少 $1 的值" >&2; exit 2; fi
      case "$1" in
        --image) image="$2" ;;
        --audio) audio="$2" ;;
        --prompt) prompt="$2" ;;
        --output) output="$2" ;;
        --batch) batch="$2" ;;
        --steps) steps="$2" ;;
        --width) width="$2" ;;
        --height) height="$2" ;;
        --seed) seed="$2" ;;
        --session) session_arg="$2" ;;
        --text) text="$2" ;;
        --scene) scene="$2" ;;
        --lang) lang="$2" ;;
      esac
      shift 2 ;;
    *) echo "未知参数: $1" >&2; exit 2 ;;
  esac
done
if [[ -n "$batch" && -n "$image$audio$prompt$output" ]] ||
   [[ -z "$batch" && ( -z "$image" || -z "$audio" || -z "$prompt" || -z "$output" ) ]]; then
  usage >&2
  exit 2
fi
partial=
# 看门狗只杀 CLI 及其子进程，调度脚本继续负责重试和收尾。
guard_pid=
run_state=
tmp_dir=
run_colab_guarded() {
  local idle_sec="$1" max_sec="$2" status=0
  shift 2
  python3 - "$idle_sec" "$max_sec" "$@" <<'PYEOF' &
import os
import queue
import signal
import subprocess
import sys
import threading
import time

idle_sec, max_sec = map(float, sys.argv[1:3])
required = os.getenv("H3_REQUIRED_OUTPUT")
seen = not required
interrupted = None


def stop(signum, _frame):
    global interrupted
    interrupted = signum


for sig in (signal.SIGINT, signal.SIGTERM):
    signal.signal(sig, stop)

proc = subprocess.Popen(
    sys.argv[3:], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
    stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace",
    bufsize=1, start_new_session=True,
)
lines = queue.Queue()


def read_output():
    try:
        for line in proc.stdout:
            lines.put(line)
    finally:
        lines.put(None)


threading.Thread(target=read_output, daemon=True).start()
started = last_output = time.monotonic()
eof = False
reason = None
status = 124
try:
    while True:
        now = time.monotonic()
        if interrupted:
            reason = f"signal {interrupted}"
            status = 128 + interrupted
            break
        if now - started >= max_sec:
            reason = f"max >= {max_sec:g}s"
            break
        if now - last_output >= idle_sec:
            reason = f"idle >= {idle_sec:g}s"
            break
        if eof:
            if proc.poll() is not None:
                status = proc.returncode
                break
            time.sleep(0.1)
            continue
        try:
            line = lines.get(timeout=0.1)
        except queue.Empty:
            continue
        if line is None:
            eof = True
            continue
        last_output = time.monotonic()
        print(line, end="", flush=True)
        if required and line.startswith(required):
            seen = True
        if "RuntimeError: Connection was lost." in line:
            reason = "Connection was lost"
            break
finally:
    if reason or proc.poll() is None:
        if reason:
            print(f"[WATCHDOG] Killing hung CLI process group ({reason})",
                  file=sys.stderr, flush=True)
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            print("[WATCHDOG] CLI 进程未能在 5 秒内退出", file=sys.stderr)
if status == 0 and not seen:
    print(f"[LOCAL] 远端未返回成功标记 {required!r}", file=sys.stderr)
    status = 1
sys.exit(status if status >= 0 else 128 - status)
PYEOF
  guard_pid=$!
  wait "$guard_pid" || status=$?
  guard_pid=
  return "$status"
}

find_colab_python() {
  if [[ -z "${COLAB_PYTHON:-}" ]]; then
    COLAB_PYTHON="$(python3 - "$COLAB" <<'PYEOF'
import shutil
import sys
from pathlib import Path

cli = Path(shutil.which(sys.argv[1]) or sys.argv[1]).resolve()
python = cli.with_name("python")
print(python if python.is_file() else sys.executable)
PYEOF
)"
  fi
  if ! "$COLAB_PYTHON" -c 'from importlib.util import find_spec; raise SystemExit(0 if find_spec("colab_cli") else 1)'; then
    echo "[LOCAL] 找不到 CLI 的 Python。请设置 COLAB_PYTHON 为安装了 google-colab-cli 的解释器。" >&2
    return 1
  fi
}

release_cloud() {
  "$COLAB_PYTHON" "$DIR/release_gpus.py" --state "$run_state" || return 1
  rm -f -- "$run_state"
}

cleanup_on_exit() {
  local status="$1"
  trap - EXIT
  trap '' INT TERM
  if [[ -n "$guard_pid" ]]; then
    kill -TERM "$guard_pid" 2>/dev/null || true
    wait "$guard_pid" || true
  fi
  if [[ -n "$run_state" ]] && ! release_cloud; then
    if [[ "$status" == 0 ]]; then status=1; fi
  fi
  if [[ -n "$partial" ]]; then rm -f -- "$partial" || true; fi
  if [[ -n "$tmp_dir" ]]; then rm -rf -- "$tmp_dir" || true; fi
  exit "$status"
}

trap 'cleanup_on_exit "$?"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

tmp_dir="$(mktemp -d "${TMPDIR:-/tmp}/h3-aroll.XXXXXX")"
run_id="$(python3 -c 'import uuid; print(uuid.uuid4().hex)')"
SESSION="${session_arg:-h3-aroll}-$run_id"
remote="/content/${tmp_dir##*/}"

python3 -B - "$DIR" "$tmp_dir" "$batch" "$image" "$audio" "$prompt" "$output" \
  "$steps" "$width" "$height" "$seed" "$memory" "$text" "$scene" "$lang" "$raw" <<'PYEOF'
import json
import sys
from pathlib import Path

from_dir, temp, manifest, image, audio, prompt, output, steps, width, height, seed, memory, text, scene, lang, raw = sys.argv[1:]
sys.path.insert(0, from_dir)
from colab_h3_min import settings_error

try:
    error = settings_error(*map(int, (steps, width, height, seed)))
    if error:
        raise ValueError(error)
    if manifest:
        manifest = Path(manifest).resolve()
        source = manifest.parent
        jobs = json.loads(manifest.read_text(encoding="utf-8"))
    else:
        source = Path.cwd()
        jobs = [{"image": image, "audio": audio, "prompt": prompt, "output": output,
                 "text": text, "scene": scene, "lang": lang, "raw_prompt": bool(raw)}]
    if not isinstance(jobs, list) or not jobs:
        raise ValueError("批量清单必须是非空 JSON 数组")

    paths = []
    remote_jobs = []
    input_paths = set()
    output_paths = set()
    for index, job in enumerate(jobs, 1):
        if not isinstance(job, dict) or any(
            not isinstance(job.get(key), str) or not job[key].strip()
            for key in ("image", "audio", "prompt", "output")
        ):
            raise ValueError(f"第 {index} 项需要 image、audio、prompt、output 四个非空字符串")
        image, audio, output = (
            (source / job[key]).resolve() for key in ("image", "audio", "output")
        )
        if not image.is_file() or image.suffix.lower() not in (".png", ".jpg", ".jpeg", ".webp"):
            raise ValueError(f"第 {index} 项的图片须为 PNG、JPEG 或 WebP 文件")
        if not audio.is_file() or audio.suffix.lower() != ".wav":
            raise ValueError(f"第 {index} 项的音频须为 WAV 文件")
        if output.suffix.lower() != ".mp4" or output.is_dir() or output in output_paths:
            raise ValueError(f"第 {index} 项需要独立的 MP4 输出路径")
        input_paths.update((image, audio))
        output_paths.add(output)

        name = f"{index}{image.suffix.lower()}"
        paths.extend((str(image), str(audio), str(output), name))
        argv = [
            f"--image={name}", f"--audio={index}.wav", f"--prompt={job['prompt']}",
            f"--output={index}.mp4", f"--steps={steps}", f"--width={width}",
            f"--height={height}", f"--seed={seed}",
            f"--text={job.get('text') or ''}", f"--scene={job.get('scene') or ''}",
            f"--lang={job.get('lang') or 'Chinese'}",
        ]
        if job.get("raw_prompt"):
            argv.append("--raw-prompt")
        if memory:
            argv.append(memory)
        remote_jobs.append(argv)

    if input_paths & output_paths:
        raise ValueError("输出路径和输入路径冲突")
    for output in output_paths:
        output.parent.mkdir(parents=True, exist_ok=True)
    (Path(temp) / "paths").write_bytes(("\0".join(paths) + "\0").encode())
    (Path(temp) / "jobs.json").write_text(json.dumps(remote_jobs, ensure_ascii=False), encoding="utf-8")
except (OSError, TypeError, ValueError) as exc:
    sys.exit(f"[LOCAL] {exc}")
PYEOF

count="$(python3 -c 'import json, sys; print(len(json.load(open(sys.argv[1]))))' "$tmp_dir/jobs.json")"
idle="${H3_IDLE_TIMEOUT:-480}"
max="${H3_MAX_TIMEOUT:-$((1800 + count * 3600))}"
for limit in "$idle" "$max"; do
  if [[ ! "$limit" =~ ^[1-9][0-9]*$ ]]; then
    echo "看门狗超时必须为正整数秒。" >&2
    exit 2
  fi
done
command -v "$COLAB" >/dev/null || { echo "[LOCAL] 找不到 Colab CLI: $COLAB" >&2; exit 2; }
find_colab_python

{
  IFS= read -r -d '' first_image
  IFS= read -r -d '' first_audio
  IFS= read -r -d '' first_output
} < "$tmp_dir/paths"
state_path="${first_output%/*}/.h3_run_state.$run_id.json"
"$COLAB_PYTHON" "$DIR/release_gpus.py" --_snapshot-before "$state_path" "$SESSION"
run_state="$state_path"
status=0
result=ok
run_colab_guarded 180 600 "$COLAB" --auth oauth2 new --session "$SESSION" --gpu L4 || status=$?
if [[ "$status" != 0 ]]; then result=failed; fi
"$COLAB_PYTHON" "$DIR/release_gpus.py" --_snapshot-after "$run_state" "$result"
if [[ "$status" != 0 ]]; then exit "$status"; fi

cat > "$tmp_dir/prep.py" <<PYEOF
from pathlib import Path
Path("$remote").mkdir(parents=True, exist_ok=True)
print("[H3 DIRECTORY READY]", flush=True)
PYEOF
H3_REQUIRED_OUTPUT="[H3 DIRECTORY READY]" run_colab_guarded 60 120 "$COLAB" --auth oauth2 exec --session "$SESSION" --file "$tmp_dir/prep.py"
run_colab_guarded 120 300 "$COLAB" --auth oauth2 upload --session "$SESSION" "$DIR/colab_h3_min.py" "$remote/colab_h3_min.py"
run_colab_guarded 120 300 "$COLAB" --auth oauth2 upload --session "$SESSION" "$tmp_dir/jobs.json" "$remote/jobs.json"

outputs=()
index=0
while IFS= read -r -d '' image && IFS= read -r -d '' audio &&
      IFS= read -r -d '' output && IFS= read -r -d '' name; do
  index=$((index + 1))
  outputs+=("$output")
  run_colab_guarded 120 300 "$COLAB" --auth oauth2 upload --session "$SESSION" "$image" "$remote/$name"
  run_colab_guarded 120 300 "$COLAB" --auth oauth2 upload --session "$SESSION" "$audio" "$remote/$index.wav"
done < "$tmp_dir/paths"

cat > "$tmp_dir/execute.py" <<PYEOF
import json
import subprocess
import sys
from pathlib import Path

work = Path("$remote")
jobs = json.loads((work / "jobs.json").read_text(encoding="utf-8"))
for index, args in enumerate(jobs, 1):
    print(f"[H3] {index}/{len(jobs)}", flush=True)
    with subprocess.Popen(
        [sys.executable, "-u", "colab_h3_min.py", *args], cwd=work,
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
        encoding="utf-8", errors="replace",
    ) as process:
        for line in process.stdout:
            print(line, end="", flush=True)
        if process.wait():
            raise RuntimeError(f"H3 job {index} failed")
print("[H3 BATCH DONE]", flush=True)
PYEOF
H3_REQUIRED_OUTPUT="[H3 BATCH DONE]" run_colab_guarded "$idle" "$max" "$COLAB" --auth oauth2 exec \
  --session "$SESSION" --timeout "$idle" --file "$tmp_dir/execute.py"

index=0
for output in "${outputs[@]}"; do
  index=$((index + 1))
  partial="$(mktemp "$output.h3.XXXXXX")"
  run_colab_guarded 120 300 "$COLAB" --auth oauth2 download --session "$SESSION" "$remote/$index.mp4" "$partial"
  if [[ ! -s "$partial" ]]; then echo "[LOCAL] 下载结果为空: $output" >&2; exit 1; fi
  chmod 644 "$partial"
  mv -f -- "$partial" "$output"
  partial=
  echo "[LOCAL] 已下载: $output"
done
