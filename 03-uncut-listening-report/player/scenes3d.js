// 年度听歌报告 · 未删减版 · 镜头配方
// 每句口播（story.json 的一个 beat）按 scene / focus.stage 选一个配方，配方只读真实数据：
//   数字一律来自 story.json（focus 或 data），落定时刻对 TIMING.music.hits（音画同源）。
// 一期只有一个世界：这一年的螺旋。镜头在螺旋周围走，同一组镜头按绝对时间连续漂移，换组时飞过去。
import * as E from './stage3d.js';
const { S, D, TM, YEAR, W, H, FOV, clamp, ease, R, RO, lerp, add3, sub3, len3, norm3, cross3, rnd, gauss, mix, mul, fmt, hashStr,
  CREAM, AMBER, GOLD, RED, COLD, ICE, PINK, GRAY, WHITE, pose, orbit, dolly, WIDE, front, basis, starText, counter, morph, points, ringList,
  DAYS, NDAYS, DAYI, posOf, outOf, monthY, mOf, dOf, inYear, RAD, TURN, Y0, STREAK, BT, HITS, hit, LAND, addShot, finalizeShots,
  appear, reportCard, reportPixels, SUB_TOP } = E;

const PI = Math.PI, DEG = PI / 180;
const R5 = (t, a, d) => E.ease5(clamp((t - a) / d));
const MS = m => `${YEAR}-${String(m + 1).padStart(2, '0')}`;
const monthMin = m => (D.monthly || {})[MS(m)];
const LASTM = DAYS.length ? mOf(DAYS[DAYS.length - 1][0]) : 11;
const arr = fn => Array.from({ length: 12 }, (_, m) => fn(m));
const T = x => x ?? 1e9;
const drift = (p, dt, deg = 1.2, push = .004) => orbit(dolly(p, clamp(push * dt, -.6, .6)), deg * dt);
const side = (az, ty, dist, elev = 8, ex = {}) => { const a = az * DEG, e = elev * DEG;
  return pose([dist * Math.cos(e) * Math.sin(a), ty + dist * Math.sin(e), dist * Math.cos(e) * Math.cos(a)], [0, ty, 0], { focus: dist, ap: 12, ...ex }); };
/** 有主体（数字、星字）的镜头怎么漂：整个机位绕主体所在的竖轴转、朝主体推。主体在画面上不动，螺旋和星空在后面走视差。
 *  （绕远处的看点转，近处的字几秒就漂出画——这是第一版的毛病） */
const hold = (P0, c, deg = 1, push = .004) => dt => E.orbitAbout(E.pushTo(P0, c, clamp(push * dt, -.35, .35)), c, deg * dt);
function plAt(p, w) { const { rx, uy } = basis(p.pos, w), dist = len3(sub3(w, p.pos)); return { c: w, rx, uy, dist, pxW: 2 * dist * Math.tan((p.fov ?? FOV) * PI / 360) / H }; }
const offs = (pl, dx, dy) => ({ ...pl, c: add3(add3(pl.c, pl.rx, dx * pl.pxW), pl.uy, dy * pl.pxW) });
/** 第 m 个月那一圈上、在机位 p 画面右侧边缘的点（挂月份小字用） */
function ringPt(m, p, k = 1.07) {
  const fw = norm3(sub3(p.tgt, p.pos)), rd = norm3(cross3(fw, [0, 1, 0]));
  const th = Math.atan2(rd[2], rd[0]); let f = ((th + PI / 2) / (2 * PI)) % 1; if (f < 0) f += 1;
  return [rd[0] * RAD * k, Y0 + (m + f) * TURN, rd[2] * RAD * k];
}
const landAt = bt => (hit('land', bt.id) || {}).t ?? bt.start + .8;
const flashC = (col, t, tl, k = .8) => mul(col, 1 + k * (t > tl ? Math.exp(-(t - tl) / .3) : 0));
const md = d => `${+String(d).slice(5, 7)}.${String(d).slice(8, 10)}`;
const hm = at => String(at || '').slice(11, 16);
const short = (s, n = 13) => (s = String(s || ''), [...s].length > n ? [...s].slice(0, n - 1).join('') + '…' : s);
const CN = ['一', '二', '三', '四', '五'];
const warmL = 'rgba(255,226,186,.9)', coldL = 'rgba(190,210,255,.92)', coldG = 'rgba(120,150,255,.5)';
// 一颗「歌星」：几十颗星从 from 聚到 at 成一个亮点
function coreStar(at, from, seed, col = WHITE, n = 46) {
  const r = rnd(seed); return morph(Array.from({ length: n }, () => ({ a: add3(from, [gauss(r) * .2, gauss(r) * .1, gauss(r) * .2]), b: add3(at, norm3([gauss(r), gauss(r), gauss(r)]), Math.abs(gauss(r)) * .07),
    ca: mul(AMBER, .3), cb: mul(col, .8 + r() * .7), s: .02, sb: .028 + r() * .03, delay: r() })), { span: .6, twinkle: .25 });
}
// 心形：n 颗星，屏幕上 sizePx 大
function heartList(pl, c, sizePx, n, col, seed) {
  const r = rnd(seed), s = sizePx * pl.pxW / 32, out = [];
  for (let i = 0; i < n; i++) { const a = i / n * 2 * PI, x = 16 * Math.sin(a) ** 3, y = 13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a);
    out.push({ a: c, b: add3(add3(c, pl.rx, x * s), pl.uy, y * s), ca: mul(WHITE, .8), cb: mul(col, .8 + r() * .5), s: .018 * pl.dist / 7, sb: (.024 + r() * .014) * pl.dist / 7, delay: r() * .3 }); }
  return out;
}
const unitLabel = (text, pl, wPx, hPx, t0, ex = {}) => t => ({ text, w: add3(pl.c, pl.rx, (wPx / 2 + 22) * pl.pxW), dx: 0, dy: -hPx * .02, size: Math.round(clamp(hPx * .3, 30, 46)), font: 'sans', weight: 600, align: 'left', color: warmL, ...appear(t, t0), ...ex });

// ─── 调度状态 ────────────────────────────────────────────────
const CACHE = new Map(), once = (k, fn) => { if (!CACHE.has(k)) CACHE.set(k, fn()); return CACHE.get(k); };
let PREV = null;                 // 上一个加进去的镜头
let BASEW = {};                  // 之后所有镜头默认带的世界状态（例如「下半年变冷」从断线那句起一直保留）
const SB = Object.fromEntries(S.beats.map(b => [b.id, b]));
const ORDER = TM.beats.filter(b => SB[b.id]);
const RUN = {}; ORDER.forEach((b, i) => { const s = SB[b.id], p = i ? SB[ORDER[i - 1].id] : null;
  const same = p && p.scene === s.scene && (p.focus?.stage ?? '') === (s.focus?.stage ?? ''); RUN[b.id] = same ? { idx: RUN[ORDER[i - 1].id].idx + 1 } : { idx: 0 }; });
ORDER.forEach((b, i) => { let j = i; while (j + 1 < ORDER.length && RUN[ORDER[j + 1].id].idx > 0) j++; RUN[b.id].n = RUN[ORDER[j].id].idx + 1; });   // n：这一串同类句子一共几句
const runStart = (key, bt) => PREV && PREV.key === key ? PREV.g0 : bt.start;
const FOC = (scene, stage) => (S.beats.find(b => b.scene === scene && (!stage || b.focus?.stage === stage)) || {}).focus || null;
const DROP = (() => { const f = FOC('spiral', 'drop'); return f?.month ? mOf(f.month + '-01') : null; })();
const PEAKM = (() => { const f = FOC('spiral', 'peak_month'); return f?.month ? mOf(f.month + '-01') : null; })();
const coolA = (k = 1) => arr(m => DROP != null && m >= DROP ? k : 0);

// ─── A：开场、底账、标题 ───────────────────────────────────────
function sOpen(bt, f) {
  if (f.stage === 'app') {
    const card = once('card', () => reportCard(4.6)), CP = [0, .4, 9], P0 = pose([1.0, 1.1, 17.6], CP, { focus: 8.7, ap: 14 });
    return { start: 0, key: 'app', land: t => drift(P0, t, -1.6, .008), world: () => ({ uGain: 0, uReveal: -5 }), sky: () => ({ gain: .55 }),
      update: (t, w) => card.place(CP).face(P0.pos).show({ o: R(t, .1, .7) * w, sheen: ((t * .5) % 1.5) * 1.8 - .4, bright: .44 }),
      labels: t => [{ text: '年度报告 · 生成中' + '·'.repeat(1 + Math.floor(t * 2.4) % 3), y: 128, size: 24, font: 'mono', ls: .2, color: 'rgba(255,235,250,.72)', glow: 'rgba(200,140,255,.5)', ...appear(t, .5) }] };
  }
  if (f.stage === 'ledger') {   // 底账早就写完了：硬切到黑，整条螺旋（每天缩成一个结）慢慢亮起
    const cutT = PREV && PREV.key === 'app' ? Math.min(bt.start, (BT[PREV.id]?.end ?? bt.start) + .12) : bt.start;
    const P0 = side(15, .3, 30, 10, { focus: 30, ap: 6 });
    return { start: cutT, cut: PREV?.key === 'app', key: 'ledger', land: t => drift(P0, t - cutT, 1.6, .01),
      world: t => ({ uGain: .62 * R(t, cutT + .25, 2.4), uSpread: 0 }), sky: t => ({ gain: .8 * R(t, cutT + .2, 2) }) };
  }
  // scan：镜头从一月爬到十二月，笔头把每一天过一遍
  const d = bt.end - bt.start, P0 = side(40, -5, 13, 6, { focus: 13, ap: 14 });
  return { key: 'scan', fly: 1.0,
    land: t => { const k = ease(clamp((t - bt.start) / (d + .6))), y = lerp(-5, 5.4, k); return orbit({ ...P0, pos: [P0.pos[0], y + 13 * Math.sin(6 * DEG), P0.pos[2]], tgt: [0, y, 0] }, 55 * k); },
    world: t => ({ ...BASEW, uPen: lerp(-2, NDAYS + 2, clamp((t - bt.start - .1) / (d - .1))), uPenAmt: 1.6, uPenTrail: .22, uGain: 1.05 }) };
}
function sLedger(bt, f) {
  const P0 = side(20, .3, 23, 14, { focus: 12, ap: 6 }), g0 = runStart('count', bt), pl = front(P0, 0, .64, 12), hd = hold(P0, pl.c, 1.1), land = t => hd(t - g0);
  const v = +f.value || 0, cnt = counter({ color: f.stage === 'minutes' ? GOLD : CREAM }), hPx = 150;
  const unit = { days: '天', listened: '天', minutes: '分钟' }[f.stage] || '';
  let val, world, tl;
  if (f.stage === 'days') { const a = bt.start + .15, b = bt.end - .35; tl = b;
    val = t => v * clamp((t - a) / (b - a));
    world = t => ({ uSpread: 0, uGain: .9, uPen: lerp(-1, NDAYS - 1, clamp((t - a) / (b - a))), uPenAmt: 1.5 * (1 - R(t, b + .2, .6)), uPenTrail: .55 }); }
  else if (f.stage === 'listened') { tl = bt.start + .9;
    val = t => v * RO(t, bt.start - .1, 1.0);
    world = t => ({ uSpread: 0, uGain: .95, uEmpty: 1 + 2.2 * R(t, bt.start + .2, .6), uPenTrail: .55, uPen: NDAYS + 5 }); }
  else { tl = landAt(bt);
    val = t => v * RO(t, tl - .9, .9);
    world = t => ({ uSpread: R(t, tl - .5, 1.4), uGain: 1 + .25 * R(t, tl - .5, 1.4), uPenTrail: .55 * (1 - R(t, tl, 1)), uPen: NDAYS + 5 }); }
  const col = f.stage === 'minutes' ? GOLD : CREAM;
  const ul = unitLabel(unit, pl, cnt.width(fmt(v), hPx), hPx, tl - .2);
  return { key: 'count', g0, land, world,
    update: (t, w) => cnt.put(fmt(val(t)), pl, hPx, w * R(t, bt.start - .25, .3), flashC(col, t, tl)),
    labels: t => [ul(t)] };
}
function sStreak(bt, f) {
  if (!STREAK) return sHold(bt, f);
  const a = STREAK.a, b = Math.min(STREAK.b, NDAYS), mA = mOf(DAYS[a][0]), mB = mOf(DAYS[b - 1][0]);
  const ty = (monthY(mA) + monthY(mB)) / 2, span = (mB - mA + 1) * TURN;
  const P0 = side(-25, ty + .8, Math.max(14, span * 1.1 + 8), 18, { focus: 11, ap: 8 });
  const t0 = bt.start + .3, t1 = bt.end - .7, k = t => ease(clamp((t - t0) / (t1 - t0)));
  const pl = front(P0, 0, .66, 11), cnt = counter({ color: GOLD }), hPx = 150, ul = unitLabel('天', pl, cnt.width(String(f.days), hPx), hPx, t1 - .2), hd = hold(P0, pl.c, 1.3, .006);
  return { key: 'streak', land: t => hd(t - bt.start),
    world: t => ({ uStreak: R(t, t0 - .2, .4), uStreakA: a, uStreakB: a + (b - a) * k(t), uPen: a + (b - a) * k(t), uPenAmt: 1.6 * (1 - R(t, t1 + .2, .5)), uStar: .75, uMA: arr(m => m >= mA && m <= mB ? 1 : .5) }),
    update: (t, w) => cnt.put(fmt(f.days * k(t)), pl, hPx, w * R(t, t0 - .3, .3), flashC(GOLD, t, t1)),
    labels: t => [ul(t)] };
}
function sTitle(bt, f) {
  const th = (hit('title') || {}).t ?? bt.end + .05, P0 = pose([0, 1.4, 27], [0, .6, 0], { focus: 11, ap: 14 });
  const pl = front(P0, 0, .1, 11), txt = starText(f.text || '未删减版', pl, { hPx: 220, maxPx: 780, weight: 900, col: GOLD, gain: .9 }), hd = hold(P0, pl.c, -.8, .006);
  return { key: 'title', land: t => hd(t - bt.start), world: t => ({ ...BASEW, uGain: .55 - .15 * R(t, bt.start, 1.5) }), sky: () => ({ gain: .9 }),
    update: (t, w) => txt.show(R5(t, bt.start + .1, th - bt.start + .15), w, 1 + .8 * (t > th ? Math.exp(-(t - th) / .3) : 0)),
    labels: t => [{ text: `UNCUT · ${YEAR}`, y: 800, size: 26, font: 'mono', ls: .45, color: 'rgba(255,214,150,.8)', ...appear(t, th - .2) }] };
}

// ─── B：这一年的曲线 ──────────────────────────────────────────
function sSpiral(bt, f) {
  const wb = { ...BASEW }, st = f.stage, run = RUN[bt.id];
  if (st === 'prev') return sPrev(bt, f) || sSpiral(bt, { stage: 'all' });
  if (st === 'h1') {
    const P0 = side(-20, -3.2, 22, 9, { ap: 10 }), g0 = runStart('h1', bt);
    return { key: 'h1', g0, land: t => drift(P0, t - g0, 1.2, .004), world: () => ({ ...wb, uMA: arr(m => m < 6 ? 1 : .22), uMB: arr(m => m < 6 ? .25 : 0), uGain: 1.1 }),
      labels: t => [0, 1, 2, 3, 4, 5].filter(m => monthMin(m) != null).map(m => ({ text: `${m + 1}月  ${fmt(monthMin(m))}`, key: 'h1' + m, w: ringPt(m, P0), dx: 18, dy: -14, size: 26, color: warmL, ...appear(t, g0 + .5 + m * .15) })) };
  }
  if (st === 'peak_month' && f.month) {
    const m = mOf(f.month + '-01'), P0 = side(15, monthY(m) - .6, 18, 24, { focus: 11, ap: 8 }), pl = front(P0, 0, .7, 11), v = monthMin(m) || 0, cnt = counter({ color: GOLD }), tl = landAt(bt), hPx = 140;
    const ul = unitLabel('分钟', pl, cnt.width(fmt(v), hPx), hPx, tl - .2);
    const hd = hold(P0, pl.c, 1.4, .005);
    return { key: 'pm', land: t => hd(t - bt.start), world: () => ({ ...wb, uMA: arr(k => k === m ? 1 : .2), uMB: arr(k => k === m ? .7 : 0) }),
      update: (t, w) => cnt.put(fmt(v * RO(t, tl - .9, .9)), pl, hPx, w * R(t, tl - 1, .3), flashC(GOLD, t, tl)),
      labels: t => [{ text: `${m + 1}月`, w: offs(pl, 0, 125).c, center: true, dx: 0, dy: 0, size: 32, ls: .2, color: warmL, ...appear(t, bt.start + .2) }, ul(t)] };
  }
  if (st === 'peak_day' && DAYI[f.day] != null) return sPeakDay(bt, f, wb);
  if ((st === 'drop' || st === 'drop_run') && DROP != null) {
    const dm = DROP, bd = DAYS.findIndex(([d]) => mOf(d) >= dm), P0 = side(30, monthY(dm) - .2, 17, 8, { ap: 10 }), g0 = runStart('drop', bt);
    if (st === 'drop') {
      const ts = (hit('snap') || {}).t ?? bt.start - .05;
      BASEW = { ...BASEW, uMC: coolA(1), uBreak: 1, uBreakDay: bd - .5 };
      return { key: 'drop', g0, land: t => drift(P0, t - g0, 1.0, .004),
        world: t => ({ ...wb, uBreakDay: bd - .5, uBreak: R(t, ts, .25), uMC: coolA(R(t, ts, 1.2)), uMA: arr(m => m >= dm ? .8 : 1) }) };
    }
    const ms = (f.months || []).map(x => mOf(x + '-01')), n = Math.max(1, ms.length), d = bt.end - bt.start, tk = ms.map((_, k) => bt.start + .15 + k * (d - .5) / n);
    return { key: 'drop', g0, land: t => drift(P0, t - g0, 1.0, .004),
      world: t => ({ ...wb, uMB: arr(m => { const k = ms.indexOf(m); return k < 0 || t < tk[k] ? 0 : .3 + .9 * Math.exp(-(t - tk[k]) / 1.1); }), uMA: arr(m => m >= dm ? (ms.includes(m) ? 1 : .55) : .45) }),
      labels: t => ms.map((m, k) => ({ text: `${m + 1}月  ${fmt(monthMin(m) || 0)}`, w: ringPt(m, P0), dx: 18, dy: -14, size: 28, color: coldL, glow: coldG, ...appear(t, tk[k] - .1) })) };
  }
  if (st === 'last' && f.month) {
    const m2 = mOf(f.month + '-01'), pm = PEAKM ?? m2, ty = (monthY(pm) + monthY(m2)) / 2, P0 = side(-15, ty, Math.max(17, Math.abs(monthY(m2) - monthY(pm)) * 1.1 + 12), 8, { ap: 10 });
    const L = (m, col, glow, t0) => t => monthMin(m) == null ? null : ({ text: `${m + 1}月  ${fmt(monthMin(m))}`, w: ringPt(m, P0), dx: 18, dy: -14, size: 30, color: col, glow, ...appear(t, t0) });
    const la = L(pm, 'rgba(255,214,150,.95)', undefined, bt.start + .3), lb = L(m2, coldL, coldG, bt.start + .9);
    return { key: 'last', land: t => drift(P0, t - bt.start, 1.2, .004), world: () => ({ ...wb, uMA: arr(k => k === m2 || k === pm ? 1 : .22), uMB: arr(k => k === pm ? .55 : k === m2 ? .7 : 0) }),
      labels: t => [la(t), lb(t)].filter(Boolean) };
  }
  if (st === 'halves') {
    const which = run.n >= 2 ? (run.idx === 0 ? 1 : 2) : 0, cold = DROP != null;
    const P0 = side(-30, which === 2 ? 3.2 : which === 1 ? -3.3 : .3, which ? 15 : 21, 6, { ap: 10 }), g0 = runStart('halves', bt);
    return { key: 'halves' + which, fly: 1.6, land: t => drift(P0, t - bt.start, 1.3, .004),
      world: () => ({ ...wb, uMA: arr(m => which === 0 ? 1 : which === 1 ? (m < 6 ? 1 : .22) : (m >= 6 ? 1 : .22)), uMB: arr(m => m < 6 ? (which !== 2 ? .35 : 0) : (which !== 1 ? .3 : 0)), uMC: arr(m => cold && m >= 6 ? 1 : 0) }),
      labels: t => [which !== 2 && { text: '1–6 月', w: ringPt(2, P0), dx: 18, dy: -14, size: 28, color: warmL, ...appear(t, bt.start + .3) },
        which !== 1 && { text: '7–12 月', w: ringPt(Math.min(9, LASTM), P0), dx: 18, dy: -14, size: 28, color: cold ? coldL : warmL, glow: cold ? coldG : undefined, ...appear(t, bt.start + .3) }].filter(Boolean) };
  }
  // all（以及缺数据时）：侧面看整条螺旋
  const P0 = side(0, .3, 25, 12, { ap: 10 });
  return { key: 'b-all', land: t => drift(P0, t - bt.start, 2.6, .004), world: () => ({ ...wb, uGain: 1.15 }),
    labels: t => [0, 3, 6, 9, 11].filter(m => m <= LASTM).map((m, j) => ({ text: `${m + 1}月`, w: ringPt(m, P0), dx: 16, dy: -12, size: 24, color: 'rgba(255,226,186,.78)', ...appear(t, bt.start + .4 + j * .12) })) };
}
function sPrev(bt, f) {
  const ym = D.year_minutes || {}, ys = Object.keys(ym).filter(y => +y < YEAR && ym[y] > 0).sort().slice(-2);
  if (!ys.length) return null;
  const P0 = pose([0, 24, 44], [0, -.5, -7], { focus: 46, ap: 8 }), cur = ym[YEAR] || DAYS.reduce((a, [, v]) => a + v, 0);
  const XS = 10.35, cols = ys.map((y, j) => ({ year: y, total: ym[y], cx: ys.length === 1 ? -11.2 : (j ? 11.2 : -11.2) })).concat([{ year: String(YEAR), total: cur, cx: 0, me: true }]);
  const tDraw0 = bt.start + .3, tCount = bt.start + 1.0, tEnd = bt.end - .3, rate = Math.max(...cols.map(c => c.total)) / Math.max(.8, tEnd - tCount);
  for (const c of cols) {
    if (!c.me) c.m = once('ghost' + c.year, () => { const r = rnd(+c.year), n = Math.min(24000, Math.round(c.total / (E.UNIT * 2))), list = [];
      for (let i = 0; i < n; i++) { const u = r(), th = -PI / 2 + u * 24 * PI, b = [c.cx + RAD * Math.cos(th) + gauss(r) * .25, Y0 + u * 12 * TURN + gauss(r) * .12, -15 + RAD * Math.sin(th) + gauss(r) * .25];
        list.push({ a: add3(b, [0, -.28, 0]), b, ca: mul(mix(CREAM, AMBER, .3), .55), cb: mul(mix(COLD, CREAM, r() * .6), (.12 + r() * .25) * .8), s: .022, sb: .014 + r() * .014, delay: clamp(u + (r() - .5) * .03), fa: 0, fb: 1 }); }
      return morph(list, { span: .09, land: .01 }); });
    const wpt = c.me ? [0, 10.1, -2] : [Math.sign(c.cx) * XS, 10.3, -15];
    c.pl = plAt(P0, wpt); c.cnt = counter({ color: c.me ? AMBER : [.72, .8, 1], gain: c.me ? .8 : .56 }); c.hPx = (c.me ? 1.4 : 1.48) / c.pl.pxW; c.w = wpt;
    c.lock = tCount + c.total / rate;
  }
  return { key: 'prev', land: t => drift(P0, t - bt.start, .8, .004), world: () => ({ ...BASEW, uGain: 1.25 }), sky: () => ({ gain: 1.05 }),
    update: (t, w) => { for (const c of cols) { if (c.m) c.m.show(clamp((t - tDraw0) / 1.5), w);
      c.cnt.put(fmt(Math.min(c.total, rate * Math.max(0, t - tCount))), c.pl, c.hPx, w * R(t, tCount - .15, .22), flashC(c.me ? AMBER : [.72, .8, 1], t, c.lock, .7)); } },
    labels: t => cols.map(c => ({ text: c.year, w: add3(c.w, [0, 1.9, 0]), center: true, dx: 0, dy: -18, size: 34, color: c.me ? 'rgba(255,214,160,.95)' : 'rgba(214,224,255,.9)', glow: c.me ? undefined : coldG, ...appear(t, tCount - .1) })) };
}
function sPeakDay(bt, f, wb) {
  const day = f.day, p = posOf(day), o = outOf(day), tg = [-o[2], 0, o[0]], dir = norm3(add3(o, tg, .55));
  const P0 = pose(add3(add3(p, dir, 5.2), [0, 1.5, 0]), add3(p, [0, .2, 0]), { focus: 5.6, ap: 18 }), g0 = runStart('pday', bt), pl = plAt(P0, p);
  const sh = { key: 'pday', g0, land: t => drift(P0, t - g0, .9, .006), world: () => ({ ...wb, uPen: DAYI[day], uPenAmt: 1.7, uMA: arr(k => k === mOf(day) ? 1 : .6) }) };
  const dl = t => ({ text: `${mOf(day) + 1} 月 ${dOf(day)} 日`, key: 'pday-d', w: p, center: true, dx: 0, dy: -205, size: 38, ls: .12, color: warmL, ...appear(t, g0 + .3) });
  if (f.hours == null) return { ...sh, labels: t => [dl(t)] };
  const lit = clamp(Math.round(f.hours), 0, 24), t0 = bt.start + .15, tl = t0 + 1.3;
  const ticks = ringList(pl, 215, 24, { col: AMBER });
  const base = points(ticks.map(q => ({ p: q.p, c: mul(GRAY, 1.6), s: q.s })), { twinkle: .1 });
  const on = morph(ticks.slice(0, lit).map((q, i) => ({ a: q.p, b: q.p, ca: mul(GRAY, 1.6), cb: mul(GOLD, 1.1), s: q.s, sb: q.s * 1.5, delay: i / Math.max(1, lit) })), { span: .15 });
  const cnt = counter({ color: GOLD }), cpl = offs(pl, 0, 330), hPx = 110, ul = unitLabel('小时', cpl, cnt.width(f.hours.toFixed(1), hPx), hPx, tl - .2);
  return { ...sh, update: (t, w) => { base.show(w * R(t, t0 - .2, .4)); on.show(clamp((t - t0) / 1.3), w);
      cnt.put((f.hours * clamp((t - t0) / 1.3)).toFixed(1), cpl, hPx, w * R(t, t0 - .2, .3), flashC(GOLD, t, tl)); },
    labels: t => [dl(t), ul(t)] };
}

// ─── 标签：上一镜退后、压暗，星环亮起，名字由星聚成 ───────────────────────
/** 标签名宽过 6 个汉字就拆两行（星字太小就拼不出笔画）：汉字算 1 个宽，字母、数字、符号算半个。
 *  优先断在「的」后面，其次断在空格，都没有就从宽度的一半断 */
const glyphW = ch => /[\u2e80-\u9fff\uff00-\uffef]/.test(ch) ? 1 : .5;
function splitLabel(s) {
  const c = [...s], n = c.length, W = c.reduce((a, ch) => a + glyphW(ch), 0); if (W <= 6) return [s];
  const at = i => c.slice(0, i).reduce((a, ch) => a + glyphW(ch), 0);
  const near = idx => idx.sort((a, b) => Math.abs(at(a) - W / 2) - Math.abs(at(b) - W / 2))[0];
  const de = c.map((ch, i) => ch === '的' && i > 0 && i < n - 2 ? i + 1 : -1).filter(i => i > 0);
  const sp = c.map((ch, i) => ch === ' ' && i > 1 && i < n - 2 ? i : -1).filter(i => i > 0);
  const k = de.length ? near(de) : sp.length ? near(sp) : near(c.map((_, i) => i).slice(1));
  return [c.slice(0, k).join('').trim(), c.slice(k).join('').trim()];
}
const group = list => ({ show: (...a) => list.forEach(m => m.show(...a)) });
function sLabel(bt, f) {
  const key = 'label' + (f.n ?? bt.id);
  const G = once(key, () => {
    const pr = PREV, P0 = { ...dolly(pr ? pr.land(bt.start) : WIDE, -.18), focus: 10 }, pl = front(P0, 0, .08, 10),   // 对焦对在标签上（沿用上一镜的焦距，总标签会糊）
      gold = f.n === 5, col = gold ? GOLD : [1, .55, .34];
    const ring = morph(ringList(pl, 300, 160, { col, gain: .85 }).map(q => ({ a: q.p, b: q.p, ca: mul(q.c, .12), cb: q.c, s: q.s, sb: q.s * 1.2, delay: q.i / 160 })), { span: .25, twinkle: .3 });
    const nm = f.name || '', parts = splitLabel(nm), two = parts.length > 1, hN = two ? 124 : [...nm].reduce((a, ch) => a + glyphW(ch), 0) > 5 ? 118 : 150;
    const name = nm ? group(parts.map((s, i) => starText(s, two ? offs(pl, 0, (i ? -1 : 1) * hN * .6) : pl, { hPx: hN, maxPx: 520, weight: 900, col: gold ? GOLD : [1, .8, .56], seed: i + 1 }))) : null;
    const pw = pr?.world || (() => ({})), ps = pr?.sky || (() => ({}));
    return { P0, pl, ring, name, g0: bt.start, revealT: null, pw, ps, gold };
  });
  if (f.reveal && G.revealT == null) G.revealT = (hit('label', bt.id) || {}).t ?? bt.start + LAND;
  const head = f.n === 5 ? '未删减版的你' : f.n ? `未删减版 · 第${CN[f.n - 1]}张` : '未删减版';
  G.hd ||= hold(G.P0, G.pl.c, .7, -.004);
  return { key, g0: G.g0, land: t => G.hd(t - G.g0),
    world: t => { const o = G.pw(t) || {}; return { ...o, uGain: (o.uGain ?? 1) * .4 }; }, sky: t => ({ gain: ((G.ps(t) || {}).gain ?? 1) * .55 }),
    update: (t, w) => { const rv = T(G.revealT);
      G.ring.show(R(t, G.g0 - .1, 1.3), w, (t < rv ? .8 + .25 * Math.sin(t * 3.2) : 1) + 1.1 * (t > rv ? Math.exp(-(t - rv) / .35) : 0));
      if (G.name) G.name.show(R5(t, rv - .45, 1.0), w * (t > rv - .5 ? 1 : 0), 1 + .6 * (t > rv ? Math.exp(-(t - rv) / .4) : 0)); },
    labels: t => [{ text: head, key: key + 'h', y: 292, size: 30, font: 'sans', ls: .3, color: G.gold ? 'rgba(255,214,140,.95)' : warmL, ...appear(t, G.g0 + .2) }] };
}

// ─── C：口味 ─────────────────────────────────────────────────
const CHP = pose([4.2, -.9 + 22.5 * Math.sin(5 * DEG), 22.5 * Math.cos(5 * DEG)], [4.2, -.9, 0], { focus: 22.5, ap: 8 });
const CHAMPS = (D.champions || []).filter(c => c.month && inYear(c.month + '-01')).map(c => ({ ...c, m: mOf(c.month + '-01') }));
CHAMPS.forEach(c => c.q = add3(ringPt(c.m, CHP), [.45, 0, 0]));
function sChamp(bt, f) {
  if (!CHAMPS.length) return sHold(bt, f);
  const all = once('champs', () => { const r = rnd(41), list = [];
    for (const c of CHAMPS) { const k = 6 + Math.round(Math.sqrt(c.n || 1) * 2.2), from = add3(ringPt(c.m, CHP, .96), [0, 0, 0]);
      for (let i = 0; i < k; i++) list.push({ a: add3(from, [gauss(r) * .1, gauss(r) * .05, gauss(r) * .1]), b: add3(c.q, [gauss(r) * .11, gauss(r) * .11, gauss(r) * .08]), ca: mul(AMBER, .4), cb: mul(mix(CREAM, GOLD, r()), .7 + r() * .6), s: .03, sb: .035 + r() * .03, delay: c.m / 12 * .7 + r() * .3 }); }
    return morph(list, { span: .35 }); });
  const g0 = runStart('champs', bt), wb = { ...BASEW };
  const tag = (c, on, hi, t, t0) => [{ text: `${c.m + 1}月`, w: c.q, dx: 26, dy: -30, size: hi ? 24 : 19, color: hi ? 'rgba(255,214,140,.95)' : 'rgba(230,214,190,.7)', a: (on ? 1 : .28) * R(t, t0, .4) },
    { text: short(c.title, hi ? 14 : 12), w: c.q, dx: 26, dy: -6, size: hi ? 34 : 25, font: 'serif', weight: 700, color: hi ? 'rgba(255,226,170,1)' : 'rgba(255,236,214,.9)', a: (on ? 1 : .28) * R(t, t0 + .05, .4) }];
  if (f.stage !== 'champ' || !f.month) {
    return { key: 'champs', g0, fly: 1.6, arc: 1.5, land: t => drift(CHP, t - g0, .6, .003), world: () => ({ ...wb, uGain: .8 }),
      update: (t, w) => all.show(clamp((t - g0) / 2.2), w),
      labels: t => CHAMPS.flatMap(c => tag(c, true, false, t, g0 + .2 + c.m / 12 * 1.6)) };
  }
  const mh = mOf(f.month + '-01'), c = CHAMPS.find(x => x.m === mh) || CHAMPS[0], P1 = pose(add3(c.q, [.9, .7, 9.5]), add3(c.q, [1.15, 0, 0]), { focus: 9.5, ap: 12 });
  const halo = once('halo' + mh, () => { const r = rnd(mh + 77); return morph(Array.from({ length: 70 }, () => ({ a: c.q, b: add3(c.q, [gauss(r) * .2, gauss(r) * .2, gauss(r) * .12]), ca: mul(WHITE, .9), cb: mul(GOLD, .7 + r() * .7), s: .02, sb: .03 + r() * .03, delay: r() })), { span: .5 }); });
  const cnt = counter({ color: GOLD }), cpl = plAt(P1, add3(c.q, [2.1, 1.05, 0])), hPx = 96, n = +f.n || c.n || 0, tl = bt.start + .9;
  const ul = unitLabel('遍', cpl, cnt.width(String(n), hPx), hPx, tl - .2);
  return { key: 'champ' + mh, fly: 1.3, land: t => drift(P1, t - bt.start, .9, .005), world: () => ({ ...wb, uGain: .8, uMA: arr(m => m === mh ? 1 : .45), uMB: arr(m => m === mh ? .5 : 0) }),
    update: (t, w) => { all.show(1, w); halo.show(R(t, bt.start + .1, .8), w); cnt.put(fmt(n * RO(t, tl - .8, .8)), cpl, hPx, w * R(t, tl - .9, .3), flashC(GOLD, t, tl)); },
    labels: t => [...CHAMPS.flatMap(x => x.m === mh ? [] : tag(x, false, false, t, -9)), ...tag(c, true, true, t, bt.start + .2),
      { text: c.artist || '', w: c.q, dx: 26, dy: 34, size: 22, font: 'sans', color: 'rgba(230,214,190,.75)', ...appear(t, bt.start + .4) }, ul(t)] };
}
function sSong(bt, f) {
  let day = f.day || String(f.first || '').slice(0, 10); if (DAYI[day] == null) day = DAYS[DAYS.length - 1][0];
  const key = 'song:' + f.title + day;
  const G = once(key, () => { const p = posOf(day), o = outOf(day), tg = [-o[2], 0, o[0]], sp = add3(add3(p, o, .45), [0, .12, 0]);
    const P0 = pose(add3(add3(sp, norm3(add3(o, tg, .5)), 6.6), [0, 1.7, 0]), add3(sp, [0, .1, 0]), { focus: 6.8, ap: 22 }), pl = plAt(P0, sp), n = Math.min(+f.n || 0, 200);
    const ring = n ? morph(ringList(pl, 230, n, { col: GOLD, gain: .9, seed: hashStr(key) }).map((q, i) => ({ a: sp, b: q.p, ca: mul(WHITE, .9), cb: q.c, s: q.s * .8, sb: q.s * 1.1, delay: i / n })), { span: Math.min(.5, 3 / n), swirl: .1 }) : null;
    const cv = E.coverOf(f.title), cover = cv ? E.coverStars(cv, pl, 440, sp, hashStr(key) + 5) : null;   // 有封面：先拼出封面，循环开始时收进歌星
    return { day, sp, P0, pl, n, ring, cover, core: coreStar(sp, p, hashStr(key) + 1), cnt: counter({ color: GOLD }), g0: bt.start, loopT: null, fadeT: null };
  });
  if (f.stage === 'loop' && G.loopT == null) G.loopT = Math.max(bt.start + .1, G.g0 + .7);
  if (f.stage === 'fade' && G.fadeT == null) G.fadeT = bt.start;
  const ign = G.g0 + .3, loopD = clamp(.08 * G.n, .8, 2.4), cpl = offs(G.pl, 0, 335), hPx = 100, M = mOf(G.day) + 1;
  const ul = unitLabel('遍', cpl, G.cnt.width(String(G.n), hPx), hPx, 0);
  const fk = t => 1 - .65 * R(t, T(G.fadeT) + .2, 1.2);
  return { key, g0: G.g0, land: t => dolly(drift(G.P0, t - G.g0, 1.0, .004), -.9 * R(t, T(G.fadeT), 2.4)),
    world: t => ({ ...BASEW, uMA: arr(m => m === M - 1 ? 1 : .7), uPen: DAYI[G.day], uPenAmt: .9 * (1 - R(t, T(G.fadeT), 1)) }),
    update: (t, w) => { const ck = G.cover ? (t < T(G.loopT) - .85 ? R5(t, ign + .1, 1.3) : 1 - R5(t, T(G.loopT) - .85, .8)) : 0;
      if (G.cover) G.cover.show(ck, w * fk(t) * (ck > .002 ? 1 : 0), 1 + .5 * (t > T(G.loopT) - .2 ? Math.exp(-(t - T(G.loopT) + .2) / .3) : 0));
      G.core.show(R(t, ign - .3, .8), w * fk(t) * (1 - ck), 1 + 1.2 * (t > ign ? Math.exp(-(t - ign) / .4) : 0) - .5 * (1 - fk(t)) + 1.2 * (t > T(G.loopT) - .1 ? Math.exp(-(t - T(G.loopT) + .1) / .35) : 0));
      if (G.ring && G.loopT != null) { const k = clamp((t - G.loopT) / loopD), tl = G.loopT + loopD;
        G.ring.show(k, w * (t > G.loopT ? 1 : 0) * fk(t), [1, 1, 1].map((x, i) => x * fk(t) + (1 - fk(t)) * [.55, .7, 1.2][i] * .6));
        G.cnt.put(fmt(G.n * k), cpl, hPx, w * R(t, G.loopT - .1, .3) * fk(t), flashC(GOLD, t, tl)); } },
    labels: t => { const L = [], tl = T(G.loopT) + loopD;
      if (f.first && G.loopT == null || (f.first && t < T(G.loopT))) L.push({ text: `${md(G.day)}  ${hm(f.first)}  第一次`, key: key + 'd', w: G.sp, center: true, dx: 0, dy: -455, size: 28, ls: .12, color: warmL, ...appear(t, G.g0 + .3, T(G.loopT)) });
      if (G.loopT != null) L.push({ text: `${md(G.day)}  这一天`, key: key + 'd2', w: G.sp, center: true, dx: 0, dy: -455, size: 28, ls: .12, color: warmL, ...appear(t, G.loopT) });
      L.push({ text: `《${short(f.title, 16)}》`, key: key + 't', w: G.sp, center: true, dx: 0, dy: 262, size: 44, font: 'serif', weight: 700, color: 'rgba(255,236,210,.98)', ...appear(t, G.g0 + .5) });
      if (f.artist) L.push({ text: f.artist, key: key + 'a', w: G.sp, center: true, dx: 0, dy: 322, size: 26, font: 'sans', color: 'rgba(230,214,190,.75)', ...appear(t, G.g0 + .7) });
      if (G.loopT != null) L.push({ ...ul(t), ...appear(t, tl - .2), a: appear(t, tl - .2).a * fk(t) });
      return L.map(l => ({ ...l, a: (l.a ?? 1) * (l.key?.endsWith('d2') || l.key?.endsWith('d') ? 1 : .35 + .65 * fk(t)) })); } };
}
function sRecent(bt, f) {
  const it = (f.items || []).slice(0, 2); if (!it.length) return sHold(bt, f);
  const ld = DAYS[DAYS.length - 1][0], p = posOf(ld), o = outOf(ld), tg = [-o[2], 0, o[0]], c0 = add3(add3(p, o, .6), [0, .3, 0]);
  const sps = it.map((x, i) => add3(c0, tg, it.length > 1 ? (i ? 1.05 : -1.05) : 0));
  const P0 = pose(add3(add3(c0, o, 7.6), [0, 1.8, 0]), add3(c0, [0, .2, 0]), { focus: 7.8, ap: 18 });
  const cores = sps.map((sp, i) => coreStar(sp, p, 900 + i, i ? mix(WHITE, COLD, .3) : WHITE));
  return { key: 'recent', land: t => drift(P0, t - bt.start, .9, .005), world: () => ({ ...BASEW, uMA: arr(m => m === LASTM ? 1 : .55) }),
    update: (t, w) => cores.forEach((c, i) => c.show(R(t, bt.start + .2 + i * .6, .9), w, 1 + 1.2 * (t > bt.start + .9 + i * .6 ? Math.exp(-(t - bt.start - .9 - i * .6) / .4) : 0))),
    labels: t => it.flatMap((x, i) => [{ text: `《${short(x.title, 9)}》`, w: sps[i], center: true, dx: 0, dy: 70, size: 38, font: 'serif', weight: 700, color: 'rgba(255,236,210,.98)', ...appear(t, bt.start + .5 + i * .6) },
      { text: `${x.artist || ''}${x.n ? ' · ' + x.n + ' 次' : ''}`, w: sps[i], center: true, dx: 0, dy: 122, size: 24, font: 'sans', color: 'rgba(230,214,190,.78)', ...appear(t, bt.start + .7 + i * .6) }]) };
}
const RANKP = side(35, 4.2, 24, 14, { focus: 10, ap: 10 }), RANKH = hold(RANKP, front(RANKP, -.1, .1, 10).c, .7, .003);
function rankGroup() {
  return once('rank', () => { const ts = (D.top_songs || []).slice(0, 8), r = rnd(55), N = ts.length;
    const rows = ts.map((x, i) => { const ny = .74 - i * (1.2 / Math.max(1, N - 1)), pl = front(RANKP, -.62, ny, 10), rPx = 8 + 3 * Math.sqrt(x.n || 1), k = Math.min(x.n || 1, 140);
      const list = Array.from({ length: k }, () => { const [d] = DAYS[Math.floor(r() * DAYS.length)], q = posOf(d);
        return { a: add3(q, [gauss(r) * .2, gauss(r) * .1, gauss(r) * .2]), b: add3(add3(pl.c, pl.rx, gauss(r) * rPx * .45 * pl.pxW), pl.uy, gauss(r) * rPx * .45 * pl.pxW), ca: mul(AMBER, .3), cb: mul(mix(CREAM, GOLD, r()), .55 + r() * .5), s: .02, sb: .026 + r() * .02, delay: i / Math.max(1, N) * .6 + r() * .4 }; });
      return { x, i, pl, m: morph(list, { span: .45, swirl: .6 }) }; });
    return { rows, g0: null };
  });
}
function sRank(bt, f) {
  const G = rankGroup(); if (!G.rows.length) return sHold(bt, f);
  if (G.g0 == null) G.g0 = bt.start;
  const pick = f.stage === 'pick' ? +f.idx : -1;
  return { key: 'rank', g0: G.g0, fly: 1.5, land: t => RANKH(t - G.g0), world: () => ({ ...BASEW, uGain: .55 }),
    update: (t, w) => G.rows.forEach(r => r.m.show(clamp((t - G.g0) / 2.0), w, pick < 0 ? 1 : r.i === pick ? 1.5 * R(t, bt.start, .5) + (1 - R(t, bt.start, .5)) : 1 - .7 * R(t, bt.start, .5))),
    labels: t => G.rows.flatMap(r => { const on = pick < 0 || r.i === pick, hi = r.i === pick, a = (on ? 1 : .3) * R(t, G.g0 + .4 + r.i * .12, .4);
      return [{ text: short(r.x.title, hi ? 14 : 13), key: 'rk' + r.i, w: r.pl.c, dx: 58, dy: -26, size: hi ? 38 : 30, font: 'serif', weight: 700, color: hi ? 'rgba(255,214,140,1)' : 'rgba(255,236,214,.92)', a },
        { text: `${r.x.artist || ''} · ${r.x.n} 次`, key: 'rka' + r.i, w: r.pl.c, dx: 58, dy: hi ? 18 : 10, size: hi ? 24 : 19, font: 'sans', color: 'rgba(230,214,190,.72)', a }]; }) };
}
function sName(bt, f) {
  if (f.stage === 'title') return sRound(bt, f);
  const inRank = PREV?.key === 'rank', P0 = inRank ? RANKP : dolly(PREV ? PREV.land(bt.start) : WIDE, -.1), g0 = inRank ? PREV.g0 : bt.start;
  const pl = front(P0, 0, .02, 10), txt = starText(f.name || '', pl, { hPx: 120, maxPx: 820, family: E.SANS, weight: 900, col: GOLD });
  const G = inRank ? rankGroup() : null, hd = inRank ? RANKH : hold(P0, pl.c, .7, .003);
  return { key: inRank ? 'rank' : 'name' + bt.id, g0, land: t => hd(t - g0), world: () => ({ ...BASEW, uGain: .45 }),
    update: (t, w) => { txt.show(R5(t, bt.start + .1, 1.2), w); if (G) G.rows.forEach(r => r.m.show(1, w, .18)); },
    labels: t => f.title ? [{ text: `《${short(f.title, 14)}》`, y: 540, size: 40, font: 'serif', weight: 700, color: 'rgba(255,226,170,.95)', ...appear(t, bt.start + .2) }] : [] };
}

// ─── 第 1 名：一路数到 99，停住；差一次满 100（片尾回到这里） ─────────────────
const ROUNDP = pose([-5.5, -10.5, 14.5], [0, -1.5, 0], { focus: 10, ap: 22 }), ROUNDH = hold(ROUNDP, front(ROUNDP, 0, .1, 10).c, .25, .0025);
function roundGroup(f) {
  return once('round', () => { const top = (D.top_songs || [])[0] || {}, n = +f.n || top.n || 0, next = +f.next || n + 1, title = f.title || top.title || '';
    const ticks = HITS.filter(h => h.kind === 'tick').sort((a, b) => a.t - b.t), stopT = (hit('stop') || {}).t;
    // 「99」先居中；说到「差一次」时左移，右边浮出灰的「/100」：两块合起来居中、底边对齐
    const plC = front(ROUNDP, 0, .18, 10), hPx = 300, gh = 130, w99 = counterW(n, hPx), wg = E.textW(`/${next}`, gh, { family: E.NUMF, weight: 800 }), tot = w99 + 34 + wg;
    const plL = offs(plC, -tot / 2 + w99 / 2, 0);
    return { n, next, title, ticks, stopT, plC, plL, hPx, cnt: counter({ color: GOLD }),
      ghost: starText(`/${next}`, offs(plC, tot / 2 - wg / 2, -hPx / 2 + .36 * gh), { hPx: gh, family: E.NUMF, weight: 800, col: [.6, .62, .72], gain: .55 }),
      tt: title ? starText(title, front(ROUNDP, 0, -.42, 10), { hPx: 84, maxPx: 820, weight: 900, col: GOLD }) : null,
      name: null, g0: null, ghostT: null, titleT: null, nameT: null, cbT: null, endT: null };
  });
}
const counterW = (() => { let c; return (v, hPx) => (c ||= counter({ color: GOLD })).width(fmt(v), hPx); })();
function sRound(bt, f) {
  const G = roundGroup(f), st = f.stage;
  if (G.g0 == null && !['callback', 'callback_end'].includes(st)) G.g0 = bt.start;
  if (st === 'ghost' && G.ghostT == null) G.ghostT = bt.start;
  if (st === 'title' && bt.id && SB[bt.id].scene === 'round' && G.titleT == null) G.titleT = bt.start;
  if (SB[bt.id].scene === 'name' && f.name && G.nameT == null) { G.nameT = bt.start; G.name = starText(f.name, front(ROUNDP, 0, -.06, 10), { hPx: 112, maxPx: 820, family: E.SANS, weight: 900, col: [1, .86, .62] }); }
  if (st === 'callback' && G.cbT == null) G.cbT = bt.start;
  if (st === 'callback_end' && G.endT == null) G.endT = bt.start;
  if (G.titleT == null && G.ghostT != null && st === 'title') G.titleT = bt.start;
  const val = t => { if (G.ticks.length) { if (t < G.ticks[0].t - .02) return null; if (t >= T(G.stopT)) return G.n; let v = G.ticks[0].value; for (const h of G.ticks) if (h.t <= t) v = h.value; return v; }
    const t0 = T(G.g0) + 1; return t < t0 ? null : Math.round(G.n * RO(t, t0, 1.4)); };
  const endK = t => R(t, T(G.endT) + .5, Math.max(2, TM.total - T(G.endT) - 1.5));
  return { key: 'round', g0: G.g0 ?? bt.start, fly: 1.6, arc: 1.2,
    // 片尾回到这里时从头漂（不接着第三章的角度：中间隔了三分钟，按绝对时间早就转出画了）
    land: t => { let p = ROUNDH(t - (t >= T(G.cbT) - 4 ? G.cbT : (G.g0 ?? bt.start))); if (t > T(G.endT)) p = dolly(p, -1.3 * E.ease5(endK(t))); return p; },
    world: t => ({ ...BASEW, uGain: .5 + .55 * endK(t) }), sky: () => ({ gain: .9 }),
    // 片尾回来（cb）：镜头飞 1.6 秒、从下往上弧过来，等快飞到再亮，免得 99 从字幕后面升上来
    update: (t, w) => { const cb = t >= T(G.cbT) - 2, endF = 1 - .55 * endK(t);
      const gk = cb ? 1 : R(t, T(G.ghostT), .6), pl = { ...G.plC, c: E.lerp3(G.plC.c, G.plL.c, gk) };
      const v = cb ? G.n : val(t), oN = cb ? R(t, T(G.cbT) + 1.1, .6) * endF : (1 - .6 * R(t, T(G.titleT), 1)) * (1 - R(t, T(G.nameT), .8));
      if (v != null) G.cnt.put(fmt(v), pl, G.hPx, w * oN, flashC(GOLD, t, T(G.stopT), .9));
      const ghK = cb ? R5(t, T(G.cbT) + 1.2, 1.2) : R5(t, T(G.ghostT) + .1, .9), ghO = cb ? R(t, T(G.cbT) + 1.1, .6) : (t > T(G.ghostT) ? 1 : 0) * (1 - .55 * R(t, T(G.titleT), 1)) * (1 - R(t, T(G.nameT), .8));
      G.ghost.show(ghK, w * ghO, 1 + 1.4 * R(t, T(G.endT), 1.2) * (.75 + .25 * Math.sin(t * 2.4)));
      if (G.tt) G.tt.show(cb ? R5(t, T(G.cbT) + 1.3, 1.6) : R5(t, T(G.titleT), 1.6), w * (cb ? endF : (t > T(G.titleT) ? 1 : 0) * (1 - .55 * R(t, T(G.nameT), .8))));
      if (G.name) G.name.show(R5(t, T(G.nameT) + .1, 1.4), w * (cb ? 0 : t > T(G.nameT) ? 1 : 0)); },
    labels: t => [{ text: `${YEAR} · 第 1 名`, key: 'rd1', y: 150, size: 30, ls: .35, color: warmL, ...appear(t, T(G.g0) + .1, T(G.ghostT) + .4) }] };
}

// ─── D：账号、歌手、红心、十年总榜 ─────────────────────────────────
function sAccount(bt, f) {
  const P0 = pose([0, 9, 78], [0, 0, -8], { focus: 12, ap: 4 }), g0 = runStart('acct', bt), pl = front(P0, 0, .5, 12), hd = hold(P0, pl.c, .6, .004), land = t => hd(t - g0);
  if (f.songs) { const t0 = bt.start + .2, d = 2.2, kk = t => E.ease5(clamp((t - t0) / d)), cnt = counter({ color: CREAM }), hPx = 170;
    const ul = unitLabel('首歌', pl, cnt.width(fmt(f.songs), hPx), hPx, t0 + d - .2);
    return { key: 'acct', g0, land, world: () => ({ ...BASEW }), sky: t => ({ gain: 1.3, count: E.SKY_N * kk(t) }),
      update: (t, w) => cnt.put(fmt(f.songs * kk(t)), pl, hPx, w * R(t, t0 - .2, .3), flashC(CREAM, t, t0 + d)), labels: t => [ul(t)] };
  }
  const y = +f.years || 0, cnt = counter({ color: CREAM }), hPx = 260, tl = bt.start + 1.1, ul = unitLabel('年', pl, cnt.width(String(y), hPx), hPx, tl - .2);
  return { key: 'acct', g0, fly: 1.8, land, world: () => ({ ...BASEW }), sky: () => ({ gain: .3, count: 0 }),
    update: (t, w) => cnt.put(fmt(y * RO(t, tl - .8, .8)), pl, hPx, w * R(t, tl - .9, .3), flashC(CREAM, t, tl)), labels: t => [ul(t)] };
}
const ARTP = side(-40, .6, 21, 10, { focus: 11, ap: 8 }), ARTH = hold(ARTP, front(ARTP, 0, .48, 11).c, 1.0, .003);
function sArtist(bt, f) {
  const st = f.stage, wb = { ...BASEW }, name = f.name || '';
  const NO1 = (D.artist_no1_months || []).filter(m => inYear(m + '-01')).map(m => mOf(m + '-01'));
  const nm = name ? once('aname:' + name, () => starText(name, front(ARTP, 0, .62, 11), { hPx: 160, maxPx: 820, family: E.SANS, weight: 900, col: GOLD })) : null;
  if (st === 'peak' || st === 'share') {
    const m = f.month ? mOf(f.month + '-01') : (E.REDM ? E.REDM.m : PEAKM ?? 0), P1 = side(25, monthY(m) - .5, 16, 26, { focus: 11, ap: 8 }), g0 = runStart('apeak', bt);
    const pl = front(P1, 0, .68, 11), cnt = counter({ color: [1, .42, .3] }), hPx = 140, tl = landAt(bt);
    const txt = st === 'share' ? `${Math.round((f.share || 0) * 1000) / 10}%` : fmt(f.value || 0), num = st === 'share' ? (f.share || 0) * 100 : +f.value || 0;
    const show = t => { const k = RO(t, tl - .9, .9); return st === 'share' ? `${(Math.round(num * k * 10) / 10).toFixed(Number.isInteger(num) ? 0 : 1)}%` : fmt(num * k); };
    const ul = st === 'share' ? null : unitLabel('次', pl, cnt.width(txt, hPx), hPx, tl - .2);
    const hd = hold(P1, pl.c, 1.1, .004);
    return { key: 'apeak', g0, land: t => hd(t - g0), world: t => ({ ...wb, uRed: R(t, g0 + .2, 1.2), uMA: arr(k => k === m ? 1 : .2), uMB: arr(k => k === m ? .3 : 0) }),
      update: (t, w) => cnt.put(show(t), pl, hPx, w * R(t, tl - 1, .3), flashC([1, .42, .3], t, tl)),
      labels: t => [{ text: `${m + 1}月`, key: 'apm', w: offs(pl, 0, 125).c, center: true, dx: 0, dy: 0, size: 32, ls: .2, color: warmL, ...appear(t, g0 + .2) }, ul && ul(t)].filter(Boolean) };
  }
  const g0 = runStart('artist', bt), sh = { key: 'artist', g0, land: t => ARTH(t - g0) };
  const nameShow = (t, w, gain) => nm && nm.show(R5(t, g0 + .1, 1.3), w, gain);
  if (st === 'months') return { ...sh, world: t => ({ ...wb, uMA: arr(m => NO1.includes(m) ? 1 : 1 - .7 * R(t, bt.start, .8)), uMB: arr(m => NO1.includes(m) ? .8 * R(t, bt.start, .8) : 0) }),
    update: (t, w) => nameShow(t, w, .7),
    labels: t => NO1.map((m, j) => ({ text: `${m + 1}月`, w: ringPt(m, ARTP), dx: 18, dy: -14, size: 26, color: 'rgba(255,214,140,.95)', ...appear(t, bt.start + .3 + j * .14) })) };
  if (st === 'plays') { const pl = front(ARTP, 0, .34, 11), cnt = counter({ color: GOLD }), hPx = 130, tl = landAt(bt), v = +f.value || 0, ul = unitLabel('次', pl, cnt.width(fmt(v), hPx), hPx, tl - .2);
    return { ...sh, world: () => ({ ...wb, uMA: arr(m => NO1.includes(m) ? 1 : .3), uMB: arr(m => NO1.includes(m) ? .5 : 0) }),
      update: (t, w) => { nameShow(t, w, .55); cnt.put(fmt(v * RO(t, tl - .9, .9)), pl, hPx, w * R(t, tl - 1, .3), flashC(GOLD, t, tl)); }, labels: t => [ul(t)] }; }
  return { ...sh, world: () => ({ ...wb }), update: (t, w) => nameShow(t, w, 1) };
}
function sBurst(bt, f) {
  let day = String(f.at || '').slice(0, 10); if (DAYI[day] == null) day = DAYS[DAYS.length - 1][0];
  const key = 'burst:' + day;
  const G = once(key, () => { const p = posOf(day), o = outOf(day), tg = [-o[2], 0, o[0]], sp = add3(add3(p, o, .4), [0, .1, 0]);
    const P0 = pose(add3(add3(sp, norm3(add3(o, tg, -.45)), 7.2), [0, 1.5, 0]), add3(sp, [0, .1, 0]), { focus: 7.3, ap: 18 }), pl = plAt(P0, sp);
    return { day, p, sp, P0, pl, g0: bt.start, core: coreStar(sp, p, 333, mix(WHITE, PINK, .35)), clock: counter({ color: [.75, .82, 1] }), hearts: null, hc: counter({ color: [1, .4, .4] }) }; });
  if (f.stage === 'hearts' && !G.hearts) {
    const n = Math.max(1, +f.n || 1), hs = HITS.filter(h => h.kind === 'heart').map(h => h.t).sort((a, b) => a - b);
    const ts = hs.length >= n ? hs.slice(0, n) : Array.from({ length: n }, (_, i) => bt.start + .3 + i * (bt.end - bt.start - .6) / n);
    G.hearts = ts.map((ht, i) => { const a = -PI / 2 - (i / Math.max(1, n - 1) - .5) * PI * 1.5 + PI, c = add3(add3(G.sp, G.pl.rx, Math.cos(a) * 225 * G.pl.pxW), G.pl.uy, Math.sin(a) * 225 * G.pl.pxW);
      return { t: ht, m: morph(heartList(G.pl, c, 46, 26, RED, 500 + i), { span: .5 }) }; });
  }
  const cpl = offs(G.pl, 0, 385), at = f.at || '', clk = hm(at);
  return { key, g0: G.g0, land: t => drift(G.P0, t - G.g0, -.9, .005), world: () => ({ ...BASEW, uMA: arr(m => m === mOf(day) ? 1 : .6), uPen: DAYI[day], uPenAmt: .8 }),
    update: (t, w) => { G.core.show(R(t, G.g0, .8), w);
      if (clk) G.clock.put(clk, cpl, 120, w * R(t, G.g0 + .95, .4) * (G.hearts ? 1 - .5 * R(t, G.hearts[0].t - .4, .6) : 1), [.75, .82, 1]);
      if (G.hearts) { let k = 0; for (const h of G.hearts) { h.m.show(R5(t, h.t - .22, .3), w * (t > h.t - .24 ? 1 : 0), 1 + .9 * (t > h.t ? Math.exp(-(t - h.t) / .25) : 0)); if (t >= h.t) k++; }
        if (k) G.hc.put(String(k), offs(G.pl, 0, -330), 100, w, flashC([1, .4, .4], t, G.hearts[k - 1].t, .6)); } },
    labels: t => [{ text: md(day), key: key + 'd', w: G.sp, center: true, dx: 0, dy: -495, size: 30, ls: .12, color: coldL, glow: coldG, ...appear(t, G.g0 + .2) },
      G.hearts && { text: '♥', key: key + 'h', w: offs(G.pl, 0, -330).c, center: true, dx: 70, dy: -22, size: 40, font: 'sans', color: 'rgba(255,110,110,.95)', glow: 'rgba(255,60,60,.5)', ...appear(t, G.hearts[0].t) }].filter(Boolean) };
}
const ALLP = pose([16, 7, 44], [-2, 2, -12], { focus: 10, ap: 7 }), ALLH = hold(ALLP, front(ALLP, -.3, .14, 10).c, -.5, .002);
function sAlltime(bt, f) {
  const t10 = (D.alltime_top10 || []).slice(0, 10); if (!t10.length) return sHold(bt, f);
  const G = once('alltime', () => { const r = rnd(66), N = t10.length;
    const rows = t10.map((x, i) => { const ny = .78 - i * (1.28 / Math.max(1, N - 1)), pl = front(ALLP, -.6, ny, 10), rPx = 6 + 2.2 * Math.sqrt(x.n || 1), k = clamp(Math.round((x.n || 1) / 2), 8, 150);
      const list = Array.from({ length: k }, () => ({ a: add3(pl.c, norm3([gauss(r), gauss(r), gauss(r)]), 3 + r() * 6), b: add3(add3(pl.c, pl.rx, gauss(r) * rPx * .45 * pl.pxW), pl.uy, gauss(r) * rPx * .45 * pl.pxW),
        ca: mul(COLD, .2), cb: mul(WHITE, .5 + r() * .5), s: .02, sb: .025 + r() * .02, delay: i / N * .6 + r() * .4 }));
      return { x, i, pl, rPx, m: morph(list, { span: .5, swirl: 1 }) }; });
    return { rows, g0: bt.start, st: [] };
  });
  G.st.push({ t: bt.start, s: f.stage });
  const tintOf = (s, r) => { const mine = !!r.x.mine; switch (s) {
    case 'mine': return mine ? mul(GOLD, 1.25) : mul(COLD, .4);
    case 'first': case 'first_meet': case 'first_loop': return r.i === 0 ? mul(GOLD, 1.45) : mul(CREAM, .22);
    case 'outsider': return mine ? mul(GOLD, .3) : mul(COLD, 1.5);
    default: return mul(CREAM, .95); } };
  const onOf = (s, r) => s === 'mine' ? !!r.x.mine : s === 'outsider' ? !r.x.mine : s.startsWith('first') ? r.i === 0 : true;
  const at = (t, fn, r) => { let a = null, b = G.st[0]; for (const e of G.st) if (e.t <= t) { a = b; b = e; } const k = a && a !== b ? R(t, b.t, .6) : 1;
    const va = fn(a ? a.s : b.s, r), vb = fn(b.s, r); return Array.isArray(va) ? mix(va, vb, k) : lerp(+va, +vb, k); };
  const r0 = G.rows[0], loop = f.stage === 'first_loop' && f.n ? once('atloop', () => { const n = Math.min(+f.n, 200), pl = r0.pl;
    return { n, t0: bt.start + .15, m: morph(ringList(pl, r0.rPx + 70, n, { col: GOLD, gain: .9 }).map((q, i) => ({ a: pl.c, b: q.p, ca: mul(WHITE, .9), cb: q.c, s: q.s * .7, sb: q.s, delay: i / n })), { span: Math.min(.5, 3 / n) }) }; }) : CACHE.get('atloop');
  return { key: 'alltime', g0: G.g0, fly: 1.8, arc: 2, land: t => ALLH(t - G.g0), world: () => ({ ...BASEW }), sky: () => ({ gain: 1.15 }),
    update: (t, w) => { G.rows.forEach(r => r.m.show(clamp((t - G.g0) / 2), w, at(t, tintOf, r)));
      if (loop) loop.m.show(clamp((t - loop.t0) / clamp(.012 * loop.n, .8, 2.2)), w * (t > loop.t0 ? 1 : 0) * (1 - R(t, T(G.st.find(e => e.t > loop.t0 && !e.s.startsWith('first'))?.t), .6))); },
    labels: t => G.rows.flatMap(r => { const on = at(t, onOf, r), a = (.28 + .72 * on) * R(t, G.g0 + .4 + r.i * .1, .4), hi = r.i === 0 && G.st.some(e => e.s.startsWith('first') && t >= e.t) && on > .5;
      return [{ text: `${r.i + 1}  ${short(r.x.title, 12)}`, key: 'at' + r.i, w: r.pl.c, dx: r.rPx + 26, dy: -24, size: hi ? 32 : 26, font: 'serif', weight: 700, color: r.x.mine ? 'rgba(255,230,190,.96)' : 'rgba(205,220,255,.96)', glow: r.x.mine ? undefined : coldG, a },
        { text: `${r.x.artist || ''} · ${r.x.n}`, key: 'ata' + r.i, w: r.pl.c, dx: r.rPx + 26, dy: hi ? 14 : 8, size: 19, font: 'sans', color: 'rgba(230,214,190,.7)', a: a * .9 }]; })
      .concat(loop ? [{ text: `当天 ${loop.n} 遍`, key: 'atl', w: r0.pl.c, dx: r0.rPx + 300, dy: -10, size: 28, color: 'rgba(255,214,140,.95)', ...appear(t, loop.t0 + .6) }] : []) };
}

// ─── E：深夜 ─────────────────────────────────────────────────
const NIGHTP = side(20, 1.2, 27, 28, { focus: 27, ap: 6 });
function nightGroup() {
  return once('night', () => { const lb = D.likes_by_hour || {}, mx = Math.max(1, ...Object.values(lb).map(Number)), r = rnd(88), Rr = 6.3, y0 = .3, dial = [], cols = [];
    const hp = (h, rad = Rr) => { const a = -PI / 2 + 2 * PI * h / 24; return [rad * Math.cos(a), y0, rad * Math.sin(a)]; };
    // 表盘：一圈细星（凌晨那一段亮、带冷色）＋ 24 道刻度（整 6 点长一点）
    for (let i = 0; i < 480; i++) { const h = i / 20, night = h < 5, q = add3(hp(h, Rr + .25), [gauss(r) * .02, gauss(r) * .02, gauss(r) * .02]);
      dial.push({ a: add3(q, [0, -.5, 0]), b: q, ca: mul(GRAY, .3), cb: night ? mul(ICE, 1.0 + r() * .5) : mul(GRAY, .9 + r() * .5), s: .02, sb: night ? .05 : .036, delay: h / 24 }); }
    for (let h = 0; h < 24; h++) { const night = h < 5, L = h % 6 ? 7 : 12; for (let j = 0; j < L; j++) { const q = hp(h, Rr + .1 - .07 * j);
      dial.push({ a: add3(q, [0, -.6, 0]), b: q, ca: mul(GRAY, .5), cb: night ? mul(ICE, 1.25) : mul(GRAY, 1.3), s: .03, sb: night ? .06 : .045, delay: h / 24 }); } }
    for (let h = 0; h < 24; h++) { const k = Math.round(26 * (+lb[h] || 0) / mx); for (let j = 0; j < k; j++) for (let q = 0; q < 2; q++) { const b = add3(hp(h, Rr - .2), [gauss(r) * .06, .3 + j * .17, gauss(r) * .06]);
      cols.push({ a: hp(h, Rr - .2), b, ca: mul(PINK, .3), cb: mul(h === peakHour(lb) ? RED : PINK, 1 + r() * .6), s: .03, sb: .05 + r() * .03, delay: (j / 26) * .8 + r() * .2 }); } }
    return { hp, dial: morph(dial, { span: .3 }), cols: cols.length ? morph(cols, { span: .3 }) : null, peak: peakHour(lb), lb };
  });
}
const peakHour = lb => { let b = 0, v = -1; for (let h = 0; h < 24; h++) if ((+lb[h] || 0) > v) { v = +lb[h] || 0; b = h; } return b; };
function sNight(bt, f) {
  const G = nightGroup(), g0 = runStart('night', bt), st = f.stage;
  const land = t => drift(NIGHTP, t - g0, 1.0, .003);
  const sh = { key: 'night', g0, fly: 1.7, arc: 2.5, land, world: () => ({ ...BASEW, uNight: 1, uGain: 1.25 }), sky: () => ({ gain: .7 }) };
  const hours = t => [0, 6, 12, 18].map(h => ({ text: `${h}`, key: 'nh' + h, w: G.hp(h, 7.2), center: true, dx: 0, dy: -14, size: 26, color: 'rgba(214,224,255,.7)', glow: coldG, ...appear(t, g0 + .4) }))
    .concat([{ text: '凌晨', key: 'nn', w: G.hp(2.5, 7.9), center: true, dx: 0, dy: -16, size: 30, color: coldL, glow: coldG, ...appear(t, g0 + .8) }]);
  const dial = (t, w) => G.dial.show(R(t, g0, 1.2), w);
  // 数字放在表盘那一层的深度上（焦点在表盘；放近了会虚成一团白）
  if (st === 'minutes') { const pl = front(land((bt.start + bt.end) / 2), 0, .62, 24), cnt = counter({ color: [.72, .82, 1] }), hPx = 150, tl = landAt(bt), v = +f.value || 0, ul = unitLabel('分钟', pl, cnt.width(fmt(v), hPx), hPx, tl - .2, { color: coldL, glow: coldG });
    return { ...sh, update: (t, w) => { dial(t, w); cnt.put(fmt(v * RO(t, tl - .9, .9)), pl, hPx, w * R(t, tl - 1, .3), flashC([.72, .82, 1], t, tl)); }, labels: t => [...hours(t), ul(t)] }; }
  if (st === 'likes' && G.cols) { const h = f.hour ?? G.peak;
    return { ...sh, update: (t, w) => { dial(t, w); G.cols.show(clamp((t - bt.start - .1) / 1.6), w); },
      labels: t => [...hours(t), { text: `${h} 点`, w: add3(G.hp(h, 6.1), [0, .45 + 26 * .17, 0]), center: true, dx: 0, dy: -40, size: 32, color: 'rgba(255,140,140,.98)', glow: 'rgba(255,60,60,.5)', ...appear(t, bt.start + 1.3) }] }; }
  return { ...sh, update: dial, labels: hours };
}
function sMoment(bt, f) {
  if (f.stage === 'stack' || !f.at) {
    const sp = once('sparks', () => { const r = rnd(123), pts = []; for (let i = 0; i < 320; i++) { const [d] = DAYS[Math.floor(r() * DAYS.length)], q = posOf(d); pts.push({ p: add3(q, [gauss(r) * .25, gauss(r) * .12 + .15, gauss(r) * .25]), c: mul(r() < .4 ? PINK : CREAM, .5 + r() * .7), s: .03 + r() * .03 }); }
      return points(pts, { twinkle: .8, drift: .03 }); });
    const P0 = side(60, 0, 19, 16, { ap: 8 });
    return { key: 'stack', land: t => orbit(P0, (t - bt.start) * 6), world: () => ({ ...BASEW, uGain: 1.05 }), update: (t, w) => sp.show(w * R(t, bt.start, .8)) };
  }
  let day = String(f.at).slice(0, 10); if (DAYI[day] == null) day = DAYS[DAYS.length - 1][0];
  const key = 'mom:' + f.at;
  const G = once(key, () => { const p = posOf(day), o = outOf(day), tg = [-o[2], 0, o[0]], sp = add3(add3(p, o, .4), [0, .1, 0]);
    const P0 = pose(add3(add3(sp, norm3(add3(o, tg, .4)), 7), [0, 1.3, 0]), add3(sp, [0, .1, 0]), { focus: 7.1, ap: 18 }), pl = plAt(P0, sp);
    return { day, p, sp, P0, pl, g0: bt.start, idx: 0, songT: bt.start + 1.2, songSet: false, secT: null, core: coreStar(sp, p, hashStr(key)), c1: counter({ color: [.75, .82, 1] }), c2: counter({ color: GOLD }),
      h1: morph(heartList(pl, offs(pl, -120, -10).c, 40, 24, [1, .35, .5], 7), { span: .5 }), h2: morph(heartList(pl, offs(pl, 120, -10).c, 40, 24, [1, .35, .5], 8), { span: .5 }) }; });
  const idx = G.idx++;
  if (idx >= 1 && !f.second && !G.songSet) { G.songT = bt.start + .25; G.songSet = true; }
  if (f.second && G.secT == null) G.secT = bt.start;
  const c1pl = offs(G.pl, 0, 330), c1up = offs(G.pl, 0, 470), cl1 = hm(f.at), cl2 = hm(f.at2);
  return { key, g0: G.g0, land: t => drift(G.P0, t - G.g0, .8, .005), world: () => ({ ...BASEW, uMA: arr(m => m === mOf(day) ? 1 : .6), uPen: DAYI[day], uPenAmt: .7 }),
    update: (t, w) => { G.core.show(R(t, G.g0, .8), w);
      const up = R(t, T(G.secT), .6), pc = { ...c1pl, c: E.lerp3(c1pl.c, c1up.c, up) };
      if (cl1) G.c1.put(cl1, pc, 120 - 50 * up, w * R(t, G.g0 + .95, .4) * (1 - .45 * up), [.75, .82, 1]);
      if (cl2 && G.secT != null) G.c2.put(cl2, c1pl, 120, w * R(t, G.secT + .1, .4), flashC(GOLD, t, G.secT + .5, .5));
      G.h1.show(R5(t, G.songT, .5), w * (t > G.songT ? 1 : 0) * (1 - .5 * up));
      if (G.secT != null) G.h2.show(R5(t, G.secT + .6, .5), w * (t > G.secT + .6 ? 1 : 0)); },
    labels: t => { const up = R(t, T(G.secT), .6), L = [{ text: `${mOf(day) + 1} 月 ${dOf(day)} 日`, key: key + 'd', w: G.sp, center: true, dx: 0, dy: -470 - 140 * up, size: 30, ls: .12, color: coldL, glow: coldG, ...appear(t, G.g0 + .2) }];
      L.push({ text: `♥ 《${short(f.title, 14)}》`, key: key + 's1', w: G.sp, center: true, dx: 0, dy: 160 - 0 * up, size: 40, font: 'serif', weight: 700, color: 'rgba(255,226,220,.98)', glow: 'rgba(255,80,120,.45)', ...appear(t, G.songT), a: appear(t, G.songT).a * (1 - .55 * up) });
      if (f.artist) L.push({ text: f.artist, key: key + 'a1', w: G.sp, center: true, dx: 0, dy: 214, size: 24, font: 'sans', color: 'rgba(230,214,190,.75)', ...appear(t, G.songT + .2), a: appear(t, G.songT + .2).a * (1 - .55 * up) });
      if (G.secT != null && f.title2) { L.push({ text: `♥ 《${short(f.title2, 14)}》`, key: key + 's2', w: G.sp, center: true, dx: 0, dy: 268, size: 40, font: 'serif', weight: 700, color: 'rgba(255,226,170,.98)', ...appear(t, G.secT + .6) });
        if (f.artist2) L.push({ text: f.artist2, key: key + 'a2', w: G.sp, center: true, dx: 0, dy: 322, size: 24, font: 'sans', color: 'rgba(230,214,190,.75)', ...appear(t, G.secT + .8) }); }
      return L; } };
}

// ─── F：明信片、底账、回到第 99 遍 ──────────────────────────────────
// 没有「差一次满整数」的歌时，结尾那句（明年再来对一次账）回到全年总分钟：数字和「分钟」都用星拼，随镜头一起拉远
const HAS_CB = S.beats.some(b => !b.skip && b.scene === 'finale' && b.focus?.stage === 'callback');
const MIN_TOTAL = +(S.beats.find(b => !b.skip && b.scene === 'ledger' && b.focus?.stage === 'minutes')?.focus.value || 0);
function sEndLedger(bt) {
  const G = once('endledger', () => { const pl = front(ROUNDP, 0, .18, 10), cnt = counter({ color: GOLD }), txt = fmt(MIN_TOTAL);
    const k = Math.min(1, 740 / (cnt.width(txt, 220) + 30 + E.textW('分钟', 84, { family: E.SANS, weight: 800 }))), hPx = 220 * k, uh = 84 * k;   // 整组不超过 740 px 宽（和「99 /100」那一镜差不多）
    const wv = cnt.width(txt, hPx), uw = E.textW('分钟', uh, { family: E.SANS, weight: 800 }), tot = wv + 30 * k + uw;
    return { pl: offs(pl, -tot / 2 + wv / 2, 0), hPx, cnt, txt, unit: starText('分钟', offs(pl, tot / 2 - uw / 2, -hPx / 2 + .36 * uh), { hPx: uh, family: E.SANS, weight: 800, col: [1, .86, .62], gain: .7 }) }; });
  const t1 = bt.start + .3, endK = t => R(t, bt.start + .8, Math.max(2, TM.total - bt.start - 1.5));
  return { key: 'endledger', fly: 1.6, arc: 1.2, land: t => dolly(ROUNDH(t - bt.start), -1.3 * E.ease5(endK(t))),
    world: t => ({ ...BASEW, uGain: .5 + .55 * endK(t) }), sky: () => ({ gain: .9 }),
    update: (t, w) => { if (!MIN_TOTAL) return; const o = w * R(t, t1 + .6, .7) * (1 - .45 * endK(t));
      G.cnt.put(G.txt, G.pl, G.hPx, o, GOLD); G.unit.show(R5(t, t1 + .9, 1), o); },
    labels: t => MIN_TOTAL ? [{ text: `${YEAR} · 底账`, key: 'endl', y: 150, size: 30, ls: .35, color: warmL, ...appear(t, t1 + .6), a: appear(t, t1 + .6).a * (1 - R(t, bt.start + 1.5, 1.5)) }] : [] };
}
function sFinale(bt, f) {
  if (f.stage === 'callback_end' && !HAS_CB) return sEndLedger(bt);
  if (f.stage === 'callback' || f.stage === 'callback_end') return sRound(bt, f);
  if (f.stage === 'postcard') {
    const G = once('fin-card', () => { const CP = [0, .7, 10.5], P0 = pose([0, 1.6, 21], CP, { focus: 10.5, ap: 9 }), pl = plAt(P0, CP), r = rnd(9), card = once('card', () => reportCard(4.6));
      const dust = morph(reportPixels(4.6, 7).map(q => { const a = add3(add3(CP, pl.rx, q.x), pl.uy, q.y); return { a, b: add3(add3(a, norm3([gauss(r), gauss(r) + .4, gauss(r)]), 1.5 + r() * 4), [0, 0, -r() * 3]),
        ca: mul(q.c, .55), cb: mul(q.c, .12), s: .03, sb: .02, delay: clamp(1 - q.u * .5 - q.v * .5 + (r() - .5) * .3) }; }), { span: .6, swirl: .5 });
      return { CP, P0, card, dust, g0: bt.start, n: 0, tearT: null }; });
    if (G.n++ === 1 && G.tearT == null) G.tearT = bt.start + .3;
    return { key: 'fin-card', g0: G.g0, fly: 1.6, land: t => drift(G.P0, t - G.g0, -.6, .004), world: () => ({ ...BASEW, uGain: 1.1 }), sky: () => ({ gain: .9 }),
      update: (t, w) => { const tr = T(G.tearT); G.card.place(G.CP).face(G.P0.pos).show({ o: w * R(t, G.g0, .8) * (1 - R(t, tr + .45, .35)), sheen: lerp(-.5, 2, clamp((t - G.g0 - .6) / 1.4)), curl: R(t, tr, 1.0), bright: .44 });
        G.dust.show(clamp((t - tr - .4) / 2.4), w * (t > tr + .42 ? 1 : 0) * (1 - R(t, tr + 2.6, 1))); } };
  }
  if (f.stage === 'receipt') {
    const rows = (D.receipt || []).slice(0, 7), y0 = 300, dy = Math.min(110, 780 / Math.max(1, rows.length));
    return { key: 'receipt', fly: 1.8, land: t => drift(WIDE, t - bt.start, 3, .004), world: () => ({ ...BASEW, uGain: .7 }), post: () => ({ dim: .08 }),
      labels: t => [{ text: '未删减版 · 底账', y: y0 - 110, size: 40, font: 'serif', weight: 800, color: 'rgba(255,200,110,.98)', ...appear(t, bt.start + .1) },
        ...rows.flatMap((r, i) => { const y = y0 + i * dy, ap = appear(t, bt.start + .5 + i * .35);
          return [{ text: String(r[0]), x: 150, y, align: 'left', size: 30, font: 'serif', weight: 600, color: 'rgba(255,236,214,.95)', ...ap },
            { text: String(r[1]), x: 930, y: y - 2, align: 'right', size: 34, font: 'num', weight: 800, color: 'rgba(255,200,110,.98)', ...ap },
            { dots: [150, 930], y: y + 50, a: ap.a * .45 }]; })] };
  }
  return sHold(bt, f);
}
function sHold(bt) {
  const pr = PREV, P0 = pr ? pr.land(bt.start) : WIDE, w = pr?.world, s = pr?.sky;
  return { key: null, land: t => drift(P0, t - bt.start, 1.0, .003), world: w ? (t => w(t)) : () => ({ ...BASEW }), sky: s };
}

const RECIPES = { open: sOpen, ledger: sLedger, streak: sStreak, title: sTitle, spiral: sSpiral, label: sLabel, champions: sChamp, song: sSong, recent: sRecent,
  rank: sRank, name: sName, round: sRound, account: sAccount, artist: sArtist, burst: sBurst, alltime: sAlltime, night: sNight, moment: sMoment, finale: sFinale };

export function build() {
  let ch = null;
  for (const bt of ORDER) {
    const sb = SB[bt.id], f = sb.focus || {};
    if (sb.ch !== ch) { ch = sb.ch; if (ch !== 'B') { const { uBreak, uBreakDay, ...rest } = BASEW; BASEW = rest; } }
    let s = null; try { s = (RECIPES[sb.scene] || sHold)(bt, f); } catch (e) { console.error('镜头配方出错，改成停留', bt.id, e); s = null; }
    if (!s) s = sHold(bt, f);
    const chChange = PREV && SB[PREV.id]?.ch !== sb.ch && sb.scene !== 'label';
    PREV = addShot({ id: bt.id, start: bt.start, g0: bt.start, ...(chChange ? { fly: 1.7, arc: 2 } : {}), ...s, start: s.start ?? bt.start });
  }
  finalizeShots();
}
