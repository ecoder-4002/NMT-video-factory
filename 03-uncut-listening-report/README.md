# 03 · 年度听歌报告 · 未删减版

把你自己的听歌记录，做成一条带配音、配乐和字幕的竖屏视频：一年是一条 3D 星星螺旋，听得越多那一天越亮，数字、歌名、标签都由星星聚成。

音乐软件的年度报告只挑好听的说。这份「未删减版」把底账摊开：哪个月突然不听了，哪首歌一天循环了几十遍，最晚听到凌晨几点，最常听的那首停在了第几次。最后给你贴五张标签：脚本先按规则贴一套默认的，你的 Agent 读完你按月切好的明细，可以换成更像你的。

对应视频：《年度听歌报告：未删减版》。片子里那份是作者自己的数据，文稿和 Agent 做的挑选在 [examples/author-2026](examples/author-2026)。

## 最简单的用法：交给你的 Agent

1. 先拿到你的听歌记录，见下面的表（网易云 2 分钟就能拿到；Spotify、Apple Music 要等几天）。
2. 把这个文件夹和你的记录一起交给 Agent（Claude Code、Codex 等都行），说：

   > 读 SKILL.md，用我的听歌记录做一份年度听歌报告。

Agent 会问你几个问题（哪一年、网名），然后一步步跑完，最后给你视频文件。

| 你用什么听歌 | 怎么拿记录 | 要等多久 |
| --- | --- | --- |
| 网易云音乐 | 网页登录后，在浏览器控制台运行 `fetch/netease.js` | 1～2 分钟 |
| Spotify | 账户隐私设置申请 Extended streaming history | 几天（官方说最长 30 天） |
| Apple Music | privacy.apple.com 申请「Apple 媒体服务信息」 | 几天（官方说最长 7 天） |
| QQ 音乐、酷狗、汽水音乐等 | 照 `fetch/manual.template.json` 抄 App 年报里的数字 | 十几分钟 |
| Last.fm 等 | 导出 CSV | 看平台 |

详细步骤和每个平台能做出哪些内容：[references/platforms.md](references/platforms.md)。

## 自己跑

只要 Python 3.9+，不用装任何包。

```bash
python3 ulr.py demo --out demo          # 先用合成数据看看效果
python3 ulr.py preview demo             # 浏览器里播放
```

用自己的数据：

```bash
python3 ulr.py all 你的导出文件 --out 我的报告
python3 ulr.py voice 我的报告                    # 配音：Apple 芯片 Mac 上用示例片的旁白声音（要先装模型，见 SKILL.md 第 9 步）
python3 ulr.py covers 我的报告                   # 可选：歌曲封面（把图放进 我的报告/covers/，或加 --online 联网找）
python3 ulr.py build 我的报告
python3 ulr.py preview 我的报告                  # 页面上点「导出视频」就能录下来
```

每一步做什么、哪里可以改，看 [SKILL.md](SKILL.md)。

## 它是怎么做的

- **数字全由脚本算**：`ingest` 把各平台的导出统一成一份 `listening.json`；`analyze` 算出几百条事实（每条都写了出处）和五张默认标签，并把今年的明细按月写进 `year/`，给 Agent 贴标签、加句子时读；`story` 按固定模板把事实填进六章文稿；`check` 逐句核对，文稿里每个数字、日期、歌名都必须在数据里找得到。
- **Agent 只做有边界的事**：挑哪两个月的冠军歌来讲、哪两个深夜时刻、有没有网名彩蛋，最多加三句自己的话，润色语气。它不能改数字，也不能加新事实。所以用不太强的模型也能做出靠谱的结果。
- **画面是一个网页**：three.js 画的 3D 星图（自带在 `player/vendor/`，不用联网）。一年一条螺旋，镜头按句子在螺旋周围走；同一组句子镜头连续漂移，换章时飞过去。浏览器没有 WebGL 时自动退回 2D 版。逐帧导出用 `player/render.mjs`（需要 Node 和 ffmpeg）。
- **声音**：配乐是为这个 Skill 写的原创曲子，用真乐器采样渲好放在 `assets/music/`（许可见那里的 README），build 时按每句时长排进去；大数字落定、标签揭晓的音和画面是同一个时刻。旁白默认在 Apple 芯片的 Mac 上用本地 Qwen3-TTS 克隆示例片的声音（`voice`）；也可以把自己录的音按句子放进 `voice/`。想在讲到某首歌之后放一小段原曲，在 `picks.json` 的 `songs` 里写插在哪句后面、用哪个音频文件的哪几秒：歌提前 0.8 秒闷着进来、到点打开成全频，结尾干切后拖着回声出去，配乐自动让开（原曲音频要你自己有权使用，仓库里不带）。

文稿模板见 [references/story-template.md](references/story-template.md)，标签怎么贴（规矩、例子、默认规则）见 [references/labels.md](references/labels.md)。

## 隐私

- 网易云导出脚本只调用查询接口，不播放、不点红心、不改设置。
- 所有处理都在你的电脑上完成，不上传听歌数据。只有两步是你选了才联网发文字出去：`voice --engine edge` 会把文稿发给微软在线语音合成；`covers --online` 会把讲到的那几首歌的歌名和歌手发给 iTunes 搜索。本地克隆配音（qwen）第一次要从 Hugging Face 下载模型，只下载、不上传。
- 导出文件和工作目录里有你的账号和完整听歌记录，别整个公开分享；要分享就分享最后的视频。

## 已知限制

- Apple Music 的导出格式我们没有拿到真实样本逐列验证，读不进去时用通用表格模式手动指定列名（见 platforms.md）。
- 手填模式没有逐日和分时段数据，片子只有 1～2 分钟。
- 逐帧导出比较慢（每秒约 4 帧）；着急就用播放页上的实时录制。实时录制在核显的老电脑上可能掉帧。
- 本地克隆配音（qwen）只支持 Apple 芯片的 Mac，第一次要下载约 6 GB 模型；别的电脑用 `--engine edge`（联网）。macOS 自带的 `say` 偏机械，只适合看草稿。
- 封面只在讲「第一次听」「一天循环几遍」的那首歌时出现；`--online` 是按歌名搜的，同名歌多，搜错了要自己换图。

## 许可证

MIT，见仓库根目录。three.js 是 MIT（`player/vendor/three/LICENSE`）；配乐用到的采样是 CC0 或无限制许可（`assets/music/README.md`）；旁白参考音是 Qwen3-TTS 生成的，不是真人（`assets/voice/README.md`）。片中的歌名、歌手名来自你自己的数据；不要把歌词或歌曲音频放进视频里，除非你有权使用。
