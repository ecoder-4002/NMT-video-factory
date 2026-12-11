"""story.json (+ voice/ + picks.json 里的原曲片段) → film/：可以直接在浏览器里播放、录制的片子页面。

原曲片段（可选）：在 picks.json 里加
  "songs": [{"after": "C08", "file": "歌/在干嘛呢宝宝们.mp3", "from": 42.0, "to": 52.0}]
after 是插在哪一句后面，file 是你自己手里的音频（相对工作目录或绝对路径），from / to 是截取的秒数（1.5–30 秒，建议 2–12 秒）。
片子在那句后面空出这一段放歌：提前 0.8 秒闷着进来、到 from 打开成全频（B 进）；到 to 干切，回声和混响拖着尾巴出去（D 出）。
"""
import functools, http.server, json, shutil, socketserver, subprocess, wave, webbrowser
from pathlib import Path
from .common import UlrError, load
from .story import est_secs
from . import music

LEAD = 0.8     # 开头留白
TAIL = 2.2     # 结尾留白


def audio_secs(p):
    p = Path(p)
    if p.suffix.lower() == '.wav':
        try:
            with wave.open(str(p)) as w:
                return w.getnframes() / w.getframerate()
        except wave.Error:
            pass
    if shutil.which('ffprobe'):
        out = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', str(p)],
                             capture_output=True, text=True).stdout.strip()
        if out:
            return float(out)
    if p.suffix.lower() == '.mp3':          # edge-tts 默认 48 kbps 单声道
        return p.stat().st_size * 8 / 48000
    raise UlrError(f'读不出 {p.name} 的时长（装 ffmpeg，或者用 wav）')


def run(work, player_dir, ratio='3:4'):
    work = Path(work)
    S = load(work / 'story.json')
    film = work / 'film'
    film.mkdir(parents=True, exist_ok=True)
    for f in ('index.html', 'player.js', 'audio.js', 'stage3d.js', 'scenes3d.js'):
        shutil.copy2(player_dir / f, film / f)
    # three.js（MIT，只带用到的几个文件）：3D 星图要它；浏览器没有 WebGL 时播放器自动退回 2D
    if (film / 'vendor').exists():
        shutil.rmtree(film / 'vendor')
    shutil.copytree(player_dir / 'vendor', film / 'vendor')
    vdir = work / 'voice'
    songs_in = _songs(work)
    if (film / 'songs').exists():
        shutil.rmtree(film / 'songs')
    beats, songs, t, voiced = [], [], LEAD, 0
    for b in S['beats']:
        if b.get('skip'):
            continue
        vf = next((vdir / (b['id'] + ext) for ext in ('.wav', '.mp3', '.m4a') if (vdir / (b['id'] + ext)).exists()), None)
        if vf:
            (film / 'voice').mkdir(exist_ok=True)
            shutil.copy2(vf, film / 'voice' / vf.name)
            dur = audio_secs(vf)
            voiced += 1
        else:
            dur = est_secs(b['text'])
        beats.append(dict(id=b['id'], start=round(t, 3), end=round(t + dur, 3), voice=f'voice/{vf.name}' if vf else None))
        t += dur + b.get('pause', 0.3)
        for so in songs_in.pop(b['id'], []):
            (film / 'songs').mkdir(exist_ok=True)
            name, off = _song_clip(so, film / 'songs', f"{b['id']}_{len(songs)}")
            at = beats[-1]['end'] + 0.6                    # 歌提前 0.8 秒闷着进来，压在这句最后 0.2 秒下面
            d = so['to'] - so['from']
            songs.append(dict(after=b['id'], file=f'songs/{name}', at=round(at, 3), dur=round(d, 3), start=round(at, 3), end=round(at + d, 3),
                              **{'from': off}, gain_db=so.get('gain_db', 0.0),
                              **{k: str(so[k])[:40] for k in ('title', 'artist') if so.get(k)}))
            t = max(t, at + d + 0.7)                       # 切点后 0.7 秒接下一句（回声还在收）
    if songs_in:
        raise UlrError(f'picks.json 的 songs 里 after 写的句子不存在（或被 skip 了）：{"、".join(songs_in)}')
    total = round(t + TAIL, 3)
    mplan = music.plan(S, beats, total, songs)
    (film / 'music').mkdir(exist_ok=True)
    for f in music.files(mplan):
        src = music.ASSETS / Path(f).name
        if not src.exists():
            raise UlrError(f'缺配乐文件 {src}（Skill 不完整，重新下载 Skill）')
        shutil.copy2(src, film / f)
    # 封面（可选，ulr.py covers 生成 covers/index.json）：只带片子里用得到、文件还在的图
    cov = {}
    ci = work / 'covers' / 'index.json'
    if ci.exists():
        if (film / 'covers').exists():
            shutil.rmtree(film / 'covers')
        for k, rel in load(ci).items():
            src = work / rel
            if src.exists():
                (film / 'covers').mkdir(exist_ok=True)
                shutil.copy2(src, film / 'covers' / src.name)
                cov[k] = f'covers/{src.name}'
    timing = dict(ratio=ratio, lead=LEAD, total=total, beats=beats, voiced=voiced, songs=songs, music=mplan, covers=cov)
    (film / 'story.js').write_text('window.STORY = ' + json.dumps(S, ensure_ascii=False) + ';\n', encoding='utf-8')
    (film / 'timing.js').write_text('window.TIMING = ' + json.dumps(timing, ensure_ascii=False) + ';\n', encoding='utf-8')
    (film / 'subtitles.srt').write_text(_srt(S, beats), encoding='utf-8')
    print(f'  {len(beats)} 句，{voiced} 句有配音，{len(songs)} 段原曲，{len(mplan["cues"])} 个配乐和音效，全长 {int(total // 60)}:{int(total % 60):02d}')
    if voiced and voiced < len(beats):
        print(f'  ⚠ 有 {len(beats) - voiced} 句没有配音文件，会按字数估时长、无声播放')
    return film


def _songs(work):
    P = load(work / 'picks.json') if (work / 'picks.json').exists() else {}
    out = {}
    for i, so in enumerate(P.get('songs') or []):
        try:
            src = Path(so['file']).expanduser()
            src = src if src.is_absolute() else work / src
            a, z = float(so.get('from', 0)), float(so['to'])
        except (KeyError, TypeError, ValueError):
            raise UlrError(f'picks.json 的 songs 第 {i + 1} 项要有 after、file、to（from 可省，默认 0）')
        if not src.exists():
            raise UlrError(f'picks.json 的 songs 第 {i + 1} 项：找不到音频 {src}')
        if not 1.5 <= z - a <= 30:
            raise UlrError(f'picks.json 的 songs 第 {i + 1} 项：片段 {z - a:.1f} 秒，要在 1.5–30 秒之间（建议 2–12 秒）')
        L = audio_secs(src)
        if a < 0 or z > L + 0.01:
            raise UlrError(f'picks.json 的 songs 第 {i + 1} 项：{src.name} 只有 {L:.1f} 秒，截不到 {a:g}–{z:g} 秒')
        out.setdefault(so['after'], []).append(dict(src=src, **{'from': a}, to=z, gain_db=float(so.get('gain_db', 0)), title=so.get('title'), artist=so.get('artist')))
    return out


def _song_clip(so, dst, stem):
    """只带用得到的那一段（起点前留 1 秒给「闷着进来」），返回 (文件名, 片段起点在这个文件里的秒数)；没有 ffmpeg 就整首拷过去。"""
    a = max(0.0, so['from'] - 1.0)
    if shutil.which('ffmpeg'):
        out = dst / f'{stem}.wav'
        r = subprocess.run(['ffmpeg', '-v', 'error', '-y', '-ss', f'{a:.3f}', '-t', f"{so['to'] - a + 0.1:.3f}", '-i', str(so['src']),
                            '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s16le', str(out)], capture_output=True, text=True)
        if r.returncode == 0 and out.exists() and out.stat().st_size > 1000:
            return out.name, round(so['from'] - a, 3)
    name = stem + so['src'].suffix.lower()
    shutil.copy2(so['src'], dst / name)
    return name, so['from']


def _srt(S, beats):
    B = {b['id']: b for b in S['beats']}
    ts = lambda x: f'{int(x // 3600):02d}:{int(x % 3600 // 60):02d}:{int(x % 60):02d},{int(round(x % 1 * 1000)) % 1000:03d}'
    return '\n'.join(f"{i}\n{ts(b['start'])} --> {ts(b['end'])}\n{B[b['id']]['text']}\n" for i, b in enumerate(beats, 1))


def serve(film, port):
    film = Path(film)
    if not (film / 'index.html').exists():
        raise UlrError(f'{film} 里没有 index.html，先跑 build')
    h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(film))
    socketserver.TCPServer.allow_reuse_address = True
    with socketserver.TCPServer(('127.0.0.1', port), h) as srv:
        url = f'http://127.0.0.1:{port}/index.html'
        print(f'✓ 在浏览器里打开 {url}  （Ctrl+C 结束）')
        try:
            webbrowser.open(url)
        except Exception:
            pass
        srv.serve_forever()
