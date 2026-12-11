"""listening.json → facts.json：算出片子里可能用到的每一个数，并标明出处。

每条事实：{"v": 原始值, "say": 口播里的写法, "src": 怎么算的}
章节是否可用写在 modules 里；标签和彩蛋给出候选和打分，story.py 按固定规则挑。
"""
import datetime as dt, math, re
from collections import Counter, defaultdict
from . import digest
from .common import (SCHEMA_FACTS, num, one_dec, cn_int, cn_cnt, cn_wan, fraction_word, pct_word, md, m_only, cn_month,
                     clock_cn, clean_title, parse_local, days_in_year, speak_name)

HOLIDAYS = {'02-14': '情人节', '05-20': '520', '12-24': '平安夜', '12-25': '圣诞节', '01-01': '元旦',
            '12-31': '跨年夜'}
SPRING_EVE = {2024: '02-09', 2025: '01-28', 2026: '02-16', 2027: '02-05', 2028: '01-25'}   # 除夕
DROP_RATIO = 0.65         # 某月低于上半年月均的 65% 算「断了」
FLING_SHARE = 0.70        # 上过月榜的歌里 ≥70% 只红一个月 → 月抛
ONE_ARTIST_MONTHS = 0.5   # 一半以上的整月第一名是同一个歌手 → 离不开
LATE_HM = (4, 30)         # 「四点半俱乐部」


class Facts:
    def __init__(self):
        self.f = {}

    def add(self, k, v, say=None, src=''):
        if say is None:
            say = '' if isinstance(v, bool) else (num(v) if isinstance(v, (int, float)) else str(v))
        self.f[k] = dict(v=v, say=say, src=src)
        return self.f[k]


def run(L):
    year = L['year']
    T = L['tracks']
    F = Facts()
    mods = {}
    lists = {}

    def title(t):
        return clean_title(T.get(t, {}).get('title', ''))

    def artist(t):
        return speak_name(T.get(t, {}).get('artist', ''))

    def artists(t):
        return T.get(t, {}).get('artists') or [artist(t)]

    F.add('year', year, str(year), 'listening.year')
    F.add('platform_name', L['source']['platform_name'], src='source')
    F.add('platform_short', L['source']['platform'], {'netease': '网易云', 'spotify': 'Spotify', 'apple': 'Apple Music'}.get(
        L['source']['platform'], '音乐软件'), '平台简称')
    est = L['source'].get('minutes_estimated')

    # ── A 底账 ──────────────────────────────────────────────
    daily = L.get('daily_minutes') or {}
    end = L['range']['end']
    F.add('data_end', end, md(end), 'range.end（数据最后一天）')
    full_year = end.endswith('-12-31')
    F.add('full_year', full_year, src='数据是否覆盖到 12-31')
    elapsed = (dt.date.fromisoformat(end) - dt.date(year, 1, 1)).days + 1
    F.add('days_elapsed', elapsed, src='1-1 到数据最后一天的天数')
    if daily:
        total = sum(daily.values())
        listened = sum(1 for v in daily.values() if v >= 1)
        F.add('minutes_total', total, num(total), 'daily_minutes 合计' + ('（时长是估算的）' if est else ''))
        F.add('minutes_total_cn', total, _cn_thousands(total), 'minutes_total 的口语约数')
        F.add('days_listened', listened, src='逐日 ≥1 分钟的天数')
        best = cur = None
        run_s = None
        for d in sorted(daily):
            if daily[d] >= 1:
                if cur is None:
                    run_s, cur = d, 0
                cur += 1
                if best is None or cur > best[2]:
                    best = (run_s, d, cur)
            else:
                cur = None
        if best and best[2] >= 14:
            F.add('streak_days', best[2], src='最长连续 ≥1 分钟的天数')
            F.add('streak_start', best[0], md(best[0]), '最长连续的第一天')
            F.add('streak_end', best[1], md(best[1]), '最长连续的最后一天')
        mods['ledger'] = dict(ok=True)
    elif (L['source'].get('manual_totals') or {}).get('minutes'):
        mt = L['source']['manual_totals']
        F.add('minutes_total', mt['minutes'], num(mt['minutes']), '手填')
        F.add('minutes_total_cn', mt['minutes'], _cn_thousands(mt['minutes']), '手填约数')
        if mt.get('days'):
            F.add('days_listened', mt['days'], src='手填')
        mods['ledger'] = dict(ok=True)
    else:
        mods['ledger'] = dict(ok=False, why='没有逐日或总分钟数')

    # ── B 曲线 ──────────────────────────────────────────────
    MM = {k: v for k, v in (L.get('monthly_minutes') or {}).items() if k.startswith(str(year))}
    complete = [m for m in L['range'].get('complete_months') or [] if m in MM]
    if len(complete) >= 6:
        h1 = [m for m in complete if int(m[5:7]) <= 6]
        h1_avg = sum(MM[m] for m in h1) / len(h1) if h1 else None
        if h1:
            lo, hi = min(MM[m] for m in h1), max(MM[m] for m in h1)
            F.add('h1_min', lo, src='上半年完整月里最少的一个月')
            F.add('h1_max', hi, src='上半年完整月里最多的一个月')
            F.add('h1_avg', round(h1_avg), _round_cn(h1_avg), '上半年月均（口语取整）')
        peak = max(complete, key=lambda m: MM[m])
        F.add('peak_month', peak, m_only(peak), '分钟最多的完整月')
        F.add('peak_month_cn', peak, cn_month(peak), '同上，中文月份')
        F.add('peak_month_minutes', MM[peak], src=f'monthly_minutes[{peak}]')
        if daily:
            pd = max(sorted(daily), key=lambda d: daily[d])
            F.add('peak_day', pd, md(pd), '分钟最多的一天')
            F.add('peak_day_minutes', daily[pd], src=f'daily_minutes[{pd}]')
            F.add('peak_day_hours', round(daily[pd] / 60, 1), one_dec(daily[pd] / 60), '同上 ÷ 60，保留一位小数')
        # 往年
        ym = L.get('year_minutes') or {}
        prev = [str(year - 2), str(year - 1)]
        if all(ym.get(y) for y in prev):
            a, b = ym[prev[0]], ym[prev[1]]
            F.add('prev2_minutes', a, src=f'year_minutes[{prev[0]}]')
            F.add('prev1_minutes', b, src=f'year_minutes[{prev[1]}]')
            same = cn_wan(a) == cn_wan(b)
            F.add('prev_years_cn', [a, b], cn_wan(min(a, b)) if same else f'{cn_wan(min(a, b))[:-1]}到{cn_wan(max(a, b))[:-1]}',
                  '前两年分钟数的口语约数')
            F.add('prev_years_same_band', same, src='前两年是否同一个「万」档')
        # 断崖
        drop = None
        if h1_avg:
            after = [m for m in complete if m > peak]
            for i, m in enumerate(after):
                rest = after[i:]
                if MM[m] < DROP_RATIO * h1_avg and sum(1 for x in rest if MM[x] < DROP_RATIO * h1_avg) >= max(1, len(rest) - 1):
                    drop = m
                    break
        if drop:
            run_ = [drop]
            for m in complete[complete.index(drop) + 1:]:
                if MM[m] < MM[run_[-1]]:
                    run_.append(m)
                else:
                    break
            last = complete[-1]
            F.add('drop_month', drop, m_only(drop), f'第一个低于上半年月均 {int(DROP_RATIO * 100)}% 且之后一直偏低的月')
            lists['drop_run'] = [dict(month=m, minutes=MM[m], say=num(MM[m])) for m in run_[:3]]
            for i, m in enumerate(run_[:3]):
                F.add(f'drop_run_{i}', MM[m], src=f'monthly_minutes[{m}]')
            F.add('last_month', last, m_only(last), '最后一个完整月')
            F.add('last_month_minutes', MM[last], src=f'monthly_minutes[{last}]')
            r = MM[last] / MM[peak]
            F.add('last_vs_peak', round(r, 3), fraction_word(r) or f'{round(r * 100)}%', '最后一个完整月 ÷ 峰值月')
            mods['curve'] = dict(ok=True, shape='drop')
        else:
            h2 = [m for m in complete if int(m[5:7]) > 6]
            shape = 'rise' if h2 and h1_avg and sum(MM[m] for m in h2) / len(h2) > 1.4 * h1_avg else 'steady'
            mods['curve'] = dict(ok=True, shape=shape)
        lists['monthly_minutes'] = MM
    else:
        mods['curve'] = dict(ok=False, why='完整月份不到 6 个')

    # 网易云「超过了 X% 的村民」
    pc = (L.get('platform') or {}).get('percentile_by_month') or {}
    if len(pc) >= 6:
        ks = sorted(pc)
        F.add('pctl_first', pc[ks[0]], src=f'{ks[0]} 月报「超过了 X% 的村民」')
        F.add('pctl_last', pc[ks[-1]], src=f'{ks[-1]} 月报「超过了 X% 的村民」')
        F.add('top_first', 100 - pc[ks[0]], f'{100 - pc[ks[0]]}%', '前 X% = 100 − 超过的比例')
        F.add('top_last', 100 - pc[ks[-1]], f'{100 - pc[ks[-1]]}%', '同上')
        F.add('pctl_last_cn', pc[ks[-1]], pct_word(pc[ks[-1]] / 100), '最后一个月超过的比例，口语')

    # ── C 口味 ──────────────────────────────────────────────
    SR = L.get('song_records') or {}
    HS = (L.get('range') or {}).get('history_start')

    def first_ok(first):
        """记录开头 30 天内的「第一次听」不可信（可能更早就听过，只是导出没覆盖到）；平台自己给的首听时间不受影响。"""
        return bool(first) and not (HS and (parse_local(first) - parse_local(HS)).days < 30)
    binges = []
    for t, r in SR.items():
        if r.get('max_day') and r.get('max_day_in_year') and r.get('max_day_n'):
            binges.append((r['max_day_n'], r['max_day'], t))
    binges.sort(key=lambda x: (-x[0], x[1]))
    picked = []
    for n, d, t in binges:
        if len(picked) == 2:
            break
        if picked and d[:7] == picked[0]['day'][:7]:
            continue
        r = SR[t]
        first = r.get('first') if first_ok(r.get('first')) else None
        rel = 'earlier'
        if first and first[:10] == d:
            rel = 'same_day'
        elif first and (dt.date.fromisoformat(d) - dt.date.fromisoformat(first[:10])).days == 1:
            rel = 'day_before'
        mon_n = (r.get('by_month') or {}).get(d[:7])
        picked.append(dict(t=t, title=title(t), artist=artist(t), day=d, n=n, first=first, rel=rel,
                           year_n=r.get('year_n'), month_n=mon_n))
    for i, b in enumerate(picked):
        p = f'binge{i}'
        F.add(p + '_title', b['title'], src=f'song_records[{b["t"]}]')
        F.add(p + '_day', b['day'], md(b['day']), '单日播放最多的那天')
        F.add(p + '_n', b['n'], src='那天播放次数')
        if b['first']:
            ft = parse_local(b['first'])
            F.add(p + '_first', b['first'], md(b['first']), '第一次听的日期')
            F.add(p + '_first_clock', b['first'], _clock_rough(ft), '第一次听的钟点（口语，只说到点）')
        F.add(p + '_rel', b['rel'], src='首听日与单日最高日的关系')
        F.add(p + '_month', b['day'][:7], cn_month(b['day'][:7]), '单日最高所在的月')
        if b['year_n'] and b['month_n']:
            after = b['year_n'] - b['month_n']
            F.add(p + '_after_share', round(after / b['year_n'], 3), '', src='当月之后的次数 ÷ 全年次数')
    lists['binges'] = picked
    mods['binge'] = dict(ok=bool(picked), why=None if picked else '没有单曲单日播放记录')
    if picked:
        F.add('binge_is_year_max', True, src='binge0 是全年单日最高（所有有记录的歌里）')

    MTS = {k: v for k, v in (L.get('monthly_top_songs') or {}).items() if k in complete and v}
    if len(MTS) >= 6:
        pres = defaultdict(set)
        for m, lst in MTS.items():
            for x in lst:
                pres[x['t']].add(m)
        distinct = len(pres)
        once = sum(1 for v in pres.values() if len(v) == 1)
        F.add('top20_distinct', distinct, src='各完整月月榜（前 20）去重后的歌数')
        F.add('top20_once', once, src='其中只上过一个月的')
        F.add('top20_once_share', round(once / distinct, 3), pct_word(once / distinct), '只红一个月的占比')
        champs = []
        for m in sorted(MTS):
            x = MTS[m][0]
            champs.append(dict(month=m, t=x['t'], title=title(x['t']), artist=artist(x['t']), n=x['n'],
                               months_in_top=len(pres[x['t']])))
        lists['champions'] = champs
        F.add('champ_one_month', sum(1 for c in champs if c['months_in_top'] == 1), src='月冠军里只上过一个月榜的')
        F.add('months_complete', len(complete), cn_cnt(len(complete)) + '个月', '完整月份数')
        mods['fling'] = dict(ok=True)
        stay = max(pres.items(), key=lambda kv: len(kv[1]))
        F.add('longest_stay_title', title(stay[0]), src='在月榜待得最久的歌')
        F.add('longest_stay_months', len(stay[1]), cn_cnt(len(stay[1])) + '个月', '它上榜的月数')
    else:
        mods['fling'] = dict(ok=False, why='月榜不到 6 个月')

    rt = L.get('recent_top')
    if rt and rt.get('items'):
        it = rt['items']
        two = [it[0]] + [x for x in it[1:] if artist(x['t']) != artist(it[0]['t'])][:1]
        before = {x['t'] for m, v in (L.get('monthly_top_songs') or {}).items() if m < rt['end'][:7] for x in v[:10]}
        lists['recent'] = [dict(t=x['t'], title=title(x['t']), artist=artist(x['t']), n=x['n'], new=x['t'] not in before) for x in two]
        F.add('recent_end', rt['end'], md(rt['end']), '最近一周的最后一天')
        F.add('recent_month', rt['end'][:7], _month_phase(rt['end']), '「12 月初」这类说法')

    # 年度第一和整数彩蛋
    YS = L.get('year_song_counts') or []
    exact = [x for x in YS if x.get('exact')]
    eggs = []
    if exact:
        top = exact[0]
        F.add('top_song_title', title(top['t']), src='year_song_counts 第 1（精确次数）')
        F.add('top_song_artist', artist(top['t']), src='同上')
        F.add('top_song_n', top['n'], src='今年播放次数')
        lists['top_songs'] = [dict(t=x['t'], title=title(x['t']), artist=artist(x['t']), n=x['n']) for x in exact[:10]]
        for k, lab in ((100, '一百'), (1000, '一千'), (50, '五十'), (200, '两百'), (500, '五百')):
            if top['n'] % k == k - 1 and top['n'] >= k - 1 and top['n'] < k * 10:
                nxt = top['n'] + 1
                F.add('round_next', nxt, num(nxt), '再听一次就到的整数')
                F.add('round_next_cn', nxt, lab if nxt == k else num(nxt), '口语')
                eggs.append(dict(kind='round', score=10, t=top['t'], n=top['n'], next=nxt))
                break
        mods['top_song'] = dict(ok=True)
    else:
        mods['top_song'] = dict(ok=False, why='没有精确的年度播放次数')
    # 名字彩蛋：只列候选，Agent 判断（歌名和旧网名的关系常常要翻译或谐音，脚本判断不了）
    names = (L.get('user') or {}).get('names') or []
    if exact and names:
        for x in exact[:10]:
            for nm in names:
                eggs.append(dict(kind='name?', score=0, t=x['t'], title=title(x['t']), n=x['n'], name=nm['name'],
                                 current=nm.get('current'), span=nm.get('span')))

    # ── D 歌手与十年 ────────────────────────────────────────
    MTA = {k: v for k, v in (L.get('monthly_top_artists') or {}).items() if k in complete and v}
    likes = [dict(at=x['at'], t=x['t']) for x in (L.get('likes') or [])]
    like_y = [x for x in likes if x['at'].startswith(str(year))]
    if len(MTA) >= 6:
        no1 = Counter(v[0]['a'] for v in MTA.values())
        top_a, k_months = no1.most_common(1)[0]
        F.add('top_artist', top_a, src='整月第一名歌手里出现最多的')
        F.add('top_artist_months', k_months, cn_cnt(k_months) + '个月', '他当第一名的月数')
        F.add('artist_no1_distinct', len(no1), cn_cnt(len(no1)) + '个', '当过月度第一名的不同歌手数')
        tot = 0
        months_in = 0
        for m, v in MTA.items():
            c = next((x['n'] for x in v if x['a'] == top_a and x['n']), None)
            if c:
                tot += c
                months_in += 1
        F.add('top_artist_plays_lb', tot, src=f'各月歌手榜里他的次数相加（{months_in} 个月上榜，没上榜的月不算，所以是下限）')
        F.add('top_artist_plays_exactish', months_in == len(MTA), src='是否每个月都在榜上（否则写「至少」）')
        pm = max((m for m in MTA if MTA[m][0]['a'] == top_a), key=lambda m: MTA[m][0]['n'] or 0)
        F.add('artist_peak_month', pm, cn_month(pm) + '份', '他次数最多的月')
        F.add('artist_peak_n', MTA[pm][0]['n'], src=f'monthly_top_artists[{pm}]')
        mins = MTA[pm][0].get('minutes')
        if mins and MM.get(pm):
            r = mins / MM[pm]
            F.add('artist_peak_share', round(r, 3), pct_word(r), f'他在{pm}的分钟 ÷ 当月总分钟')
        badge = (L.get('platform') or {}).get('artist_badge_by_month') or {}
        btxt = Counter(b['text'] for b in badge.values() if b.get('text'))
        if btxt:
            txt, cnt = btxt.most_common(1)[0]
            who = {b['artist'] for b in badge.values() if b.get('text') == txt}
            F.add('badge_text', txt, f'“{txt}”', '月报里平台给第一名歌手的评语')
            F.add('badge_artists', len(who), cn_cnt(len(who)) + '个歌手', '收到这句评语的不同歌手数')
        mods['artist'] = dict(ok=True)
        # 连点红心
        if like_y:
            mine = [x for x in like_y if top_a in artists(x['t'])]
            best = None
            for i in range(len(mine)):
                t0 = parse_local(mine[i]['at'])
                j = i
                while j + 1 < len(mine) and (parse_local(mine[j + 1]['at']) - t0).total_seconds() <= 3600:
                    j += 1
                n = j - i + 1
                if best is None or n > best[0]:
                    best = (n, mine[i]['at'], mine[j]['at'])
            if best and best[0] >= 5:
                t0, t1 = parse_local(best[1]), parse_local(best[2])
                span = math.ceil(max(1, (t1 - t0).total_seconds() / 60) / 10) * 10
                F.add('burst_n', best[0], cn_cnt(best[0]) + '个', '一小时内给他点的红心最多一次')
                F.add('burst_day', best[1], md(best[1]), '那一次的日期')
                F.add('burst_clock', best[1], _clock_rough(t0), '那一次开始的钟点')
                F.add('burst_span', span, cn_cnt(span) + '分钟', '第一个到最后一个红心的间隔，向上取整到 10 分钟')
    else:
        mods['artist'] = dict(ok=False, why='月度歌手榜不到 6 个月')

    U = L.get('user') or {}
    if U.get('account_created'):
        c = dt.date.fromisoformat(U['account_created'])
        age = year - c.year
        F.add('account_created', U['account_created'], f'{c.year} 年 {c.month} 月', U.get('account_created_src') or 'user')
        F.add('account_age', age, cn_cnt(age) + '年', '今年 − 建号年份')
        F.add('account_round', age in (5, 10, 15, 20), src='是否整五年')
    if U.get('songs_alltime'):
        F.add('songs_alltime', U['songs_alltime'], src='账号累计听过的歌（平台主页数字）')

    AT = L.get('alltime_top_songs') or []
    if len(AT) >= 10 and mods.get('artist', {}).get('ok'):
        top_a = F.f['top_artist']['v']
        t10 = AT[:10]
        k = sum(1 for x in t10 if top_a in artists(x['t']))
        F.add('alltime_top10_artist', k, cn_cnt(k) + '首', f'历史总榜前十里 {top_a} 的歌数')
        lists['alltime_top10'] = [dict(t=x['t'], title=title(x['t']), artist=artist(x['t']), n=x['n'],
                                       mine=top_a in artists(x['t'])) for x in t10]
        a1 = t10[0]
        F.add('alltime1_title', title(a1['t']), src='历史总榜第 1')
        F.add('alltime1_n', a1['n'], src='历史播放次数')
        r = SR.get(a1['t']) or {}
        if first_ok(r.get('first')):
            ft = parse_local(r['first'])
            F.add('alltime1_first', r['first'], f'{ft.year} 年 {ft.month} 月 {ft.day} 号', '第一次听')
            F.add('alltime1_first_clock', r['first'], clock_cn(ft), '第一次听的钟点')
            if r.get('max_day') == r['first'][:10] and r.get('max_day_n'):
                F.add('alltime1_first_day_n', r['max_day_n'], src='首听当天就是它单日最多的一天，当天次数')
        outs = [x for x in t10 if top_a not in artists(x['t'])]
        if len(outs) == 1:
            o = outs[0]
            F.add('outsider_title', title(o['t']), src='前十里唯一不是他的歌')
            F.add('outsider_artist', artist(o['t']), src='同上')
            F.add('outsider_n', o['n'], src='历史播放次数')
            ro = SR.get(o['t']) or {}
            if first_ok(ro.get('first')):
                F.add('outsider_since', ro['first'], _since_word(ro['first']), '第一次听（口语）')
        mods['alltime'] = dict(ok=True)
    else:
        mods['alltime'] = dict(ok=False, why='没有历史总榜（Spotify 账户数据版、Apple 日表只有一年）' if not AT else '歌手章节不可用')

    # ── E 深夜 ──────────────────────────────────────────────
    PM = L.get('period_minutes') or {}
    deep = sum((v or {}).get('deep_night', 0) for k, v in PM.items() if k.startswith(str(year)))
    if deep:
        F.add('night_minutes', deep, src='每月凌晨（0–5 点）分钟相加')
        h = deep / 60
        F.add('night_hours', round(h, 1), (f'将近 {math.ceil(h)} 个小时' if h % 1 >= 0.5 else f'{int(h)} 个多小时'),
              '凌晨分钟 ÷ 60 的口语')
        lists['night_by_month'] = {k: (v or {}).get('deep_night', 0) for k, v in sorted(PM.items()) if k.startswith(str(year))}
        if MM:
            F.add('night_share', round(deep / sum(MM.values()), 3), '', src='凌晨分钟 ÷ 全年分钟')
        mods['night'] = dict(ok=True)
    else:
        mods['night'] = dict(ok=False, why='没有分时段数据')
    if like_y:
        F.add('likes_year', len(like_y), src='今年新点的红心')
        hc = Counter(parse_local(x['at']).hour for x in like_y)
        ph, pn = max(hc.items(), key=lambda kv: (kv[1], -kv[0]))
        F.add('likes_peak_hour', ph, clock_cn(dt.datetime(2000, 1, 1, ph)), '红心最多的钟点')
        F.add('likes_peak_hour_n', pn, src='那个钟点的红心数')
        lists['likes_by_hour'] = {str(h): hc.get(h, 0) for h in range(24)}
        # 深夜红心时刻候选
        moms = []
        top_a = F.f.get('top_artist', {}).get('v')
        for i, x in enumerate(like_y):
            t = parse_local(x['at'])
            if t.hour >= 6:
                continue
            key = t.strftime('%m-%d')
            hol = HOLIDAYS.get(key) or ('除夕' if SPRING_EVE.get(year) == key else None)
            # 节日凌晨：前一天是节日也算（情人节夜里过了零点）
            prev_key = (t - dt.timedelta(days=1)).strftime('%m-%d')
            if not hol and t.hour < 5 and HOLIDAYS.get(prev_key) in ('情人节', '平安夜', '跨年夜', '520'):
                hol = None   # 只认当天，避免「2 月 15 号凌晨」被说成情人节
            if hol:
                moms.append(dict(kind='holiday', score=8 + (2 if hol == '情人节' else 0), at=x['at'], t=x['t'],
                                 title=title(x['t']), artist=artist(x['t']), holiday=hol))
            if 2 <= t.hour < 5:
                for y in like_y[i + 1:i + 4]:
                    t2 = parse_local(y['at'])
                    gap = (t2 - t).total_seconds() / 60
                    if 5 <= gap <= 40 and artist(y['t']) != artist(x['t']):
                        moms.append(dict(kind='pair', score=6 + (3 if top_a and top_a in artists(y['t']) else 0),
                                         at=x['at'], t=x['t'], title=title(x['t']), artist=artist(x['t']),
                                         at2=y['at'], t2=y['t'], title2=title(y['t']), artist2=artist(y['t']),
                                         gap=round(gap)))
        moms.sort(key=lambda m: (-m['score'], m['at']))
        lists['moment_candidates'] = moms[:16]
        mods['likes'] = dict(ok=True)
    else:
        mods['likes'] = dict(ok=False, why='没有带时间的红心/收藏记录')

    LT = {k: v for k, v in (L.get('monthly_latest') or {}).items() if k in complete}
    if len(LT) >= 6:
        hour_only = L['source'].get('latest_precision') == 'hour'
        thr = (4, 0) if hour_only else LATE_HM
        late = [m for m, v in LT.items() if (parse_local(v).hour, parse_local(v).minute) >= thr]
        F.add('late_months', len(late), cn_cnt(len(late)) + '个月', f'每月最晚一首在 {thr[0]}:{thr[1]:02d} 之后的月数')
        F.add('late_months_of', len(LT), cn_cnt(len(LT)) + '个月', '有记录的完整月数')
        F.add('late_thr', thr, '凌晨四点半' if thr == (4, 30) else '凌晨四点', '门槛')
        lw = max(LT.values(), key=lambda v: (parse_local(v).hour < 6, parse_local(v).time()))
        F.add('latest_ever', lw, parse_local(lw).strftime('%H:%M'), '全年最晚的一次')
        lists['monthly_latest'] = LT

    # ── 今年按月切开的明细（给 Agent 贴标签、写自己的句子用）────────────────
    toc = digest.add(L, F, year, title, artist, first_ok)

    # ── 标签 ────────────────────────────────────────────────
    labels = _labels(F.f, mods, L)
    fin = next((l for l in labels if l['chapter'] == 'F'), None)
    if fin:
        F.add('final_label', fin['name'], fin['name'], '总标签：歌（月抛/长情）× 人（离不开/雨露均沾）')
    out = dict(schema=SCHEMA_FACTS, year=year, platform=L['source']['platform'],
               platform_name=L['source']['platform_name'], facts=F.f, modules=mods, lists=lists,
               labels=labels, egg_candidates=eggs, digest_toc=toc,
               titles=sorted({clean_title(v['title']) for v in T.values() if v.get('title')}),
               artists=sorted({a for v in T.values() for a in (v.get('artists') or []) if a}))
    return out


def _labels(f, mods, L):
    g = lambda k: f.get(k, {}).get('v')
    out = []
    # B：曲线
    if g('pctl_first') and g('pctl_last') is not None and g('pctl_first') - g('pctl_last') >= 10:
        out.append(dict(id='village_drop', chapter='B', score=9, name=f"从前 {f['top_first']['say']} 掉到前 {f['top_last']['say']}",
                        tmpl='从前 {top_first} 掉到前 {top_last}', refs=['top_first', 'top_last', 'pctl_last_cn']))
    if mods.get('curve', {}).get('shape') == 'drop':
        out.append(dict(id='half_drop', chapter='B', score=6, name='下半年摘下耳机', refs=['drop_month', 'last_vs_peak']))
    if mods.get('curve', {}).get('shape') == 'steady' and g('days_listened') and g('days_listened') / g('days_elapsed') >= .9:
        out.append(dict(id='full_attendance', chapter='B', score=7, name='全勤耳朵', refs=['days_listened', 'days_elapsed']))
    if mods.get('curve', {}).get('shape') == 'rise':
        out.append(dict(id='late_bloomer', chapter='B', score=7, name='越听越上头', refs=['peak_month']))
    # C：口味
    if g('top20_once_share') is not None:
        if g('top20_once_share') >= FLING_SHARE:
            out.append(dict(id='fling', chapter='C', score=9, name='月抛型耳朵', refs=['top20_distinct', 'top20_once']))
        else:
            out.append(dict(id='loyal_songs', chapter='C', score=7, name='老歌钉子户', refs=['longest_stay_title', 'longest_stay_months']))
    # D：歌手
    if g('top_artist_months') and g('months_complete'):
        share = g('top_artist_months') / len(L['range']['complete_months'] or [1])
        if share >= ONE_ARTIST_MONTHS:
            out.append(dict(id='only_one', chapter='D', score=9 if g('badge_artists') else 8, name='真·离不开TA',
                            refs=['badge_text', 'badge_artists', 'top_artist'] if g('badge_artists') else ['artist_no1_distinct', 'top_artist']))
        else:
            out.append(dict(id='spread', chapter='D', score=6, name='雨露均沾', refs=['artist_no1_distinct']))
    # E：深夜
    if g('late_months') is not None and g('late_months') >= max(4, g('late_months_of') // 2):
        out.append(dict(id='late_club', chapter='E', score=9,
                        name='四点半俱乐部' if f['late_thr']['say'] == '凌晨四点半' else '四点俱乐部',
                        refs=['late_months_of', 'late_months', 'late_thr']))
    elif g('night_share') is not None and g('night_share') >= .15:
        out.append(dict(id='night_owl', chapter='E', score=7, name='夜猫子本猫', refs=['night_minutes']))
    elif g('night_share') is not None and g('night_share') < .05:
        out.append(dict(id='daylight', chapter='E', score=6, name='白天型选手', refs=['night_minutes']))
    # F：总标签（歌 × 人）。两头都量得出来才下结论，缺一头就不给总标签
    if not (mods.get('fling', {}).get('ok') and mods.get('artist', {}).get('ok')):
        out.sort(key=lambda l: ('BCDEF'.index(l['chapter']), -l['score']))
        return out
    fickle = any(l['id'] == 'fling' for l in out)
    loyal = any(l['id'] == 'only_one' for l in out)
    if fickle and loyal:
        fin = dict(id='final', name='一个长情的花心人', short='长情的花心人')
    elif fickle:
        fin = dict(id='final', name='一个不回头的探险家', short='不回头的探险家')
    elif loyal:
        fin = dict(id='final', name='一个一根筋的老派人', short='一根筋的老派人')
    else:
        fin = dict(id='final', name='一个念旧的杂食动物', short='念旧的杂食动物')
    fin.update(chapter='F', score=10, refs=[])
    out.append(fin)
    out.sort(key=lambda l: ('BCDEF'.index(l['chapter']), -l['score']))
    return out


def _cn_thousands(n):
    """41141 → 四万一千；8090 → 八千；990 → 九百多。"""
    n = int(n)
    if n >= 10000:
        w, r = divmod(n, 10000)
        k = r // 1000
        return cn_cnt(w) + '万' + (cn_cnt(k) + '千' if k else '')
    if n >= 1000:
        return cn_cnt(n // 1000) + '千'
    return num(n)


def _round_cn(x):
    """月均 → 「五千」「四千五」这样的口语整数（取到 500）。"""
    x = int(round(x / 500) * 500) if x >= 1000 else int(round(x, -2))
    if x >= 1000:
        k, h = divmod(x, 1000)
        return cn_cnt(k) + '千' + (cn_int(h // 100) if h else '')
    return num(x)


def _clock_rough(t):
    """只说到点：早上九点 / 凌晨零点 / 晚上九点。"""
    return clock_cn(t.replace(minute=0))


def _month_phase(d):
    day = int(d[8:10])
    return f'{int(d[5:7])} 月' + ('初' if day <= 10 else ('中' if day <= 20 else '底'))


def _since_word(first):
    t = parse_local(first)
    if t.month >= 11:
        return f'{t.year} 年底'
    if t.month <= 2:
        return f'{t.year} 年初'
    return f'{t.year} 年'
