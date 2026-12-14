# 采样从哪来

这个仓库里没有任何采样文件，只有官网地址和校验值（`samples.json`）。`fetch` 从下面的官网直接下到你自己的电脑。许可以各家官网当时的写法为准，下面是 2026-12-14 核对的情况。

## 脚本能自动下载的

| 采样 | 有什么 | 许可 | 官网 |
|---|---|---|---|
| VSCO 2 Community Edition | 弦乐、竖琴、钢琴、铜管、长笛、定音鼓 | CC0，可商用，可转发 | https://github.com/sgossner/VSCO-2-CE |
| CRATE · Lofi Dust | 闷底鼓、军鼓、踩镲、沙锤、木边击 | 可商用；不能把采样再打包分发 | https://crate.hiphop/packs/lofi-dust/ |
| MusicRadar · 265 lo-fi acoustic | 带磁带味的钢琴 | 可用在自己的音乐里；不能再分发 | https://www.musicradar.com/news/sampleradar-free-lo-fi-acoustic-samples |
| MusicRadar · 626 jazz groove | 爵士鼓单击、刷鼓 | 同上 | https://www.musicradar.com/news/tech/sampleradar-626-free-jazz-groove-samples-552020 |

后两包是整包下载（约 300 MB 和 390 MB），用到才下。只想要一架钢琴，用 `piano`（VSCO 2）就够。

## 我们也用过、要自己动手的

| 采样 | 有什么 | 许可 | 怎么下 |
|---|---|---|---|
| Goldbaby：Cassette808、Tape606、H90-Perc | 复古鼓机、沙锤、康加 | 可用在任何音乐里；不能再分发 | https://www.goldbaby.co.nz/freestuff.html ，文件在网盘上，请用户自己点 |
| 爱荷华大学 MIS | 颤音琴等，消声室录音 | 官网写明可用于任何项目，无限制 | https://theremin.music.uiowa.edu/MIS.html ，一个文件里连着录了一串音，要自己按音切开 |
| A Sampled Celesta | 钢片琴 | 音频 CC0 | https://gitlab.com/echoparallax/a-sampled-celesta |

## 加自己的采样

1. 先看许可：能不能用在发布的视频里，能不能商用。
2. 放到 `~/.bgm-samples/<包名>/`。
3. 在 `samples.json` 的 `packs` 里加一条包（写名字、许可、官网），在 `instruments` 里照着加一件乐器：`files` 里每个文件写 `path`、`sha256`、`midi`（中央 C = 60；打击乐不写）。
4. **音高要量，不要信文件名。** 不同采样库的八度标法差一个八度很常见：VSCO 2 的弦乐文件名写 A2，实际发声是 A3。

## 什么算「再分发」

把原始采样交到别人手里就算：打进压缩包、传网盘、放到自己网站、切短改名转格式后再发，都算。给官网链接、让对方自己从官网下，不算。用采样做成的音乐可以正常发布。
