"""合成一份 Spotify 格式的听歌记录（三年，歌手和歌名都是编的），用来试跑整套流程。

故事设定：上半年天天听、三月最狂；九月以后突然听得少；一个乐队占了大半年的榜首；
情人节那天把一首歌循环了几十遍；有一首歌是前年深夜第一次听到、之后一直在听。
"""
import datetime as dt, hashlib, json, math, random
from pathlib import Path

SONGS = {
    '雾港': [('凌晨四点的码头', 251), ('潮汐表', 224), ('灯塔不说话', 238), ('旧船票', 205), ('退潮', 266)],
    'Nora Vale': [('Paper Moon Motel', 213), ('Slow Static', 198), ('Glasshouse', 241), ('Northbound', 187)],
    '白昼计划': [('晴天备忘录', 202), ('午后三点', 231), ('向日葵公路', 219), ('不打烊', 244)],
    '九号站台': [('末班车', 236), ('换乘', 209), ('站台广播', 175)],
    'Milo Hart': [('Lemon Sky', 182), ('Overthinking', 205), ('Small Talk', 171)],
    '小满': [('小满', 228), ('芒种前夜', 247), ('青麦', 199)],
    'Echo Fields': [('Daydream Index', 263), ('Low Tide', 221), ('Signal', 194)],
    '绿皮火车': [('K字头', 215), ('硬座', 232), ('慢车', 258)],
}
HERO = ('雾港', '凌晨四点的码头')
# 长尾：几百首「路过」的歌，占六成播放，让排行榜像真人
_A1, _A2 = '北南夜光风雨海山星月', ['行者', '计划', '乐团', '合唱团', '实验室', '邮局', '电台', '剧场']
_T1, _T2 = '春夏秋冬晚早远近白蓝', '信路灯站河歌梦声港岛'
def _tail(seed=11):
    r = random.Random(seed); out = []
    for i in range(420):
        a = r.choice(_A1) + r.choice(_A2); t = r.choice(_T1) + r.choice(_T2) + ('' if r.random() < .6 else r.choice(['之后', '以前', '日记', '练习曲', '（Live）']))
        out.append((a, t, r.randint(160, 285)))
    return out
TAIL = _tail()
TAIL_W = [1 / (i + 20) for i in range(len(TAIL))]

# 每个月各歌手的权重（当年）。雾港大半年第一；六月 Nora Vale、十月白昼计划、十一月小满抢走榜首
MONTH_W = {
    1: {'雾港': 6, 'Nora Vale': 2, '白昼计划': 2, '九号站台': 1, 'Milo Hart': 1, '小满': 1, 'Echo Fields': 1, '绿皮火车': 1},
    2: {'雾港': 5, 'Milo Hart': 3, 'Nora Vale': 2, '白昼计划': 1, '九号站台': 1, '小满': 1, 'Echo Fields': 1, '绿皮火车': 1},
    3: {'雾港': 7, 'Nora Vale': 2, '白昼计划': 2, '九号站台': 2, 'Milo Hart': 1, '小满': 1, 'Echo Fields': 1, '绿皮火车': 1},
    4: {'雾港': 6, '九号站台': 3, 'Nora Vale': 2, '白昼计划': 1, 'Milo Hart': 1, '小满': 1, 'Echo Fields': 1, '绿皮火车': 1},
    5: {'雾港': 5, 'Echo Fields': 3, 'Nora Vale': 2, '白昼计划': 1, '九号站台': 1, 'Milo Hart': 1, '小满': 1, '绿皮火车': 1},
    6: {'Nora Vale': 6, '雾港': 4, '白昼计划': 2, '九号站台': 1, 'Milo Hart': 1, '小满': 1, 'Echo Fields': 1, '绿皮火车': 1},
    7: {'雾港': 5, '绿皮火车': 3, 'Nora Vale': 2, '白昼计划': 1, '九号站台': 1, 'Milo Hart': 1, '小满': 1, 'Echo Fields': 1},
    8: {'雾港': 5, '白昼计划': 3, 'Nora Vale': 2, '九号站台': 1, 'Milo Hart': 1, '小满': 1, 'Echo Fields': 1, '绿皮火车': 1},
    9: {'雾港': 4, 'Echo Fields': 3, 'Nora Vale': 2, '白昼计划': 1, '九号站台': 1, 'Milo Hart': 1, '小满': 1, '绿皮火车': 1},
    10: {'白昼计划': 6, '雾港': 3, 'Nora Vale': 2, '九号站台': 1, 'Milo Hart': 1, '小满': 1, 'Echo Fields': 1, '绿皮火车': 1},
    11: {'小满': 6, '雾港': 3, 'Nora Vale': 1, '白昼计划': 1, '九号站台': 1, 'Milo Hart': 1, 'Echo Fields': 1, '绿皮火车': 1},
    12: {'小满': 4, '雾港': 4, 'Nora Vale': 1, '白昼计划': 1, '九号站台': 1, 'Milo Hart': 1, 'Echo Fields': 1, '绿皮火车': 1},
}
# 每天的平均分钟数（当年）：三月最高，九月起断崖
MONTH_MIN = {1: 150, 2: 160, 3: 205, 4: 175, 5: 165, 6: 150, 7: 120, 8: 105, 9: 60, 10: 48, 11: 40, 12: 38}
# 一天里各小时的权重：午后和晚上多，深夜有一截
HOUR_W = [5, 4, 3, 2, 1, .3, .2, .5, 1.5, 2, 2, 2.5, 3.5, 3.5, 4, 4, 3.5, 3, 3.5, 4.5, 5, 5.5, 6, 6]


def _uri(artist, title):
    h = hashlib.sha256(f'{artist}|{title}'.encode()).hexdigest()
    return 'spotify:track:' + ''.join('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'[int(h[i:i + 2], 16) % 62] for i in range(0, 44, 2))


def make(out, year=None, tz_hours=8):
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    today = dt.date.today()
    year = year or (today.year if today.month >= 6 else today.year - 1)
    end = dt.date(year, 12, 8) if year >= today.year else dt.date(year, 12, 31)
    r = random.Random(year * 7 + 3)
    hero_first = dt.datetime(year - 2, 10, 3, 1, 12)
    rows = []

    def add(start, artist, title, ms):
        e = start + dt.timedelta(milliseconds=ms) - dt.timedelta(hours=tz_hours)
        rows.append(dict(ts=e.strftime('%Y-%m-%dT%H:%M:%SZ'), platform='ios', ms_played=ms, conn_country='CN',
                         master_metadata_track_name=title, master_metadata_album_artist_name=artist,
                         master_metadata_album_album_name=title if artist != '雾港' else '港口',
                         spotify_track_uri=_uri(artist, title), reason_start='trackdone', reason_end='trackdone',
                         shuffle=False, skipped=None, offline=False, incognito_mode=False))

    def pick(month, cur, when):
        if r.random() < .62:
            return r.choices(TAIL, weights=TAIL_W)[0]
        w = MONTH_W[month] if cur else {a: 2 if a == '雾港' else 1 for a in SONGS}
        a = r.choices(list(w), weights=list(w.values()))[0]
        songs = SONGS[a]
        sw = [1 / (i + 1) ** .8 for i in range(len(songs))]
        if a == HERO[0]:
            sw[0] = 1.1 if when >= hero_first else 0
        t, length = r.choices(songs, weights=sw)[0]
        return a, t, length

    d = dt.date(year - 2, 1, 1)
    while d <= end:
        cur = d.year == year
        base = MONTH_MIN[d.month] if cur else (125 if d.year == year - 2 else 112)
        if cur and dt.date(year, 1, 1) <= d <= dt.date(year, 4, 22):
            zero = False                                    # 开年连续 112 天一天没断
        else:
            zero = r.random() < (.05 if cur and d.month < 9 else .12)
        mins = 0 if zero else base * (1.25 if d.weekday() >= 5 else 1) * math.exp(r.gauss(0, .38))
        if cur and d == dt.date(year, 3, 21):
            mins = 760                                      # 最狂的一天
        t_used, sessions = 0.0, []
        while t_used < mins:
            h = r.choices(range(24), weights=[w * (1.7 if (x < 4 and cur and d.month < 7) else 1) for x, w in enumerate(HOUR_W)])[0]
            ln = min(mins - t_used, r.uniform(20, 75))
            sessions.append((h, ln))
            t_used += ln
        for h, ln in sorted(sessions):
            t = dt.datetime.combine(d, dt.time(h, r.randrange(60), r.randrange(60)))
            acc = 0.0
            while acc < ln:
                a, title, length = pick(d.month, cur, t)
                ms = length * 1000 if r.random() > .12 else r.randint(4000, 26000)
                add(t, a, title, ms)
                t += dt.timedelta(milliseconds=ms + r.randint(0, 3000))
                acc += ms / 60000
        if cur and d == dt.date(year, 2, 14):               # 情人节循环一首歌
            t = dt.datetime.combine(d, dt.time(22, 41, 7))
            for _ in range(31):
                add(t, 'Milo Hart', 'Lemon Sky', 182000)
                t += dt.timedelta(seconds=183)
        if d == hero_first.date():
            add(hero_first, *HERO, 251000)
            t = hero_first + dt.timedelta(seconds=252)
            for _ in range(17):
                add(t, *HERO, 251000)
                t += dt.timedelta(seconds=252)
        d += dt.timedelta(days=1)

    rows.sort(key=lambda x: x['ts'])
    # 按 Spotify 的习惯分文件
    for y in range(year - 2, year + 1):
        part = [x for x in rows if x['ts'][:4] == str(y)]
        (out / f'Streaming_History_Audio_{y}_0.json').write_text(json.dumps(part, ensure_ascii=False, indent=1), encoding='utf-8')
    (out / 'README.txt').write_text('这是 ulr.py demo 生成的合成数据：歌手、歌名都是编的，只用来试跑流程。\n', encoding='utf-8')
    print(f'✓ 合成了 {len(rows)} 条播放记录（{year - 2}–{year}），在 {out}')
    return out
