"""facts.json → story.json：按固定模板生成整片口播和每句的画面。

模板是固定的六章（A 底账、B 曲线、C 口味、D 长情、E 深夜、F 收尾），每一句写死了：
  出场条件（数据够不够）、句式（几种备选，按数据挑）、引用哪几条事实、配什么画面。
Agent 能改的只有两处：
  1. picks.json：自己贴的标签（labels）、自己加的句子（custom）、挑哪两个月冠军、哪两个深夜瞬间、名字彩蛋、要删掉的句子、
     插哪段原曲（第一次跑 story 会生成默认值）。标签和句子里的数字、歌名写成 {事实id}，check 会核对
  2. story.json 里每句的 text：只许润色措辞，数字、歌名、日期一个字都不能动（check 会查）
"""
import datetime as dt, json, re
from pathlib import Path
from .common import (UlrError, SCHEMA_STORY, load, save, num, cn_int, cn_cnt, md, m_only, cn_month, clock_cn, parse_local)

HOLIDAY_LINE = {'情人节': '别人都在听情歌，', '520': '别人都在表白，', '平安夜': '别人都在过节，', '圣诞节': '别人都在过节，',
                '元旦': '别人都在跨年，', '跨年夜': '别人都在跨年，', '除夕': '别人都在守岁，'}
COLD = re.compile(r'冬|雪|冷|寒|冰')
HOT = re.compile(r'夏|热|晒|烫|盛夏')


class Builder:
    def __init__(self, F, L, picks):
        self.F, self.L, self.P = F, L, picks
        self.f = F['facts']
        self.beats = []
        self.vals = {}      # 列表里挑出来的值：路径 → 口播写法

    def has(self, *ks):
        return all(k in self.f and self.f[k]['v'] not in (None, False) for k in ks)

    def v(self, k):
        return self.f[k]['v'] if k in self.f else None

    def put(self, path):
        self.vals[path] = list_say(self.F, path)
        return path

    def render(self, text):
        """把 {事实id} 或 {@列表路径} 换成口播写法，返回 (文字, refs)。引用不存在就抛 UlrError，说清楚是哪个。"""
        refs = {}

        def sub(m):
            k = m.group(1)
            try:
                if k.startswith('@'):
                    say = self.vals[k[1:]] if k[1:] in self.vals else list_say(self.F, k[1:])
                else:
                    say = self.f[k]['say']
            except (KeyError, IndexError, ValueError):
                raise UlrError(f'「{text}」里的 {{{k}}} 在 facts.json 里找不到（看 year/ 里的引用写法）')
            refs[k] = say
            return say
        return space_latin(re.sub(r'\{(@?[\w.\-]+)\}', sub, text)), refs

    def beat(self, bid, ch, scene, text, focus=None, consts=(), pause=None):
        """text 里的 {事实id} 或 {@列表路径} 会被换成口播写法，并记进 refs。"""
        out, refs = self.render(text)
        kw = [s for s in refs.values() if re.search(r'\d', s) or s.startswith('《')]
        kw += re.findall(r'《[^》]+》', out)
        self.beats.append(dict(id=bid, ch=ch, scene=scene, focus=focus or {}, text=out, refs=refs,
                               consts=list(consts), kw=sorted(set(kw), key=out.find),
                               pause=pause if pause is not None else (0.55 if out.endswith(('。', '……')) else 0.3)))


def run(L, F, picks_path):
    picks_path = Path(picks_path)
    picks = load(picks_path) if picks_path.exists() else None
    if picks is None:
        picks = default_picks(F)
        save(picks_path, picks)
    B = Builder(F, L, picks)
    _A(B)
    _B(B)
    _C(B)
    _D(B)
    _E(B)
    _F(B)
    for c in picks.get('custom') or []:
        idx = next((i for i, b in enumerate(B.beats) if b['id'] == c.get('after')), None)
        if idx is None or not c.get('id') or not c.get('text'):
            continue
        B.beat(c['id'], B.beats[idx]['ch'], c.get('scene') or B.beats[idx]['scene'], c['text'],
               dict(B.beats[idx]['focus'], **(c.get('focus') or {})))
        B.beats.insert(idx + 1, B.beats.pop())
        B.beats[idx + 1]['custom'] = True
    skip = set(picks.get('skip') or [])
    for b in B.beats:
        if b['id'] in skip:
            b['skip'] = True
    over = picks.get('labels') or {}
    labels = {l['chapter']: l for l in F['labels'] if l['chapter'] not in over}
    labels.update({ch: dict(chapter=ch, name=B.render(c['name'])[0]) for ch, c in over.items() if ch in 'BCDEF' and c})
    labels = dict(sorted(labels.items()))
    warns = []
    rule_f = next((l for l in F['labels'] if l['chapter'] == 'F'), None)
    if rule_f and 'F' not in over and ({'C', 'D'} & set(over)):
        warns.append(f'改了 C 或 D 的标签，总标签还是规则给的「{rule_f["name"]}」（它是按原来的 C、D 拼出来的）：'
                     'picks.json 的 labels 里也写一张 F，或者写 "F": null 不要总标签')
    data = dict(
        daily=L.get('daily_minutes') or {}, monthly=F['lists'].get('monthly_minutes') or {},
        night_by_month=F['lists'].get('night_by_month') or {}, likes_by_hour=F['lists'].get('likes_by_hour') or {},
        champions=F['lists'].get('champions') or [], alltime_top10=F['lists'].get('alltime_top10') or [],
        top_songs=F['lists'].get('top_songs') or [], monthly_latest=F['lists'].get('monthly_latest') or {},
        labels=[dict(ch=l['chapter'], name=l.get('short') or l['name']) for l in labels.values()],
        receipt=_receipt(F),
        complete_months=(L.get('range') or {}).get('complete_months') or [],
        artist_no1_months=_no1_months(L, F),
        year_minutes=L.get('year_minutes') or {},
    )
    return dict(schema=SCHEMA_STORY, year=F['year'], platform=F['platform'],
                user=(L.get('user') or {}).get('nickname') or '', title=f"{F['year']} 年度听歌报告 · 未删减版",
                beats=B.beats, data=data, warnings=warns)


def default_picks(F):
    lists = F['lists']
    f = F['facts']
    used = {b['t'] for b in lists.get('binges') or []}
    top_a = f.get('top_artist', {}).get('v')
    ch = [c for c in lists.get('champions') or [] if c['t'] not in used and (not top_a or top_a not in c['artist'])]
    h1 = [c for c in ch if int(c['month'][5:7]) <= 6]
    h2 = [c for c in ch if int(c['month'][5:7]) > 6]
    champs = []
    for grp in (h1, h2):
        if grp:
            champs.append(max(grp, key=lambda c: (c['n'], c['month']))['month'])
    moms, months = [], set()
    for m in lists.get('moment_candidates') or []:
        if len(moms) == 2:
            break
        if m['at'][:7] in months or any(x['kind'] == m['kind'] for x in moms):
            continue
        moms.append(dict(kind=m['kind'], at=m['at']))
        months.add(m['at'][:7])
    return dict(
        _说明='Agent 可以改这个文件再跑 story。champions 填两个月份；moments 从 facts.json 的 lists.moment_candidates 里挑 at；'
            'name_egg 只有当某首年度前十的歌名和用户用过的网名有关系（同字、翻译、谐音）时才填，例如 {"title": "流星", "name": "ShootingStar"}；'
            'skip 填不想要的句子 id；custom 可以加最多 8 句自己写的话，数字和歌名写成 {事实id}（见 year/ 文件夹），'
            '格式 {"after": "C17", "id": "C18", "text": "……"}；'
            'labels 按章节（B C D E F）贴自己的标签，格式 {"B": {"name": "越听越上头", "line": "……"}}，'
            '不写的章节用规则给的默认标签，写 null 就不贴。怎么写见 references/labels.md。',
        champions=champs, moments=moms, name_egg=None, skip=[], custom=[], labels={})


# ── A 底账 ────────────────────────────────────────────────
def _A(B):
    f = B.f
    end = B.v('data_end')
    early = end[5:] <= '12-20' and not B.v('full_year')
    B.beat('A01', 'A', 'open', '音乐软件还在憋今年那份用来发朋友圈的年度报告。' if early
           else '音乐软件的年度报告，你大概已经刷到过了。', dict(stage='app'))
    B.beat('A02', 'A', 'open', '但你的底账，其实早就写完了。', dict(stage='ledger'))
    if not B.has('minutes_total'):
        return
    if B.has('days_listened'):
        if B.v('full_year'):
            B.beat('A03', 'A', 'ledger', '{year} 年，整整 {days_elapsed} 天，', dict(stage='days', value=B.v('days_elapsed')))
        else:
            B.beat('A03', 'A', 'ledger', '{year} 年，到 {data_end}，过去了 {days_elapsed} 天，', dict(stage='days', value=B.v('days_elapsed')))
        B.beat('A04', 'A', 'ledger', '你有 {days_listened} 天戴上了耳机，', dict(stage='listened', value=B.v('days_listened')))
    est = (B.L.get('source') or {}).get('minutes_estimated')
    B.beat('A05', 'A', 'ledger', '一共大约 {minutes_total} 分钟。' if est else '一共 {minutes_total} 分钟。', dict(stage='minutes', value=B.v('minutes_total')))
    if est:
        B.beat('A05e', 'A', 'ledger', '这份记录没有播放时长，片子里的分钟数，都是按每首三分半估的。', dict(stage='minutes', value=B.v('minutes_total')))
    if B.has('streak_days') and B.v('streak_days') >= 30:
        B.beat('A06', 'A', 'streak', '从 {streak_start}到 {streak_end}，连续 {streak_days} 天，一天都没断过。'
               .replace('{streak_start}到', '{streak_start}到'), dict(start=B.v('streak_start'), days=B.v('streak_days')))
    B.beat('A07', 'A', 'open', '我把你今年每一天的真实记录翻了一遍。' if B.L.get('daily_minutes')
           else '我把你今年的听歌报告，一个数一个数对了一遍。', dict(stage='scan'))
    B.beat('A08', 'A', 'title', '下面，是未删减版。', dict(text='未删减版'))


# ── B 曲线 ────────────────────────────────────────────────
def _B(B):
    F = B.F
    if not F['modules'].get('curve', {}).get('ok'):
        return
    shape = F['modules']['curve']['shape']
    B.beat('B01', 'B', 'spiral', '先看一条你自己可能都没注意到的曲线。', dict(stage='all'))
    prev = B.has('prev_years_cn')
    if prev:
        B.beat('B02', 'B', 'spiral', '前两年，你每年都要听够{prev_years_cn}分钟。', dict(stage='prev'))
    if B.has('h1_avg'):
        B.beat('B03', 'B', 'spiral', '今年上半年也一样——' if prev and shape != 'rise' else '今年上半年——', dict(stage='h1'))
        if B.v('h1_max') <= 1.4 * B.v('h1_min'):
            B.beat('B04', 'B', 'spiral', '每个月雷打不动{h1_avg}分钟上下，', dict(stage='h1'))
        else:
            B.beat('B04', 'B', 'spiral', '每个月都在 {h1_min} 到 {h1_max} 分钟之间，', dict(stage='h1'))
    B.beat('B05', 'B', 'spiral', '{peak_month_cn}冲到最高，{peak_month_minutes} 分钟。', dict(stage='peak_month', month=B.v('peak_month')))
    if B.has('peak_day'):
        B.beat('B06', 'B', 'spiral', '最狠的一天是 {peak_day}，', dict(stage='peak_day', day=B.v('peak_day')))
        B.beat('B07', 'B', 'spiral', '24 个小时里，你的耳机响了 {peak_day_hours} 个小时。',
               dict(stage='peak_day', day=B.v('peak_day'), hours=B.v('peak_day_hours')), consts=['24'])
    if shape == 'drop':
        B.beat('B08', 'B', 'spiral', '但从 {drop_month}开始，这条线突然断了。', dict(stage='drop', month=B.v('drop_month')))
        runs = [k for k in ('drop_run_0', 'drop_run_1', 'drop_run_2') if k in B.f]
        B.beat('B09', 'B', 'spiral', '，'.join('{%s} 分钟' % k for k in runs) + '……',
               dict(stage='drop_run', months=[x['month'] for x in F['lists']['drop_run']]))
        B.beat('B10', 'B', 'spiral', '到了 {last_month}，只剩 {last_month_minutes} 分钟，是{peak_month_cn}份的{last_vs_peak}。',
               dict(stage='last', month=B.v('last_month')))
        B.beat('B11', 'B', 'spiral', '上半年，耳机是你的避难所；', dict(stage='halves'))
        B.beat('B12', 'B', 'spiral', '下半年，你摘下耳机，去打别的仗了。', dict(stage='halves'))
    elif shape == 'rise':
        B.beat('B08', 'B', 'spiral', '可真正上头的，是下半年。', dict(stage='halves'))
    else:
        B.beat('B08', 'B', 'spiral', '下半年也没松劲。', dict(stage='halves'))
        B.beat('B11', 'B', 'spiral', '这一年，耳机就没怎么摘下来过。', dict(stage='all'))
    _label(B, 'B', 1)


def _custom_label(B, ch, n, c, intro_default):
    """Agent 在 picks.json 里贴的标签：第一句报名字（或先铺垫），第二句给证据。数字、歌名都写成 {事实id}。"""
    name, nrefs = B.render(c['name'])
    show = name[2:] if n == 5 and name.startswith('一个') and len(name) > 4 else name   # 画面上和默认总标签一样，去掉「一个」
    foc = dict(n=n, name=show, custom=True, name_refs=nrefs)
    intro = c.get('intro') or intro_default.replace('{name}', c['name'])
    line = c.get('line')
    shows = name in B.render(intro)[0]          # 第一句里就说出了名字：这句揭晓
    if n == 5:                                  # 总标签：铺垫 → 名字 → （可选）一句证据
        B.beat('LF1', ch, 'label', intro, dict(foc, reveal=True) if shows else foc)
        if not shows:
            B.beat('LF2', ch, 'label', c['name'] + '。', dict(foc, reveal=True))
        if line:
            B.beat('LF3', ch, 'label', line, dict(foc, reveal=True))
    else:
        B.beat('L' + ch + '1', ch, 'label', intro, dict(foc, reveal=True) if shows or not line else foc)
        if line:
            B.beat('L' + ch + '2', ch, 'label', line, dict(foc, reveal=True))
    for b in B.beats:
        if b['id'].startswith('L' + ch):
            b['custom_label'] = True


def _label(B, ch, n):
    ordinal = {1: '未删减版第一张标签', 2: '第二张', 3: '第三张', 4: '第四张'}[n]
    over = B.P.get('labels') or {}
    if ch in over:
        if over[ch]:
            _custom_label(B, ch, n, over[ch], ordinal + '：{name}。')
        return
    lab = next((l for l in B.F['labels'] if l['chapter'] == ch), None)
    if not lab:
        return
    name = lab['name']
    lid = lab['id']
    foc = dict(n=n, name=name)
    if lid == 'only_one' and B.has('badge_artists'):
        B.beat('L' + ch + '1', ch, 'label', ordinal + '：{platform_short}今年对{badge_artists}，都说过{badge_text}，', foc)
        B.beat('L' + ch + '2', ch, 'label', '真离不开的，只有{top_artist}一个。', dict(foc, reveal=True, name='真·离不开TA'))
        return
    if lid == 'only_one':
        B.beat('L' + ch + '1', ch, 'label', ordinal + '：今年当过你月度第一的歌手有{artist_no1_distinct}，', foc)
        B.beat('L' + ch + '2', ch, 'label', '真离不开的，只有{top_artist}一个。', dict(foc, reveal=True, name='真·离不开TA'))
        return
    B.beat('L' + ch + '1', ch, 'label', ordinal + '：' + lab.get('tmpl', name) + '。', dict(foc, reveal=True))
    line = {
        'village_drop': '掉下来了，也还比{pctl_last_cn}的村民能听。',
        'half_drop': '不是不爱听了，是没空听了。',
        'full_attendance': '{days_elapsed} 天里，{days_listened} 天都在。',
        'late_bloomer': '上半年热身，下半年才真正进入状态。',
        'fling': '上过月榜的 {top20_distinct} 首歌，{top20_once} 首只红了一个月。',
        'loyal_songs': '《{longest_stay_title}》在月榜上待了{longest_stay_months}。',
        'spread': ('{months_complete}里，月度第一换了{artist_no1_distinct}人。' if B.has('months_complete') else '每个月的第一名，换得比歌还勤。'),
        'late_club': ('{late_months_of}里，你每个月最晚的一首歌，都放过了{late_thr}。' if B.v('late_months') == B.v('late_months_of')
                      else '{late_months_of}里有{late_months}，你最晚的一首歌，都放过了{late_thr}。'),
        'night_owl': '凌晨的 {night_minutes} 分钟，比很多人一个月听得都多。',
        'daylight': '凌晨这一格，几乎是空的。',
    }.get(lid)
    if line:
        B.beat('L' + ch + '2', ch, 'label', line, dict(foc, reveal=True))


# ── C 口味 ────────────────────────────────────────────────
def _C(B):
    F, f, P = B.F, B.f, B.P
    lists = F['lists']
    if lists.get('champions'):
        B.beat('C01', 'C', 'champions', '这一年，你的耳朵换过好几轮口味。', dict(stage='all'))
    bs = lists.get('binges') or []
    if bs:
        b = bs[0]
        foc = dict(title=b['title'], artist=b['artist'], n=b['n'], day=b['day'], first=b['first'])
        if b['rel'] == 'same_day':
            B.beat('C02', 'C', 'song', '{binge0_day}{binge0_first_clock}，你第一次听到《{binge0_title}》，', dict(foc, stage='meet'))
            B.beat('C03', 'C', 'song', '当天就循环了 {binge0_n} 遍——', dict(foc, stage='loop'))
        elif b['rel'] == 'day_before':
            B.beat('C02', 'C', 'song', '{binge0_first}晚上，你第一次听到《{binge0_title}》，', dict(foc, stage='meet'))
            B.beat('C03', 'C', 'song', '第二天就循环了 {binge0_n} 遍——', dict(foc, stage='loop'))
        else:
            B.beat('C02', 'C', 'song', '{binge0_day}，你把《{binge0_title}》', dict(foc, stage='meet'))
            B.beat('C03', 'C', 'song', '一天循环了 {binge0_n} 遍——', dict(foc, stage='loop'))
        B.beat('C04', 'C', 'song', '那是你今年单日最上头的一次，', dict(foc, stage='loop'))
        if f.get('binge0_after_share', {}).get('v', 1) <= 0.15:
            B.beat('C05', 'C', 'song', '可{binge0_month}过完，你就几乎再没点开过它。', dict(foc, stage='fade'))
    if len(bs) > 1 and bs[1]['n'] >= max(12, .45 * bs[0]['n']):   # 第二次太弱就不提
        b = bs[1]
        foc = dict(title=b['title'], artist=b['artist'], n=b['n'], day=b['day'], first=b['first'], stage='loop')
        t = {'day_before': '{binge1_day}，你把前一天晚上刚遇见的《{binge1_title}》一天刷了 {binge1_n} 遍。',
             'same_day': '{binge1_day}，你第一次听《{binge1_title}》，当天就刷了 {binge1_n} 遍。'}.get(
            b['rel'], '{binge1_day}，《{binge1_title}》一天被你刷了 {binge1_n} 遍。')
        B.beat('C06', 'C', 'song', t, foc)
    champs = {c['month']: (i, c) for i, c in enumerate(lists.get('champions') or [])}
    for j, m in enumerate((P.get('champions') or [])[:2]):
        if m not in champs:
            continue
        i, c = champs[m]
        p = f'champions.{i}'
        B.put(p + '.month')
        B.put(p + '.n')
        B.put(p + '.title')
        mo = int(m[5:7])
        twist = ''
        if COLD.search(c['title']) and mo in (6, 7, 8):
            twist = '最热的时候'
        elif HOT.search(c['title']) and mo in (12, 1, 2):
            twist = '最冷的时候'
        foc = dict(stage='champ', month=m, title=c['title'], artist=c['artist'], n=c['n'])
        if j == 0:
            B.beat('C07', 'C', 'champions', '{@%s.month}%s，你听了 {@%s.n} 遍《{@%s.title}》。' % (p, twist, p, p), foc)
        else:
            B.beat('C08', 'C', 'champions', '{@%s.month}画风一歪，听了 {@%s.n} 遍《{@%s.title}》。' % (p, p, p), foc)
    rec = lists.get('recent') or []
    if len(rec) == 2 and B.has('recent_month'):
        for i, r in enumerate(rec):
            B.put(f'recent.{i}.title')
            B.put(f'recent.{i}.artist')
        verb = '耳机里全换成了' if all(r.get('new') for r in rec) else '耳机里放得最多的是'
        B.beat('C09', 'C', 'recent', '到了 {recent_month}，' + verb + '{@recent.0.artist}的《{@recent.0.title}》和{@recent.1.artist}的《{@recent.1.title}》。',
               dict(items=rec))
    _label(B, 'C', 2)
    # 年度榜、名字彩蛋、整数彩蛋
    if not F['modules'].get('top_song', {}).get('ok'):
        return
    top = lists.get('top_songs') or []
    egg = P.get('name_egg')
    if egg:
        hit = next(((i, x) for i, x in enumerate(top) if x['title'] == egg.get('title')), None)
        nm = next((x for x in B.L['user'].get('names') or [] if x['name'] == egg.get('name')), None)
        if hit and nm:
            i, x = hit
            B.put(f'top_songs.{i}.n')
            B.put(f'top_songs.{i}.title')
            span = _span_words(nm.get('span'), B.F['year'])
            B.beat('C10', 'C', 'rank', '但把这一年叠在一起，', dict(stage='list'))
            B.beat('C11', 'C', 'rank', '排在最前面的几首里，有一首听了 {@top_songs.%d.n} 次，叫《{@top_songs.%d.title}》——' % (i, i),
                   dict(stage='pick', idx=i))
            B.beat('C12', 'C', 'name', ('刚好撞上你%s的旧网名。' % span) if not nm.get('current') else '刚好撞上你现在的网名。',
                   dict(name=nm['name'], title=x['title']))
    if B.has('round_next'):
        foc = dict(title=B.v('top_song_title'), n=B.v('top_song_n'), next=B.v('round_next'))
        B.beat('C13', 'C', 'round', '而今年被你播放最多的第 1 名，', dict(foc, stage='rank'), consts=['1'])
        B.beat('C14', 'C', 'round', '停在了 {top_song_n} 次。', dict(foc, stage='count'))
        B.beat('C15', 'C', 'round', '差一次，满{round_next_cn}遍。', dict(foc, stage='ghost'))
        long_title = len(B.v('top_song_title')) >= 8
        B.beat('C16', 'C', 'round', '歌名像一句提前写好的台词——' if long_title else '它叫——', dict(foc, stage='ghost'))
        B.beat('C17', 'C', 'round', '《{top_song_title}》。', dict(foc, stage='title'))
    else:
        B.beat('C13', 'C', 'rank', '而今年被你播放最多的，是{top_song_artist}的《{top_song_title}》，{top_song_n} 次。',
               dict(stage='pick', idx=0))


def space_latin(s):
    """中文和英文、数字之间留一个空格（「给 Queen 的」「满 3,000 遍」）；《歌名》和引号“”里的原文不动。"""
    parts = re.split(r'(“[^”]*”|《[^》]*》)', s)
    for i in range(0, len(parts), 2):
        p = re.sub(r'(?<=[\u4e00-\u9fff])(?=[A-Za-z0-9])', ' ', parts[i])
        parts[i] = re.sub(r'(?<=[A-Za-z0-9%])(?=[\u4e00-\u9fff])', ' ', p)
    return re.sub(r' {2,}', ' ', ''.join(parts))


def list_say(F, path):
    """列表里某个值的口播写法。story 和 check 用同一个函数，保证对得上。"""
    name, i, field = path.split('.')
    x = F['lists'][name][int(i)]
    if field == 'month':
        return m_only(x['month'])
    if field == 'n':
        return num(x['n'])
    if field == 'day':
        return md(x['at'])
    if field == 'clock':
        return clock_cn(parse_local(x['at']))
    if field == 'clock2':
        return clock_cn(parse_local(x['at2'])).replace('凌晨', '')
    if field == 'gap':
        return cn_cnt(x['gap']) + '分钟'
    return str(x[field])


def _span_words(span, year):
    """'2020-2023' → 「三年前用了整整三年」。"""
    m = re.fullmatch(r'(\d{4})\s*[-–~到至]\s*(\d{4})?', span or '')
    if not m:
        return '用过'
    a = int(m.group(1))
    b = int(m.group(2) or year)
    ago, dur = year - b, b - a
    if ago <= 0:
        return f'从 {a} 年用到现在' if dur else '现在用'
    return f'{cn_cnt(ago)}年前用了整整{cn_cnt(dur)}年' if dur > 0 else f'{cn_cnt(ago)}年前用过'


# ── D 长情 ────────────────────────────────────────────────
def _D(B):
    F = B.F
    if B.has('account_created', 'account_age') and B.v('account_age') >= 2:
        if B.v('account_round'):
            B.beat('D01', 'D', 'account', '从 {account_created}建号算起，这个账号今年刚好满{account_age}。',
                   dict(years=B.v('account_age')))
        else:
            B.beat('D01', 'D', 'account', '这个账号从 {account_created}用到现在，已经{account_age}了。', dict(years=B.v('account_age')))
        if B.has('songs_alltime'):
            B.beat('D02', 'D', 'account', '{account_age}，你一共听过 {songs_alltime} 首歌。',
                   dict(years=B.v('account_age'), songs=B.v('songs_alltime')))
    if not F['modules'].get('artist', {}).get('ok'):
        return
    one = any(l['id'] == 'only_one' for l in F['labels'])
    name = B.v('top_artist')
    B.beat('D03', 'D', 'artist', '但在歌手这一栏，几乎只写着一个名字。' if one else '歌手这一栏，名字换得也很勤。',
           dict(stage='name', name=name))
    B.beat('D04', 'D', 'artist', '今年{months_complete}里，有{top_artist_months}，你听得最多的歌手都是{top_artist}。',
           dict(stage='months', name=name))
    B.beat('D05', 'D', 'artist', ('把每个月的歌手榜加起来，{top_artist}至少被你听了 {top_artist_plays_lb} 次。' if not B.v('top_artist_plays_exactish')
                                  else '把每个月的歌手榜加起来，{top_artist}一共被你听了 {top_artist_plays_lb} 次。'),
           dict(stage='plays', name=name, value=B.v('top_artist_plays_lb')))
    B.beat('D06', 'D', 'artist', '最夸张的{artist_peak_month}，光是这一个名字，就被你听了 {artist_peak_n} 次——',
           dict(stage='peak', name=name, value=B.v('artist_peak_n'), month=B.v('artist_peak_month')))
    if B.has('artist_peak_share') and B.v('artist_peak_share') >= .35:
        B.beat('D07', 'D', 'artist', '整个月{artist_peak_share}的时间，耳机里只有这一个声音。',
               dict(stage='share', name=name, share=B.v('artist_peak_share')))
    if B.has('burst_n'):
        B.beat('D08', 'D', 'burst', '甚至到了 {burst_day}{burst_clock}，', dict(stage='time', n=B.v('burst_n'), at=B.v('burst_day')))
        B.beat('D09', 'D', 'burst', '你还在{burst_span}里，一口气给{top_artist}的歌连点了{burst_n}红心。',
               dict(stage='hearts', n=B.v('burst_n'), at=B.v('burst_day')))
    _label(B, 'D', 3)
    if F['modules'].get('alltime', {}).get('ok'):
        B.beat('D10', 'D', 'alltime', '如果把时间拉回整个{account_age}，' if B.has('account_age') else '如果把时间拉回你的整个听歌历史，',
               dict(stage='list'))
        if (B.v('alltime_top10_artist') or 0) >= 4:
            B.beat('D11', 'D', 'alltime', '你的历史总榜前十名里，{top_artist}一个人占了{alltime_top10_artist}。', dict(stage='mine', name=name))
        B.beat('D12', 'D', 'alltime', '第一名《{alltime1_title}》，{alltime1_n} 次——', dict(stage='first'))
        if B.has('alltime1_first'):
            loop = B.has('alltime1_first_day_n')
            B.beat('D13', 'D', 'alltime', '{alltime1_first}{alltime1_first_clock}，你第一次听见它' + ('，' if loop else '。'), dict(stage='first_meet'))
            if loop:
                B.beat('D14', 'D', 'alltime', '当天就循环了 {alltime1_first_day_n} 遍。', dict(stage='first_loop', n=B.v('alltime1_first_day_n')))
        if B.has('outsider_title'):
            B.beat('D15', 'D', 'alltime', '前十名里唯一挤进来的外人，', dict(stage='outsider'))
            if B.has('outsider_since'):
                B.beat('D16', 'D', 'alltime', '是从 {outsider_since}一直陪你到今年的，{outsider_artist}的《{outsider_title}》，{outsider_n} 次。',
                       dict(stage='outsider'))
            else:
                B.beat('D16', 'D', 'alltime', '是{outsider_artist}的《{outsider_title}》，{outsider_n} 次。', dict(stage='outsider'))


# ── E 深夜 ────────────────────────────────────────────────
def _E(B):
    F, P = B.F, B.P
    if not (F['modules'].get('night', {}).get('ok') or F['modules'].get('likes', {}).get('ok')):
        return
    likes = F['modules'].get('likes', {}).get('ok')
    B.beat('E01', 'E', 'night', '白天的歌大多是背景音，凌晨点下红心的才是真心话。' if likes else '凌晨的耳机，最诚实。',
           dict(stage='dial'))
    if B.has('night_minutes'):
        B.beat('E02', 'E', 'night', '今年的深夜，你的耳机一共响了 {night_minutes} 分钟，{night_hours}。',
               dict(stage='minutes', value=B.v('night_minutes')))
    if likes and B.has('likes_year'):
        ph = B.v('likes_peak_hour')
        if ph < 5 or ph >= 22:
            B.beat('E03', 'E', 'night', '今年新点的 {likes_year} 首红心里，全天最高峰，就在{likes_peak_hour}。',
                   dict(stage='likes', hour=ph))
        else:
            B.beat('E03', 'E', 'night', '今年你新点了 {likes_year} 首红心。', dict(stage='likes', hour=ph))
    cands = {m['at']: (i, m) for i, m in enumerate(F['lists'].get('moment_candidates') or [])}
    chosen = [cands[x['at']] for x in P.get('moments') or [] if x.get('at') in cands]
    if chosen:
        B.beat('E04', 'E', 'moment', '时间戳记下了很多你自己都忘了的瞬间：', dict(stage='stack'))
    k = 5
    for i, m in chosen[:2]:
        p = f'moment_candidates.{i}'
        t = parse_local(m['at'])
        B.put(p + '.day')
        B.put(p + '.clock')
        B.put(p + '.title')
        B.put(p + '.artist')
        foc = dict(at=m['at'], title=m['title'], artist=m['artist'])
        if m['kind'] == 'holiday':
            B.put(p + '.holiday')
            B.beat(f'E{k:02d}', 'E', 'moment', '{@%s.day}{@%s.holiday}，{@%s.clock}，' % (p, p, p), foc)
            B.beat(f'E{k + 1:02d}', 'E', 'moment',
                   HOLIDAY_LINE.get(m['holiday'], '') + '你给{@%s.artist}的《{@%s.title}》点了个红心。' % (p, p), foc)
            k += 2
        else:
            t2 = parse_local(m['at2'])
            B.put(p + '.title2')
            B.put(p + '.artist2')
            B.put(p + '.gap')
            B.put(p + '.clock2')
            foc2 = dict(foc, at2=m['at2'], title2=m['title2'], artist2=m['artist2'])
            B.beat(f'E{k:02d}', 'E', 'moment', '{@%s.day}{@%s.clock}，' % (p, p), foc2)
            B.beat(f'E{k + 1:02d}', 'E', 'moment', '你刚给{@%s.artist}的《{@%s.title}》点完红心；' % (p, p), foc2)
            B.beat(f'E{k + 2:02d}', 'E', 'moment', '{@%s.gap}后的{@%s.clock2}，又默默给{@%s.artist2}的《{@%s.title2}》点了红心。' % (p, p, p, p),
                   dict(foc2, second=True))
            k += 3
    _label(B, 'E', 4)


# ── F 收尾 ────────────────────────────────────────────────
def _F(B):
    F = B.F
    B.beat('F01', 'F', 'finale', '音乐软件总想把你的这一年，修成一张体面的明信片。', dict(stage='postcard'))
    B.beat('F02', 'F', 'finale', '但算法只关心你下一秒爱听什么，', dict(stage='postcard'))
    if B.has('minutes_total_cn'):
        B.beat('F03', 'F', 'finale', '这{minutes_total_cn}分钟却记得，你今年是怎么一步步走过来的。', dict(stage='receipt'))
    over = B.P.get('labels') or {}
    fin = None if 'F' in over else next((l for l in F['labels'] if l['chapter'] == 'F'), None)
    if over.get('F'):
        _custom_label(B, 'F', 5, over['F'], '所以，未删减版的你是——')
    if fin:
        B.beat('LF1', 'F', 'label', '所以，未删减版的你是——', dict(n=5, name=fin['short']))
        B.beat('LF2', 'F', 'label', '{final_label}。', dict(n=5, name=fin['short'], reveal=True))
    fickle = fin and any(l['id'] == 'fling' for l in F['labels'])
    if (B.v('alltime_top10_artist') or 0) >= 4 and fickle:
        B.beat('LF3', 'F', 'label', '歌，几乎月月换新欢；人，' + ('{account_age}总榜前十' if B.has('account_age') else '历史总榜前十')
               + '，{alltime_top10_artist}是同一个名字。', dict(n=5, name=fin['short'], reveal=True))
    elif B.has('top_artist_months') and fickle:
        B.beat('LF3', 'F', 'label', '歌，几乎月月换新欢；人，{months_complete}里{top_artist_months}都是同一个名字。',
               dict(n=5, name=fin['short'], reveal=True))
    if B.has('round_next'):
        B.beat('F04', 'F', 'finale', '至于那首停在 {top_song_n} 次的《{top_song_title}》——', dict(stage='callback'))
        B.beat('F05', 'F', 'finale', '差的那第 {round_next} 遍，留给你歇口气的时候再听吧。', dict(stage='callback_end'), pause=1.6)
    else:
        B.beat('F05', 'F', 'finale', '明年这个时候，我们再来对一次账。', dict(stage='callback_end'), pause=1.6)


def _no1_months(L, F):
    top = F['facts'].get('top_artist', {}).get('v')
    if not top:
        return []
    cm = set((L.get('range') or {}).get('complete_months') or [])
    return sorted(m for m, v in (L.get('monthly_top_artists') or {}).items() if m in cm and v and v[0]['a'] == top)


def _receipt(F):
    f = F['facts']
    g = lambda k: f.get(k, {}).get('say')
    rows = []
    if g('minutes_total'):
        rows.append([f"{F['year']}.01.01–{f['data_end']['v'][5:].replace('-', '.')}", f"{g('minutes_total')} 分钟"])
    if g('days_listened'):
        rows.append(['戴上耳机', f"{g('days_listened')} 天"])
    if g('top_song_title'):
        rows.append([g('top_song_title'), f"{g('top_song_n')}" + (f" / {g('round_next')}" if g('round_next') else ' 次')])
    if g('top_artist'):
        rows.append([g('top_artist'), ('至少 ' if not f.get('top_artist_plays_exactish', {}).get('v') else '') + f"{g('top_artist_plays_lb')} 次"])
    if g('night_minutes'):
        rows.append(['凌晨', f"{g('night_minutes')} 分钟"])
    return rows


# ── 文稿与时长 ────────────────────────────────────────────
def est_secs(text):
    """没配音时估读一句话的秒数（中文约 5.3 字/秒，数字按读音长度，标点有停顿）。"""
    t = re.sub(r'\d[\d,.]*', lambda m: '字' * max(1, round(len(re.sub(r'\D', '', m.group())) * 1.5)), text)
    t = re.sub(r'[A-Za-z][A-Za-z\'.]*', '字字', t)
    units = len(re.findall(r'[一-鿿字]', t))
    pauses = t.count('，') * .16 + t.count('；') * .25 + t.count('——') * .3 + t.count('……') * .4
    return units / 5.3 + pauses + .2


def to_markdown(S):
    out = [f"# {S['title']}", '', f"平台：{S['platform']}　用户：{S['user']}", '',
           '> 这是 story.json 的可读版，改稿请改 story.json 里的 text，再跑 check。', '']
    ch_name = dict(A='A 底账', B='B 曲线', C='C 口味', D='D 长情', E='E 深夜', F='F 收尾')
    cur = None
    for b in S['beats']:
        if b['ch'] != cur:
            cur = b['ch']
            out += ['', f'## {ch_name[cur]}', '']
        mark = '~~' if b.get('skip') else ''
        out.append(f"- `{b['id']}` [{b['scene']}] {mark}{b['text']}{mark}")
    return '\n'.join(out) + '\n'
