# 配乐和音效

这里的 `.ogg`（Opus）是 Skill 自带的配乐垫底、点和音效，`ulr.py build` 按每句的时长和画面事件把它们排进片子（排法在 `ulr/music.py`，播放和混音在 `player/audio.js`）。`manifest.json` 记了每条的时长、循环方式、落点和实测响度。

- **垫底**（`kind: loop`，首尾无缝可循环）：app、ledger、count、pulse、halves、cold、bminor、warm、swing、stars、night、suspense、postcard，以及四张标签的垫底 `label_*`。
- **点**（`kind: once`）：`title`（「未删减版」落定）、`lhit_*`（标签揭晓）、`end`（片尾）。
- **音效**：`sfx_*`（落定、弹出、断线、停住、撕开、计数、掠过）。

全部是为这个 Skill 写的原创配乐，没有使用任何已发表的歌曲。乐器声音来自下面三套可商用采样，鼓（除大鼓和响棒）、贝斯、pad、玻璃长音、心跳、底噪、气流等由代码合成：

| 采样库 | 用到的乐器 | 许可 |
| --- | --- | --- |
| [VSCO 2 Community Edition](https://github.com/sgossner/VSCO-2-CE)（commit `440300901dfe`） | 立式钢琴（Simon Dalzell / Ivy Audio 采样）、弦乐组、独奏小提琴、低音提琴、竖琴、钟琴、大鼓、响棒 | CC0 1.0 |
| [University of Iowa Electronic Music Studios, Musical Instrument Samples](https://theremin.music.uiowa.edu/MIS.html) | 颤音琴（Andrew Thierauf 演奏） | 官网声明可自由下载、用于任何项目、无使用限制 |
| Neil Bickford, [A Sampled Celesta](https://gitlab.com/echoparallax/a-sampled-celesta) | 钢片琴 | CC0 1.0 |

署名不强制。想署的话：Piano samples by Simon Dalzell (Ivy Audio) & Versilian Studios; vibraphone samples performed by Andrew Thierauf, University of Iowa Electronic Music Studios; celesta samples from A Sampled Celesta by Neil Bickford.

做出来的片子里的配乐，你可以随意使用（包括商用发布）。
