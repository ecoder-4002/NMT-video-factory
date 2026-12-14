# 04 · 按内容给视频写配乐

老有人问我们的 BGM 是怎么配的。其实没什么神秘的：**按每一段的情绪写一张编曲表，再用真实乐器的采样一个音一个音渲出来。** 这个文件夹把这条路录了下来，交给你的 Agent 就能走一遍。

它不是 AI 生成音乐，也不是从曲库里挑歌。谱子由你和 Agent 一起定，声音来自真实录音，所以每一下都能对上画面：片名出现的那一秒，就是音乐满起来的那一秒。

## 最简单的用法：交给你的 Agent

把这个文件夹和你的口播（或成片）交给 Claude Code、Codex 等，说：

> 读 SKILL.md，给我这条视频写一段配乐。先把编曲表给我看。

## 自己跑

需要 Python 3.9 以上。

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt

.venv/bin/python bgm.py fetch examples/demo.json          # 看看要下载什么（约 150 MB）
.venv/bin/python bgm.py fetch examples/demo.json --yes    # 从官网下载
.venv/bin/python bgm.py render examples/demo.json --out demo
```

得到一段 38 秒的示例：悬念 → 片名 → 讲解 → 收尾。混到人声下面：

```bash
.venv/bin/python bgm.py mix demo/配乐.wav 你的人声.wav --score examples/demo.json --out demo-混音
```

## 里面有什么

| 文件 | 做什么 |
|---|---|
| [SKILL.md](SKILL.md) | 给 Agent 的完整流程 |
| [references/arrangement-table.md](references/arrangement-table.md) | 编曲表模板和一个真实例子 |
| [references/moods.md](references/moods.md) | 什么情绪用什么速度、和弦、乐器；换段怎么接 |
| [references/score-format.md](references/score-format.md) | 编曲文件怎么写 |
| [references/samples.md](references/samples.md) | 采样从哪来、什么许可、怎么加自己的 |
| [PITFALLS.md](PITFALLS.md) | 我们踩过的坑 |
| `bgm.py` | 下载、渲染、检查、混音 |

## 采样和许可

仓库里**没有采样文件**，只有官网地址；脚本会先告诉你要下什么、许可是什么，你同意了才下。其中 VSCO 2 是 CC0，其他几包可以用来做音乐，但不能把采样本身再发给别人。详见 [references/samples.md](references/samples.md)。

## 已知限制

- 程序只能量响度、落点、低频、重复，**好不好听要你自己听**。
- 擅长给口播垫底的小编制配乐。想要人声、电吉他、复杂电子音色，这套做不了。
- 上手难度在编曲表。同一套脚本，表写得用心和随便，差别很大。
