"""各平台导出 → listening.json（统一格式）。

支持：
  netease  网易云：fetch/netease.js 在登录后的 music.163.com 里跑出来的 netease-bundle.json
  spotify  Spotify：隐私页申请的数据包（Streaming_History_Audio_*.json 或 StreamingHistory_music_*.json，zip 或解压后的文件夹都行）
  apple    Apple Music：privacy.apple.com 申请的数据包里的 Play Activity / Play History Daily Tracks 表格
  csv      任何一行一次播放的表格（Last.fm 导出、自己整理的 QQ 音乐/酷狗记录……），列名自动识别，认不出用 --map 指定
  manual   只有 App 里的年度报告截图时，照 manual.template.json 手填
"""
import csv, io, json, re, zipfile, datetime as dt
from collections import Counter, defaultdict
from pathlib import Path
from .common import UlrError, SCHEMA_LISTENING, from_ms, iso_min, tz_str, track_key, load, parse_tz, md
from .aggregate import from_plays


# ── 读文件（zip / 文件夹 / 单文件） ─────────────────────────────
def _iter_files(src):
    """产出 (名字, bytes)。zip 里的文件、文件夹里的文件都展开。"""
    src = Path(src)
    if src.is_dir():
        for p in sorted(src.rglob('*')):
            if p.is_file() and not p.name.startswith('.'):
                if p.suffix.lower() == '.zip':
                    yield from _iter_zip(p)
                else:
                    yield str(p.relative_to(src)), p.read_bytes()
    elif src.suffix.lower() == '.zip':
        yield from _iter_zip(src)
    elif src.is_file():
        yield src.name, src.read_bytes()
    else:
        raise UlrError(f'找不到 {src}')


def _iter_zip(p):
    with zipfile.ZipFile(p) as z:
        for n in sorted(z.namelist()):
            if not n.endswith('/') and not Path(n).name.startswith('.'):
                yield n, z.read(n)


def _text(b):
    for enc in ('utf-8-sig', 'utf-16', 'gb18030'):
        try:
            return b.decode(enc)
        except UnicodeDecodeError:
            continue
    raise UlrError('文件编码认不出来（试过 UTF-8、UTF-16、GB18030）')


def detect(src):
    names = [n for n, _ in _iter_files(src)]
    low = [Path(n).name.lower() for n in names]
    if any(n.startswith('streaming_history_audio') or n.startswith('streaminghistory') for n in low):
        return 'spotify'
    if any('play activity' in n or 'play history daily tracks' in n for n in low):
        return 'apple'
    for n, b in _iter_files(src):
        if n.lower().endswith('.json'):
            try:
                head = json.loads(_text(b))
            except Exception:
                continue
            if isinstance(head, dict) and head.get('kind') == 'ulr.netease-bundle':
                return 'netease'
            if isinstance(head, dict) and head.get('kind') == 'ulr.manual':
                return 'manual'
            if isinstance(head, dict) and ('monthlyReports' in head and 'monthlySongRanks' in head):
                return 'netease'
    if any(n.endswith('.csv') or n.endswith('.tsv') for n in low):
        return 'csv'
    raise UlrError('认不出这是哪个平台的数据。用 --platform 指定（netease / spotify / apple / csv / manual）')


# ── 网易云 ───────────────────────────────────────────────────
def netease(src, year, tz):
    files = list(_iter_files(src))
    bundle = None
    for n, b in files:
        if n.lower().endswith('.json'):
            o = json.loads(_text(b))
            if isinstance(o, dict) and ('monthlyReports' in o):
                bundle = o
                break
    if bundle is None:
        raise UlrError('没找到 netease-bundle.json（用 fetch/netease.js 在登录后的网易云网页里导出）')
    B = bundle
    MR, MS = B['monthlyReports'], B.get('monthlySongRanks', {})
    RT = B.get('realtimeMonth') or B.get('decRealtimeMonth')
    year = int(B.get('year') or year)
    months = sorted(k for k in MR if k.startswith(str(year)) and isinstance(MR[k], dict) and MR[k].get('listenTimeBlock'))
    if not months:
        raise UlrError(f'bundle 里没有 {year} 年的月报，确认登录的是本人账号、年份写对了')

    tracks = {}

    def add_track(sid, name, artists, album=''):
        sid = str(sid)
        if sid not in tracks or not tracks[sid]['title']:
            arts = [a for a in artists if a]
            tracks[sid] = dict(title=name or '', artist=' / '.join(arts), artists=arts, album=album or '')
        return sid

    for sid, s in (B.get('songsMeta') or {}).items():
        add_track(sid, s.get('name'), s.get('artists') or [], s.get('album'))

    daily, monthly_min, period, latest = {}, {}, {}, {}
    pctl, badge = {}, {}
    for k in months:
        r = MR[k]
        for d in r['listenTimeDistributionBlock']['durationDetails']:
            daily[d['period']] = d['duration']
        monthly_min[k] = r['listenTimeBlock']['playDuration']
        period[k] = {c['period']: c['duration'] for c in r['listenTimeBlock'].get('circleTimePeriodDurations') or []}
        for s in r['listenTimeDistributionBlock'].get('sections') or []:
            if s.get('type') == 'lateSleep' and s.get('value'):
                latest[k] = iso_min(from_ms(s['value'], tz))
        m = re.search(r'(\d+)%', r['listenTimeBlock'].get('playDurationText') or '')
        if m:
            pctl[k] = int(m.group(1))
        tb = r.get('topArtistBlock') or {}
        for it in tb.get('items') or []:
            if it.get('type') == 'totalPlayDuration' and it.get('subText'):
                badge[k] = dict(artist=tb.get('artistName'), text=it['subText'])
    if RT and RT.get('listenTimeDistributionBlock'):
        for d in RT['listenTimeDistributionBlock']['durationDetails']:
            if d['period'].startswith(str(year)):
                daily[d['period']] = d['duration']
        rk = dt.datetime.fromtimestamp(RT['startTime'] / 1000, tz).strftime('%Y-%m')
        if rk.startswith(str(year)) and rk not in monthly_min:
            monthly_min[rk] = RT['listenTimeDistributionBlock']['playDuration']
    end = max(d for d, v in daily.items())
    # 数据最后一天：实时月报的 endTime（拉数据那一刻）
    if RT and RT.get('endTime'):
        end = min(end, dt.datetime.fromtimestamp(RT['endTime'] / 1000, tz).date().isoformat())
    daily = {d: v for d, v in sorted(daily.items()) if d <= end}

    mts = {}
    song_total = {}
    for k in months:
        rk = MS.get(k) or {}
        items = rk.get('songItems') or []
        song_total[k] = rk.get('songCount')
        mts[k] = []
        for s in items:
            sid = add_track(s['songId'], s['songName'], [a['artistName'] for a in s.get('artists') or []], s.get('albumName'))
            mts[k].append(dict(t=sid, n=s['playCount']))

    mta = {}
    for k in months:
        tb = MR[k].get('topArtistBlock') or {}
        lst = []
        if tb.get('artistName'):
            mins = None
            for it in tb.get('items') or []:
                if it.get('type') == 'totalPlayDuration':
                    mm = re.search(r'(\d+)', it.get('mainText') or '')
                    mins = int(mm.group(1)) if mm else None
            lst.append(dict(a=tb['artistName'], n=tb.get('playCount'), minutes=mins))
        for s in tb.get('sections') or []:
            if (s.get('field') or '').startswith('收听TOP'):
                mm = re.search(r'(\d+)', s.get('text') or '')
                lst.append(dict(a=s['artistName'], n=int(mm.group(1)) if mm else None, minutes=None))
        mta[k] = lst

    # 歌曲回忆坐标（服务端字段，只有候选歌有）
    records = {}
    exact_year = {}
    for sid, v in (B.get('songMemories') or {}).items():
        if not isinstance(v, dict) or not v.get('songInfoDto'):
            continue
        si = v['songInfoDto']
        sid = add_track(si['songId'], si['songName'], [x.strip() for x in (si.get('singer') or '').split('/')])
        fl = v.get('musicFirstListenDto') or {}
        tp = v.get('musicTotalPlayDto') or {}
        pm = v.get('musicPlayMostDto') or {}
        lk = v.get('musicLikeSongDto') or {}
        yn = next((t['times'] for t in tp.get('maxPlayTimes') or [] if str(t.get('year')) == str(year)), None)
        if yn is not None:
            exact_year[sid] = yn
        bm = {k: n['n'] for k in months for n in mts[k] if n['t'] == sid}
        records[sid] = dict(first=(fl.get('date') or '').replace(' ', 'T')[:19] or None,
                            max_day=(pm.get('date') or '')[:10] or None, max_day_n=pm.get('mostPlayedCount'),
                            max_day_in_year=(pm.get('date') or '').startswith(str(year)),
                            year_n=yn, total_n=tp.get('playCount'), by_month=bm,
                            liked_at=iso_min(from_ms(lk['redTimeStamp'], tz)) if lk.get('like') and lk.get('redTimeStamp') else None,
                            minority=(v.get('musicMinoritySongDto') or {}).get('text2'))
    # 年度次数：有服务端精确数用精确数，没有就用月榜加总（下限）
    agg = Counter()
    for k in months:
        for n in mts[k]:
            agg[n['t']] += n['n']
    ysc = {sid: dict(t=sid, n=n, exact=False) for sid, n in agg.items()}
    for sid, n in exact_year.items():
        ysc[sid] = dict(t=sid, n=n, exact=True)
    year_song_counts = sorted(ysc.values(), key=lambda x: (-x['n'], not x['exact']))

    likes = []
    lp = B.get('likedPlaylist') or {}
    for t in lp.get('trackIds') or []:
        if t.get('at'):
            likes.append(dict(at=iso_min(from_ms(t['at'], tz)), t=str(t['id'])))
    likes.sort(key=lambda x: x['at'])

    alltime = None
    pr = B.get('playRecordAll') or {}
    if pr.get('allData'):
        alltime = []
        for x in pr['allData']:
            s = x['song']
            sid = add_track(s['id'], s['name'], [a['name'] for a in s.get('ar') or []], (s.get('al') or {}).get('name'))
            alltime.append(dict(t=sid, n=x['playCount']))

    ym = {}
    yr = (B.get('yearReport') or {}).get('data') or {}
    for it in yr.get('yearItems') or []:
        if int(it['year']) < year:
            ym[str(it['year'])] = int(it['playDuration']) // 60
    ym[str(year)] = sum(daily.values())

    recent = None
    lw = B.get('lastWeekRank') or {}
    if lw.get('songItems'):
        items = []
        for s in lw['songItems'][:5]:
            sid = add_track(s['songId'], s['songName'], [a['artistName'] for a in s.get('artists') or []], s.get('albumName'))
            items.append(dict(t=sid, n=s['playCount']))
        recent = dict(start=dt.datetime.fromtimestamp(lw['startTime'] / 1000, tz).date().isoformat(),
                      end=(dt.datetime.fromtimestamp(lw['endTime'] / 1000, tz) - dt.timedelta(seconds=1)).date().isoformat(),
                      items=items)

    U = B.get('user') or {}
    prof = (U.get('profile') or U) if isinstance(U, dict) else {}
    nickname = prof.get('nickname') or (RT or {}).get('userNickName') or ''
    created = prof.get('createTime') or lp.get('createTime')
    user = dict(nickname=nickname, names=[],
                account_created=from_ms(created, tz).date().isoformat() if created else None,
                account_created_src='profile.createTime' if prof.get('createTime') else ('红心歌单创建时间' if created else None),
                songs_alltime=U.get('listenSongs'))

    complete = [k for k in months if k in MS and (MS.get(k) or {}).get('songItems') is not None]
    return dict(
        schema=SCHEMA_LISTENING,
        source=dict(platform='netease', platform_name='网易云音乐', fetched_at=B.get('fetchedAt'),
                    notes=['月报、月榜、回忆坐标是网易云服务端汇总值；年度次数只有候选歌是精确值，其余是月榜前 20 加总（下限）',
                           '凌晨 = 网易云时段 deep_night'],
                    minutes_estimated=False, latest_precision='second'),
        year=year, tz=tz_str(tz),
        range=dict(start=f'{year}-01-01', end=end, complete_months=complete),
        user=user,
        tracks=tracks,
        daily_minutes=daily,
        monthly_minutes=dict(sorted(monthly_min.items())),
        period_minutes=period,
        hour_minutes=None,
        monthly_top_songs=mts,
        monthly_song_total=song_total,
        monthly_top_artists=mta,
        year_song_counts=year_song_counts,
        song_records=records,
        likes=likes,
        alltime_top_songs=alltime,
        year_minutes=dict(sorted(ym.items())),
        monthly_latest=latest,
        recent_top=recent,
        platform=dict(percentile_by_month=pctl, artist_badge_by_month=badge,
                      village_word='村民'),
    )


# ── Spotify ─────────────────────────────────────────────────
def spotify(src, year, tz):
    plays = []
    ext = acc = 0
    for n, b in _iter_files(src):
        base = Path(n).name.lower()
        if not base.endswith('.json'):
            continue
        if base.startswith('streaming_history_audio'):
            for r in json.loads(_text(b)):
                name = r.get('master_metadata_track_name')
                artist = r.get('master_metadata_album_artist_name')
                if not name:          # 播客或缺元数据的记录不算
                    continue
                end = dt.datetime.fromisoformat(r['ts'].replace('Z', '+00:00')).astimezone(tz)
                ms = int(r.get('ms_played') or 0)
                plays.append(dict(start=(end - dt.timedelta(milliseconds=ms)).replace(tzinfo=None), ms=ms,
                                  t=(r.get('spotify_track_uri') or track_key(name, artist)), title=name, artist=artist or '',
                                  album=r.get('master_metadata_album_album_name') or ''))
                ext += 1
        elif base.startswith('streaminghistory'):
            for r in json.loads(_text(b)):
                name, artist = r.get('trackName'), r.get('artistName')
                if not name or 'podcast' in base:
                    continue
                end = dt.datetime.strptime(r['endTime'], '%Y-%m-%d %H:%M').replace(tzinfo=dt.timezone.utc).astimezone(tz)
                ms = int(r.get('msPlayed') or 0)
                plays.append(dict(start=(end - dt.timedelta(milliseconds=ms)).replace(tzinfo=None), ms=ms,
                                  t=track_key(name, artist), title=name, artist=artist or '', album=''))
                acc += 1
    if not plays:
        raise UlrError('Spotify 数据包里没找到 Streaming_History_Audio_*.json 或 StreamingHistory_music_*.json')
    if ext and acc:   # 两种都有时只用扩展版（更全，且避免重复）
        plays = [p for p in plays if p['t'].startswith('spotify:')] or plays
    notes = ['Spotify 时间是 UTC，已按 ' + tz_str(tz) + ' 换成本地时间', '30 秒以上算一次播放']
    if acc and not ext:
        notes.append('只有「账户数据」版（最近一年），没有往年对比和十年总榜')
    return from_plays([dict(p, start=p['start']) for p in plays], year=year, tz=tz, platform='spotify',
                      platform_name='Spotify', notes=notes)


# ── Apple Music ─────────────────────────────────────────────
def _pick(header, *cands):
    low = {h.strip().lower(): h for h in header}
    for c in cands:
        if c.lower() in low:
            return low[c.lower()]
    return None


def _split_desc(desc):
    """「Artist - Title」→ (title, artist)。"""
    if ' - ' in (desc or ''):
        a, t = desc.split(' - ', 1)
        return t.strip(), a.strip()
    return (desc or '').strip(), ''


def apple(src, year, tz):
    act = daily = None
    for n, b in _iter_files(src):
        base = Path(n).name.lower()
        if base.endswith('.csv') and 'play activity' in base:
            act = (n, _text(b))
        elif base.endswith('.csv') and 'play history daily tracks' in base:
            daily = (n, _text(b))
    plays, notes, prec = [], [], 'second'
    if act:
        rows = list(csv.DictReader(io.StringIO(act[1])))
        H = rows[0].keys() if rows else []
        c_start = _pick(H, 'Event Start Timestamp', 'Play Start Timestamp')
        c_end = _pick(H, 'Event End Timestamp')
        c_ms = _pick(H, 'Play Duration Milliseconds')
        c_off = _pick(H, 'UTC Offset In Seconds')
        c_title = _pick(H, 'Song Name', 'Content Name', 'Track Name', 'Title')
        c_artist = _pick(H, 'Artist Name', 'Container Artist Name', 'Artist')
        c_desc = _pick(H, 'Item Description', 'Track Description')
        c_album = _pick(H, 'Album Name', 'Container Album Name')
        c_type = _pick(H, 'Media Type')
        if not (c_ms and (c_start or c_end) and (c_title or c_desc)):
            raise UlrError(f'Play Activity 表的列认不全（需要 开始时间、播放毫秒、歌名）。实际列名：{list(H)[:40]}。'
                           f'用 --platform csv --map 手动指定列')
        for r in rows:
            try:
                ms = int(float(r.get(c_ms) or 0))
            except ValueError:
                continue
            if ms <= 0 or (c_type and r.get(c_type) and r[c_type].upper() not in ('AUDIO', '')):
                continue
            ts = r.get(c_start) or ''
            if ts:
                t0 = dt.datetime.fromisoformat(ts.replace('Z', '+00:00'))
            elif c_end and r.get(c_end):
                t0 = dt.datetime.fromisoformat(r[c_end].replace('Z', '+00:00')) - dt.timedelta(milliseconds=ms)
            else:
                continue
            if c_off and (r.get(c_off) or '').lstrip('-').isdigit():
                loc = t0.astimezone(dt.timezone(dt.timedelta(seconds=int(r[c_off]))))
            else:
                loc = t0.astimezone(tz)
            title = r.get(c_title) if c_title else None
            artist = r.get(c_artist) if c_artist else None
            if (not title or not artist) and c_desc:
                t2, a2 = _split_desc(r.get(c_desc))
                title, artist = title or t2, artist or a2
            if not title:
                continue
            plays.append(dict(start=loc.replace(tzinfo=None), ms=ms, t=track_key(title, artist), title=title,
                              artist=artist or '', album=(r.get(c_album) if c_album else '') or ''))
        notes.append('用 Apple Music Play Activity 表（逐条播放）')
        if not c_artist and not c_desc:
            notes.append('表里没有歌手列，歌手相关章节会跳过')
    elif daily:
        rows = list(csv.DictReader(io.StringIO(daily[1])))
        H = rows[0].keys() if rows else []
        c_date = _pick(H, 'Date Played')
        c_hours = _pick(H, 'Hours')
        c_ms = _pick(H, 'Play Duration Milliseconds')
        c_cnt = _pick(H, 'Play Count')
        c_desc = _pick(H, 'Track Description', 'Item Description')
        if not (c_date and c_ms and c_desc):
            raise UlrError(f'Play History Daily Tracks 表的列认不全。实际列名：{list(H)[:40]}')
        for r in rows:
            try:
                d = dt.datetime.strptime(r[c_date].strip(), '%Y%m%d')
                ms = int(float(r.get(c_ms) or 0))
                cnt = max(1, int(float(r.get(c_cnt) or 1))) if c_cnt else 1
            except ValueError:
                continue
            if ms <= 0:
                continue
            title, artist = _split_desc(r.get(c_desc))
            hours = [int(h) for h in re.findall(r'\d+', r.get(c_hours) or '')] or [12]
            for i in range(cnt):
                h = hours[i % len(hours)]
                plays.append(dict(start=d.replace(hour=h, minute=0), ms=ms // cnt, t=track_key(title, artist),
                                  title=title, artist=artist, album=''))
        notes.append('用 Apple Music Play History Daily Tracks 表（按天汇总，时间只精确到小时）')
        prec = 'hour'
    else:
        raise UlrError('Apple 数据包里没找到 "Apple Music Play Activity.csv" 或 "Apple Music - Play History Daily Tracks.csv"')
    return from_plays(plays, year=year, tz=tz, platform='apple', platform_name='Apple Music', notes=notes,
                      latest_precision=prec)


# ── 通用表格 ────────────────────────────────────────────────
CSV_GUESS = dict(
    time=['time', 'timestamp', 'played_at', 'date', 'datetime', 'uts', 'utc_time', 'ts', 'endtime', 'end_time',
          '播放时间', '时间', '日期'],
    title=['title', 'track', 'track_name', 'trackname', 'song', 'song_name', 'name', '歌名', '歌曲', '歌曲名', '曲名'],
    artist=['artist', 'artist_name', 'artistname', 'singer', '歌手', '艺人', '演唱者'],
    album=['album', 'album_name', '专辑'],
    ms=['ms_played', 'msplayed', 'duration_ms', 'ms', 'duration', 'seconds', 'sec', '时长', '播放时长'],
    count=['count', 'plays', 'play_count', '次数', '播放次数'],
)
MONTHS_EN = {m: i for i, m in enumerate(['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'], 1)}


def _parse_time(s, tz, utc):
    s = (s or '').strip()
    if not s:
        return None
    if re.fullmatch(r'\d{9,13}', s):
        v = int(s)
        return from_ms(v if v > 10 ** 11 else v * 1000, tz).replace(tzinfo=None)
    try:
        t = dt.datetime.fromisoformat(s.replace('Z', '+00:00').replace('/', '-'))
        if t.tzinfo:
            return t.astimezone(tz).replace(tzinfo=None)
        return (t.replace(tzinfo=dt.timezone.utc).astimezone(tz).replace(tzinfo=None)) if utc else t
    except ValueError:
        pass
    m = re.fullmatch(r'(\d{1,2})\s+([A-Za-z]{3})\w*\s+(\d{4}),?\s+(\d{1,2}):(\d{2})', s)   # Last.fm：31 Dec 2025, 23:59
    if m:
        t = dt.datetime(int(m.group(3)), MONTHS_EN[m.group(2).lower()], int(m.group(1)), int(m.group(4)), int(m.group(5)))
        return (t.replace(tzinfo=dt.timezone.utc).astimezone(tz).replace(tzinfo=None)) if utc else t
    m = re.fullmatch(r'(\d{4})年(\d{1,2})月(\d{1,2})日\s*(\d{1,2}):(\d{2})(?::(\d{2}))?', s)
    if m:
        return dt.datetime(*map(int, m.groups(default='0')))
    return None


def _parse_ms(s, col):
    s = (s or '').strip()
    if not s:
        return None
    if ':' in s:
        parts = [int(x) for x in s.split(':')]
        sec = sum(v * 60 ** i for i, v in enumerate(reversed(parts)))
        return sec * 1000
    v = float(s)
    if 'ms' in col.lower():
        return int(v)
    return int(v * 1000) if v < 5000 else int(v)


def generic_csv(src, year, tz, mapping=None, utc=False):
    plays, est = [], False
    for n, b in _iter_files(src):
        if not n.lower().endswith(('.csv', '.tsv')):
            continue
        text = _text(b)
        dialect = csv.excel_tab if n.lower().endswith('.tsv') else csv.excel
        rows = list(csv.DictReader(io.StringIO(text), dialect=dialect))
        if not rows:
            continue
        H = list(rows[0].keys())
        cols = {}
        for k, cands in CSV_GUESS.items():
            cols[k] = (mapping or {}).get(k) or _pick(H, *cands)
        if not (cols['time'] and cols['title']):
            raise UlrError(f'{n}：认不出时间列或歌名列。实际列名：{H}。'
                           f'用 --map time=列名,title=列名,artist=列名[,ms=列名][,count=列名] 指定')
        for r in rows:
            t = _parse_time(r.get(cols['time']), tz, utc)
            if t is None:
                continue
            title = (r.get(cols['title']) or '').strip()
            artist = (r.get(cols['artist']) or '').strip() if cols['artist'] else ''
            if cols['artist'] == cols['title'] or (not artist and ' - ' in title):   # 「歌手 - 歌名」在同一列
                title, artist = _split_desc(title)
            if not title:
                continue
            ms = _parse_ms(r.get(cols['ms']), cols['ms']) if cols['ms'] else None
            if ms is None:
                ms, est = 210_000, True
            cnt = int(float(r.get(cols['count']) or 1)) if cols['count'] else 1
            for _ in range(max(1, cnt)):
                plays.append(dict(start=t, ms=ms, t=track_key(title, artist), title=title, artist=artist,
                                  album=(r.get(cols['album']) or '') if cols['album'] else ''))
    if not plays:
        raise UlrError('表格里没有能用的行（时间或歌名为空）')
    notes = ['通用表格导入']
    if est:
        notes.append('表格没有播放时长，按每首 3.5 分钟估算分钟数（片子里分钟数会写「约」）')
    return from_plays(plays, year=year, tz=tz, platform='csv', platform_name='听歌记录', notes=notes,
                      minutes_estimated=est)


# ── 手填 ────────────────────────────────────────────────────
def manual(src, year, tz, as_of=None):
    o = None
    for n, b in _iter_files(src):
        if n.lower().endswith('.json'):
            o = json.loads(_text(b))
            break
    if not o or o.get('kind') != 'ulr.manual':
        raise UlrError('手填文件要照 manual.template.json 的格式（kind: ulr.manual）')
    year = int(o.get('year') or year)
    tracks, mts = {}, {}
    ysc = []
    for s in o.get('top_songs') or []:
        k = track_key(s['title'], s.get('artist'))
        tracks[k] = dict(title=s['title'], artist=s.get('artist') or '', artists=[s.get('artist') or ''], album='')
        ysc.append(dict(t=k, n=int(s['count']), exact=True))
    for m, lst in (o.get('monthly_top_songs') or {}).items():
        mts[m] = []
        for s in lst:
            k = track_key(s['title'], s.get('artist'))
            tracks.setdefault(k, dict(title=s['title'], artist=s.get('artist') or '', artists=[s.get('artist') or ''], album=''))
            mts[m].append(dict(t=k, n=int(s['count'])))
    mta = {m: [dict(a=x['artist'], n=int(x['count']), minutes=x.get('minutes')) for x in lst]
           for m, lst in (o.get('monthly_top_artists') or {}).items()}
    if o.get('top_artists'):
        mta.setdefault('year', [dict(a=x['artist'], n=int(x['count']), minutes=x.get('minutes')) for x in o['top_artists']])
    end = o.get('data_end') or min(as_of or dt.datetime.now(tz).date(), dt.date(year, 12, 31)).isoformat()   # 没写就是抄数字的这天
    latest = {}
    if o.get('latest_night'):
        latest['year'] = f"{end}T{o['latest_night']}:00"[:19]
    return dict(
        schema=SCHEMA_LISTENING,
        source=dict(platform='manual', platform_name=o.get('platform_name') or '听歌记录',
                    notes=['手填数据：只有 App 年度报告里能看到的数字'] + (o.get('notes') or []),
                    minutes_estimated=False, latest_precision='minute', manual_totals=dict(
                        minutes=o.get('total_minutes'), days=o.get('days_listened'))),
        year=year, tz=tz_str(tz),
        range=dict(start=f'{year}-01-01', end=end, complete_months=sorted(o.get('monthly_minutes') or {})),
        user=dict(nickname=o.get('nickname') or '', names=[], account_created=o.get('account_created'),
                  songs_alltime=o.get('songs_alltime')),
        tracks=tracks, daily_minutes={}, monthly_minutes=o.get('monthly_minutes') or {},
        period_minutes={}, hour_minutes=None, monthly_top_songs=mts, monthly_song_total={},
        monthly_top_artists=mta, year_song_counts=ysc, song_records={}, likes=[], alltime_top_songs=None,
        year_minutes={str(year): o.get('total_minutes')} if o.get('total_minutes') else {},
        monthly_latest=latest, recent_top=None, platform={},
    )


def run(src, platform, year, tz, mapping=None, utc=False, as_of=None):
    if platform == 'auto':
        platform = detect(src)
    fn = dict(netease=netease, spotify=spotify, apple=apple, csv=None, manual=manual).get(platform, 'x')
    if fn == 'x':
        raise UlrError(f'不认识的平台 {platform}')
    try:
        if platform == 'csv':
            L = generic_csv(src, year, tz, mapping, utc)
        elif platform == 'manual':
            L = manual(src, year, tz, as_of)
        else:
            L = fn(src, year, tz)
    except ValueError as e:
        raise UlrError(str(e))
    settle_end(L, as_of)
    return L


def settle_end(L, as_of=None):
    """片子算到哪天：以用户用的这天为准（网易云是抓数据那一刻，其他平台是跑 ingest 的这天，--asof 可以改）。

    今年没过完，片子就说「到 X 月 X 号」，这个日子就是数据最后一天（range.end）。
    数据比用的这天早 3 天以上（Spotify、Apple 导出要等几天），照样按数据最后一天说，并提醒用户：
    没数据的日子不知道听没听，不按 0 分钟补。"""
    tz = parse_tz(L['tz'])
    fa = (L.get('source') or {}).get('fetched_at')
    if as_of is None:
        as_of = dt.datetime.fromisoformat(fa.replace('Z', '+00:00')).astimezone(tz).date() if fa else dt.datetime.now(tz).date()
    target = min(as_of, dt.date(L['year'], 12, 31))
    rng = L['range']
    last = dt.date.fromisoformat(rng['end'])
    rng['as_of'] = as_of.isoformat()
    gap = (target - last).days
    if gap > 3:
        dl, dt_ = md(last.isoformat()), md(target.isoformat())
        when = f'抓数据那天（{dt_}）' if fa else (f'今天（{dt_}）' if as_of == dt.date.today() else dt_)
        L['source'].setdefault('notes', []).append(
            f'数据只到 {dl}，比{when}早 {gap} 天：片子会说「到 {dl}」。导出要等几天的平台常见这样；想算得更晚，就重新导出一次')
    return L
