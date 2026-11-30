#!/usr/bin/env bash
set -euo pipefail
if [[ "${1:-}" == "--help" || "${1:-}" == "-h" ]]; then
  echo "用法: interp30.sh 输入-24fps.mp4 输出-30fps.mp4"
  exit 0
fi
if [[ $# -ne 2 || ! -f "$1" ]]; then
  echo "用法: interp30.sh 输入-24fps.mp4 输出-30fps.mp4" >&2
  exit 2
fi
input="$1"
output="$2"
[[ "$input" == /* ]] || input="$PWD/$input"
[[ "$output" == /* ]] || output="$PWD/$output"
frames="$(ffprobe -v error -select_streams v:0 -show_entries stream=duration_ts,time_base -of json "$input" |
  python3 -c '
import json
import math
import sys
from fractions import Fraction

try:
    stream = json.load(sys.stdin)["streams"][0]
    frames = math.ceil(int(stream["duration_ts"]) * Fraction(stream["time_base"]) * 30)
    if frames < 1:
        raise ValueError
except (ValueError, KeyError, TypeError, IndexError):
    raise SystemExit("无法读取输入视频轨的有效时长")
print(frames)
')"
# 光流需要后续帧。临时重复片尾，再取覆盖原视频轨时长所需的 30 fps 帧数。
ffmpeg -hide_banner -loglevel error -n -i "$input" -map 0:v:0 -map '0:a:0?' \
  -vf "tpad=stop_mode=clone:stop_duration=0.15,minterpolate=fps=30:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1,trim=end_frame=$frames" \
  -c:v libx264 -crf 18 -pix_fmt yuv420p -c:a copy -movflags +faststart "$output"
