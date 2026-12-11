"""封面（可选）：片子讲到某一首歌（「第一次听」「当天循环 N 遍」那几句）时，先由星星拼出它的封面，再收成一颗歌星。

封面从哪来，按顺序找：
1. 你自己放的图：<工作目录>/covers/ 里，文件名就写歌名，例如 covers/流星.jpg、covers/Why Not.png（jpg/png/webp 都行，方图最好）。
2. 联网找（要加 --online，默认不联网）：用 iTunes 公开搜索接口按「歌名 歌手」找专辑封面，存进 covers/。
   这一步会把这几首歌的歌名和歌手名发给 Apple 的搜索接口；不想发，就别加 --online，自己放图。
   搜不到或者搜错了（同名歌很多）：把对的图放进 covers/ 覆盖掉，重新 build。
结果写在 covers/index.json：{"规范化歌名": "covers/文件名"}。build 会把用到的图带进片子；没有封面的歌照常只有星。
只用 Python 标准库。
"""
import json, re, urllib.parse, urllib.request
from pathlib import Path

from .common import load, save, UlrError

EXTS = ('.jpg', '.jpeg', '.png', '.webp')


def norm(title):
    """歌名规范化：去书名号、引号、空格和大小写。片子里也按同样的规则找封面（见 stage3d.js normTitle）。"""
    s = str(title or '').lower()
    return re.sub(r'[\s《》"\'“”‘’「」]', '', s)


def wanted(story):
    """片子里会出封面的歌：scene=song 的句子（每首只算一次）。"""
    out, seen = [], set()
    for b in story.get('beats', []):
        f = b.get('focus') or {}
        if b.get('skip') or b.get('scene') != 'song' or not f.get('title'):
            continue
        k = norm(f['title'])
        if k and k not in seen:
            seen.add(k)
            out.append(dict(key=k, title=f['title'], artist=f.get('artist') or ''))
    return out


def _local(cdir, song):
    for p in sorted(cdir.glob('*')):
        if p.suffix.lower() in EXTS and norm(p.stem) == song['key']:
            return p
    return None


def _itunes(song, timeout=10):
    """iTunes 公开搜索：只发歌名和歌手名。返回 (图片地址, 搜到的歌名, 搜到的歌手)；搜不到返回 None。"""
    term = f"{song['title']} {song['artist']}".strip()
    url = 'https://itunes.apple.com/search?' + urllib.parse.urlencode(dict(term=term, media='music', entity='song', limit=8, country='cn'))
    req = urllib.request.Request(url, headers={'User-Agent': 'ulr-covers/1'})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        res = json.loads(r.read().decode('utf-8', 'replace')).get('results') or []
    a = norm(song['artist'])
    best = None
    for x in res:
        t_ok = norm(x.get('trackName')) == song['key'] or song['key'] in norm(x.get('trackName'))
        a_ok = not a or a in norm(x.get('artistName')) or norm(x.get('artistName')) in a
        score = 2 * t_ok + a_ok
        if score >= 2 and x.get('artworkUrl100') and (best is None or score > best[0]):
            best = (score, x)
    if not best:
        return None
    x = best[1]
    return x['artworkUrl100'].replace('100x100bb', '600x600bb'), x.get('trackName', ''), x.get('artistName', '')


def run(work, online=False):
    work = Path(work)
    if not (work / 'story.json').exists():
        raise UlrError(f'{work} 里没有 story.json：先跑 analyze 和 story')
    songs = wanted(load(work / 'story.json'))
    cdir = work / 'covers'
    cdir.mkdir(exist_ok=True)
    index, lines = {}, []
    for s in songs:
        p = _local(cdir, s)
        if p:
            index[s['key']] = f'covers/{p.name}'
            lines.append(f"  ✓ 《{s['title']}》用你放的 {p.name}")
            continue
        if not online:
            lines.append(f"  · 《{s['title']}》没有封面（放一张 covers/{s['title']}.jpg，或加 --online）")
            continue
        try:
            hit = _itunes(s)
        except Exception as e:  # 断网、超时、接口变了：这首就不要封面，片子照做
            lines.append(f"  ✗ 《{s['title']}》联网没找成（{type(e).__name__}），可以自己放图")
            continue
        if not hit:
            lines.append(f"  ✗ 《{s['title']}》iTunes 没搜到，可以自己放图")
            continue
        url, tn, an = hit
        name = re.sub(r'[\\/:*?"<>|]', '_', s['title'])[:60] + '.jpg'
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'ulr-covers/1'})
            with urllib.request.urlopen(req, timeout=15) as r:
                data = r.read()
            if len(data) < 1000 or not (data[:3] == b'\xff\xd8\xff' or data[:8] == b'\x89PNG\r\n\x1a\n'):
                raise ValueError('不是图片')
            (cdir / name).write_bytes(data)
        except Exception as e:
            lines.append(f"  ✗ 《{s['title']}》封面图没下成（{type(e).__name__}），可以自己放图")
            continue
        index[s['key']] = f'covers/{name}'
        lines.append(f"  ✓ 《{s['title']}》找到：{tn} · {an}（不对就把对的图放进 covers/{name} 覆盖）")
    save(cdir / 'index.json', index)
    return songs, index, lines
