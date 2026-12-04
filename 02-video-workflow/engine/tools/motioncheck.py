"""运镜验收：渲完的视频 → 每次运镜的起速、峰值，每段停住的微漂，按阈值标「过/不过」。

用法：
  python3 motioncheck.py 片子.mp4 [--cuts 4.75,10.45] [--skip 15.9,28.2] [--words 词表.json]

  --cuts   硬切时刻（秒，逗号分隔）。不给就按画面突变自动找。
  --skip   故意不按标准的运动（切进来已在刹车、甩出转场、翻牌这类不是运镜的动），给大概时刻，±0.3 s 内的事件不判。
  --offset 视频第 0 秒对应的页面时间（用 render --from 渲的片子要给，例如 31.6）。给了以后 --cuts/--skip/--words 都按页面时间写，报告也按页面时间打印。
  --words  可选，[{"t": 秒, "word": "词"}] 关键词表；给了就报每次运镜峰值离最近关键词多远（标准：峰值在词前 0.4–1.2 s）。

检查阈值：
  运镜（峰值 ≥ 25 px/帧）：起速（15% → 峰值）0.3–0.6 s；峰值 ≤ 60 px/帧。
  小运镜（峰值 8–25）：只查起速 ≥ 0.25 s。
  停住（连续 ≥ 0.5 s 速度 < 1）：微漂中位 0.12–0.6 px/帧（死停 < 0.1 不过）。
测法：480×270 Farneback 光流，相似变换拟合，换算到 1920 宽；底部 18% 不测（字幕）。
"""
import argparse, json, sys
try:
    import cv2
    import numpy as np
except ImportError:
    sys.exit('motioncheck 需要 opencv-python 和 numpy。请在虚拟环境中安装。')

ap = argparse.ArgumentParser()
ap.add_argument('video'); ap.add_argument('--cuts', default=''); ap.add_argument('--skip', default=''); ap.add_argument('--words', default=''); ap.add_argument('--offset', type=float, default=0)
a = ap.parse_args()

cap = cv2.VideoCapture(a.video); fps = cap.get(5) or 30; w, h = 480, 270; hh = int(h * .82)
ys, xs = np.mgrid[0:hh:6, 0:w:6]; px = (xs - w / 2).ravel(); py = (ys - h / 2).ravel()
A = np.zeros((2 * len(px), 4)); A[0::2] = np.c_[px, -py, np.ones_like(px), np.zeros_like(px)]; A[1::2] = np.c_[py, px, np.zeros_like(px), np.ones_like(px)]
prev = None; spd = []; diff = []
while True:
    ok, f = cap.read()
    if not ok: break
    g = cv2.cvtColor(cv2.resize(f, (w, h)), cv2.COLOR_BGR2GRAY)
    if prev is None: spd.append(0); diff.append(0); prev = g; continue
    fl = cv2.calcOpticalFlowFarneback(prev, g, None, .5, 3, 21, 3, 5, 1.1, 0)
    u = fl[:hh:6, ::6, 0].ravel(); v = fl[:hh:6, ::6, 1].ravel()
    (sa, sb, tx, ty), *_ = np.linalg.lstsq(A, np.c_[u, v].ravel(), rcond=None)
    spd.append(np.hypot(tx, ty) * 1920 / w + abs(sa) * 600); diff.append(np.abs(g.astype(float) - prev).mean()); prev = g
if not spd:
    sys.exit('未读到视频帧，请检查输入文件和 OpenCV 编解码支持。')
spd = np.array(spd); diff = np.array(diff); n = len(spd)

cuts = [float(x) - a.offset for x in a.cuts.split(',') if x] or [i / fps for i in range(1, n) if diff[i] > max(18, 6 * np.median(diff[max(0, i - 15):i + 15]))]
for c in cuts:
    i = int(round(c * fps)); spd[max(0, i - 1):i + 2] = 0
s = np.convolve(spd, np.ones(3) / 3, 'same')
skip = [float(x) - a.offset for x in a.skip.split(',') if x]
words = [dict(w, t=w['t'] - a.offset) for w in json.load(open(a.words))] if a.words else []

rows, bad = [], 0
for p in [j for j in range(3, n - 3) if s[j] >= 8 and s[j] == s[max(0, j - 15):j + 16].max()]:
    st = p
    while st > 0 and s[st - 1] > .15 * s[p]: st -= 1
    rise, pk, tp = (p - st) / fps, s[p], p / fps
    if any(abs(tp - k) < .3 or abs(st / fps - k) < .3 for k in skip): rows.append((tp, f'运镜 峰{tp + a.offset:6.2f}s 峰值{pk:5.1f} 起速{rise:.2f}s', '跳过')); continue
    why = []
    if pk >= 25:
        if not .3 <= rise <= .6: why.append(f'起速 {rise:.2f}s 不在 0.3–0.6')
        if pk > 60: why.append(f'峰值 {pk:.0f} > 60（太冲）')
    elif rise < .25: why.append(f'起速 {rise:.2f}s < 0.25（一下子动）')
    if words:
        wd = min(words, key=lambda x: abs(x['t'] - tp - .75)); lead = wd['t'] - tp
        tag = f' 词「{wd["word"]}」在峰后 {lead:+.2f}s'
        if not .4 <= lead <= 1.2: why.append('峰值离词不在 0.4–1.2 s')
    else: tag = ''
    bad += bool(why); rows.append((tp, f'运镜 峰{tp + a.offset:6.2f}s 峰值{pk:5.1f} 起速{rise:.2f}s{tag}', '不过：' + '；'.join(why) if why else '过'))
i = 0
while i < n:
    if s[i] < 1:
        j = i
        while j < n and s[j] < 1: j += 1
        if j - i >= fps * .5:
            m = float(np.median(s[i:j])); ok = .12 <= m <= .6; bad += not ok
            rows.append((i / fps, f'停住 {i / fps + a.offset:6.2f}–{j / fps + a.offset:5.2f}s 微漂中位 {m:.2f}', '过' if ok else ('不过：死停' if m < .12 else '不过：漂太多')))
        i = j
    else: i += 1
print(f'{a.video}  硬切 {", ".join(f"{c + a.offset:.2f}" for c in cuts)}（页面时间，offset {a.offset}）')
for _, txt, v in sorted(rows): print(f'  {txt:44s} {v}')
print(f'不过 {bad} 条'); sys.exit(1 if bad else 0)
