"""今年的数据按月切开，给 Agent 贴标签、写自己的句子用。

analyze 时调用 add()：每个月、全年的明细都记成事实（id 形如 m03_minutes、y_peak_hour），和其他事实一样能在句子里写成 {id}，
check 照样核对。write() 把它们写成 <工作目录>/year/ 下的 Markdown：一个月一个文件，每个数旁边标好引用写法，一次读一个月就行。
只看今年；往年的数据不进这里。
"""
import datetime as dt
from collections import Counter
from .common import num, cn_cnt, md, m_only, clock_cn, parse_local, speak_name

SLOTS = [('dawn', '凌晨', range(0, 6)), ('early', '早上', range(6, 9)), ('am', '上午', range(9, 12)),
         ('noon', '中午', range(12, 14)), ('pm', '下午', range(14, 18)), ('eve', '晚上', range(18, 24))]
NETEASE_SLOT = {'deep_night': 'dawn', 'early_morning': 'early', 'morning': 'am', 'noon': 'noon', 'afternoon': 'pm', 'night': 'eve'}
WDAY = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']


def _pct(part, whole):
    return f'{round(part * 100 / whole)}%' if whole else '0%'


def add(L, F, year, title, artist, first_ok):
    """把月度和全年明细加进 Facts，返回给 write() 用的目录：[(标题, [(id, 说明)])]。"""
    toc = []
    Y = str(year)
    daily = {d: v for d, v in (L.get('daily_minutes') or {}).items() if d.startswith(Y)}
    MM = {m: v for m, v in (L.get('monthly_minutes') or {}).items() if m.startswith(Y)}
    complete = set((L.get('range') or {}).get('complete_months') or [])
    PM = L.get('period_minutes') or {}
    MTS = L.get('monthly_top_songs') or {}
    MTA = L.get('monthly_top_artists') or {}
    MST = L.get('monthly_song_total') or {}
    LT = L.get('monthly_latest') or {}
    recs = L.get('song_records') or {}

    new_by_month = {}
    for t, r in recs.items():
        f = r.get('first')
        if f and f.startswith(Y) and first_ok(f):
            new_by_month.setdefault(f[:7], []).append((r.get('year_n') or 0, t))

    for m in sorted(set(MM) | {k for k in MTS if k.startswith(Y)}):
        p = 'm' + m[5:7]
        rows = []

        def put(k, v, say=None, src='', note=''):
            if v is None:
                return
            F.add(p + '_' + k, v, say, f'{m} · {src}')
            rows.append((p + '_' + k, note or src))

        put('month', m, m_only(m), '月份', '这个月')
        put('complete', m in complete, '整月' if m in complete else '不是整月', '这个月是否整月都在数据里', '是否整月（不是整月的别拿来和别的月比）')
        if m in MM:
            put('minutes', MM[m], None, '这个月听了多少分钟', '分钟')
        dd = {d: v for d, v in daily.items() if d[:7] == m}
        if dd:
            put('days', sum(1 for v in dd.values() if v >= 1), None, '这个月有几天听了（≥1 分钟）', '听了几天')
            put('days_of', len(dd), None, '这个月数据里有几天', '这个月数据覆盖几天')
            pk = max(sorted(dd), key=lambda d: dd[d])
            put('peak_day', pk, md(pk), '这个月听得最多的一天', '听得最多的一天')
            put('peak_day_min', dd[pk], None, '那一天听了多少分钟', '那天的分钟数')
        night = (PM.get(m) or {}).get('deep_night')
        if night is not None:
            put('night', night, None, '凌晨 0–5 点听的分钟', '凌晨分钟')
        if LT.get(m):
            lt = parse_local(LT[m])
            put('latest', LT[m], clock_cn(lt), '这个月最晚的一首（0–6 点里最晚）', '最晚听到几点')
        if MST.get(m):
            put('songs', MST[m], None, '这个月听过几首不同的歌（满 30 秒算）', '听过几首不同的歌')
        for i, x in enumerate((MTS.get(m) or [])[:5], 1):
            put(f's{i}_title', title(x['t']), None, f'月榜第 {i} 名', f'月榜第 {i}：歌名')
            put(f's{i}_artist', artist(x['t']), None, f'月榜第 {i} 名的歌手', f'月榜第 {i}：歌手')
            put(f's{i}_n', x['n'], None, f'月榜第 {i} 名这个月放了几次', f'月榜第 {i}：次数')
        for i, x in enumerate((MTA.get(m) or [])[:3], 1):
            put(f'a{i}', speak_name(x['a']), None, f'月度歌手第 {i} 名', f'歌手第 {i}')
            put(f'a{i}_n', x.get('n'), None, f'歌手第 {i} 名这个月被放了几次', f'歌手第 {i}：次数')
            if x.get('minutes'):
                put(f'a{i}_min', x['minutes'], None, f'歌手第 {i} 名这个月的分钟数', f'歌手第 {i}：分钟')
        nb = sorted(new_by_month.get(m, []), reverse=True)
        if nb:
            put('new', len(nb), None, '年度前 200 首里，这个月第一次听的有几首', '第一次听的歌（年度前 200 首里）')
            for i, (n, t) in enumerate(nb[:3], 1):
                put(f'new{i}_title', title(t), None, '这个月第一次听、全年放得最多的几首', f'第一次听的第 {i} 首：歌名')
                put(f'new{i}_n', n, None, '它全年放了几次', f'第一次听的第 {i} 首：全年次数')
        toc.append((m, rows))

    # ── 全年 ──────────────────────────────────────────────
    rows = []

    def yput(k, v, say=None, src=''):
        if v is None:
            return
        F.add('y_' + k, v, say, src)
        rows.append(('y_' + k, src))

    cm = {m: v for m, v in MM.items() if m in complete}
    if len(cm) >= 3:
        lo = min(sorted(cm), key=lambda m: cm[m])
        yput('low_month', lo, m_only(lo), '分钟最少的完整月')
        yput('low_month_minutes', cm[lo], None, '那个月的分钟数')
    slots = Counter()
    hm = L.get('hour_minutes')
    if hm:
        for k, _, hs in SLOTS:
            slots[k] = sum(hm.get(str(h), 0) for h in hs)
        ph = max(range(24), key=lambda h: hm.get(str(h), 0))
        yput('peak_hour', ph, clock_cn(dt.datetime(year, 1, 1, ph)), '一天里听得最多的钟点（全年按小时加总）')
        yput('peak_hour_min', hm.get(str(ph), 0), None, '这个钟点全年一共多少分钟')
    elif any(PM.get(m) and len(PM[m]) > 1 for m in MM):
        for m in MM:
            for k, v in (PM.get(m) or {}).items():
                if k in NETEASE_SLOT:
                    slots[NETEASE_SLOT[k]] += v or 0
    tot = sum(slots.values())
    if tot:
        for k, name, _ in SLOTS:
            if k in slots:
                yput(f'slot_{k}', slots[k], None, f'全年{name}听的分钟' + ('（平台的时段）' if not hm else ''))
                yput(f'slot_{k}_pct', slots[k] / tot, _pct(slots[k], tot), f'{name}占全年的比例')
        top = max(slots, key=slots.get)
        yput('slot_top', top, dict((k, n) for k, n, _ in SLOTS)[top], '听得最多的时段')
    if len(daily) >= 60:
        wd = [v for d, v in daily.items() if dt.date.fromisoformat(d).weekday() < 5]
        we = [v for d, v in daily.items() if dt.date.fromisoformat(d).weekday() >= 5]
        if wd and we:
            yput('wkday_avg', round(sum(wd) / len(wd)), None, '工作日（周一到周五）平均每天多少分钟')
            yput('wkend_avg', round(sum(we) / len(we)), None, '周末平均每天多少分钟')
        by = {i: [v for d, v in daily.items() if dt.date.fromisoformat(d).weekday() == i] for i in range(7)}
        best = max(range(7), key=lambda i: sum(by[i]) / max(1, len(by[i])))
        yput('best_wday', best, WDAY[best], '平均听得最多的是星期几')
        yput('best_wday_avg', round(sum(by[best]) / max(1, len(by[best]))), None, '那天平均每天多少分钟')
        gap, cur, s0 = None, 0, None
        for d in sorted(daily):
            if daily[d] < 1:
                s0 = d if cur == 0 else s0
                cur += 1
                if gap is None or cur > gap[0]:
                    gap = (cur, s0, d)
            else:
                cur = 0
        if gap and gap[0] >= 3:
            yput('gap_days', gap[0], None, '最长连续几天没听（每天不到 1 分钟）')
            yput('gap_start', gap[1], md(gap[1]), '那段空白的第一天')
            yput('gap_end', gap[2], md(gap[2]), '那段空白的最后一天')
    no1 = Counter(v[0]['a'] for m, v in MTA.items() if m in complete and v)
    for i, (a, n) in enumerate(no1.most_common(3), 1):
        yput(f'no1_{i}', speak_name(a), None, f'当月度第一最多的歌手，第 {i} 位')
        yput(f'no1_{i}_months', n, cn_cnt(n) + '个月', f'他/她当了几个月的月度第一')
    if new_by_month:
        yput('new', sum(len(v) for v in new_by_month.values()), None, '年度前 200 首里，今年才第一次听的有几首')
    toc.insert(0, ('全年', rows))
    return toc


def write(work, F, toc):
    """写 <work>/year/：00-全年.md（全部现成事实 + 全年明细 + 默认标签），以及每月一个文件。"""
    d = work / 'year'
    d.mkdir(exist_ok=True)
    for old in d.glob('*.md'):
        old.unlink()
    facts = F['facts']
    head = ('写句子、贴标签时，数字和歌名一律写成左边的 `{id}`，story 会换成右边的写法，check 会核对出处。'
            '不要把数字直接打进去，也不要自己算新的数（加减、比例都不行）。\n')
    month_ids = {i for _, rows in toc for i, _ in rows}
    out = ['# 今年 · 全年', '', head]
    labels = F.get('labels') or []
    if labels:
        out += ['## 规则给的默认标签', '', '不在 picks.json 的 labels 里写，就用这几张。', '']
        out += [f"- {l['chapter']}：{l['name']}" for l in labels]
        out.append('')
    for name, rows in toc:
        if name == '全年':
            out += ['## 全年明细', '', '| 引用 | 写法 | 说明 |', '| --- | --- | --- |']
            out += [f"| `{{{i}}}` | {facts[i]['say']} | {s} |" for i, s in rows]
            out.append('')
    top = F['lists'].get('top_songs') or []
    if top:
        out += ['## 年度前十', '', '| 名次 | 歌名 | 次数 |', '| --- | --- | --- |']
        out += [f"| {k + 1} | `{{@top_songs.{k}.title}}` {x['title']} · {speak_name(x['artist'])} | `{{@top_songs.{k}.n}}` {num(x['n'])} |"
                for k, x in enumerate(top)]
        out.append('')
    out += ['## 其他现成事实', '', '片子模板已经在用的事实，也可以引用。', '', '| 引用 | 写法 | 怎么算的 |', '| --- | --- | --- |']
    out += [f"| `{{{k}}}` | {v['say']} | {v['src']} |" for k, v in facts.items()
            if k not in month_ids and v['say'] not in ('', None)]
    (d / '00-全年.md').write_text('\n'.join(out) + '\n', encoding='utf-8')
    for name, rows in toc:
        if name == '全年':
            continue
        body = [f'# {facts["m" + name[5:7] + "_month"]["say"]}', '', head, '| 引用 | 写法 | 说明 |', '| --- | --- | --- |']
        body += [f"| `{{{i}}}` | {facts[i]['say']} | {s} |" for i, s in rows if facts[i]['say'] not in ('', None)]
        (d / f'{name}.md').write_text('\n'.join(body) + '\n', encoding='utf-8')
    return d
