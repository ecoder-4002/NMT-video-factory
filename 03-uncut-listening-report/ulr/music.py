"""配乐和音效的排布表：哪一段放哪条配乐、在哪一刻停、哪里放音效。build 调用，写进 film/timing.js 的 TIMING.music。

播放器只照这张表放声音，画面也从这张表读落点（hits），所以声音和画面用的是同一套时刻。
配乐文件在 assets/music/（manifest.json 记每条的长度、循环与否、落点偏移 hit、电平 gain_db）。

规则（按章节 ch、场景 scene、阶段 focus.stage 选配乐；没写到的场景沿用上一句的配乐）：
  A  app → app（甜得发假的 App 琶音，在 A02 前一刀切断）；其余 → ledger；title → 「未删减版」落定的一下
  B  drop / drop_run / last → cold（曲线断掉：pulse 在 B08 开口那一刻停住 + 「啪」）；halves → halves（下半年那句闷掉）；其余 → pulse
  C  champions / song / recent → swing；rank → suspense；round 的 count 起 → count（计数在 C14 停住 + 「咔」）
  D  account → stars；其余 → bminor（红心那句：每颗心一下「啵」）
  E  → night
  F  postcard → postcard；receipt → warm；callback → end（停在挂留上，不解决）
  标签块（scene=label）→ 本章调上的垫底；揭晓那句的落定处一粒玻璃长音
"""
import json
from pathlib import Path

ASSETS = Path(__file__).resolve().parent.parent / 'assets' / 'music'
LAND = 0.55        # 大数字、标签名落定：句子开口后 0.55 秒（画面也用这个时刻）
LEAD = 0.35        # 新一段配乐比口播早进来这么多
# 电平：配乐文件都是 −20 LUFS；level_db 是配乐总线，说话时再压 speech_db，句间停顿超过 gap_min 秒抬到 gap_db。
# 人声在播放器里对齐到约 −15 LUFS；各条配乐的 gain_db（manifest）已按实测校过，说话时配乐比人声低约 9.5 dB（标签垫底 10 dB）。
DUCK = dict(level_db=-1.5, speech_db=-3.5, gap_db=0.0, gap_min=0.7, song_db=0.0)
LABEL_BED = {'A': 'label_gb', 'B': 'label_gb', 'C': 'label_cb', 'D': 'label_bm', 'E': 'label_em', 'F': 'label_gb'}
LABEL_HIT = {'label_gb': 'lhit_gb', 'label_cb': 'lhit_cb', 'label_bm': 'lhit_bm', 'label_em': 'lhit_em'}


def manifest():
    p = ASSETS / 'manifest.json'
    return json.loads(p.read_text(encoding='utf-8'))['tracks'] if p.exists() else {}


def bed_for(b, prev):
    ch, sc, st = b['ch'], b['scene'], (b.get('focus') or {}).get('stage')
    if sc == 'label':
        return LABEL_BED.get(ch, 'label_gb')
    if ch == 'A':
        if st == 'app':
            return 'app'
        if sc == 'title':
            return None
        return 'ledger'
    if ch == 'B':
        if st in ('drop', 'drop_run', 'last'):
            return 'cold'
        if st == 'halves':
            return 'halves'
        return 'pulse'
    if ch == 'C':
        if sc in ('champions', 'song', 'recent'):
            return 'swing'
        if sc == 'rank' or (sc == 'round' and st == 'rank'):
            return 'suspense'
        if sc == 'round':
            return 'count'
        return prev or 'swing'
    if ch == 'D':
        return 'stars' if sc == 'account' else 'bminor'
    if ch == 'E':
        return 'night'
    if ch == 'F':
        if st == 'postcard':
            return 'postcard'
        if st in ('callback', 'callback_end'):
            return 'end'
        if st == 'receipt':
            return 'warm'
        return prev or 'warm'
    return prev


def plan(S, beats, total, songs=()):
    """beats：build 算好的 [{id,start,end}]；songs：插进来的原曲片段 [{after,start,end}]（这段时间配乐让开）。"""
    M = manifest()
    B = {b['id']: b for b in S['beats']}
    seq = [dict(B[x['id']], start=x['start'], end=x['end']) for x in beats]
    # 1) 每句配哪条，连续相同的并成一段
    regions, prev = [], None
    for i, b in enumerate(seq):
        bed = bed_for(b, prev)
        if bed is None:
            prev = None
            continue
        if regions and regions[-1]['bed'] == bed and regions[-1]['last'] == i - 1:
            regions[-1]['last'] = i
        else:
            regions.append(dict(bed=bed, first=i, last=i))
        prev = bed
    hits, cues = [], []

    def hit(kind, t, **kw):
        hits.append(dict(kind=kind, t=round(t, 3), **kw))

    def once(name, t_hit, gain_db=0.0, duck=False):
        m = M.get(name, {})
        cues.append(dict(file=f'music/{name}.ogg', name=name, loop=False, at=round(t_hit - m.get('hit', 0.0), 3),
                         gain_db=round(m.get('gain_db', 0.0) + gain_db, 2), fade_in=0.0, fade_out=0.0, end=None, duck=duck))

    # 2) 每段起止和交接方式
    for k, r in enumerate(regions):
        a, z = seq[r['first']], seq[r['last']]
        nxt = regions[k + 1] if k + 1 < len(regions) else None
        start, fade_in = a['start'] - LEAD, 1.2
        end, fade_out = (seq[nxt['first']]['start'] - LEAD + 0.6) if nxt else total, 1.2
        if r['bed'] == 'end':
            once('end', a['start'] - 0.3 + M.get('end', {}).get('hit', 0.0), duck=True)
            continue
        if r['bed'] == 'app':                                      # 甜琶音一刀切断，底账从静里进来
            start, fade_in = max(0.0, a['start'] - 0.6), 0.3
            end, fade_out = z['end'] + 0.12, 0.04
        if k and regions[k - 1]['bed'] == 'app':
            start, fade_in = a['start'], 2.4
        if r['bed'] == 'pulse' and nxt and nxt['bed'] == 'cold':    # 曲线断掉：pulse 在「但从…」开口那一刻停
            t_cut = seq[nxt['first']]['start'] - 0.05
            end, fade_out = t_cut, 0.03
            once('sfx_snap', t_cut)
            hit('snap', t_cut)
        if r['bed'] == 'cold' and k and regions[k - 1]['bed'] == 'pulse':
            start, fade_in = a['end'], 1.6                           # 断掉那句是空的，句尾冷的长音才进来
        if r['bed'] == 'suspense' and nxt and nxt['bed'] == 'count':
            cnt = next((b for b in seq[nxt['first']:nxt['last'] + 1] if (b.get('focus') or {}).get('stage') == 'count'), None)
            if cnt:
                t_stop = cnt['start'] + LAND
                end, fade_out = t_stop, 0.03
                n = int((cnt.get('focus') or {}).get('n') or 0)
                _ticks(hit, cues, M, seq[r['last']]['start'] if seq[r['last']]['start'] < t_stop - 1.0 else t_stop - 2.0, t_stop, n)
                once('sfx_stop', t_stop)
                hit('stop', t_stop, value=n)
        if r['bed'] == 'count' and k and regions[k - 1]['bed'] == 'suspense' and hits and hits[-1]['kind'] == 'stop':
            start, fade_in = hits[-1]['t'] + 0.02, 0.05
        if r['bed'].startswith('label_'):
            start, fade_in = a['start'] - 0.5, 0.7
            if nxt:
                end, fade_out = seq[nxt['first']]['start'] - 0.1, 0.8
            rev = next((b for b in seq[r['first']:r['last'] + 1] if (b.get('focus') or {}).get('reveal')), None)
            if rev:
                once(LABEL_HIT[r['bed']], rev['start'] + LAND)
                hit('label', rev['start'] + LAND, id=rev['id'])
        if nxt and nxt['bed'].startswith('label_'):
            end, fade_out = seq[nxt['first']]['start'] - 0.2, 0.8
        if k and regions[k - 1]['bed'].startswith('label_'):
            start, fade_in = a['start'] - 0.6, 1.0
        m = M.get(r['bed'], {})
        cues.append(dict(file=f"music/{r['bed']}.ogg", name=r['bed'], loop=True, at=round(start, 3), end=round(end, 3),
                         fade_in=fade_in, fade_out=fade_out, gain_db=m.get('gain_db', 0.0), duck=True, seconds=m.get('seconds'),
                         muffle=_muffle(seq, r), beats=[seq[i]['id'] for i in range(r['first'], r['last'] + 1)]))
    # 3) 标题、落定、红心、换章
    for i, b in enumerate(seq):
        f = b.get('focus') or {}
        if b['scene'] == 'title' and b['ch'] == 'A':
            t = b['end'] + 0.05
            once('title', t)
            hit('title', t)
            for c in cues:                                          # 标题那一下之前，底账让开
                if c['name'] == 'ledger' and c['end'] > t - 1.3:
                    c['end'], c['fade_out'] = round(t - 1.1, 3), 1.0
        elif f.get('stage') in ('minutes', 'plays') and b['scene'] != 'label':
            once('sfx_land', b['start'] + LAND, -4.0)
            hit('land', b['start'] + LAND, id=b['id'])
        elif b['ch'] == 'C' and b['scene'] == 'round' and f.get('stage') == 'title':
            once('sfx_land', b['start'] + LAND, -6.0)
            hit('land', b['start'] + LAND, id=b['id'])
        elif f.get('stage') == 'hearts':
            n = max(1, min(12, int(f.get('n') or 1)))
            a, z = b['start'] + 0.4, max(b['start'] + 0.8, b['end'] - 0.3)
            for j in range(n):
                t = a + (z - a) * (j / (n - 1) if n > 1 else 0)
                once('sfx_pop', t, -2.0 if j else 0.0)
                hit('heart', t, idx=j)
        if i and b['ch'] != seq[i - 1]['ch'] and b['ch'] != 'B':  # 换章：镜头大挪一下（B 章前是标题那一下）
            once('sfx_whoosh', b['start'] - 0.1, -3.0)
            hit('chapter', b['start'] - 0.1, ch=b['ch'])
    for s in songs:                                                # 原曲片段：配乐让开，歌放完再接回来（B 进 D 出由播放器做）
        for c in list(cues):
            if c['loop'] and c['at'] < s['start'] < c['end']:
                back = dict(c, at=round(s['end'] + 0.15, 3), fade_in=0.8, muffle=None)   # 切点后 0.15 → 0.95 秒淡回来
                c['end'], c['fade_out'] = round(s['start'] + 0.2, 3), 0.9
                if back['end'] - back['at'] > 2.0:
                    cues.append(back)
        hit('song', s['start'], file=s['file'], dur=s['dur'])
    cues.sort(key=lambda c: c['at'])
    hits.sort(key=lambda h: h['t'])
    return dict(cues=cues, hits=hits, duck=DUCK)


def _ticks(hit, cues, M, t0, t1, n):
    """计数：最后 24 下越走越慢，一下一格，停在 n。"""
    if n <= 0:
        return
    k = min(24, n)
    for j in range(k):
        u = (j + 1) / k
        t = t0 + (t1 - t0 - 0.12) * (1 - (1 - u) ** 1.8)
        v = n - k + j
        cues.append(dict(file='music/sfx_tick.ogg', name='sfx_tick', loop=False, at=round(t, 3), gain_db=-6.0 - 4.0 * (1 - u),
                         fade_in=0.0, fade_out=0.0, end=None, duck=False))
        hit('tick', t, value=v)


def _muffle(seq, r):
    """下半年那句：配乐像摘了耳机一样闷掉（低通 4 kHz → 500 Hz）。"""
    for i in range(r['first'], r['last'] + 1):
        b = seq[i]
        if (b.get('focus') or {}).get('stage') == 'halves' and i > r['first']:
            return dict(t0=round(b['start'], 3), t1=round(b['end'], 3), f0=4000, f1=500)
    return None


def files(plan_):
    return sorted({c['file'] for c in plan_['cues']})
