# 横屏视频工作流

给用 Claude Code 或 Codex 做视频的人。先研究别人的镜头，再用自己的素材设计画面。在本地做出一版，边看边改。

| 工具 | 做什么 |
| --- | --- |
| [拆片 Skill](chaipian/SKILL.md) | 从视频和字幕得到截帧、镜头表、统计。看清对方怎么用画面讲关系。 |
| [制作手册](handbook/制作手册.md) | 从录好的口播开始，9 步做到成片交付。用查表和检查表设计自己的镜头。 |
| [网页动效引擎](engine/) | 用 HTML 和 JavaScript 做静帧和动效。一份代码决定每时刻画面。 |
| [审片台](review-desk/README.md) | 逐帧播放、圈注、认领、回复。只重渲有意见的镜头，比较前后版。 |

镜头表是研究记录。把选中的画面方法带到构思表，用原素材写自己的镜头，再把渲染结果和镜头时轴交给审片台。流程也可以从手头已有的成片或预览开始。

## 准备

- Python 3.9+、Node.js 20+、FFmpeg 和 ffprobe。FFmpeg 需要支持 H.264 编码器 `libx264`。
- 网页渲染需要 Chrome 或 Chromium。在本目录执行 `npm ci` 安装 `puppeteer-core`。浏览器不在常见位置时，把 `PUPPETEER_EXECUTABLE_PATH` 设为它的可执行文件路径。
- 拆片有 SRT 就能开始。没有字幕时，在 Python 虚拟环境中装 `faster-whisper`、`mlx-whisper` 或 `openai-whisper` 中的一套。首次转写可能要下载模型权重。

## 10 分钟路线

从本 README 所在目录运行。示例有 3 镜、约 8 秒，只有程序色块、文字和合成提示音。

```sh
npm ci
node example/setup.cjs
node review-desk/rv.cjs init example/review/config.json
node review-desk/server.cjs example/review/config.json
```

没有 Chrome 时，第一、二行可以一起换成 `node example/setup.cjs --ffmpeg`。这条路线需要 FFmpeg 的 `drawtext`；缺字体可指定 `WORKFLOW_FONT_FILE`，值为一个本机字体文件。生成文件在 `example/rendered/` 和 `example/review/`。

1. 在浏览器访问 `http://127.0.0.1:4736`。按 ↑/↓ 到第二镜。暂停播放，在画面上画圈，选「手动」，写「把字换成 SHIFT」，然后发送。
2. 在另一个终端运行下面的命令。先看列表。第一条意见通常是 `N001`，重复练习时用列表中实际的编号。
3. 把 `example/timeline.js` 里第二镜的 `label: 'CHANGE'` 改成 `label: 'SHIFT'`。执行回复和重渲，然后回浏览器看 v1 和 v2。

```sh
node review-desk/rv.cjs list --config example/review/config.json
node review-desk/rv.cjs claim N001 --config example/review/config.json
node review-desk/rv.cjs reply N001 '第二镜文字已改成 SHIFT' --config example/review/config.json
node review-desk/rv.cjs rerender S02 --notes N001 --config example/review/config.json
```

也可以把合成样片当原片练习拆片。本目录先运行 `export SCRIPTS="$PWD/chaipian/scripts"`。在自己的项目下建 `chaipian/样片/`，把 `example/rendered/preview.mp4` 复制进去并命名 `原片.mp4`。样片无口播，可把 `[]` 存成 `逐字稿.json`。进入该期目录运行：

```sh
python3 "$SCRIPTS/cuts.py" 原片.mp4
# 看前后帧，确认切点。示例的两处切点是 2.50 秒和 5.00 秒。
python3 "$SCRIPTS/frames.py" 原片.mp4
python3 "$SCRIPTS/sheet.py"
# 打开每镜的截帧，照 Skill 填完镜头表.json 后再运行下面两条。
python3 "$SCRIPTS/validate.py" --markdown 镜头表.md
python3 "$SCRIPTS/stats.py"
```

## 开始自己的项目

**装拆片 Skill。** 把整个 `chaipian/` 复制到 `~/.claude/skills/chaipian/`，或在 Codex 中让它从该文件夹的 `SKILL.md` 开始读。在自己项目的工作目录调用，原片和截帧留在本机。借鉴方法时，把内容换成自己的。

**建网页镜头。** 在本目录运行：

```sh
bash engine/tools/new-project.sh ./my-video
node engine/render.mjs --page my-video/index.html --stills 1,2 --stilldir my-video/stills
node engine/render.mjs --page my-video/index.html --out my-video/preview.mp4
```

改 `my-video/shots.js`，通过 `R.shot({id, from, to, build, update})` 注册镜头。`build` 建 DOM 并返回给 `update(t, state)` 的状态。时间单位为秒，`t` 是全片时刻。设置页面的 `CFG.end`，让所有镜头覆盖到结尾。可以乱序调用 `renderAt(t)`，写动作时只用传入的时刻计算当前状态。

- `--from`、`--to` 控制渲染区间；默认 30 fps。可选 `--audio 文件.wav`，按同一时间轴取音频。
- `python3 engine/tools/make-subs.py 逐字.json 字幕分行.txt > my-video/subs.json` 可把逐字时码对到字幕分行。输入形如 `[{"chars":[["字",0.1,0.4]]}]`，不是拆片的句级稿格式。把页面的 `CFG.subs` 指向 `subs.json`。
- `node engine/tools/curvecheck.mjs my-video/shots.js` 检查本地缓动写法。`--lint` 可让网页渲染同时报告字号、字体和镜头用量。要测视频运镜，另装 `opencv-python` 和 `numpy`，再运行 `python3 engine/tools/motioncheck.py 预览.mp4`。

**接进审片台。** 按[审片台说明](review-desk/README.md)写时间表和 `review/config.json`。预览和审片音轨从同一个零点开始。

## 已知限制

- 自动切点是候选。淡变、极短镜头和连续推近，都要人工看切点。校验脚本能查格式，是否真正看过截帧、句子是否说清关系，由人或能看图的模型确认。
- 网页引擎和审片默认是 1920×1080。审片按 30 fps 的整数帧管理镜头。更换镜号或顺序时，新建审片目录。
- 字形取本机字体。中文显示成方框时给系统装中文字体。不同系统的字号细节可能有差异。
- 审片台只监听本机。付费生成、整片混音和 4K 交付按手册自行接入。示例只覆盖 1080p 网页动效和审片。
