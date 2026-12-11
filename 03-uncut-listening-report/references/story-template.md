# 故事模板

片子固定六章，每章最多一张「未删减版标签」。每句话是一条模板：`{事实id}` 由 `facts.json` 里那条事实的口播写法填进去，`{@列表.序号.字段}` 从 `facts.json` 的 `lists` 里取。条件不满足的句子不出现。

句子 id 固定（`A01`…`F05`、标签是 `LB1`、`LC2` 这样），`picks.json` 的 `skip` 和 `custom.after` 都用这些 id。代码在 [ulr/story.py](../ulr/story.py)，改模板就改那里，改完跑 `story` 和 `check`。

画面一列是播放器里的场景名，见文末。

## A 底账：今年一共听了多少

| id | 条件 | 模板 | 画面 |
| --- | --- | --- | --- |
| A01 | 年底前做 / 年报出来后做 | 音乐软件还在憋今年那份用来发朋友圈的年度报告。/ 音乐软件的年度报告，你大概已经刷到过了。 | open·app |
| A02 | — | 但你的底账，其实早就写完了。 | open·ledger |
| A03 | 有听歌天数 | {year} 年，到 {data_end}，过去了 {days_elapsed} 天，（整年时：整整 {days_elapsed} 天） | ledger·days |
| A04 | 有听歌天数 | 你有 {days_listened} 天戴上了耳机， | ledger·listened |
| A05 | 有总分钟 | 一共 {minutes_total} 分钟。 | ledger·minutes |
| A06 | 连续听歌 ≥30 天 | 从 {streak_start}到 {streak_end}，连续 {streak_days} 天，一天都没断过。 | streak |
| A07 | 有逐日记录 / 只有报告数字 | 我把你今年每一天的真实记录翻了一遍。/ 我把你今年的听歌报告，一个数一个数对了一遍。 | open·scan |
| A08 | — | 下面，是未删减版。 | title |

## B 曲线：一年里什么时候听得多

全年每天一团星，一个月绕一圈，星越多那天听得越久。曲线形状由 analyze 判断：`drop`（下半年明显掉下去）、`rise`（越听越多）、`steady`（平稳）。

| id | 条件 | 模板 | 画面 |
| --- | --- | --- | --- |
| B01 | 有 6 个月以上的月度分钟 | 先看一条你自己可能都没注意到的曲线。 | spiral·all |
| B02 | 有完整的往年总分钟 | 前两年，你每年都要听够{prev_years_cn}分钟。 | spiral·prev |
| B03 | 有上半年 | 今年上半年也一样——（没有往年或在上升时：今年上半年——） | spiral·h1 |
| B04 | 上半年各月差距 ≤40% / 更大 | 每个月雷打不动{h1_avg}分钟上下，/ 每个月都在 {h1_min} 到 {h1_max} 分钟之间， | spiral·h1 |
| B05 | — | {peak_month_cn}冲到最高，{peak_month_minutes} 分钟。 | spiral·peak_month |
| B06–07 | 有逐日记录 | 最狠的一天是 {peak_day}，/ 24 个小时里，你的耳机响了 {peak_day_hours} 个小时。 | spiral·peak_day |
| B08–10 | 曲线 drop | 但从 {drop_month}开始，这条线突然断了。/ 连续三个月的分钟数……/ 到了 {last_month}，只剩 {last_month_minutes} 分钟，是{peak_month_cn}份的{last_vs_peak}。 | spiral·drop / drop_run / last |
| B11–12 | 曲线 drop | 上半年，耳机是你的避难所；/ 下半年，你摘下耳机，去打别的仗了。 | spiral·halves |
| B08 | 曲线 rise | 可真正上头的，是下半年。 | spiral·halves |
| B08、B11 | 曲线 steady | 下半年也没松劲。/ 这一年，耳机就没怎么摘下来过。 | spiral |
| LB1–2 | 第一张标签（picks.json 的 labels 可以换掉） | 见 [labels.md](labels.md) | label |

## C 口味：哪些歌让你上头

| id | 条件 | 模板 | 画面 |
| --- | --- | --- | --- |
| C01 | 有 6 个月以上月榜 | 这一年，你的耳朵换过好几轮口味。 | champions·all |
| C02–04 | 有单曲单日记录 | {binge0_day}，你把《{binge0_title}》/ 一天循环了 {binge0_n} 遍——/ 那是你今年单日最上头的一次，（第一次听当天/第二天就循环时，改说「你第一次听到」） | song·meet / loop |
| C05 | 那个月之后几乎没再听 | 可{binge0_month}过完，你就几乎再没点开过它。 | song·fade |
| C06 | 第二次循环够强（≥12 遍且 ≥第一次的 45%） | {binge1_day}，《{binge1_title}》一天被你刷了 {binge1_n} 遍。 | song·loop |
| C07–08 | picks.json 的 champions | {月}，你听了 {n} 遍《{歌名}》。/ {月}画风一歪，听了 {n} 遍《{歌名}》。（夏天听歌名带冬、雪、冷的歌，会加一句反差） | champions·champ |
| C09 | 有最近一周排行 | 到了 {recent_month}，耳机里全换成了 / 耳机里放得最多的是 A 的《》和 B 的《》。（两首都是之前没上过榜的新歌才说「全换成了」） | recent |
| LC1–2 | 第二张标签 | 见 [labels.md](labels.md) | label |
| C10–12 | picks.json 的 name_egg | 但把这一年叠在一起，/ 排在最前面的几首里，有一首听了 {n} 次，叫《{歌名}》——/ 刚好撞上你{几年前用了几年}的旧网名。 | rank / name |
| C13–17 | 年度第一的次数差 1 就到整数（49、99、199、999 这类） | 而今年被你播放最多的第 1 名，/ 停在了 {top_song_n} 次。/ 差一次，满{round_next_cn}遍。/ 它叫——/《{top_song_title}》。 | round |
| C13 | 否则 | 而今年被你播放最多的，是{top_song_artist}的《{top_song_title}》，{top_song_n} 次。 | rank·pick |

## D 长情：离不开谁

| id | 条件 | 模板 | 画面 |
| --- | --- | --- | --- |
| D01–02 | 知道建号时间，账号 ≥2 年 | 从 {account_created}建号算起，这个账号今年刚好满{account_age}。/ {account_age}，你一共听过 {songs_alltime} 首歌。 | account |
| D03–06 | 有 6 个月以上月度歌手榜 | 歌手这一栏的开场 / 今年{months_complete}里，有{top_artist_months}，你听得最多的歌手都是{top_artist}。/ {top_artist}一共被你听了 {n} 次。/ 最夸张的{artist_peak_month}…… | artist |
| D07 | 那个月他占了 ≥35% 的时间 | 整个月{artist_peak_share}的时间，耳机里只有这一个声音。 | artist·share |
| D08–09 | 有一段时间里连点很多红心 | 甚至到了 {burst_day}{burst_clock}，/ 你还在{burst_span}里，一口气给{top_artist}的歌连点了{burst_n}红心。 | burst |
| LD1–2 | 第三张标签 | 见 [labels.md](labels.md) | label |
| D10–16 | 有历史总榜（网易云，或三年以上的 Spotify 记录） | 如果把时间拉回……/ 前十名里他占了几首（≥4 首才说）/ 第一名和第一次听见它的时刻 / 前十名里唯一的外人 | alltime |

## E 深夜：凌晨的耳机

| id | 条件 | 模板 | 画面 |
| --- | --- | --- | --- |
| E01 | 有分时段数据或红心时间 | 凌晨的耳机，最诚实。（有红心时：白天的歌大多是背景音，凌晨点下红心的才是真心话。） | night·dial |
| E02 | 有凌晨分钟 | 今年的深夜，你的耳机一共响了 {night_minutes} 分钟，{night_hours}。 | night·minutes |
| E03 | 有今年的红心时间 | 今年新点的 {likes_year} 首红心里，全天最高峰，就在{likes_peak_hour}。 | night·likes |
| E04–E09 | picks.json 的 moments | 时间戳记下了很多你自己都忘了的瞬间：/ 节日凌晨点的红心 / 二十分钟里接连点的两首 | moment |
| LE1–2 | 第四张标签 | 见 [labels.md](labels.md) | label |

## F 收尾

| id | 条件 | 模板 | 画面 |
| --- | --- | --- | --- |
| F01–02 | — | 音乐软件总想把你的这一年，修成一张体面的明信片。/ 但算法只关心你下一秒爱听什么， | finale·postcard |
| F03 | — | 这{minutes_total_cn}分钟却记得，你今年是怎么一步步走过来的。 | finale·receipt |
| LF1–2 | 口味和歌手两章都有数据 | 所以，未删减版的你是——/ {final_label}。 | label |
| LF3 | 月抛型耳朵 | 歌，几乎月月换新欢；人，……都是同一个名字。 | label |
| F04–05 | 有整数彩蛋 | 至于那首停在 {top_song_n} 次的《{top_song_title}》——/ 差的那第 {round_next} 遍，留给你歇口气的时候再听吧。 | finale·callback |
| F05 | 否则 | 明年这个时候，我们再来对一次账。 | finale·callback_end |

## 画面（播放器场景）

所有场景共用同一批约 2,300 颗星，换句话时星星从上一个形状流到下一个形状。大数字由星星拼成，叠在上面的小字和字幕是清晰文字。

| 场景 | 画什么 |
| --- | --- |
| open | 星点勾出的手机年报、底账单、扫描线扫过全年日历 |
| ledger | 全年日历（一天一颗星，听过的亮金色），下面是天数 / 总分钟 |
| streak | 连续听歌的那一段日历依次点亮 |
| title | 星星拼出「未删减版」 |
| spiral | 年度星系：一天一团星、一个月一圈；按句子高亮某个月、某一天、下滑的几个月、上下半年 |
| label | 一圈红色星环，揭晓时星星拼出标签名（超过 6 个字拆两行，优先断在「的」后面） |
| song | 一首歌一颗亮星，绕它的轨道上每颗星是一次播放 |
| champions | 12 个月围成一圈，每个月的冠军歌是一团星 |
| recent | 最近一周的两首歌，各自一圈轨道 |
| rank / name | 年度排行；名字彩蛋时星星拼出网名 |
| round | 星星拼出播放次数，旁边一个淡淡的「/100」 |
| account | 账号年数、累计歌曲数 |
| artist | 歌手名字、月度第一的月份、次数、占比圆环 |
| burst | 一段弧上依次亮起的红心 |
| alltime | 历史总榜前十，本命歌手的歌是金色、外人是蓝色 |
| night | 24 小时表盘，凌晨 0–5 点那一格铺满蓝色星星；红心按小时向内堆 |
| moment | 星星拼出时刻（02:11），下面是那首歌 |
| finale | 明信片、底账单（总分钟、天数、年度第一、本命歌手、深夜分钟）、回到那首差一次满整数的歌（没有这首歌时回到全年总分钟） |
