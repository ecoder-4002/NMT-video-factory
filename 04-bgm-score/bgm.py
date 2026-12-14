#!/usr/bin/env python3
"""按「逐段编曲表」用真实乐器采样渲染配乐，并自动检查、混到人声下面。

  python3 bgm.py list                          看有哪些乐器、各要下多大
  python3 bgm.py fetch 编曲.json [--yes]        从各家官网下载这份编曲用到的采样
  python3 bgm.py render 编曲.json --out 目录     渲染配乐.wav，并写检查报告
  python3 bgm.py mix 配乐.wav 人声.wav --out 目录 [--score 编曲.json] [--sfx 音效.wav]

只依赖 numpy、scipy、soundfile。采样存在 ~/.bgm-samples（可用环境变量 BGM_SAMPLES 改）。
"""
import argparse, hashlib, io, json, math, os, re, sys, urllib.parse, urllib.request, zipfile
from collections import Counter, defaultdict
from fractions import Fraction
from pathlib import Path

HERE = Path(__file__).resolve().parent
CATALOG = json.loads((HERE / "samples.json").read_text(encoding="utf-8"))
PACKS, INST = CATALOG["packs"], CATALOG["instruments"]
STORE = Path(os.environ.get("BGM_SAMPLES", Path.home() / ".bgm-samples")).expanduser()
SR = 48000
MAX_SHIFT = 4          # 采样最多变调几个半音，再多就会变声
BGM_LUFS = -20.0       # 配乐单独的整体响度
BGM_PEAK = -3.0


class Problem(Exception):
    """能让用户直接照着改的错误。"""


# ───────────────────────── 乐理 ─────────────────────────
PC = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}
QUALITY = {
    "": (0, 4, 7), "m": (0, 3, 7), "5": (0, 7), "dim": (0, 3, 6), "aug": (0, 4, 8),
    "sus2": (0, 2, 7), "sus4": (0, 5, 7), "6": (0, 4, 7, 9), "m6": (0, 3, 7, 9),
    "7": (0, 4, 7, 10), "maj7": (0, 4, 7, 11), "m7": (0, 3, 7, 10), "7sus4": (0, 5, 7, 10),
    "m7b5": (0, 3, 6, 10), "dim7": (0, 3, 6, 9), "add9": (0, 4, 7, 14), "madd9": (0, 3, 7, 14),
    "9": (0, 4, 7, 10, 14), "maj9": (0, 4, 7, 11, 14), "m9": (0, 3, 7, 10, 14), "7b9": (0, 4, 7, 10, 13),
}


def midi(note):
    m = re.fullmatch(r"([A-G])([#b]?)(-?\d)", str(note).strip())
    if not m:
        raise Problem(f"音名「{note}」看不懂，要写成 D3、F#4、Bb2 这样")
    return 12 * (int(m[3]) + 1) + PC[m[1]] + {"#": 1, "b": -1, "": 0}[m[2]]


def chord(name):
    """'Dm/C' → (和弦各音的音级, 低音音级)，按从根音往上的顺序。"""
    m = re.fullmatch(r"([A-G])([#b]?)([^/]*)(?:/([A-G])([#b]?))?", str(name).strip())
    if not m or m[3] not in QUALITY:
        raise Problem(f"和弦「{name}」看不懂。支持的后缀：{'、'.join(k or '（大三和弦不写）' for k in QUALITY)}")
    acc = {"#": 1, "b": -1, "": 0, None: 0}
    root = (PC[m[1]] + acc[m[2]]) % 12
    bass = (PC[m[4]] + acc[m[5]]) % 12 if m[4] else root
    return [(root + i) % 12 for i in QUALITY[m[3]]], bass


def stack(pitch_classes, low, count):
    """从 low 往上，按音高顺序列出 count 个和弦音。"""
    wanted = set(pitch_classes)
    return [n for n in range(low, low + 12 * (count // max(1, len(wanted)) + 2)) if n % 12 in wanted][:count]


# ───────────────────────── 编曲表 → 音符 ─────────────────────────
VEL = {"X": 3.0, "x": 0.0, "o": -5.0}


def jitter(*key):
    """由内容决定的固定「随机数」，-1～1；同一份编曲每次渲染完全一样。"""
    return int.from_bytes(hashlib.md5(repr(key).encode()).digest()[:4], "big") / 2 ** 31 - 1


def as_list(v):
    return v if isinstance(v, list) else [v]


def load_score(path):
    path = Path(path)
    try:
        score = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        raise Problem(f"找不到编曲文件：{path}")
    except json.JSONDecodeError as e:
        raise Problem(f"{path.name} 不是合法的 JSON：第 {e.lineno} 行，{e.msg}")
    if "voice" in score:
        import soundfile as sf
        voice = (path.parent / score["voice"]).resolve()
        if not voice.exists():
            raise Problem(f"编曲里写的人声文件不存在：{voice}")
        score["duration"] = sf.info(str(voice)).duration
    if not score.get("duration"):
        raise Problem("编曲要写 duration（总秒数），或写 voice（人声文件，长度跟它一样）")
    secs = score.get("sections") or []
    if not secs:
        raise Problem("编曲里没有 sections")
    for i, s in enumerate(secs):
        s.setdefault("id", f"S{i}")
        s.setdefault("end", secs[i + 1]["start"] if i + 1 < len(secs) else score["duration"])
        for k in ("start", "bpm", "chords"):
            if k not in s:
                raise Problem(f"{s['id']} 缺少 {k}")
        if s["end"] <= s["start"]:
            raise Problem(f"{s['id']} 的结束时间不晚于开始时间")
        if i and abs(s["start"] - secs[i - 1]["end"]) > 1e-6:
            raise Problem(f"{secs[i-1]['id']} 和 {s['id']} 的时间没有接上（{secs[i-1]['end']} / {s['start']}）")
        for t in s.get("tracks", []) + s.get("hits", []):
            if t.get("inst") not in INST:
                raise Problem(f"{s['id']}：没有「{t.get('inst')}」这件乐器。运行 python3 bgm.py list 看清单")
    if secs[-1]["end"] > score["duration"] + 0.01:
        raise Problem(f"最后一段结束在 {secs[-1]['end']}，超过总长 {score['duration']:.2f}")
    score.setdefault("silence", [])
    score.setdefault("cues", [])
    return score


def expand(score):
    """把每段的 tracks / hits 展开成一个个音符。"""
    notes = []
    quiet = [(a, b) for a, b, *_ in score["silence"]]

    def add(sec, at, inst, pitch, hold, vel, strong=False, exact=False, release=None, src="track"):
        if any(a - 1e-6 <= at < b - 1e-6 for a, b in quiet) or not sec["start"] - 1e-6 <= at < sec["end"] - 1e-6:
            return
        if not exact:   # 人味：±5 ms、±1.2 dB。段落第一拍和指定时刻的音不抖
            at = max(sec["start"], at + .005 * jitter("t", at, inst, pitch))
            vel += 1.2 * jitter("v", at, inst, pitch)
        stop = min([sec["end"]] + [a for a, b in quiet if a > at])
        notes.append(dict(sec=sec["id"], at=at, inst=inst, midi=pitch, hold=max(.03, min(hold, stop - at)),
                          vel=vel, strong=strong, release=release, src=src))

    for s in score["sections"]:
        beat, per_bar = 60 / s["bpm"], s.get("beats", 4)
        bar, every = beat * per_bar, s.get("bars_per_chord", 1)
        harmony = [chord(c) for c in s["chords"]]
        for tr in s.get("tracks", []):
            grid, rhythms = tr.get("grid", .5), as_list(tr["rhythm"])
            tones, low = tr.get("tones", "root"), tr.get("from")
            unpitched = "midi" not in INST[tr["inst"]]["files"][0]
            if not unpitched and low is None:
                raise Problem(f"{s['id']} 的 {tr['inst']} 要写 from（从哪个音往上排），例如 \"from\": \"D3\"")
            a, z = tr.get("start", s["start"]), tr.get("end", s["end"])
            base, hold = tr.get("vel", -22), tr.get("hold", grid * .8)
            ramp = tr.get("ramp", [0, 0])
            n_bars = math.ceil((s["end"] - s["start"]) / bar - 1e-9)
            for b in range(n_bars):
                cell = rhythms[b % len(rhythms)].replace(" ", "").replace("|", "")
                if set(cell) - set("Xxo-"):
                    raise Problem(f"{s['id']} 的 {tr['inst']} 节奏「{cell}」只能用 X x o -")
                if len(cell) * grid > per_bar + 1e-9:
                    raise Problem(f"{s['id']} 的 {tr['inst']} 节奏「{cell}」比一小节长（{len(cell)} 格 × {grid} 拍）")
                classes, bass = harmony[(b // every) % len(harmony)]
                seq = tones[b % len(tones)] if isinstance(tones, list) and tones and isinstance(tones[0], list) else tones
                k = 0
                for i, c in enumerate(cell):
                    if c == "-":
                        continue
                    at = s["start"] + b * bar + i * grid * beat
                    idx, k = k, k + 1
                    if not a - 1e-6 <= at < z - 1e-6:
                        continue
                    if unpitched:
                        pitches = [None]
                    elif seq == "root":
                        pitches = stack([bass], midi(low), 1)
                    elif seq == "chord":
                        pitches = stack(classes, midi(low), tr.get("voices", min(4, len(classes))))
                    elif isinstance(seq, list):
                        j = seq[idx % len(seq)]
                        pitches = [stack(classes, midi(low), j + 1)[j]]
                    else:
                        raise Problem(f"{s['id']} 的 {tr['inst']}：tones 要写 \"root\"、\"chord\" 或 [0,1,2,1] 这样的列表")
                    pos = (at - a) / max(1e-6, z - a)
                    strum = tr.get("strum", .012 if seq == "chord" and not INST[tr["inst"]]["sustain"] else 0)
                    for n, p in enumerate(pitches):
                        add(s, at + n * strum, tr["inst"], p, hold * beat, base + VEL[c] + ramp[0] + (ramp[1] - ramp[0]) * pos,
                            strong=c == "X" and tr.get("strong", False), exact=(b == 0 and i == 0) or n * strum > 0)
        for h in s.get("hits", []):
            for n, p in enumerate(as_list(h.get("note"))):
                add(s, h["at"] + n * h.get("strum", 0), h["inst"], None if p is None else midi(p), h.get("hold", .5),
                    h.get("vel", -18), h.get("strong", False), exact=True, release=h.get("release"), src="hit")
    if not notes:
        raise Problem("这份编曲一个音符都没有")
    return sorted(notes, key=lambda n: (n["at"], n["inst"], n["midi"] or 0))


# ───────────────────────── 下载采样（只连官网） ─────────────────────────
def local(inst_name, f):
    return STORE / INST[inst_name]["pack"] / f["path"]


def missing(names):
    out = defaultdict(dict)
    for n in names:
        for f in INST[n]["files"]:
            if not local(n, f).exists():
                out[INST[n]["pack"]][f["path"]] = (f["sha256"], n)
    return out


def save(dest, data, sha):
    if hashlib.sha256(data).hexdigest() != sha:
        raise Problem(f"{dest.name} 下载下来和清单里的校验值不一样：官网可能换了文件，或下载不完整。先重试一次")
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_name(dest.name + ".part")
    tmp.write_bytes(data)
    tmp.replace(dest)


def get(url):
    for attempt in range(3):
        try:
            with urllib.request.urlopen(url, timeout=120) as r:
                return r.read()
        except Exception as e:      # 网络错误重试，最后一次报清楚
            error = e
    raise Problem(f"下载失败：{url}\n  {error}")


def fetch(names, yes):
    from concurrent.futures import ThreadPoolExecutor
    todo = missing(names)
    if not todo:
        return print("✓ 需要的采样都在本机了")
    print(f"要从官网下载这些采样，存到 {STORE}：\n")
    for pack, files in todo.items():
        p = PACKS[pack]
        mb = p.get("zip_mb") or sum(INST[n]["size_mb"] for n in {n for _, n in files.values()})
        print(f"  · {p['name']}  约 {mb:.0f} MB\n    许可：{p['license']}\n    官网：{p['page']}")
        if p.get("terms"):
            print(f"    条款：{p['terms']}")
    if not yes:
        print("\n先把上面这几项给用户看，同意后再加 --yes 运行。")
        return sys.exit(2)
    for pack, files in todo.items():
        p = PACKS[pack]
        root = STORE / pack
        if "zip" in p:
            print(f"下载 {p['name']} …", flush=True)
            with zipfile.ZipFile(io.BytesIO(get(p["zip"]))) as z:
                inside = set(z.namelist())
                for path, (sha, _) in files.items():
                    if path not in inside:
                        raise Problem(f"{p['name']} 的压缩包里没有 {path}，官网可能更新了包")
                    save(root / path, z.read(path), sha)
        else:
            done = Counter()

            def one(item):
                path, (sha, _) = item
                save(root / path, get(p["raw"] + urllib.parse.quote(path)), sha)
                done["n"] += 1
                if done["n"] % 25 == 0 or done["n"] == len(files):
                    print(f"  {p['name']}：{done['n']}/{len(files)}", flush=True)
            with ThreadPoolExecutor(6) as pool:
                list(pool.map(one, files.items()))
    print("✓ 采样齐了")


# ───────────────────────── 信号工具 ─────────────────────────
def amp(db):
    return 10 ** (db / 20)


def db(x):
    return 20 * math.log10(max(float(x), 1e-12))


def sos(kind, hz, order=2):
    from scipy import signal
    return signal.butter(order, hz, kind, fs=SR, output="sos")


def bell(x, hz, gain_db, q):
    """一段宽的峰/谷均衡（RBJ peaking EQ）。"""
    import numpy as np
    from scipy import signal
    a, w = 10 ** (gain_db / 40), 2 * math.pi * hz / SR
    al, c = math.sin(w) / (2 * q), math.cos(w)
    b_, a_ = np.array([1 + al * a, -2 * c, 1 - al * a]), np.array([1 + al / a, -2 * c, 1 - al / a])
    return signal.lfilter(b_ / a_[0], a_ / a_[0], x, axis=0)


def lufs(x):
    """ITU-R BS.1770 积分响度（48 kHz 立体声）。太短或太轻时返回 None。"""
    import numpy as np
    from scipy import signal
    k = np.array([[1.53512485958697, -2.69169618940638, 1.19839281085285, 1, -1.69065929318241, .73248077421585],
                  [1, -2, 1, 1, -1.99004745483398, .99007225036621]])
    y = signal.sosfilt(k, x, axis=0)
    w, h = int(.4 * SR), int(.1 * SR)
    if len(y) < w:
        return None
    c = np.vstack([np.zeros(2), np.cumsum(y.astype("float64") ** 2, axis=0)])
    i = np.arange(0, len(y) - w + 1, h)
    e = ((c[i + w] - c[i]) / w).sum(1)
    e = e[e > 10 ** ((-70 + .691) / 10)]
    if not len(e):
        return None
    e = e[e > e.mean() / 10]
    return -.691 + 10 * math.log10(e.mean())


def true_peak(x):
    """每个采样点附近的 4 倍过采样峰值（双声道取大）。"""
    import numpy as np
    from scipy import signal
    out, step, pad = np.zeros(len(x)), SR * 20, 256
    for i in range(0, len(x), step):
        a, b = max(0, i - pad), min(len(x), i + step + pad)
        up = np.abs(signal.resample_poly(x[a:b], 4, 1, axis=0)).max(1).reshape(-1, 4).max(1)
        out[i:min(i + step, len(x))] = up[i - a:i - a + min(step, len(x) - i)]
    return out


def limiter_gain(x, ceiling_db):
    """前瞻限幅的增益曲线：不过线的地方等于 1。"""
    import numpy as np
    from scipy.ndimage import minimum_filter1d, uniform_filter1d
    need = np.minimum(1, amp(ceiling_db) / np.maximum(true_peak(x), 1e-9))
    w = int(.012 * SR) | 1
    return uniform_filter1d(minimum_filter1d(need, 2 * w + 1), w)[:, None]


def frame_rms(x, win=.05):
    import numpy as np
    n = int(win * SR)
    m = len(x) // n
    return np.sqrt((x[:m * n].astype("float64") ** 2).mean(1).reshape(m, n).mean(1) + 1e-20)


# ───────────────────────── 渲染 ─────────────────────────
class Sampler:
    def __init__(self):
        self.turn, self.cache, self.used, self.shift = Counter(), {}, {}, 0.0

    def pick(self, n):
        files, shift = INST[n["inst"]]["files"], 0.0
        if n["midi"] is not None:
            near = min({f["midi"] for f in files if "midi" in f}, key=lambda m: (abs(m - n["midi"]), m), default=None)
            if near is None:
                raise Problem(f"{n['inst']} 是没有音高的打击乐，不要写 note")
            shift = n["midi"] - near
            if abs(shift) > MAX_SHIFT + .01:
                lo, hi = min(f["midi"] for f in files), max(f["midi"] for f in files)
                raise Problem(f"{n['sec']} 在 {n['at']:.2f}s：{INST[n['inst']]['label']}够不到 {name(n['midi'])}，"
                              f"它大约能弹 {name(lo)}～{name(hi)}。换个八度或换件乐器")
            files = [f for f in files if f["midi"] == near]
        elif "midi" in files[0]:
            raise Problem(f"{n['sec']} 在 {n['at']:.2f}s：{n['inst']} 有音高，要写 note")
        want = "strong" if n["strong"] else "soft"
        files = [f for f in files if f.get("layer", want) == want] or files
        key = (n["inst"], n["midi"], want)          # 同一个音连续触发时轮换录音，不像机关枪
        f = files[self.turn[key] % len(files)]
        self.turn[key] += 1
        self.shift = max(self.shift, abs(shift))
        return f, shift

    def wave(self, inst, f, shift, seconds):
        import numpy as np
        import soundfile as sf
        from scipy import signal
        seconds = math.ceil(seconds)
        key = (inst, f["path"], round(shift, 3))
        if key in self.cache and self.cache[key][0] >= seconds:
            return self.cache[key][1]
        path, cfg = local(inst, f), INST[inst]
        if not path.exists():
            raise Problem(f"采样还没下载：先运行 python3 bgm.py fetch 编曲.json")
        with sf.SoundFile(str(path)) as h:
            rate = h.samplerate
            if "crop" in f:
                h.seek(int(f["crop"][0] * rate))
                x = h.read(int((f["crop"][1] - f["crop"][0]) * rate), dtype="float32", always_2d=True)
            else:
                x = h.read(int(rate * (seconds * 2 ** (shift / 12) + 1)), dtype="float32", always_2d=True)
        hit = np.flatnonzero(np.abs(x).max(1) > np.abs(x).max() * .012)
        x = x[max(0, int(hit[0]) - int(rate * .0015)):]           # 去掉录音开头的空白，音才会落在拍点上
        r = Fraction(SR / (rate * 2 ** (shift / 12))).limit_denominator(1000)
        x = signal.resample_poly(x, r.numerator, r.denominator, axis=0)
        x = signal.sosfilt(sos("highpass", cfg["highpass"]), x, axis=0)
        if cfg["lowpass"]:
            x = signal.sosfilt(sos("lowpass", cfg["lowpass"]), x, axis=0)
        x = x / np.abs(x).max()
        th = (cfg["pan"] + 1) * math.pi / 4
        g = np.array([math.cos(th), math.sin(th)])
        x = (x * g if x.shape[1] == 1 else x * g * math.sqrt(2)).astype("float32")
        self.cache[key] = (seconds, x)
        self.used[f"{cfg['pack']}/{f['path']}"] = f["sha256"]
        return x


def name(m):
    return ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"][round(m) % 12] + str(round(m) // 12 - 1)


def reverb(x, seconds, wet_db):
    """一个共用的小房间：给断奏的音补上尾巴，人声一停不会像断电。"""
    import numpy as np
    from scipy import signal
    rng = np.random.default_rng(1234)
    t = np.arange(int(seconds * SR)) / SR
    ir = rng.standard_normal((len(t), 2)) * (10 ** (-3 * t / seconds))[:, None]
    ir[:int(.012 * SR)] = 0
    ir = signal.sosfilt(sos("bandpass", [200, 5200]), ir, axis=0)
    ir /= np.sqrt((ir ** 2).sum(0))
    return x + amp(wet_db) * signal.fftconvolve(x, ir, axes=0)[:len(x)]


def render(score, notes):
    import numpy as np
    from scipy import signal
    total = int(round(score["duration"] * SR))
    sampler, stems = Sampler(), {}
    short = Counter()
    for n in notes:
        cfg = INST[n["inst"]]
        rel = cfg["release"] if n["release"] is None else n["release"]
        f, shift = sampler.pick(n)
        w = sampler.wave(n["inst"], f, shift, n["hold"] + rel)
        size = min(len(w), int((n["hold"] + rel) * SR))
        if cfg["sustain"] and len(w) < int(n["hold"] * SR * .95):
            short[(n["sec"], n["inst"])] += 1
        at = int(round(n["at"] * SR))
        size = min(size, total - at)
        if size < 64:
            continue
        c = w[:size].copy()
        a = min(int(cfg["attack"] * SR), size // 3)
        r = min(int(rel * SR), int(size * .6))
        c[:a] *= (np.sin(np.linspace(0, np.pi / 2, a)) ** 2)[:, None]
        c[-r:] *= (np.cos(np.linspace(0, np.pi / 2, r)) ** 2)[:, None]
        stem = stems.setdefault(n["sec"], np.zeros((total, 2), "float32"))
        stem[at:at + size] += c * amp(n["vel"])
    mix, trims = np.zeros((total, 2)), {}
    room = score.get("reverb", {})
    for s in score["sections"]:             # 每段先各自校到同一响度，再按 level 抬或压
        if s["id"] not in stems:
            continue
        x = reverb(stems.pop(s["id"]).astype("float64"), room.get("seconds", 1.5), room.get("wet", -13))
        x = signal.sosfilt(sos("highpass", 40, 4), x, axis=0)
        now = lufs(x[int(s["start"] * SR):int(s["end"] * SR)])
        trims[s["id"]] = 0.0 if now is None else BGM_LUFS + s.get("level", 0) - now
        mix += x * amp(trims[s["id"]])
    for a, b, *rest in score["silence"]:    # 写了 "cut" 的才真正切静，否则只是不发新音、留余音
        if "cut" in rest:
            i, j, k = int(a * SR), int(b * SR), int(.02 * SR)
            g = np.ones(total)
            g[i:j] = 0
            g[max(0, i - k):i] = np.linspace(1, 0, i - max(0, i - k))
            mix *= g[:, None]
    end = int(min(1.0, score.get("fade_out", .4)) * SR)
    mix[-end:] *= (np.cos(np.linspace(0, np.pi / 2, end)) ** 2)[:, None]
    for _ in range(4):
        mix *= amp(BGM_LUFS - lufs(mix))
        mix *= limiter_gain(mix, BGM_PEAK)
    return mix, sampler, short


# ───────────────────────── 检查 ─────────────────────────
def check(score, notes, x, sampler, short):
    import numpy as np
    from scipy import signal
    rows, info = [], {}

    def say(level, text):
        rows.append((level, text))
    total, peak = lufs(x), db(true_peak(x).max())
    info["整体"] = {"LUFS": round(total, 2), "真峰 dBTP": round(peak, 2), "音符数": len(notes), "用到的采样": len(sampler.used),
                  "最大变调（半音）": round(sampler.shift, 2)}
    say("✓" if abs(total - BGM_LUFS) < .5 and peak <= BGM_PEAK + .3 else "✗", f"整体 {total:.1f} LUFS，真峰 {peak:.1f} dBTP")
    info["分段"] = []
    for s in score["sections"]:
        seg = x[int(s["start"] * SR):int(s["end"] * SR)]
        l, mine = lufs(seg), [n for n in notes if n["sec"] == s["id"]]
        hz, pw = signal.welch(seg, fs=SR, nperseg=min(16384, len(seg)), axis=0)
        low = pw[hz < 150].sum() / max(pw[(hz >= 150) & (hz <= 2000)].sum(), 1e-20)
        low = 10 * math.log10(max(low, 1e-9))
        insts = sorted({n["inst"] for n in mine})
        info["分段"].append({"段": s["id"], "起": s["start"], "止": s["end"], "情绪": s.get("mood", ""), "BPM": s["bpm"], "调": s.get("key", ""),
                           "和弦": s["chords"], "乐器": [INST[i]["label"] for i in insts],
                           "LUFS": None if l is None else round(l, 1), "低频比中频 dB": round(low, 1)})
        if low > -3:
            say("⚠", f"{s['id']} 低频偏重（150 Hz 以下只比中频低 {-low:.1f} dB）：放轻低音提琴、底鼓，或把它们升高一个八度")
        if len(insts) > 7:
            say("⚠", f"{s['id']} 用了 {len(insts)} 件乐器，容易越叠越满，先试着拿掉两件")
        # 乐句重复：一轮和弦算一句，完全一样的最多连放两遍
        loop = 60 / s["bpm"] * s.get("beats", 4) * s.get("bars_per_chord", 1) * len(s["chords"])
        sigs = []
        for k in range(int((s["end"] - s["start"]) / loop + 1e-6)):
            a = s["start"] + k * loop
            sigs.append(frozenset((round((n["at"] - a) / loop * 192), n["inst"], n["midi"]) for n in mine if a - .02 <= n["at"] < a + loop - .02))
        run = best = 1
        for p, q in zip(sigs, sigs[1:]):
            same = len(p & q) / max(1, len(p | q)) > .97
            run = run + 1 if same and p else 1
            best = max(best, run)
        if best > 2:
            say("⚠", f"{s['id']} 同一句（{loop:.1f} 秒）连放了 {best} 遍。给主要声部多写一两条 rhythm / tones 轮换，或中途换配器")
    levels = [(r["LUFS"] - s.get("level", 0)) for r, s in zip(info["分段"], score["sections"]) if r["LUFS"] is not None]
    if levels and max(levels) - min(levels) > 3:
        say("⚠", f"除去 level 的设定，各段响度还差 {max(levels) - min(levels):.1f} dB")
    # 空洞：音乐突然掉到近乎无声
    quiet, r = [(a - .05, b + .3) for a, b, *_ in score["silence"]], frame_rms(x)
    holes, start = [], None
    for i, v in enumerate(list(r < amp(-50)) + [False]):
        t = i * .05
        ok = any(a <= t < b for a, b in quiet) or t < .1 or t > score["duration"] - 1.2
        if v and not ok:
            start = t if start is None else start
        elif start is not None:
            if t - start >= .145:
                holes.append((round(start, 2), round(t, 2)))
            start = None
    info["空洞"] = holes
    say("✓" if not holes else "⚠", "没有断电一样的空洞" if not holes else
        f"有 {len(holes)} 处掉到近乎无声，最早在 {holes[0][0]}s：加一层很轻的长音垫底；故意留空的写进 silence")
    # 落点
    info["落点"] = []
    for c in score["cues"]:
        near = min(notes, key=lambda n: abs(n["at"] - c["at"]))
        off = (near["at"] - c["at"]) * 1000
        info["落点"].append({"秒": c["at"], "事件": c.get("what", ""), "实际": round(near["at"], 4), "差 ms": round(off, 1), "乐器": INST[near["inst"]]["label"]})
        if abs(off) > 10:
            say("✗", f"落点 {c['at']}s（{c.get('what', '')}）没有音落上，最近的差 {off:+.0f} ms：在 hits 里补一个")
    if score["cues"] and all(abs(c["差 ms"]) <= 10 for c in info["落点"]):
        say("✓", f"{len(score['cues'])} 个落点全部对上（±10 ms）")
    # 段落接缝爆音
    d = np.abs(np.diff(x, axis=0)).max(1)
    for s in score["sections"][1:]:
        i = int(s["start"] * SR)
        near = d[i - int(.003 * SR):i + int(.003 * SR)].max()
        round_ = max(d[i - int(.2 * SR):i - int(.01 * SR)].max(), d[i + int(.01 * SR):i + int(.2 * SR)].max(), 1e-5)
        if near / round_ > 3:
            say("✗", f"{s['id']} 开头 {s['start']}s 可能有爆音")
    for (sec, inst), k in short.items():
        say("⚠", f"{sec} 的{INST[inst]['label']}有 {k} 个音写得比录音还长，后半截会没声：缩短 hold 或换和弦时重新起音")
    info["提示"] = [f"{a} {b}" for a, b in rows]
    return rows, info


def report_md(score, info):
    out = [f"# 配乐检查 · {score.get('title', '')}", "", "数字由程序量出，**好不好听要人听**。", ""]
    out += [f"- {t}" for t in info["提示"]] + ["", "| 段 | 时间 | 情绪 | 速度 / 调 | 和弦 | 乐器 | LUFS | 低频比中频 |", "|---|---|---|---|---|---|---:|---:|"]
    for s in info["分段"]:
        out.append(f"| {s['段']} | {s['起']:.2f}–{s['止']:.2f} | {s['情绪']} | {s['BPM']} / {s['调']} | {' – '.join(s['和弦'])} | {'、'.join(s['乐器'])} | {s['LUFS']} | {s['低频比中频 dB']} dB |")
    if info["落点"]:
        out += ["", "| 落点 | 事件 | 实际起音 | 差 |", "|---:|---|---:|---:|"]
        out += [f"| {c['秒']} | {c['事件']} | {c['实际']} | {c['差 ms']} ms |" for c in info["落点"]]
    out += ["", "## 采样来源", ""]
    out += [f"- {PACKS[p]['name']}：{PACKS[p]['license']}。{PACKS[p]['page']}" for p in info["采样包"]]
    return "\n".join(out) + "\n"


# ───────────────────────── 混到人声下面 ─────────────────────────
def read48(path):
    import numpy as np
    import soundfile as sf
    from scipy import signal
    if not Path(path).exists():
        raise Problem(f"找不到文件：{path}")
    x, rate = sf.read(str(path), dtype="float64", always_2d=True)
    if rate != SR:
        g = math.gcd(rate, SR)
        x = signal.resample_poly(x, SR // g, rate // g, axis=0)
    return np.repeat(x, 2, 1) if x.shape[1] == 1 else x[:, :2]


def mix_down(bgm, voice, sfx, secs, under, lift, target, ceiling):
    import numpy as np
    n = len(voice)
    fit = lambda x: np.vstack([x, np.zeros((max(0, n - len(x)), 2))])[:n]
    bgm = bell(fit(bgm), 840, -3, .4)              # 200–3500 Hz 挖一点，给人声让位
    hop = int(.05 * SR)
    rv = frame_rms(voice)
    talk = rv > amp(db(np.percentile(rv, 90)) - 28)
    if not talk.any():
        raise Problem("人声轨里没有检测到说话")
    pauses, edges = [], np.flatnonzero(np.diff(np.r_[1, talk.astype(int), 1]))
    for a, b in zip(edges[::2], edges[1::2]):      # 大于 0.6 秒的停顿
        if (b - a) * .05 > .6:
            pauses.append((a * .05, b * .05))
    rb = frame_rms(bgm)
    t = np.arange(len(rb)) * .05
    gain = np.zeros(len(rb))
    report = []
    for s in secs:                                  # 每段各自校到「比人声低 under dB」
        m = (t >= s["start"]) & (t < s["end"])
        both = m & talk[:len(t)]
        if both.sum() < 10:
            both = m if not talk[:len(t)][m].any() else both
            gain[m] = db(np.sqrt((rv[talk] ** 2).mean())) - under - db(np.sqrt((rb[both] ** 2).mean()))
            continue
        d = db(np.sqrt((rv[both] ** 2).mean())) - db(np.sqrt((rb[both] ** 2).mean()))
        gain[m] = d - under + s.get("level", 0)
    from scipy.ndimage import uniform_filter1d
    gain = uniform_filter1d(gain, 11)               # 段间 0.5 秒平滑过渡
    for a, b in pauses:                             # 停顿时抬起来，下一句开口前落回去
        up = np.interp(t, [a, a + .15, max(a + .16, b - .7), max(a + .17, b - .1)], [0, 1, 1, 0], left=0, right=0)
        if b >= len(rv) * .05 - .1:
            up = np.interp(t, [a, a + .3], [0, 1], left=0)
        gain += lift * up
    g = amp(0) * 10 ** (np.interp(np.arange(n), (np.arange(len(gain)) + .5) * hop, gain) / 20)
    parts = {"人声": voice, "配乐": bgm * g[:, None]}
    if sfx is not None:
        parts["音效"] = fit(sfx)
    for _ in range(6):                              # 总线：一起推到目标响度，再限幅；分轨吃同一条增益，加起来等于成品
        bus = sum(parts.values())
        k = amp(target - lufs(bus))
        lim = limiter_gain(bus * k, ceiling - .1)
        parts = {a: b * k * lim for a, b in parts.items()}
    rb, rv = frame_rms(parts["配乐"]), frame_rms(parts["人声"])
    for s in secs:
        both = (t >= s["start"]) & (t < s["end"]) & talk[:len(t)]
        if both.sum() >= 10:
            report.append({"段": s["id"], "讲话时配乐比人声": round(db(np.sqrt((rb[both] ** 2).mean())) - db(np.sqrt((rv[both] ** 2).mean())), 1),
                           "目标": -under + s.get("level", 0)})
    return sum(parts.values()), parts, report, pauses


# ───────────────────────── 命令 ─────────────────────────
def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("list")
    p = sub.add_parser("fetch"); p.add_argument("score"); p.add_argument("--yes", action="store_true")
    p = sub.add_parser("render"); p.add_argument("score"); p.add_argument("--out", required=True)
    p = sub.add_parser("mix"); p.add_argument("bgm"); p.add_argument("voice"); p.add_argument("--out", required=True)
    p.add_argument("--score"); p.add_argument("--sfx")
    p.add_argument("--under", type=float, default=17, help="讲话时配乐比人声低多少 dB（默认 17）")
    p.add_argument("--lift", type=float, default=6, help="停顿超过 0.6 秒时配乐抬多少 dB（默认 6）")
    p.add_argument("--lufs", type=float, default=-15); p.add_argument("--peak", type=float, default=-1.5)
    a = ap.parse_args()

    if a.cmd == "list":
        for k, v in INST.items():
            ms = [f["midi"] for f in v["files"] if "midi" in f]
            span = f"{name(min(ms) - 3)}～{name(max(ms) + 3)}" if ms else "无音高"
            have = "已下载" if not missing([k]) else f"{v['size_mb']} MB"
            print(f"{k:13} {v['label']}｜{span}｜{v['pack']}｜{have}{'｜' + v['note'] if v['note'] else ''}")
        return
    if a.cmd == "fetch":
        s = load_score(a.score)
        return fetch(sorted({t["inst"] for sec in s["sections"] for t in sec.get("tracks", []) + sec.get("hits", [])}), a.yes)

    import soundfile as sf
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    if a.cmd == "render":
        score = load_score(a.score)
        notes = expand(score)
        need = missing(sorted({n["inst"] for n in notes}))
        if need:
            raise Problem(f"还缺 {sum(map(len, need.values()))} 个采样，先运行：python3 bgm.py fetch {a.score}")
        x, sampler, short = render(score, notes)
        rows, info = check(score, notes, x, sampler, short)
        info["采样包"] = sorted({u.split("/")[0] for u in sampler.used})
        info["采样"] = sampler.used
        sf.write(str(out / "配乐.wav"), x, SR, subtype="PCM_24")
        (out / "检查.json").write_text(json.dumps(info, ensure_ascii=False, indent=1), encoding="utf-8")
        (out / "检查.md").write_text(report_md(score, info), encoding="utf-8")
        for r in rows:
            print(*r)
        print(f"→ {out / '配乐.wav'}\n→ {out / '检查.md'}\n下一步：让用户听一遍，按他的感受改编曲表，再渲染。")
        return sys.exit(1 if any(r[0] == "✗" for r in rows) else 0)
    voice = read48(a.voice)
    secs = load_score(a.score)["sections"] if a.score else [dict(id="全片", start=0, end=len(voice) / SR)]
    y, parts, rep, pauses = mix_down(read48(a.bgm), voice, read48(a.sfx) if a.sfx else None, secs, a.under, a.lift, a.lufs, a.peak)
    sf.write(str(out / "混音.wav"), y, SR, subtype="PCM_24")
    for k, v in parts.items():
        sf.write(str(out / f"分轨-{k}.wav"), v, SR, subtype="PCM_24")
    l, tp = lufs(y), db(true_peak(y).max())
    for r in rep:
        print("✓" if abs(r["讲话时配乐比人声"] - r["目标"]) <= 1.5 else "⚠", f"{r['段']} 讲话时配乐比人声 {r['讲话时配乐比人声']} dB（目标 {r['目标']}）")
    print("✓" if abs(l - a.lufs) < .5 and tp <= a.peak + .05 else "✗", f"总线 {l:.1f} LUFS，真峰 {tp:.1f} dBTP；长停顿 {len(pauses)} 处")
    print(f"→ {out / '混音.wav'}（另有分轨，加起来等于混音）")


if __name__ == "__main__":
    try:
        main()
    except Problem as e:
        sys.exit(f"✗ {e}")
