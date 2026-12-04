# 本地审片台

先按[工作流首页](../README.md#10-分钟路线)生成样片。以下命令从工作流根目录运行。

```sh
node review-desk/rv.cjs init example/review/config.json
node review-desk/server.cjs example/review/config.json
```

访问 `http://127.0.0.1:4736`。空格播放，左右键逐帧，上下键换镜，C 对比上一版。暂停后可画椭圆、箭头、矩形或自由笔，附上文字提交。意见会保存在 `review/notes/N001/`，包括原图和画标。默认选择「手动」。

```sh
node review-desk/rv.cjs list --config example/review/config.json
node review-desk/rv.cjs claim N001 --config example/review/config.json
node review-desk/rv.cjs show N001 --config example/review/config.json
node review-desk/rv.cjs reply N001 '第二镜的文字已调整' --config example/review/config.json
node review-desk/rv.cjs rerender S02 --notes N001 --config example/review/config.json
```

重渲成功后，意见成为「待看」。回到网页对比当版与旧版，再选「通过」或「再改」。`list --all` 包含待看和通过，`status` 看全局状态。也可以从已经渲好的片段切入，比如 `rv cut S02 --from-file 从第二镜起的片段.mp4 --offset 2.5`，`--offset` 填片段零点在全片的位置。

## 接入自己的工程

给工程新建一个 `review/config.json`。所有配置路径都可以写相对于该文件的路径。示例中的 `episode` 是项目根，也是重渲与 Codex 的工作目录。

```json
{
  "episode": "..",
  "film": "../preview.mp4",
  "audio": "../mix.wav",
  "timeline": "../timeline.json",
  "render": {"script": "../../engine/render.mjs", "page": "../index.html"},
  "workers": 2,
  "port": 4736
}
```

`timeline` 接受 JSON 或可由 Node 加载并导出同一对象的 JavaScript。下面是一镜示例。字幕 `subs` 可留空；有字幕时按时间排，每条填 `t`、`text`。镜头自己的 `vo` 可选，省略时从字幕取口播。

```json
{
  "end": 2.5,
  "subs": [{"t": 0.3, "text": "这是起点。"}],
  "shots": [{"id": "S01", "t": 0, "t1": 2.5}]
}
```

首镜从 0 开始。各镜首尾相接，最后一镜到 `end`。镜号唯一，可包含字母、数字、下划线或短横线。已有意见时保留镜号与顺序。审片台切出 1920×1080、H.264、yuv420p、30 fps 的无声片段。全片音轨单独播放，跟预览同一起点。

## 重渲接口

`rv rerender` 在 `episode` 目录调用 Node 脚本。命令形如：

```sh
node render.mjs --page index.html --from 2.5 --to 5 --fps 30 --workers 2 --out 片段.mp4
```

- `--from` 包含，`--to` 不包含，都是全片秒数。文件内从 0 秒开始，帧数为 `round((to-from)*fps)`。
- 写到 `--out` 给出的路径。规格为 1920×1080、H.264、yuv420p，常规重渲为 30 fps，启用剪口误表且跨过剪点时会传 60 fps。失败返回非零。
- `--workers` 是并发建议。配置没设 `render.page` 时省略 `--page`，适合自己的程序渲染。FFmpeg 示例使用这一接口。

保留的旧接口支持项目中的 `style/render.cjs`。它导出 `END`、`SUBS`、`FILM.shots`，渲染用 `video --from ... --to ... --fps ... --workers ... --crf 18 --out ...`。

`state.json` 是镜头、版本和意见的状态。可查看 `queue.jsonl` 的新意见，用 CLI 更新，保留旧版本和原意见图。

## 交给 Codex

安装并登录 Codex CLI 后，可在网页上选「Codex」，或把已有意见「转给 Codex」。这会把该镜的圈注图、原图和意见交给已登录的 CLI，允许它修改项目文件。完成后本地重渲。默认从 PATH 找 `codex`。可设置 `CODEX_EXECUTABLE_PATH`，或在配置加 `"codex": {"command": "../bin/codex"}`，以配置为先。失败时意见回到手动队列。

服务只监听 `127.0.0.1`。它为自己使用的本地工程设计。配置中的可选 `release` 和 `voice.after` 会运行本地命令，使用本人信任的配置。在只做圈注时，Chromium 浏览器可以直接打开审片网页；用网页引擎重渲时，另需按首页配置 Chrome 和 npm 依赖。
