# 各平台怎么拿听歌记录

数据越细，片子越完整。下表最后一列是这份数据能做出的章节（A 底账、B 曲线、C 口味、D 长情、E 深夜、F 收尾）；缺的章节会自动省掉，不会编。

| 平台 | 拿到的文件 | 能做的章节 |
| --- | --- | --- |
| 网易云音乐 | `netease-bundle.json` | 全部，包括「村民排名」标签、红心时刻、十年总榜 |
| Spotify 完整历史 | `Streaming_History_Audio_*.json` | 全部，红心时刻除外；有三年以上记录才有历史总榜 |
| Spotify 账户数据 | `StreamingHistory_music_*.json` | 只有最近一年：没有往年对比、历史总榜、红心时刻 |
| Apple Music | `Apple Music - Play History Daily Tracks.csv` 或 `Play Activity.csv` | 大部分；没有红心时刻 |
| Last.fm 等表格 | CSV | 大部分；没有时长的记录按每首 3.5 分钟估算，会注明 |
| QQ 音乐、酷狗、汽水音乐等（手填） | 照模板写的 JSON | 底账、月度曲线、年度第一、账号年龄；没有单曲循环、深夜、红心 |

## 网易云音乐（最快，1～2 分钟）

网易云没有「导出」按钮，但网页版登录后能查到月度听歌报告、月榜和每首歌的「回忆坐标」。[fetch/netease.js](../fetch/netease.js) 把这些查出来存成一个文件。

1. 用电脑浏览器打开 https://music.163.com ，右上角登录（扫码就行）。
2. 按 F12（Mac 是 ⌥⌘I）打开开发者工具，切到「控制台 / Console」。
3. 把 `fetch/netease.js` 整个文件的内容粘贴进去，回车。第一次粘贴时浏览器可能要求先输入 `allow pasting`，照做。
4. 等控制台打印「已下载 netease-bundle.json」，文件在浏览器的下载文件夹里。

导出往年：粘贴脚本之前先输入 `window.ULR_YEAR = 2025` 回车。

这个脚本只调用查询接口，不会播放歌曲、不会点红心、不会改任何设置。导出的文件里有账号 ID 和完整记录，只给自己用。

说明：
- 每月的分钟数、月榜、凌晨时段分钟数是网易云服务端汇总好的数，和 App 里月报一致。
- 年度播放次数：今年最常听的 25 首有精确值（来自回忆坐标），其余的歌是月榜前 20 加起来的下限。
- 「最晚的一首歌」精确到秒，「凌晨」用的是网易云自己的时段划分。
- 当月还没过完时，用的是实时月报。

## Spotify（要等几天）

1. 电脑浏览器登录 https://www.spotify.com/account/privacy/ （手机 App 里没有这个入口）。
2. 页面下方「Download your data」，勾选 **Extended streaming history**（完整听歌历史），点 Request data。
3. 去邮箱点确认邮件。
4. 等 Spotify 发邮件说数据好了，下载 zip。官方说完整历史最长要 30 天，实际常常几天就到。

只勾「Account data」的话大约 5 天能到，但只有最近一年的记录，没有往年对比和历史总榜。两种都勾也行，脚本会优先用完整历史。

zip 不用解压，直接交给 `ulr.py ingest`。Spotify 的时间是 UTC，脚本会按 `--tz`（默认北京时间）换成本地时间。播放不到 30 秒的不算一次播放。

## Apple Music（要等几天）

1. 打开 https://privacy.apple.com ，用 Apple 账户登录。
2. 「获取数据副本」→ 勾选「Apple 媒体服务信息」（只勾这一项更快，也更不容易失败）→ 继续，选文件大小，完成请求。
3. Apple 会先核实身份，最长 7 天后发邮件；数据准备好后 14 天内要下载，过期得重新申请。
4. 下载后解压，找 `Apple Music Activity` 文件夹里的 `Apple Music - Play History Daily Tracks.csv`（或 `Play Activity.csv`），把文件夹整个交给 `ulr.py ingest`。

说明：
- 这个功能不是所有国家和地区都开放。
- Apple 的导出格式隔一段时间会变，我们没有拿到真实样本逐列验证过。脚本按常见列名识别，读不进去时，看表头，用 `--platform csv --map time=列名,title=列名,artist=列名` 手动指定。
- Daily Tracks 表只到「哪天哪几个小时」，所以「最晚一首」只能精确到小时，门槛按凌晨四点算。

## QQ 音乐、酷狗、汽水音乐等（手填，十几分钟）

这些 App 没有对个人开放听歌记录导出，但 App 里的年度报告、听歌排行能看到不少数字。

1. 复制一份 [fetch/manual.template.json](../fetch/manual.template.json)。
2. 打开 App 里的年度听歌报告、听歌排行，把能看到的数字照抄进去：总分钟数、听歌天数、每月分钟数、年度歌曲排行（带次数）、歌手排行、最晚的一次听歌。
3. 看不到的项整行删掉，**不要估、不要编**。
4. `python3 ulr.py ingest 你的文件.json --out 工作目录`

手填数据没有逐日和分时段记录，所以单曲循环、深夜、红心这几段会省掉，片子大约 1～2 分钟。

## Last.fm 或其他表格

任何「一行一次播放」的表格都能用，至少要有时间、歌名、歌手三列。

```bash
python3 ulr.py ingest scrobbles.csv --out 工作目录 --platform csv
python3 ulr.py ingest 表格.csv --out 工作目录 --platform csv --map time=播放时间,title=歌曲,artist=歌手,ms=时长毫秒
```

能识别的时间写法：Unix 秒或毫秒、ISO（`2026-03-21T01:02:03`）、Last.fm 的 `21 Mar 2026, 01:02`、`2026年3月21日 01:02`。时间是 UTC 的加 `--utc`。没有时长列时，每次播放按 3.5 分钟估算，输出里会注明「分钟数是估算」。
