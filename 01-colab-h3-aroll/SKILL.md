---
name: 01-colab-h3-aroll
description: 用 Colab L4 和 MiniMax H3 根据一张首帧图片、一段 WAV、这句台词和一句动作描述生成口播 MP4，支持小批量和可选的 30 fps 补帧。
---

# 在 Colab 上生成 H3 口播视频

1. 确认用户已给出可上传的首帧和 WAV、这句台词的原文，指定动作、输出位置，并同意用 Colab 计算单元。账号需要有剩余计算单元且能申请到 L4。脚本自动按本次开卡记录释放 GPU。
2. 在 macOS 或 Linux 的交互终端准备 Python 3 和 uv。缺少 uv 时按 [uv 官方安装说明](https://docs.astral.sh/uv/getting-started/installation/) 安装，然后在本文件所在目录操作。

   ```bash
   uv tool install google-colab-cli==0.8.0
   uv tool update-shell
   ```

   如终端提示 PATH 有更新，重开终端。安装和作业都需要联网，Colab 运行时需要 FFmpeg 和 FFprobe。冷启动建议留至少 55 GiB 磁盘空间。

3. 用交互终端触发 OAuth 登录。让用户按 CLI 提示在浏览器登录并回填一次性授权码。凭据由 CLI 和系统钥匙串管理。

   ```bash
   colab --auth oauth2 sessions
   colab --auth oauth2 usage
   ```

   `sessions` 用于确认账号和现有会话，`usage` 用于确认余额。若重开终端后仍反复要求授权，检查当前用户的系统钥匙串能否读写。调度脚本会将各命令的标准输入关闭，先在交互终端完成授权。

4. 先跑一镜。下列素材名和动作描述是占位示例，替换成用户的实际输入。

   ```bash
   bash run.sh --image ./first-frame.png --audio ./voice.wav \
     --prompt 'calm explanatory tone, gentle open-palm hand gesture, slight head tilt' \
     --text '这句台词的原文' \
     --output ./shot.mp4 --steps 8 --width 1344 --height 768 --seed 42 --lowvram
   ```

   `--prompt` 只写动作和语气，英文更稳。脚本会把它包进固定模板：单镜头、机位锁死、背景和首帧一致、不出现文字，再用 `<d>[Chinese] 台词</d>` 把 `--text` 交给模型对口型。**不要省略 `--text`**，也不要用 `--raw-prompt` 跳过模板，除非你自己写了完整的锁镜头描述。只给动作时 H3 可能中途切到一个和首帧无关的场景，还会出乱码字。想描述得更准，加 `--scene '人物和场景的英文描述'`；台词不是中文时用 `--lang English` 等。

   用 `bash run.sh --help` 查看参数。宽高为 32 的倍数。`--lowvram` 可显式开启低显存模式，省略时 L4 会自动开启。默认输出 24 fps，音轨使用原 WAV。默认 1344×768（约 1.75:1）是 H3 常用尺寸，16:9 首帧会被轻微缩放，放进 16:9 时间轴时按需裁切或缩放。批量写法见 [README.md](README.md)。

5. 看日志里的 `[CHECK]` 行：出现"画面突变"告警，说明成片中途切了镜，换 `--seed` 或补 `--scene` 重跑。再验证本地 MP4 可播放且口型、动作和原声一致，口型只能靠人看。收尾日志应显示 `[GPU] 目标剩余 assignment: 0`。`[GPU] 账号其余 assignment` 显示同账号其他会话的数量。步骤 3 的 `usage` 显示整个账号的使用速率。

   如果脚本报清理失败或被强杀，等这次开卡命令结束后，用日志开头 `[GPU] 本次运行状态:` 那行打印的绝对路径复查并释放。状态文件在输出 MP4 所在目录，不在本目录，批量时以第一项输出为准。

   ```bash
   CLI_PY="$(uv tool dir)/google-colab-cli/bin/python"
   "$CLI_PY" release_gpus.py --state '<输出目录>/.h3_run_state.RUN_ID.json' --dry-run
   "$CLI_PY" release_gpus.py --state '<输出目录>/.h3_run_state.RUN_ID.json'
   ```

   跑完后 `colab sessions` 可能打印 `Pruned 1 stale local session(s).`，这是 CLI 清理本地缓存，不是报错。

   如果状态文件无法确认 endpoint，用 `"$CLI_PY" release_gpus.py --dry-run` 列出账号下的会话。确认目标 ID 后用 `--endpoint ID` 释放。确实需要清空账号时才用 `--all --yes`，或在交互终端用 `--all` 并输入 `yes`。问题处理见 [PITFALLS.md](PITFALLS.md)。

我们 2026-11 的一次实测，以你账号为准。L4 约 2.33 计算单元/小时，首镜冷启动（含拉取约 43 GB 权重）两次分别花了 0.74 和 0.37 计算单元，按 0.4–0.8 估。日志里的 HF_TOKEN 警告可以忽略，匿名下载这几次都没被限速。
