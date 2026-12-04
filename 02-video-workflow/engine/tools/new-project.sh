#!/usr/bin/env bash
set -euo pipefail
if [[ $# -ne 1 ]]; then
  echo '用法：new-project.sh <目标目录>' >&2
  exit 2
fi
lib="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
python3 - "$lib" "$1" <<'PY'
import json
import os
from pathlib import Path
import shutil
import sys
from urllib.parse import quote

lib, target = (Path(arg).resolve() for arg in sys.argv[1:])
template = lib / 'template'
outputs = [target / name for name in ('index.html', 'shots.js')]
for path in outputs:
    if path.exists() or path.is_symlink():
        sys.exit(f'目标文件已存在：{path}')

relative = quote(os.path.relpath(lib, target), safe='/')
index = (template / 'index.html').read_text(encoding='utf-8')
index = index.replace('const LIB = "..";', f'const LIB = {json.dumps(relative)};', 1)
target.mkdir(parents=True, exist_ok=True)
with outputs[0].open('x', encoding='utf-8') as stream:
    stream.write(index)
with (template / 'shots.js').open('rb') as source, outputs[1].open('xb') as stream:
    shutil.copyfileobj(source, stream)
print(target)
PY
