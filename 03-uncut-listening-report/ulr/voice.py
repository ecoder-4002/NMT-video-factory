"""给每句口播配音，存成 voice/<句子id>.wav（edge 是 .mp3）。build 只认这个文件夹。

引擎（--engine，默认 auto：按 qwen → edge → say 的顺序，用第一个能用的）
  qwen  本地 Qwen3-TTS，克隆 Skill 自带的旁白声音（assets/voice/），和示例片同一个声音。
        只支持 Apple 芯片的 Mac。要先建一个虚拟环境装好依赖，再用它的 python 跑这一步：
          python3 -m venv .venv && .venv/bin/pip install mlx-audio==0.5.7 soundfile mlx-whisper
          .venv/bin/python ulr.py voice <工作目录>
        第一次运行会下载约 4.2 GB 的语音模型和约 1.6 GB 的听写模型。
        每句出两遍（--seeds 1,2），听写后挑读得最准的那遍；没装 mlx-whisper 就只出一遍，读不完整的自动重出。
  edge  微软在线语音（pip install edge-tts，要联网），默认 zh-CN-XiaoxiaoNeural
  say   macOS 自带，声音机械，只适合先看草稿
  none  不配音：片子按字数估每句时长

用自己的声音或别的 TTS：按 <句子id>.wav 放进 <工作目录>/voice/（句子 id 见 script.md），
          之后再跑 voice 不会覆盖这些句子（除非 --only 那几句 --force）。
某句读错了：在 story.json 那句加 "say": "只改读法的文字"（数字要和原句一致，check 会核对），
          再跑 voice --only 句子id。
"""
import difflib, json, platform, re, shutil, subprocess, sys
from pathlib import Path
from .common import UlrError, load

ASSETS = Path(__file__).resolve().parent.parent / 'assets' / 'voice'
DIG = '零一二三四五六七八九'
MEASURE = '遍次首个天张位条家岁件'


# ── 读法：把字幕写法改成念出来的写法 ─────────────────────────────
def _under_1e4(n):
    out, zero = '', False
    for u, ch in ((1000, '千'), (100, '百'), (10, '十')):
        q, n = divmod(n, u)
        if q:
            if zero:
                out += '零'
                zero = False
            out += DIG[q] + ch
        elif out:
            zero = True
    if n:
        if zero:
            out += '零'
        out += DIG[n]
    return out


def zh_int(n):
    """41141 → 四万一千一百四十一；2855 → 两千八百五十五；12 → 十二。"""
    n = int(n)
    if n == 0:
        return '零'
    if n >= 10 ** 8:
        y, r = divmod(n, 10 ** 8)
        s = zh_int(y) + '亿' + ('' if r == 0 else ('零' if r < 10 ** 7 else '') + zh_int(r))
    elif n >= 10 ** 4:
        w, r = divmod(n, 10 ** 4)
        s = zh_int(w) + '万' + ('' if r == 0 else ('零' if r < 1000 else '') + _under_1e4(r))
    else:
        s = _under_1e4(n)
    if s.startswith('一十'):
        s = s[1:]
    s = s.replace('二千', '两千')
    if s.startswith('二万'):
        s = '两' + s[1:]
    return s


def _digits(s):
    return ''.join(DIG[int(c)] for c in s)


def _num(s):
    a, _, b = s.partition('.')
    return zh_int(a) + ('点' + _digits(b) if b else '')


def tts_text(t):
    """字幕原文 → 念的文字：数字一律写成汉字，去掉书名号引号，破折号省略号换成停顿。"""
    t = t.replace('——', '，').replace('……', '。').replace('…', '。')
    # 歌名念完紧跟着别的字，中间顿一下；长歌名前面也顿一下（「听了 33 遍，在干嘛呢宝宝们」）
    t = re.sub(r'》(?=[一-鿿])', '》，', t)
    t = re.sub(r'([一-鿿])《(?=[^》]{5,}》)', lambda m: m.group(1) + ('' if m.group(1) in '的叫是到' else '，') + '《', t)
    t = re.sub(r'[《》“”「」]', '', t)
    t = re.sub(r'(?<![A-Za-z])TA(?![A-Za-z])', '他', t)
    t = re.sub(r'(\d),(?=\d{3})', r'\1', t)
    t = re.sub(r'(?<![\d.])(\d{4})\s*年', lambda m: _digits(m.group(1)) + '年', t)
    t = re.sub(r'(\d+(?:\.\d+)?)\s*%', lambda m: '百分之' + _num(m.group(1)), t)
    t = re.sub(r'(?<![A-Za-z.])(\d+)\.(\d+)', lambda m: zh_int(m.group(1)) + '点' + _digits(m.group(2)), t)
    t = re.sub(r'第\s*(\d+)', lambda m: '第' + zh_int(m.group(1)), t)
    t = re.sub(r'(\d+)\s*(?=[月号日点])', lambda m: zh_int(m.group(1)), t)
    t = re.sub(r'(?<![A-Za-z.\d])2\s*(?=[' + MEASURE + ']|分钟|小时)', '两', t)
    t = re.sub(r'(?<![A-Za-z.])\d+', lambda m: zh_int(m.group(0)), t)
    t = re.sub(r'(?<=[一-鿿，。；：、！？])\s+(?=[一-鿿，。；：、！？])', '', t)
    t = re.sub(r'\s+(?=[，。；：、！？])', '', t)
    return t.strip()


def spoken(b):
    return (b.get('say') or '').strip() or tts_text(b['text'])


def numbers_in(s):
    """念法文字里出现的数（汉字数字串），用来核对 say 有没有改数字。"""
    return sorted(re.findall(r'百分之[零一二两三四五六七八九十点]+|[零一二两三四五六七八九十百千万亿点]{2,}', tts_text(s)))


# ── 公共 ──────────────────────────────────────────────────
def _beats(work, only):
    S = load(work / 'story.json')
    bs = [b for b in S['beats'] if not b.get('skip')]
    if only:
        want = set(only.split(','))
        miss = want - {b['id'] for b in bs}
        if miss:
            raise UlrError(f'story.json 里没有这些句子：{"、".join(sorted(miss))}')
        bs = [b for b in bs if b['id'] in want]
    return bs


def _clear_other(out, bid, keep_ext):
    for ext in ('.wav', '.mp3', '.m4a'):
        if ext != keep_ext and (out / (bid + ext)).exists():
            (out / (bid + ext)).unlink()


def _voice_file(out, bid):
    return next((out / (bid + ext) for ext in ('.wav', '.mp3', '.m4a') if (out / (bid + ext)).exists()), None)


def _user_files(out, beats):
    """voice/ 里不是 voice 自己生成的句子（用户自己录的、别的 TTS 的）：大小对不上生成记录的都算。"""
    gf = out / 'takes' / 'generated.json'
    G = json.loads(gf.read_text(encoding='utf-8')) if gf.exists() else {}
    mine = []
    for b in beats:
        f = _voice_file(out, b['id'])
        if f and G.get(b['id']) != [f.name, f.stat().st_size] and not any((out / 'takes').glob(f"{b['id']}_s*.json")):
            mine.append(b['id'])
    return mine


def _mark_generated(out, beats):
    gf = out / 'takes' / 'generated.json'
    gf.parent.mkdir(parents=True, exist_ok=True)
    G = json.loads(gf.read_text(encoding='utf-8')) if gf.exists() else {}
    for b in beats:
        f = _voice_file(out, b['id'])
        if f:
            G[b['id']] = [f.name, f.stat().st_size]
    gf.write_text(json.dumps(G, ensure_ascii=False, indent=1), encoding='utf-8')


def _have(mod):
    try:
        __import__(mod)
        return True
    except Exception:
        return False


def pick_engine():
    if sys.platform == 'darwin' and platform.machine() == 'arm64' and _have('mlx_audio') and _have('soundfile'):
        return 'qwen'
    if shutil.which('edge-tts') or _have('edge_tts'):
        return 'edge'
    if shutil.which('say'):
        return 'say'
    return 'none'


def run(work, engine='auto', voice=None, seeds='1,2', only=None, force=False):
    work = Path(work)
    if engine == 'auto':
        engine = pick_engine()
        print(f'· 自动选择配音引擎：{engine}')
        if engine == 'say':
            print('  ⚠ 只找到 macOS 自带的 say，声音很机械，只适合先看草稿。想要好声音见 SKILL.md「配音」。')
    if engine == 'none':
        print('✓ 不配音。build 时按字数估每句时长。')
        return
    beats = _beats(work, only)
    out = work / 'voice'
    out.mkdir(exist_ok=True)
    mine = _user_files(out, beats)
    if mine and not (force and only):
        beats = [b for b in beats if b['id'] not in mine]
        print(f'· 跳过 voice/ 里你自己放的 {len(mine)} 句：{"、".join(mine)}（要重新生成，用 --only 这几句 --force）')
    if not beats:
        print('✓ 没有要配的句子。')
        return
    if engine == 'qwen':
        _qwen(work, beats, [int(s) for s in str(seeds).split(',') if s.strip()], force)
    elif engine == 'edge':
        _edge(out, beats, voice or 'zh-CN-XiaoxiaoNeural')
    elif engine == 'say':
        _say(out, beats, voice or 'Tingting')
    else:
        raise UlrError(f'不认识的配音引擎：{engine}')
    _mark_generated(out, beats)
    print(f'下一步：python3 ulr.py build {work}')


# ── say / edge ─────────────────────────────────────────────
def _say(out, beats, v):
    if not shutil.which('say'):
        raise UlrError('这台电脑没有 say（只有 macOS 有）。换 --engine edge 或 --engine none')
    for b in beats:
        dst = out / f"{b['id']}.wav"
        subprocess.run(['say', '-v', v, '--file-format=WAVE', '--data-format=LEI16@24000', '-o', str(dst), spoken(b)], check=True)
        _clear_other(out, b['id'], '.wav')
    print(f'✓ say（{v}）配好 {len(beats)} 句，在 {out}。这个声音只适合看草稿。')


def _edge(out, beats, v):
    exe = shutil.which('edge-tts')
    cmd = [exe] if exe else ([sys.executable, '-m', 'edge_tts'] if _have('edge_tts') else None)
    if not cmd:
        raise UlrError('没装 edge-tts。先 pip install edge-tts（要联网），或换 --engine say / none')
    for b in beats:
        dst = out / f"{b['id']}.mp3"
        r = subprocess.run(cmd + ['--voice', v, '--text', spoken(b), '--write-media', str(dst)], capture_output=True, text=True)
        if r.returncode:
            raise UlrError(f"edge-tts 失败（{b['id']}）：{r.stderr.strip()[-300:]}")
        _clear_other(out, b['id'], '.mp3')
    print(f'✓ edge-tts（{v}）配好 {len(beats)} 句，在 {out}')


# ── qwen：克隆自带的旁白声音，多出几遍挑最准的 ─────────────────────
SAMP = dict(temperature=0.9, top_k=50, top_p=1.0, repetition_penalty=1.05, sub_temperature=0.9, sub_top_k=50, sub_top_p=1.0, min_new_tokens=2)
QWEN_HELP = ('qwen 配音要在 Apple 芯片的 Mac 上，用装好依赖的虚拟环境来跑：\n'
             '  python3 -m venv .venv && .venv/bin/pip install mlx-audio==0.5.7 soundfile mlx-whisper\n'
             '  .venv/bin/python ulr.py voice <工作目录>\n'
             '装不了就换 --engine edge（要联网）。')


def _norm_for_compare(s):
    s = re.sub(r'[^一-鿿A-Za-z]', '', tts_text(s)).lower()
    try:
        from pypinyin import lazy_pinyin
        return [p for p in lazy_pinyin(s) if p.strip()]
    except Exception:
        return list(s)


def _n_units(s):
    return len(re.findall(r'[一-鿿]', s)) + 2 * len(re.findall(r'[A-Za-z]+', s))


def _trim(np, x, sr):
    """去掉首尾静音（−45 dBFS 以下），留 60 ms 头、150 ms 尾，各带 10 ms 淡入淡出。"""
    idx = np.flatnonzero(np.abs(x) > 10 ** (-45 / 20))
    if not len(idx):
        return x, 0.0
    a, z = max(0, idx[0] - int(.06 * sr)), min(len(x), idx[-1] + int(.15 * sr))
    y = x[a:z].astype('float32').copy()
    f = int(.01 * sr)
    y[:f] *= np.linspace(0, 1, f, dtype='float32')
    y[-f:] *= np.linspace(1, 0, f, dtype='float32')
    return y, (idx[-1] - idx[0]) / sr


def _qwen(work, beats, seeds, force):
    if not (sys.platform == 'darwin' and platform.machine() == 'arm64'):
        raise UlrError('这台电脑不是 Apple 芯片的 Mac，跑不了 qwen。' + QWEN_HELP.split('\n')[-1])
    try:
        import numpy as np
        import soundfile as sf
        from . import qtts
    except Exception as e:
        raise UlrError(f'缺依赖（{e}）。\n' + QWEN_HELP)
    try:
        import mlx_whisper
    except Exception:
        mlx_whisper = None
    if not seeds:
        seeds = [1]
    if mlx_whisper is None and len(seeds) > 1:
        print('  · 没装 mlx-whisper，每句只出一遍；读不完整、语速不对的句子自动换种子重出')
        seeds = seeds[:1]
    out = work / 'voice'
    takes = out / 'takes'
    takes.mkdir(parents=True, exist_ok=True)
    ref_text = (ASSETS / 'ref.txt').read_text(encoding='utf-8').strip()
    tf = takes / 'transcripts.json'
    trans = json.loads(tf.read_text(encoding='utf-8')) if tf.exists() else {}
    state = {'m': None, 'ref': None, 'codes': None}

    def gen(b, text, seed):
        f = takes / f"{b['id']}_s{seed}.wav"
        meta = takes / f"{b['id']}_s{seed}.json"
        if f.exists() and meta.exists() and not force:
            M = json.loads(meta.read_text(encoding='utf-8'))
            if M.get('text') == text:
                return f, M
        if state['m'] is None:
            print('  · 载入语音模型（第一次会下载约 4.2 GB）…', flush=True)
            state['m'] = qtts.load(qtts.BASE_REPO)
            state['ref'] = qtts.load_ref(str(ASSETS / 'ref.wav'))
        r = qtts.synth(state['m'], text, seed=seed, non_streaming=False, ref_audio=state['ref'], ref_text=ref_text,
                       ref_codes=state['codes'], max_tokens=int(12.5 * (2.0 + len(text) / 2.0)), **SAMP)
        state['codes'] = r['ref_codes']
        y, speech = _trim(np, np.asarray(r['audio'], dtype='float32'), qtts.SR)
        sf.write(str(f), y, qtts.SR, subtype='PCM_16')
        M = dict(text=text, seed=seed, eos=bool(r['hit_eos']), speech_s=round(float(speech), 3))
        meta.write_text(json.dumps(M, ensure_ascii=False), encoding='utf-8')
        trans.pop(f.name, None)
        return f, M

    def sane(text, M):
        per = M['speech_s'] / max(1, _n_units(text))
        return M['eos'] and .1 <= per <= .42

    def asr(f):
        if f.name not in trans:
            trans[f.name] = mlx_whisper.transcribe(str(f), path_or_hf_repo='mlx-community/whisper-large-v3-turbo', language='zh',
                                                   initial_prompt='以下是普通话的句子。')['text']
            tf.write_text(json.dumps(trans, ensure_ascii=False, indent=1), encoding='utf-8')
        return trans[f.name]

    pf = out / 'picks.json'
    picks = json.loads(pf.read_text(encoding='utf-8')) if pf.exists() else {}
    flagged = []
    for b in beats:
        text = spoken(b)
        cands = [gen(b, text, s) for s in seeds]
        if mlx_whisper is None:
            s = seeds[-1]
            while not sane(text, cands[-1][1]) and s < seeds[-1] + 3:
                s += 1
                cands.append(gen(b, text, s))
            f, M = next(((f, M) for f, M in cands if sane(text, M)), cands[-1])
            best = dict(file=f.name, sim=None, asr=None, ok=sane(text, M))
        else:
            want = _norm_for_compare(text)
            scored = []
            for f, M in cands:
                said = asr(f)
                sim = difflib.SequenceMatcher(None, want, _norm_for_compare(said)).ratio()
                scored.append((sim + (0 if sane(text, M) else -.2), sim, f, said))
            scored.sort(key=lambda x: -x[0])
            _, sim, f, said = scored[0]
            best = dict(file=f.name, sim=round(sim, 3), asr=said, ok=sim >= .9)
        shutil.copy2(f, out / f"{b['id']}.wav")
        _clear_other(out, b['id'], '.wav')
        best['text'] = text
        picks[b['id']] = best
        if not best['ok']:
            flagged.append(b['id'])
        print(f"  {b['id']}  {best['file']}" + (f"  相似度 {best['sim']}" if best['sim'] is not None else '') +
              ('' if best['ok'] else '  ← 要听一下'), flush=True)
    pf.write_text(json.dumps(picks, ensure_ascii=False, indent=1), encoding='utf-8')
    print(f'✓ qwen 配好 {len(beats)} 句，在 {out}（每句选中的那遍记在 voice/picks.json）')
    if flagged:
        print(f'  ⚠ {len(flagged)} 句可能读得不对：{"、".join(flagged)}。看 picks.json 里的 asr（听写结果）和 text 差在哪：\n'
              '    多半是生僻字、英文或谐音。给那句加 "say" 换个读法（比如英文拆开、字换成同音字），再 voice --only 这几句。')
