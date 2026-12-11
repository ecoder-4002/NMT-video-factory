"""文稿检查：口播里的每个数字、歌名、日期都要能在 facts.json 里找到出处。

不过关（✗）：
  - 出现 facts.json 里没有的阿拉伯数字（模板自带的常数除外，例如「24 个小时」）
  - 引用的数字或歌名被改了、删了
  - 《》里的歌名不在数据里
  - 提到别的平台的名字（例如数据来自 Spotify，稿子里却写「网易云」）
  - 单句超过 46 个字（字幕放不下）
提醒（⚠）：句子偏长、整片太短或太长。
"""
import re
from .story import list_say, est_secs

BRANDS = {'网易云': 'netease', 'Spotify': 'spotify', 'Apple Music': 'apple', 'QQ音乐': 'qq', 'QQ 音乐': 'qq', '酷狗': 'kugou',
          '酷我': 'kuwo', '汽水音乐': 'qishui'}
NUM = re.compile(r'\d+(?:[,.]\d+)*')
CALC = re.compile(r'[零一二两三四五六七八九十百千万几半]+\s*(?:倍|成|分之)|翻(?:了)?(?:一|两|几)?番|多出(?:了)?[一二两三四五六七八九十百千万几]')
SENSITIVE = re.compile(r'抑郁|焦虑|失恋|分手|单身|孤独|寂寞|emo|心碎|生病|失眠|难过|伤心|没人要|可怜|土味|老土', re.I)


def nospace(s):
    return re.sub(r'\s', '', s)


def run(S, F):
    probs, warns = [], []
    facts = F['facts']
    titles = set(F.get('titles') or [])
    active = [b for b in S['beats'] if not b.get('skip')]
    custom = [b for b in active if b.get('custom')]
    if len(custom) > 8:
        probs.append(f'自己加的句子有 {len(custom)} 句，最多 8 句')
    names, seen = {}, set()
    for b in active:
        if b.get('custom') or b.get('custom_label'):     # 自己写的句子：中文写的倍数、比例也得有出处
            rest = b['text']
            for s in (b.get('refs') or {}).values():
                rest = rest.replace(s, '')
            m = CALC.search(rest)
            if m:
                probs.append(f'{b["id"]}：「{m.group()}」是自己算的吧？倍数、比例、差值只能用 facts.json 里有的，没有就别说')
        nm = (b.get('focus') or {}).get('name') if b['scene'] == 'label' else None
        if not nm:
            continue
        names.setdefault(nm, set()).add(b['focus'].get('n'))
        if not b.get('custom_label') or (nm, b['focus'].get('n')) in seen:
            continue
        seen.add((nm, b['focus'].get('n')))
        ok = set()
        for k, say in (b['focus'].get('name_refs') or {}).items():
            try:
                real = list_say(F, k[1:]) if k.startswith('@') else facts[k]['say']
            except (KeyError, IndexError, ValueError):
                real = None
            if real != say:
                probs.append(f'{b["id"]}：标签名里引用的 {k} 对不上 facts.json')
            else:
                ok.update(NUM.findall(real))
        for n in NUM.findall(nm):
            if n not in ok:
                probs.append(f'{b["id"]}：标签名「{nm}」里的数字「{n}」找不到出处。名字里的数字也写成 {{事实id}}')
        k = len(nospace(nm))
        if k > 12:
            probs.append(f'{b["id"]}：标签名「{nm}」{k} 个字，星星拼不清，12 个字以内（最好 8 个以内）')
        elif k > 8:
            warns.append(f'{b["id"]}：标签名「{nm}」{k} 个字，会拆成两行；短一点更好认')
        hit = SENSITIVE.search(nm + re.sub(r'《[^》]*》', '', b['text']))
        if hit:
            warns.append(f'{b["id"]}：「{hit.group()}」——标签别猜用户的情绪、感情、健康，也别损人')
    for nm, ns in names.items():
        if len(ns) > 1:
            probs.append(f'标签「{nm}」贴了 {len(ns)} 次，每张要不一样')
    for b in active:
        bid, text = b['id'], b['text']
        allowed = set(b.get('consts') or [])
        for k, say in (b.get('refs') or {}).items():
            try:
                real = list_say(F, k[1:]) if k.startswith('@') else facts[k]['say']
            except (KeyError, IndexError, ValueError):
                probs.append(f'{bid}：引用 {k} 在 facts.json 里找不到')
                continue
            if real != say:
                probs.append(f'{bid}：引用 {k} 被改过（应为「{real}」，现在是「{say}」）。refs 不许手改')
            must = bool(NUM.search(real)) or k.endswith('title') or k.endswith('title2') or 'title' in k
            if must and nospace(real) not in nospace(text):
                probs.append(f'{bid}：「{real}」必须原样出现在这句里（数字和歌名不能改写或删掉；不想要这句就在 picks.json 的 skip 里填 {bid}）')
            allowed.update(NUM.findall(real))
        for n in NUM.findall(text):
            if n not in allowed:
                probs.append(f'{bid}：数字「{n}」找不到出处。只能用 facts.json 里算出来的数')
        for t in re.findall(r'《([^》]+)》', text):
            if t not in titles and t not in {v for v in (b.get('refs') or {}).values()}:
                probs.append(f'{bid}：歌名《{t}》不在你的数据里')
        for w, plat in BRANDS.items():
            if w in text and plat != S.get('platform'):
                probs.append(f'{bid}：提到了「{w}」，但数据来自 {S.get("platform")}')
        n = len(re.sub(r'\s', '', text))
        if n > 46:
            probs.append(f'{bid}：{n} 个字，太长，拆成两句或删减（字幕一屏放不下）')
        elif n > 36:
            warns.append(f'{bid}：{n} 个字，偏长')
        if re.search(r'(Opus|Claude|GPT|Gemini|DeepSeek|AI 生成)', text, re.I):
            probs.append(f'{bid}：口播里不要出现模型或工具的名字')
        if b.get('say'):     # 只改读法：念出来的数字必须和字幕一模一样
            from .voice import numbers_in
            want, got = numbers_in(text), numbers_in(b['say'])
            if want != got:
                probs.append(f'{bid}：say 里念的数字（{"、".join(got) or "无"}）和字幕（{"、".join(want) or "无"}）对不上。say 只许改读法')
            if abs(len(nospace(b['say'])) - len(nospace(text))) > max(8, len(nospace(text)) * .4):
                warns.append(f'{bid}：say 和字幕长度差得多，确认只改了读法')
    secs = sum(est_secs(b['text']) + b.get('pause', .3) for b in active)
    if secs < 90:
        warns.append(f'整片只有约 {secs:.0f} 秒，数据可能不全（看 analyze 输出里跳过的章节）')
    if secs > 420:
        warns.append(f'整片约 {secs / 60:.1f} 分钟，偏长，可以在 picks.json 的 skip 里删几句')
    ids = [b['id'] for b in S['beats']]
    if len(ids) != len(set(ids)):
        probs.append('句子 id 有重复')
    return probs, warns
