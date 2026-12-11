"""共用小工具：读写、时区、数字写法。只用 Python 标准库。"""
import json, re, datetime as dt
from pathlib import Path

SCHEMA_LISTENING = 'ulr.listening/1'
SCHEMA_FACTS = 'ulr.facts/1'
SCHEMA_STORY = 'ulr.story/1'


class UlrError(Exception):
    """给用户和 Agent 看的错误：说清楚哪一步、缺什么、下一步怎么做。"""


def load(p):
    with open(p, encoding='utf-8') as f:
        return json.load(f)


def save(p, obj):
    p = Path(p)
    p.parent.mkdir(parents=True, exist_ok=True)
    with open(p, 'w', encoding='utf-8') as f:
        json.dump(obj, f, ensure_ascii=False, indent=1)
        f.write('\n')


def parse_tz(s):
    """'+08:00' / '+8' / 'UTC+8' → timezone。"""
    m = re.fullmatch(r'(?:UTC|GMT)?\s*([+-])(\d{1,2})(?::?(\d{2}))?', (s or '').strip(), re.I)
    if not m:
        raise UlrError(f'看不懂时区 {s!r}，写成 +08:00 这种格式')
    sign = 1 if m.group(1) == '+' else -1
    return dt.timezone(sign * dt.timedelta(hours=int(m.group(2)), minutes=int(m.group(3) or 0)))


def tz_str(tz):
    off = tz.utcoffset(None)
    mins = int(off.total_seconds() // 60)
    sign = '+' if mins >= 0 else '-'
    mins = abs(mins)
    return f'{sign}{mins // 60:02d}:{mins % 60:02d}'


def from_ms(ms, tz):
    return dt.datetime.fromtimestamp(int(ms) / 1000, tz)


def iso_min(t):
    """本地时间，精确到秒，不带时区（listening.json 统一用本地时间）。"""
    return t.strftime('%Y-%m-%dT%H:%M:%S')


def parse_local(s):
    return dt.datetime.fromisoformat(s[:19])


def month_of(date_str):
    return date_str[:7]


def days_in_year(year):
    return (dt.date(year + 1, 1, 1) - dt.date(year, 1, 1)).days


# ── 数字写法 ────────────────────────────────────────────────
CN = '零一二三四五六七八九'


def cn_int(n):
    """0–99 写成中文（「七个月」「十一个月」「九首」）；更大的数用阿拉伯数字。"""
    n = int(n)
    if n < 0 or n > 99:
        return f'{n:,}'
    if n < 10:
        return CN[n]
    t, o = divmod(n, 10)
    return ('' if t == 1 else CN[t]) + '十' + ('' if o == 0 else CN[o])


def cn_cnt(n):
    """计数用：2 说「两」（两个月、两首、两万），其余同 cn_int。"""
    return '两' if int(n) == 2 else cn_int(n)


def num(n):
    """阿拉伯数字，千分位：41,141。"""
    return f'{int(round(n)):,}'


def one_dec(x):
    s = f'{x:.1f}'
    return s[:-2] if s.endswith('.0') else s


def cn_wan(n):
    """58177 → 「五万多」；9000 → 「九千多」。只用于约数。"""
    n = int(n)
    if n >= 10000:
        w = n // 10000
        return (cn_cnt(w) if w < 100 else str(w)) + '万多'
    if n >= 1000:
        return cn_cnt(n // 1000) + '千多'
    return f'{n}'


def fraction_word(r):
    """比例 → 口语分数（「五分之一」「一半」），对不上就返回 None。"""
    best = min((2, 3, 4, 5, 6, 8, 10), key=lambda den: abs(r * den - 1))
    if abs(r * best - 1) <= 0.15:
        return '一半' if best == 2 else f'{cn_int(best)}分之一'
    return None


def pct_word(r):
    """0.625 → 「超过六成」；0.4 → 「四成」。"""
    tenths = int(r * 10 + 1e-9)
    if tenths <= 0:
        return None
    exact = abs(r * 10 - round(r * 10)) < 0.05
    return (cn_int(round(r * 10)) + '成') if exact else ('超过' + cn_int(tenths) + '成')


def md(date_str):
    """'2026-05-04' → '5 月 4 号'。"""
    d = dt.date.fromisoformat(date_str[:10])
    return f'{d.month} 月 {d.day} 号'


def m_only(month_str):
    return f'{int(month_str[5:7])} 月'


def cn_month(month_str):
    """'2026-04' → '四月'（口语里说「四月份」时用）。"""
    return cn_int(int(month_str[5:7])) + '月'


def clock_cn(t):
    """datetime → 「凌晨三点四十二分」这种口播写法。"""
    h, m = t.hour, t.minute
    if h < 5:
        seg = '凌晨'
    elif h < 10:
        seg = '早上'
    elif h < 11:
        seg = '上午'
    elif h < 13:
        seg = '中午'
    elif h < 18:
        seg = '下午'
    else:
        seg = '晚上'
    hh = h if h <= 12 else h - 12
    hs = '零点' if hh == 0 else ('两点' if hh == 2 else cn_int(hh) + '点')
    if m == 0:
        return seg + hs
    ms = ('零' + cn_int(m)) if m < 10 else cn_int(m)
    return f'{seg}{hs}{ms}分'


def clock_digits(t):
    return t.strftime('%H:%M')


def clean_title(name):
    """去掉「[prod by.xx]」「(Live)」之外的方括号注记，口播只读主标题。"""
    s = re.sub(r'\s*\[[^\]]*\]', '', name or '').strip()
    s = re.sub(r'\s+ft\..*$', '', s, flags=re.I).strip()
    s = re.sub(r'\s*[（(]\s*feat\.?[^)）]*[)）]', '', s, flags=re.I).strip()
    return s or (name or '').strip()


def track_key(title, artist):
    return f'{(title or "").strip()}␟{(artist or "").strip()}'


def speak_name(name):
    """口播里的歌手名：「陈一豪Clear」→「陈一豪」，「功夫胖KUNGFU-PEN」→「功夫胖」；纯英文名不动。"""
    first = (name or '').split(' / ')[0].strip()
    m = re.match(r'^([\u4e00-\u9fff·]{2,})[A-Za-z][A-Za-z0-9 .\-]*$', first)
    return m.group(1) if m else first
