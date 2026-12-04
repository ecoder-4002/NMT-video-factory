# NMT-video-factory

「再花点时间」做视频用到的工具和工作流，按期开源。每个文件夹是一套能单独用的流程，里面的 `SKILL.md` 是写给 AI Agent（Claude Code、Codex 等）的说明，直接把文件夹交给它，让它从 `SKILL.md` 开始读。

| 文件夹 | 做什么 | 对应视频 |
| --- | --- | --- |
| [01-colab-h3-aroll](01-colab-h3-aroll) | 在 Colab L4 上用 MiniMax H3，把一张首帧、一段口播 WAV 变成对口型的 3D 小人口播镜头；含锁镜头提示词、短句补静音、断连看门狗、GPU 自动释放、24→30 帧补帧 | 工作流第一期 |
| [02-video-workflow](02-video-workflow) | 横屏视频的拆片、制作手册、网页动效引擎和本地审片台 | 制作流程介绍 第一期：口播和画面的对应关系 |

## 使用前

- 脚本会在你的 Google Colab 账号上开 GPU、消耗计算单元。跑之前先看对应文件夹的 `SKILL.md` 和 `PITFALLS.md`。
- 模型权重和上游项目的许可证以各自仓库为准，见各文件夹 README 的「上游与改造」。

## 许可证

本仓库自己的代码和文档采用 [MIT](LICENSE)。
