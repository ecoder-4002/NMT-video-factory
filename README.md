# NMT-video-factory

「再花点时间」做视频用到的工具和工作流，按期开源。每个文件夹是一套能单独用的流程，里面的 `SKILL.md` 是写给 AI Agent（Claude Code、Codex 等）的说明，直接把文件夹交给它，让它从 `SKILL.md` 开始读。

| 文件夹 | 做什么 | 对应视频 |
| --- | --- | --- |
| [01-colab-h3-aroll](01-colab-h3-aroll) | 在 Colab L4 上用 MiniMax H3，把一张首帧、一段口播 WAV 变成对口型的 3D 小人口播镜头；含锁镜头提示词、短句补静音、断连看门狗、GPU 自动释放、24→30 帧补帧 | 工作流第一期 |
| [02-video-workflow](02-video-workflow) | 横屏视频的拆片、制作手册、网页动效引擎和本地审片台 | 制作流程介绍 第一期：口播和画面的对应关系 |
| [03-uncut-listening-report](03-uncut-listening-report) | 把你自己的听歌记录做成带配音、配乐和字幕的「年度听歌报告·未删减版」3D 星图视频：数字全由脚本算、逐句核对出处；Agent 读按月切好的明细，给这个人贴标签、挑重点、润色 | 年度听歌报告：未删减版 |
| [04-bgm-score](04-bgm-score) | 按内容给视频写配乐：先写逐段编曲表，再用真实乐器采样一个音一个音渲染，自动检查响度、低频、空洞、重复和落点，最后混到人声下面。仓库不带采样，脚本从各家官网下载 | — |

## 使用前

- 01 的脚本会在你的 Google Colab 账号上开 GPU、消耗计算单元。跑之前先看对应文件夹的 `SKILL.md` 和 `PITFALLS.md`。
- 03 在你自己的电脑上运行，不上传听歌数据；只有你选了联网的两步会发出去一点文字：`voice --engine edge` 把文稿发给微软语音，`covers --online` 把几首歌名发给 iTunes 搜索。导出文件里有你的账号信息，别公开分享。
- 04 第一次用要从采样的官网下载文件（示例约 150 MB）。采样的许可归各家：可以用来做音乐，除 VSCO 2（CC0）外不能把采样本身再转发，见 [04-bgm-score/references/samples.md](04-bgm-score/references/samples.md)。
- 模型权重和上游项目的许可证以各自仓库为准，见各文件夹 README 的「上游与改造」。

## 许可证

本仓库自己的代码和文档采用 [MIT](LICENSE)。
