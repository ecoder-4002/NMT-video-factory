"""逐条播放记录 → listening.json 里的各项汇总。Spotify、Apple Music、通用表格都走这里。

play = dict(start=本地 datetime, ms=播放毫秒, t=曲目 id, title, artist, album)
"""
import datetime as dt
from collections import Counter, defaultdict
from .common import SCHEMA_LISTENING, iso_min, tz_str, days_in_year

PLAY_MIN_MS = 30_000          # 30 秒以上才算「听了一次」（和 Spotify、Apple 的计数口径一致）
NIGHT_END_HOUR = 5            # 「凌晨」= 0:00–4:59
LATEST_WINDOW_HOUR = 6        # 每月「最晚一首」只在 0:00–5:59 里找


def from_plays(plays, *, year, tz, platform, platform_name, notes=(), user=None, latest_precision='second',
               minutes_estimated=False, likes=None):
    if not plays:
        raise ValueError('没有任何播放记录')
    plays = sorted(plays, key=lambda p: p['start'])
    tracks = {}
    for p in plays:
        if p['t'] not in tracks:
            tracks[p['t']] = dict(title=p['title'], artist=p['artist'], artists=[p['artist']] if p['artist'] else [],
                                  album=p.get('album') or '')
    ys = [p for p in plays if p['start'].year == year]
    if not ys:
        have = sorted({p['start'].year for p in plays})
        raise ValueError(f'记录里没有 {year} 年的播放（有的年份：{have}）')
    start = dt.date(year, 1, 1)
    end = max(p['start'] for p in ys).date()

    daily = defaultdict(float)
    hour = defaultdict(float)
    month_min = defaultdict(float)
    night = defaultdict(float)
    for p in ys:
        mins = p['ms'] / 60000
        d = p['start'].date().isoformat()
        daily[d] += mins
        hour[p['start'].hour] += mins
        month_min[d[:7]] += mins
        if p['start'].hour < NIGHT_END_HOUR:
            night[d[:7]] += mins
    # 补齐没听的日子（0 分钟）
    day = start
    daily_full = {}
    while day <= end:
        k = day.isoformat()
        daily_full[k] = round(daily.get(k, 0.0))
        day += dt.timedelta(days=1)

    counted = [p for p in ys if p['ms'] >= PLAY_MIN_MS]
    by_month_song = defaultdict(Counter)
    by_month_artist = defaultdict(Counter)
    by_month_artist_min = defaultdict(Counter)
    year_song = Counter()
    by_day_song = defaultdict(Counter)
    for p in counted:
        m = p['start'].strftime('%Y-%m')
        by_month_song[m][p['t']] += 1
        if p['artist']:
            by_month_artist[m][p['artist']] += 1
        year_song[p['t']] += 1
        by_day_song[p['t']][p['start'].date().isoformat()] += 1
    for p in ys:
        if p['artist']:
            by_month_artist_min[p['start'].strftime('%Y-%m')][p['artist']] += p['ms'] / 60000

    # 全部记录里的首听、总次数（数据覆盖到哪年就算到哪年）
    first = {}
    total = Counter()
    for p in plays:
        if p['ms'] >= PLAY_MIN_MS:
            first.setdefault(p['t'], p['start'])
            total[p['t']] += 1
    records = {}
    for t, n in year_song.most_common(200):
        dd = by_day_song[t]
        mx_day, mx_n = max(dd.items(), key=lambda kv: (kv[1], kv[0]))
        bm = {m: c[t] for m, c in by_month_song.items() if c[t]}
        records[t] = dict(first=iso_min(first[t]), max_day=mx_day, max_day_n=mx_n, max_day_in_year=True,
                          year_n=n, total_n=total[t], by_month=dict(sorted(bm.items())))

    latest = {}
    for p in ys:
        if p['start'].hour < LATEST_WINDOW_HOUR:
            # 播放结束时刻更接近「最晚还在听」；跨过 6 点的按开始时刻算
            fin = p['start'] + dt.timedelta(milliseconds=p['ms'])
            t_ = fin if fin.hour < LATEST_WINDOW_HOUR and fin.date() == p['start'].date() else p['start']
            m = t_.strftime('%Y-%m')
            if m not in latest or (t_.hour, t_.minute, t_.second) > (latest[m].hour, latest[m].minute, latest[m].second):
                latest[m] = t_

    years_all = sorted({p['start'].year for p in plays})
    year_minutes = {}
    for y in years_all:
        ds = {p['start'].date() for p in plays if p['start'].year == y}
        if y == year:
            continue
        # 只收覆盖完整的年份：第一条记录在 1 月、最后一条在 12 月
        months = {d.month for d in ds}
        if 1 in months and 12 in months:
            year_minutes[str(y)] = round(sum(p['ms'] for p in plays if p['start'].year == y) / 60000)
    year_minutes[str(year)] = round(sum(daily_full.values()))

    alltime = None
    if len(years_all) >= 3:
        alltime = [dict(t=t, n=n) for t, n in total.most_common(100)]

    months_sorted = sorted(month_min)
    complete = [m for m in months_sorted if _month_complete(m, end)]
    out = dict(
        schema=SCHEMA_LISTENING,
        source=dict(platform=platform, platform_name=platform_name, notes=list(notes),
                    plays_total=len(plays), plays_in_year=len(ys), minutes_estimated=minutes_estimated,
                    latest_precision=latest_precision, data_years=years_all),
        year=year, tz=tz_str(tz),
        range=dict(start=start.isoformat(), end=end.isoformat(), complete_months=complete,
                   history_start=iso_min(min(p['start'] for p in plays)) if plays else None),   # 记录从哪天开始：之前的「第一次听」不知道
        user=user or {},
        tracks=tracks,
        daily_minutes=daily_full,
        monthly_minutes={m: round(v) for m, v in sorted(month_min.items())},
        period_minutes={m: dict(deep_night=round(night.get(m, 0))) for m in months_sorted},
        hour_minutes={str(h): round(hour.get(h, 0)) for h in range(24)},
        monthly_top_songs={m: [dict(t=t, n=n) for t, n in c.most_common(20)] for m, c in sorted(by_month_song.items())},
        monthly_song_total={m: len(c) for m, c in sorted(by_month_song.items())},
        monthly_top_artists={m: [dict(a=a, n=n, minutes=round(by_month_artist_min[m][a])) for a, n in c.most_common(10)]
                             for m, c in sorted(by_month_artist.items())},
        year_song_counts=[dict(t=t, n=n, exact=True) for t, n in year_song.most_common(100)],
        song_records=records,
        likes=likes or [],
        alltime_top_songs=alltime,
        year_minutes=year_minutes,
        monthly_latest={m: iso_min(v) for m, v in sorted(latest.items())},
        recent_top=_recent_top(counted, end),
        platform={},
    )
    return out


def _month_complete(m, end):
    y, mo = int(m[:4]), int(m[5:7])
    nxt = dt.date(y + (mo == 12), 1 if mo == 12 else mo + 1, 1)
    return end >= nxt - dt.timedelta(days=1)


def _recent_top(counted, end):
    """数据最后 7 天的前 5 首（「到了 12 月初」那句用）。"""
    lo = end - dt.timedelta(days=6)
    c = Counter(p['t'] for p in counted if lo <= p['start'].date() <= end)
    if not c:
        return None
    return dict(start=lo.isoformat(), end=end.isoformat(), items=[dict(t=t, n=n) for t, n in c.most_common(5)])
