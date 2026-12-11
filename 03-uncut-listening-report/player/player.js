// 年度听歌报告·未删减版 · 星图播放器
// 画面只由时间 t 决定：renderFrame(t)。默认画 3D 星图（stage3d.js + scenes3d.js，three.js 在 vendor/）；
// 没有 WebGL 时退回本文件里的 2D 星图（canvas 2D）。声音在 audio.js（Web Audio）。
// 数据：window.STORY（story.json）、window.TIMING（build 算好的每句起止和配音文件）。
(() => {
'use strict';
const S = window.STORY, TM = window.TIMING;
const RATIO = TM.ratio || '3:4';
const W = 1080, H = RATIO === '9:16' ? 1920 : 1440, FPS = 30;
const SUB_Y = RATIO === '9:16' ? 1590 : 1268;
const TOP = RATIO === '9:16' ? 250 : 110, BOT = SUB_Y - 70;
const CX = W / 2, CY = (TOP + BOT) / 2, CH = BOT - TOP;
const SANS = '"PingFang SC","Hiragino Sans GB","Noto Sans CJK SC","Noto Sans SC","Microsoft YaHei","Source Han Sans SC",sans-serif';
const SERIF = '"Songti SC","STSong","Noto Serif CJK SC","Noto Serif SC","Source Han Serif SC","SimSun",serif';
const NUMF = '"Helvetica Neue","Arial",' + SANS;
const BG = '#030407', GOLD = '#F4B620', INK = '#F3EFE6';

// ─── 小工具 ─────────────────────────────────────────────
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const ease = x => (x = clamp(x), x * x * (3 - 2 * x));
const easeOut = x => (x = clamp(x), 1 - (1 - x) ** 3);
const R = (t, a, d) => ease((t - a) / d);
const lerp = (a, b, k) => a + (b - a) * k;
function rng(seed) { let s = seed >>> 0 || 1; return () => { s = (s + 0x6D2B79F5) >>> 0; let x = s; x = Math.imul(x ^ x >>> 15, x | 1); x ^= x + Math.imul(x ^ x >>> 7, x | 61); return ((x ^ x >>> 14) >>> 0) / 4294967296; }; }
const hashStr = s => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.codePointAt(0), 16777619); return h >>> 0; };
const gauss = r => { let u = 0; while (!u) u = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(6.2832 * r()); };
const fmt = n => Math.round(n).toLocaleString('en-US');
const ML = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

// ─── 调色板与星星贴图 ─────────────────────────────────────
const PAL = { cream: [255, 228, 190], gold: [255, 186, 60], amber: [255, 140, 50], red: [255, 64, 48], cold: [130, 160, 255], gray: [92, 100, 125], pink: [255, 120, 170], white: [255, 250, 240] };
const PK = Object.keys(PAL), PI = Object.fromEntries(PK.map((k, i) => [k, i]));
const SPR = PK.map(k => { const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'); const [r, gg, b] = PAL[k];
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(.12, `rgba(${r},${gg},${b},.95)`); gr.addColorStop(.32, `rgba(${r},${gg},${b},.32)`);
  gr.addColorStop(.6, `rgba(${r},${gg},${b},.07)`); gr.addColorStop(1, `rgba(${r},${gg},${b},0)`);
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64); return c; });

// ─── 星池：所有画面共用同一批星，镜头之间是星星在流动 ────────────
const N = 2300;
const POOL = (() => { const r = rng(7); const a = [];
  for (let i = 0; i < N; i++) { const bright = r() < .07;
    a.push({ hx: r() * W, hy: r() * H, size: bright ? 1.7 + r() * .9 : .55 + Math.exp(gauss(r) * .35) * .55, b: bright ? 1 : .45 + r() * .45,
      ph: r() * 6.28, sp: .4 + r() * 1.3, jx: r() - .5, jy: r() - .5, dl: r() * .28, sw: (r() - .5) * 90 }); }
  return a; })();
const SKY = (() => { const r = rng(11); return Array.from({ length: 520 }, () => ({ x: r() * W, y: r() * H, s: .35 + r() * .7, a: .08 + r() * .22, ph: r() * 6.28 })); })();

// ─── 字形取样：文字变成一团星 ───────────────────────────────
const GCACHE = new Map();
function glyphPts(text, font, step) {
  const key = text + '|' + font + '|' + step; if (GCACHE.has(key)) return GCACHE.get(key);
  const c = document.createElement('canvas'), g = c.getContext('2d'); g.font = font;
  const m = g.measureText(text); const w = Math.ceil(m.width) + 40, fs = parseFloat(font.match(/(\d+(?:\.\d+)?)px/)[1]), h = Math.ceil(fs * 1.45);
  c.width = w; c.height = h; g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#fff'; g.fillText(text, w / 2, h / 2);
  const d = g.getImageData(0, 0, w, h).data, pts = [], r = rng(hashStr(key));
  for (let y = 0; y < h; y += step) for (let x = 0; x < w; x += step) {
    if (d[((y | 0) * w + (x | 0)) * 4 + 3] > 120) pts.push({ x: x - w / 2 + (r() - .5) * step * .76, y: y - h / 2 + (r() - .5) * step * .76 }); }
  const out = { pts, w: m.width, h: fs }; GCACHE.set(key, out); return out;
}
function fitSize(text, family, weight, maxW, maxSize) {
  const g = document.createElement('canvas').getContext('2d'); g.font = `${weight} 100px ${family}`;
  return Math.min(maxSize, Math.floor(100 * maxW / Math.max(1, g.measureText(text).width)));
}
/** 文字星团：返回 pts（屏幕坐标） */
function textStars(text, { x = CX, y = CY, family = SERIF, weight = 700, size = 200, maxW = W - 160, col = 'gold', a = 1, s = 1, step } = {}) {
  const fs = fitSize(text, family, weight, maxW, size); const st = step || clamp(Math.round(fs / 25), 5, 14);
  const gp = glyphPts(text, `${weight} ${fs}px ${family}`, st);
  return gp.pts.map(p => ({ x: x + p.x, y: y + p.y, c: col, a, s }));
}
const numStars = (text, o = {}) => textStars(text, Object.assign({ family: NUMF, weight: 800, size: 300 }, o));
function ringPts(cx, cy, r, n, o = {}) { const a0 = o.a0 ?? -Math.PI / 2, span = o.span ?? Math.PI * 2;
  return Array.from({ length: n }, (_, i) => ({ x: cx + r * Math.cos(a0 + span * i / (o.closed === false ? n - 1 : n)), y: cy + r * Math.sin(a0 + span * i / (o.closed === false ? n - 1 : n)), c: o.col || 'cream', a: o.a ?? .8, s: o.s ?? 1 })); }
function rectPts(cx, cy, w, h, gap, o = {}) { const pts = []; const per = 2 * (w + h); const n = Math.round(per / gap);
  for (let i = 0; i < n; i++) { let d = i * per / n, x, y;
    if (d < w) { x = cx - w / 2 + d; y = cy - h / 2; } else if ((d -= w) < h) { x = cx + w / 2; y = cy - h / 2 + d; } else if ((d -= h) < w) { x = cx + w / 2 - d; y = cy + h / 2; } else { d -= w; x = cx - w / 2; y = cy + h / 2 - d; }
    pts.push({ x, y, c: o.col || 'cream', a: o.a ?? .7, s: o.s ?? .9 }); }
  return pts; }
function heartPts(cx, cy, sc, n, col = 'red') { const pts = []; for (let i = 0; i < n; i++) { const t = i / n * Math.PI * 2;
  pts.push({ x: cx + sc * 16 * Math.sin(t) ** 3 / 16, y: cy - sc * (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) / 16, c: col, a: 1, s: 1 }); }
  return pts; }

// ─── 数据 ──────────────────────────────────────────────
const D = S.data || {};
const YEAR = S.year;
const HASDAILY = Object.keys(D.daily || {}).length > 0;
// 没有逐日记录（手填模式）时，把每月分钟平均摊到当月每一天，只用来画星系，不出现在任何数字里
const DAYS = (Object.keys(D.daily || {}).length ? Object.entries(D.daily) : Object.entries(D.monthly || {}).flatMap(([m, v]) => {
  const n = ML[+m.slice(5, 7) - 1] + (m.slice(5, 7) === '02' && +m.slice(0, 4) % 4 === 0 ? 1 : 0); return Array.from({ length: n }, (_, i) => [`${m}-${String(i + 1).padStart(2, '0')}`, v / n]); }))
  .sort((a, b) => a[0] < b[0] ? -1 : 1);
const dayIdx = Object.fromEntries(DAYS.map(([d], i) => [d, i]));

// 年度星系：每天一团星，星数 ∝ 当天分钟数；一个月绕一圈
const GALAXY = (() => {
  if (!DAYS.length) return null;
  const tot = DAYS.reduce((s, [, m]) => s + m, 0), unit = Math.max(4, tot / 1850);
  const r0 = 70, rMax = Math.min(W / 2 - 70, CH / 2 - 10), dr = (rMax - r0) / 12;
  const r = rng(29), pts = [], dayOf = [], centers = {};
  for (const [d, m] of DAYS) {
    const mi = +d.slice(5, 7) - 1, dd = +d.slice(8, 10); const f = mi + (dd - .5) / ML[mi];
    const th = -Math.PI / 2 + 2 * Math.PI * (dd - .5) / ML[mi], rr = r0 + f * dr;
    const bx = CX + rr * Math.cos(th), by = CY + rr * Math.sin(th) * .92; centers[d] = [bx, by];
    const k = Math.round(m / unit); const sg = 3 + Math.sqrt(k) * 1.6;
    for (let j = 0; j < k; j++) { pts.push({ x: bx + gauss(r) * sg, y: by + gauss(r) * sg * .9, c: 'cream', a: .9, s: 1 }); dayOf.push(d); }
    if (!k && m === 0) { pts.push({ x: bx, y: by, c: 'gray', a: .25, s: .6 }); dayOf.push(d); }
  }
  // 随机打散顺序，让变形时星从四面八方来
  const idx = pts.map((_, i) => i); for (let i = idx.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
  return { pts: idx.map(i => pts[i]), dayOf: idx.map(i => dayOf[i]), centers, r0, dr };
})();
const monthOf = d => d.slice(0, 7);

// ─── 画面（每句一个）：pts = 星的落点；cam = 镜头；ov = 叠在上面的清晰文字 ────
const SC = {};
const dimAll = (pts, a = .22, c) => pts.map(p => Object.assign({}, p, { a: p.a * a, c: c || (p.c === 'gold' ? 'cream' : p.c) }));

SC.open = (f) => {
  if (f.stage === 'app') return { pts: rectPts(CX, CY, 560, 760, 13, { a: .55 }).concat(textStars(String(YEAR), { y: CY - 120, family: NUMF, size: 150, col: 'cream', a: .5 })),
    ov: (g, lt) => { label(g, '年度报告 · 生成中', CX, CY + 120, 34, SANS, 500, .55 * R(lt, .3, .6) * (.6 + .4 * Math.sin(lt * 3))); } };
  if (f.stage === 'ledger') return { pts: rectPts(CX, CY, 420, 880, 12, { a: .6 }).concat(receiptRows(6, .5)), ov: (g, lt) => label(g, '底账', CX, CY - 470 + 24, 34, SERIF, 700, .7 * R(lt, .2, .5)) };
  // scan：日历格子 + 扫描线
  const cal = calendarPts('listened');
  return { pts: cal.pts.map(p => Object.assign({}, p, { a: p.a * .5 })), anim: (p, i, lt) => { const y = TOP + (lt / 2.6) * CH; const d = Math.abs(p.y - y); return d < 40 ? { a: 1 - d / 40, c: 'gold' } : null; } };
};
function receiptRows(n, a) { const pts = []; for (let k = 0; k < n; k++) for (let x = -150; x <= 150; x += 14) if (k % 2 || x < 60) pts.push({ x: CX + x, y: CY - 300 + k * 110, c: 'cream', a, s: .7 }); return pts; }

function calendarPts(stage) {
  const days = DAYS.length ? DAYS : [], cols = RATIO === '9:16' ? 18 : 21, cell = Math.min((W - 200) / cols, 40);
  const rows = Math.ceil(days.length / cols), x0 = CX - (cols - 1) * cell / 2, y0 = TOP + 40;
  const pts = days.map(([d, m], i) => { const on = m >= 1 && HASDAILY; return { x: x0 + (i % cols) * cell, y: y0 + Math.floor(i / cols) * cell,
    c: stage === 'days' || !HASDAILY ? 'cream' : (on ? 'gold' : 'gray'), a: stage === 'days' || !HASDAILY ? .5 : (on ? .95 : .3), s: stage === 'days' ? .9 : (on ? 1.15 : .7), d }; });
  return { pts, bottom: y0 + rows * cell };
}
SC.ledger = (f) => {
  const cal = calendarPts(f.stage === 'days' ? 'days' : 'listened'); const ny = Math.min(BOT - 150, cal.bottom + 190);
  if (f.stage === 'minutes') { const v = fmt(f.value);
    return { pts: dimAll(cal.pts, .25).concat(numStars(v, { y: CY + 40, size: 260, maxW: W - 140 })), ov: (g, lt) => label(g, '分钟', CX, CY + 230, 44, SANS, 600, R(lt, .6, .5)) }; }
  const n = f.value ?? (f.stage === 'days' ? DAYS.length : DAYS.filter(([, m]) => m >= 1).length);
  return { pts: cal.pts.concat(numStars(String(n), { y: ny, size: 190, col: f.stage === 'days' ? 'cream' : 'gold' })),
    ov: (g, lt) => label(g, '天', CX + 190, ny + 30, 44, SANS, 600, R(lt, .5, .5)) };
};
SC.streak = (f) => {
  const cal = calendarPts('listened'); const i0 = dayIdx[`${YEAR}-01-01`] ?? 0; const s0 = DAYS.findIndex(([d]) => d >= (f.start || ''));
  const a = Math.max(0, s0), b = a + (f.days || 0);
  const pts = cal.pts.map((p, i) => i >= a && i < b ? Object.assign({}, p, { c: 'gold', a: 1, s: 1.2 }) : Object.assign({}, p, { c: 'gray', a: .25 }));
  const ny = Math.min(BOT - 150, cal.bottom + 190);
  return { pts: pts.concat(numStars(String(f.days), { y: ny, size: 190 })), anim: (p, i, lt) => (i >= a && i < b && i < cal.pts.length) ? { a: (i - a) / (b - a) < lt / 2.2 ? 1 : .25 } : null,
    ov: (g, lt) => label(g, '天 · 一天没断', CX + 250, ny + 30, 40, SANS, 600, R(lt, 1, .5)) };
};
SC.title = (f) => ({ pts: textStars(f.text || '未删减版', { size: 230, col: 'gold' }), ov: (g, lt) => label(g, `UNCUT · ${YEAR}`, CX, CY + 200, 34, NUMF, 600, .6 * R(lt, .5, .6), 8) });

SC.spiral = (f) => {
  if (!GALAXY) return { pts: [] };
  const G = GALAXY, st = f.stage; let cam = { x: CX, y: CY, z: 1 }; let ov = null;
  const months = Object.keys(D.monthly || {}).sort(); const H1 = m => +m.slice(5, 7) <= 6;
  const dropAt = (S.beats.find(b => b.focus && b.focus.stage === 'drop') || {}).focus?.month;
  const pts = G.pts.map((p, i) => { const d = G.dayOf[i], m = monthOf(d); let c = p.c, a = p.a;
    if (st === 'prev') a *= .35;
    if (st === 'h1') { c = H1(m) ? 'gold' : 'cream'; a = H1(m) ? 1 : .25; }
    if (st === 'peak_month') { c = m === f.month ? 'gold' : 'cream'; a = m === f.month ? 1 : .2; }
    if (st === 'peak_day') { c = d === f.day ? 'red' : 'cream'; a = d === f.day ? 1 : .16; }
    if (st === 'drop') { const lo = dropAt && m >= dropAt; c = lo ? 'cold' : 'cream'; a = lo ? .75 : .35; }
    if (st === 'drop_run') { const on = (f.months || []).includes(m); c = on ? 'cold' : 'cream'; a = on ? 1 : .18; }
    if (st === 'last') { c = m === f.month ? 'cold' : (m === (S.beats.find(b => b.focus?.stage === 'peak_month') || {}).focus?.month ? 'gold' : 'cream'); a = c === 'cream' ? .16 : 1; }
    if (st === 'halves') { c = H1(m) ? 'amber' : 'cold'; a = .85; }
    return { x: p.x, y: p.y, c, a, s: p.s }; });
  if (st === 'peak_day' && G.centers[f.day]) { const [x, y] = G.centers[f.day]; cam = { x: lerp(CX, x, .7), y: lerp(CY, y, .7), z: 1.9 };
    ov = (g, lt) => { label(g, `${+f.day.slice(5, 7)}.${f.day.slice(8)}`, x, y - 70, 40, NUMF, 700, R(lt, .4, .5), 0, true); if (f.hours) label(g, `${f.hours} 小时`, x, y + 80, 40, SANS, 600, R(lt, .9, .5), 0, true); }; }
  const mlabel = (g, lt, ms, txt, col) => { for (const m of ms) { const mi = +m.slice(5, 7) - 1; const rr = G.r0 + (mi + 1) * G.dr + 6; label(g, txt(m), CX + 8, CY - rr * .92, 26, SANS, 600, .8 * R(lt, .3, .5), 0, false, col); } };
  if (st === 'all' || st === 'prev') ov = (g, lt) => { mlabel(g, lt, months.filter((_, i) => i % 3 === 0 || i === months.length - 1), m => `${+m.slice(5, 7)}月`);
    if (st === 'prev') prevYears(g, lt); };
  if (st === 'peak_month') ov = (g, lt) => mlabel(g, lt, [f.month], m => `${+m.slice(5, 7)}月 · ${fmt(D.monthly[m])} 分钟`, GOLD);
  if (st === 'drop_run') ov = (g, lt) => (f.months || []).forEach((m, k) => mlabel(g, lt - k * .9, [m], m => `${+m.slice(5, 7)}月 ${fmt(D.monthly[m])}`, '#9fb4ff'));
  if (st === 'last') ov = (g, lt) => mlabel(g, lt, [f.month], m => `${+m.slice(5, 7)}月 ${fmt(D.monthly[m])}`, '#9fb4ff');
  return { pts, cam, ov, key: 'galaxy' };
};
function prevYears(g, lt) { const ym = D.year_minutes || {}; const ys = Object.keys(ym).filter(y => +y < YEAR).sort().slice(-2);
  ys.forEach((y, i) => label(g, `${y} · ${fmt(ym[y])} 分钟`, CX, BOT - 70 + i * 44, 32, NUMF, 600, .75 * R(lt, .3 + i * .3, .5), 0, false, '#cfc4b0')); }

SC.label = (f) => {
  const name = f.name || ''; const RR = Math.min(360, CH * .36);
  const ring = ringPts(CX, CY, RR, 150, { col: f.n === 5 ? 'gold' : 'red', a: .8, s: 1.25 });
  const head = f.n === 5 ? '未删减版的你' : `未删减版 · 第 ${['', '一', '二', '三', '四'][f.n]} 张`;
  if (!f.reveal) {   // 揭晓前：星环一圈圈亮起、中间一团待命的星，别让画面空着
    const core = ringPts(CX, CY, RR * .34, 46, { col: f.n === 5 ? 'gold' : 'cream', a: .5, s: .9 }).concat(ringPts(CX, CY, RR * .16, 18, { col: 'cream', a: .6, s: .8 }));
    return { pts: ring.concat(core), anim: (p, i, lt) => i < 150 ? ({ a: .35 + .65 * Math.max(0, Math.sin(lt * 2.2 - i * 2 * Math.PI / 150)) ** 2 }) : ({ a: .3 + .35 * Math.sin(lt * 3 + i) ** 2 }),
      ov: (g, lt) => label(g, head, CX, TOP + 60, 38, SANS, 600, R(lt, .2, .5)) };
  }
  return { pts: ring.concat(textStars(name, { size: name.length > 6 ? 150 : 190, maxW: Math.min(W - 200, 2 * RR * .92), col: 'gold', family: SERIF, weight: 900 })),
    ov: (g, lt) => label(g, head, CX, TOP + 60, 38, SANS, 600, 1) };
};

SC.song = (f) => {
  const n = Math.min(f.n || 0, 160), cy = CY - 40, R0 = Math.min(300, CH * .3);
  const core = [{ x: CX, y: cy, c: 'white', a: f.stage === 'meet' ? 1 : .05, s: f.stage === 'meet' ? 5 : 1 }];
  if (f.stage === 'meet') return { pts: core.concat(ringPts(CX, cy, R0, n, { a: .12, s: .7 })), ov: (g, lt) => songCard(g, f, lt, cy + R0 + 90, false) };
  const orbit = ringPts(CX, cy, R0, n, { col: f.stage === 'fade' ? 'cold' : 'gold', a: f.stage === 'fade' ? .35 : 1, s: 1.1 });
  return { pts: core.concat(orbit, numStars(String(f.n), { y: cy, size: 170, col: f.stage === 'fade' ? 'cold' : 'gold', a: f.stage === 'fade' ? .4 : 1 })),
    anim: (p, i, lt) => { if (i === 0 || i > n) return null; const k = i - 1; const ang = -Math.PI / 2 + 2 * Math.PI * k / n + lt * .35; const lit = f.stage === 'loop' ? (k / n < lt / 1.6 ? 1 : .15) : null;
      return { x: CX + R0 * Math.cos(ang), y: cy + R0 * Math.sin(ang), a: lit }; },
    ov: (g, lt) => songCard(g, f, lt, cy + R0 + 90, true) };
};
function songCard(g, f, lt, y, showCount) {
  label(g, `《${f.title}》`, CX, y, 56, SERIF, 700, R(lt, .2, .5));
  if (f.artist) label(g, f.artist, CX, y + 62, 32, SANS, 500, .7 * R(lt, .4, .5));
  if (f.first && !showCount) { const t = f.first; label(g, `${+t.slice(5, 7)}.${t.slice(8, 10)}  ${t.slice(11, 16)}  第一次`, CX, TOP + 50, 34, NUMF, 600, .8 * R(lt, .3, .5)); }
  if (showCount && f.day) label(g, `${+f.day.slice(5, 7)}.${f.day.slice(8, 10)} 这一天`, CX, TOP + 50, 34, NUMF, 600, .8 * R(lt, .3, .5));
}

SC.champions = (f) => {
  const ch = D.champions || []; const rr = Math.min(390, CH * .4);
  const pos = ch.map((c, i) => { const mi = +c.month.slice(5, 7) - 1; const th = -Math.PI / 2 + 2 * Math.PI * mi / 12; return [CX + rr * Math.cos(th), CY + rr * Math.sin(th)]; });
  let pts = []; ch.forEach((c, i) => { const on = f.stage === 'champ' && c.month === f.month; const k = 6 + Math.round(Math.sqrt(c.n) * 2.2); const r = rng(hashStr(c.month));
    for (let j = 0; j < k; j++) pts.push({ x: pos[i][0] + gauss(r) * (on ? 26 : 12), y: pos[i][1] + gauss(r) * (on ? 26 : 12), c: on ? 'gold' : 'cream', a: f.stage === 'champ' && !on ? .22 : .85, s: 1 }); });
  pts = pts.concat(ringPts(CX, CY, rr, 72, { a: .12, s: .6 }));
  return { pts, ov: (g, lt) => { ch.forEach((c, i) => { const on = f.stage === 'champ' && c.month === f.month; const [x, y] = pos[i];
      const ox = x < CX - 20 ? -1 : x > CX + 20 ? 1 : 0; let tx = x + ox * 30; const ty = y + (ox ? 0 : (y < CY ? -46 : 50));
      g.font = `600 ${on ? 34 : 24}px ${SERIF}`; const tw = g.measureText(c.title).width; if (ox < 0) tx = Math.max(tx, 28 + tw); if (ox > 0) tx = Math.min(tx, W - 28 - tw);
      label(g, `${+c.month.slice(5, 7)}月`, tx, ty - 18, 22, SANS, 600, (on ? 1 : .45) * R(lt, .2 + i * .05, .4), 0, false, on ? GOLD : null, ox < 0 ? 'right' : ox > 0 ? 'left' : 'center');
      label(g, c.title, tx, ty + 14, on ? 34 : 24, SERIF, 600, (f.stage === 'champ' ? (on ? 1 : .25) : .6) * R(lt, .3 + i * .05, .4), 0, false, on ? GOLD : null, ox < 0 ? 'right' : ox > 0 ? 'left' : 'center'); });
    if (f.stage === 'champ') label(g, `${f.n} 遍`, CX, CY, 64, NUMF, 800, R(lt, .4, .5), 0, true, GOLD); } };
};
SC.recent = (f) => { const it = f.items || []; let pts = [];
  it.forEach((x, i) => { const cx = CX + (i ? 220 : -220); pts = pts.concat(ringPts(cx, CY - 30, 120, 40, { col: 'gold', a: .7 }), [{ x: cx, y: CY - 30, c: 'white', a: 1, s: 3.5 }]); });
  return { pts, anim: (p, i, lt) => { const k = i % 41; if (k === 40) return null; const cx = CX + (i >= 41 ? 220 : -220); const ang = 2 * Math.PI * k / 40 + lt * (i >= 41 ? -.4 : .4); return { x: cx + 120 * Math.cos(ang), y: CY - 30 + 120 * Math.sin(ang) }; },
    ov: (g, lt) => it.forEach((x, i) => { const cx = CX + (i ? 220 : -220); label(g, `《${x.title}》`, cx, CY + 150, 40, SERIF, 700, R(lt, .3 + i * .4, .5)); label(g, x.artist, cx, CY + 200, 28, SANS, 500, .7 * R(lt, .5 + i * .4, .5)); }) };
};
SC.rank = (f) => { const ts = (D.top_songs || []).slice(0, 8); const y0 = TOP + 70, dy = Math.min(108, (CH - 120) / Math.max(1, ts.length)); let pts = [];
  ts.forEach((x, i) => { const on = f.stage === 'pick' && i === f.idx; const r = rng(i + 3); const k = 4 + Math.round(Math.sqrt(x.n) * 1.6); const bx = CX - 300 + (i % 2) * 40, by = y0 + i * dy;
    for (let j = 0; j < k; j++) pts.push({ x: bx + gauss(r) * 9, y: by + gauss(r) * 9, c: on ? 'gold' : 'cream', a: f.stage === 'pick' && !on ? .25 : .9, s: 1 }); });
  return { pts, ov: (g, lt) => ts.forEach((x, i) => { const on = f.stage === 'pick' && i === f.idx; const by = y0 + i * dy, bx = CX - 300 + (i % 2) * 40;
    label(g, x.title.length > 14 ? x.title.slice(0, 13) + '…' : x.title, bx + 60, by - 6, on ? 40 : 32, SERIF, 600, (f.stage === 'pick' ? (on ? 1 : .3) : .8) * R(lt, .1 + i * .06, .4), 0, false, on ? GOLD : null, 'left');
    label(g, `${x.n}`, bx + 60, by + 30, 24, NUMF, 600, (f.stage === 'pick' ? (on ? 1 : .3) : .6) * R(lt, .2 + i * .06, .4), 0, false, on ? GOLD : '#b9b2a6', 'left'); }) };
};
SC.name = (f) => ({ pts: textStars(f.name || '', { size: 150, family: SANS, weight: 800, col: 'gold', maxW: W - 120 }), ov: (g, lt) => { if (f.title) label(g, `《${f.title}》`, CX, CY - 190, 46, SERIF, 700, .8 * R(lt, .2, .5)); } });
SC.round = (f) => {
  const big = { y: CY - 40, size: 330 };
  if (f.stage === 'rank') return { pts: numStars('1', Object.assign({ col: 'cream' }, big)), ov: (g, lt) => label(g, `${YEAR} · 第 1 名`, CX, TOP + 60, 36, SANS, 600, R(lt, .2, .5)) };
  const ghost = f.stage === 'ghost' || f.stage === 'title';
  let pts = numStars(String(f.n), Object.assign({}, big, { x: ghost ? CX - 170 : CX, a: f.stage === 'title' ? .3 : 1 }));
  if (ghost) pts = pts.concat(numStars(`/${f.next}`, { x: CX + 230, y: CY - 10, size: 170, col: 'gray', a: f.stage === 'title' ? .2 : .55 }));
  if (f.stage === 'title') pts = pts.concat(textStars(f.title, { y: CY + 230, size: 110, maxW: W - 120, col: 'gold' }));
  return { pts, anim: ghost ? (p, i, lt) => null : null, ov: (g, lt) => { if (f.stage === 'count') label(g, '次', CX + 260, CY + 60, 48, SANS, 600, R(lt, .4, .5)); } };
};
SC.account = (f) => {
  if (f.songs) return { pts: numStars(fmt(f.songs), { y: CY - 20, size: 230 }).concat(ringPts(CX, CY - 20, 440, 60, { a: .15, s: .6 })), ov: (g, lt) => { label(g, '首歌', CX, CY + 160, 44, SANS, 600, R(lt, .5, .5)); label(g, `${f.years} 年`, CX, TOP + 60, 36, SANS, 600, .7 * R(lt, .2, .5)); } };
  return { pts: numStars(String(f.years), { y: CY - 30, size: 380, col: 'cream' }).concat(ringPts(CX, CY - 30, 380, 120, { a: .3, s: .7 })), ov: (g, lt) => label(g, '年', CX, CY + 200, 48, SANS, 600, R(lt, .5, .5)) };
};
SC.artist = (f) => {
  const ny = TOP + 140; const name = textStars(f.name || '', { y: ny, size: 170, family: SANS, weight: 900, col: 'gold', maxW: W - 160 });
  const ch = D.champions || []; const months = Object.keys(D.monthly || {}).filter(m => (S.beats.find(b => b.id === 'D04') ? true : true)).sort().slice(0, 12);
  const no1 = D.artist_no1_months || [];
  if (f.stage === 'name') return { pts: name };
  if (f.stage === 'months') { const n = (D.complete_months || months).length; const cm = D.complete_months || months; const gap = Math.min(80, (W - 200) / n);
    const pts = name.concat(cm.flatMap((m, i) => { const on = no1.includes(m); return ringPts(CX - (n - 1) * gap / 2 + i * gap, CY + 60, on ? 22 : 10, on ? 14 : 8, { col: on ? 'gold' : 'gray', a: on ? 1 : .35 }); }));
    return { pts, ov: (g, lt) => cm.forEach((m, i) => label(g, `${+m.slice(5, 7)}`, CX - (n - 1) * gap / 2 + i * gap, CY + 120, 24, NUMF, 600, .7 * R(lt, .2 + i * .05, .4), 0, false, no1.includes(m) ? GOLD : '#7d8396')) }; }
  if (f.stage === 'plays' || f.stage === 'peak') return { pts: dimAll(name, .45).concat(numStars(fmt(f.value), { y: CY + 60, size: 250 })),
    ov: (g, lt) => { label(g, f.stage === 'peak' && f.month ? `${+f.month.slice(5, 7)} 月 · 次` : '次', CX, CY + 230, 42, SANS, 600, R(lt, .5, .5)); } };
  if (f.stage === 'share') { const k = Math.round(120 * (f.share || 0)); const ring = ringPts(CX, CY + 60, 250, 120, { a: .3, col: 'gray' }).map((p, i) => i < k ? Object.assign(p, { c: 'gold', a: 1, s: 1.2 }) : p);
    return { pts: dimAll(name, .45).concat(ring), anim: (p, i, lt) => (i >= name.length && i - name.length < k) ? { a: (i - name.length) / k < lt / 1.5 ? 1 : .2 } : null,
      ov: (g, lt) => label(g, `${Math.round((f.share || 0) * 1000) / 10}%`, CX, CY + 60, 70, NUMF, 800, R(lt, 1, .5), 0, true, GOLD) }; }
  return { pts: name };
};
SC.burst = (f) => {
  const rr = Math.min(330, CH * .34), cy = CY + 10; const arc = ringPts(CX, cy, rr, 80, { a: .25, s: .7, a0: -Math.PI / 2, span: Math.PI * 2 * 40 / 60 });
  if (f.stage === 'time') return { pts: arc, ov: (g, lt) => { const t = f.at || ''; label(g, `${+t.slice(5, 7)}.${t.slice(8, 10)}  ${t.slice(11, 16)}`, CX, cy, 76, NUMF, 800, R(lt, .2, .5), 0, true); } };
  const n = f.n || 10; let pts = arc.slice();
  for (let k = 0; k < n; k++) { const th = -Math.PI / 2 + (Math.PI * 2 * 40 / 60) * k / Math.max(1, n - 1); pts = pts.concat(heartPts(CX + rr * Math.cos(th), cy + rr * Math.sin(th), 30, 16, 'red')); }
  return { pts, anim: (p, i, lt) => { if (i < arc.length) return null; const k = Math.floor((i - arc.length) / 16); return { a: k / n < lt / 2.2 ? 1 : 0 }; },
    ov: (g, lt) => label(g, `${Math.min(n, Math.floor(lt / 2.2 * n) + 1)}`, CX, cy, 110, NUMF, 800, R(lt, .1, .3), 0, true, '#ff6a5a') };
};
SC.alltime = (f) => {
  const t10 = D.alltime_top10 || []; const y0 = TOP + 40, dy = (CH - 80) / Math.max(1, t10.length - 1); const mx = Math.max(1, ...t10.map(x => x.n));
  const pos = t10.map((x, i) => [CX - 220 + (i % 2 ? 60 : 0) + (i === 0 ? -20 : 0), y0 + i * dy]);
  let pts = []; t10.forEach((x, i) => { const r = rng(90 + i); const k = 5 + Math.round(26 * x.n / mx); const st = f.stage;
    const on = st === 'mine' ? x.mine : st === 'outsider' ? !x.mine : (st === 'first' || st === 'first_meet' || st === 'first_loop') ? i === 0 : true;
    const c = st === 'list' ? 'cream' : (x.mine ? 'gold' : 'cold'); for (let j = 0; j < k; j++) pts.push({ x: pos[i][0] + gauss(r) * (6 + k * .5), y: pos[i][1] + gauss(r) * (6 + k * .5) * .8, c, a: on ? 1 : .18, s: 1 }); });
  if (f.stage === 'first_loop' && f.n) { pts = dimAll(pts, .35).concat(numStars(String(f.n), { y: CY, size: 300 })); }
  return { pts, ov: (g, lt) => t10.forEach((x, i) => { const st = f.stage; const on = st === 'mine' ? x.mine : st === 'outsider' ? !x.mine : (st.startsWith('first')) ? i === 0 : true;
    if (st === 'first_loop') { if (i === 0) label(g, `《${x.title}》 · 这一天`, CX, CY + 200, 40, SERIF, 700, R(lt, .5, .5)); return; }
    label(g, `${i + 1}  ${x.title}`, pos[i][0] + 70, pos[i][1] - 4, i === 0 ? 38 : 28, SERIF, 600, (on ? .95 : .25) * R(lt, .1 + i * .05, .4), 0, false, on && st !== 'list' ? (x.mine ? GOLD : '#9fb4ff') : null, 'left');
    label(g, `${x.artist} · ${x.n}`, pos[i][0] + 70, pos[i][1] + 26, 20, SANS, 500, (on ? .6 : .15) * R(lt, .2 + i * .05, .4), 0, false, null, 'left'); }) };
};
SC.night = (f) => {
  const rr = Math.min(360, CH * .37), cy = CY; const lb = D.likes_by_hour || {}; const mx = Math.max(1, ...Object.values(lb));
  let pts = []; for (let h = 0; h < 24; h++) { const th = -Math.PI / 2 + 2 * Math.PI * h / 24; const night = h < 5;
    for (let j = 0; j < 5; j++) pts.push({ x: CX + (rr - j * 6) * Math.cos(th + (j - 2) * .012), y: cy + (rr - j * 6) * Math.sin(th + (j - 2) * .012), c: night ? 'cold' : 'gray', a: night ? .9 : .3, s: .8 });
    if (f.stage === 'likes') { const k = Math.round(14 * (lb[h] || 0) / mx); for (let j = 1; j <= k; j++) pts.push({ x: CX + (rr - 30 - j * 14) * Math.cos(th), y: cy + (rr - 30 - j * 14) * Math.sin(th), c: h === f.hour ? 'red' : 'pink', a: h === f.hour ? 1 : .6, s: 1 }); } }
  if (f.stage === 'dial') { const nm = Object.values(D.night_by_month || {}).reduce((a, b) => a + b, 0), tot = Object.values(D.monthly || {}).reduce((a, b) => a + b, 0) || 1;
    const k = Math.round(120 + 700 * nm / tot), r = rng(17); for (let j = 0; j < k; j++) { const th = -Math.PI / 2 + 2 * Math.PI * 5 / 24 * r(), rad = 40 + (rr - 50) * Math.sqrt(r());
      pts.push({ x: CX + rad * Math.cos(th), y: cy + rad * Math.sin(th), c: 'cold', a: .55 + .45 * r(), s: .9 }); } }
  if (f.stage === 'minutes') pts = pts.concat(numStars(fmt(f.value), { y: cy, size: 190, col: 'cold' }));
  return { pts, ov: (g, lt) => { [0, 6, 12, 18].forEach(h => { const th = -Math.PI / 2 + 2 * Math.PI * h / 24; label(g, `${h}`, CX + (rr + 40) * Math.cos(th), cy + (rr + 40) * Math.sin(th), 26, NUMF, 600, .6 * R(lt, .2, .4), 0, true); });
    if (f.stage === 'minutes') label(g, '分钟 · 凌晨 0–5 点', CX, cy + 140, 34, SANS, 600, R(lt, .6, .5));
    if (f.stage === 'dial') label(g, '凌晨', CX + rr * .5, cy - rr * .62, 34, SANS, 600, R(lt, .4, .5), 0, true, '#9fb4ff'); } };
};
SC.moment = (f) => {
  if (f.stage === 'stack') { const lk = Object.entries(D.likes_by_hour || {}); let pts = []; const r = rng(5); for (let i = 0; i < 260; i++) pts.push({ x: CX + gauss(r) * 260, y: CY + gauss(r) * 200, c: r() < .3 ? 'pink' : 'cream', a: .5, s: .9 }); return { pts }; }
  const t = (f.second && f.at2) ? f.at2 : f.at; const clock = (t || '').slice(11, 16);
  let pts = numStars(clock, { y: CY - 40, size: 240, col: f.second ? 'gold' : 'cold' });
  if (f.second && f.at) pts = pts.concat(numStars(f.at.slice(11, 16), { x: CX, y: TOP + 110, size: 90, col: 'gray', a: .6 }));
  return { pts, ov: (g, lt) => { label(g, `${+t.slice(5, 7)} 月 ${+t.slice(8, 10)} 日`, CX, f.second ? TOP + 200 : TOP + 70, 36, SANS, 600, .8 * R(lt, .2, .5));
    const tt = f.second ? f.title2 : f.title, aa = f.second ? f.artist2 : f.artist;
    label(g, '♥', CX - 6, CY + 150, 44, SANS, 600, R(lt, .5, .3), 0, true, '#ff5a6e'); label(g, `《${tt}》`, CX, CY + 220, 48, SERIF, 700, R(lt, .6, .5)); label(g, aa || '', CX, CY + 272, 30, SANS, 500, .7 * R(lt, .8, .5)); } };
};
SC.finale = (f) => {
  if (f.stage === 'postcard') return { pts: rectPts(CX, CY, 600, 800, 12, { a: .7 }).concat(textStars(String(YEAR), { y: CY - 60, family: NUMF, size: 160, col: 'cream', a: .6 })),
    ov: (g, lt) => label(g, '年度报告', CX, CY + 120, 40, SERIF, 700, .7 * R(lt, .3, .5)) };
  if (f.stage === 'receipt') { const rows = D.receipt || []; return { pts: rectPts(CX, CY, 760, Math.min(CH - 40, 220 + rows.length * 120), 12, { a: .6 }),
    ov: (g, lt) => { const h = Math.min(CH - 40, 220 + rows.length * 120); label(g, '未删减版 · 底账', CX, CY - h / 2 + 70, 40, SERIF, 800, R(lt, .2, .4), 0, false, GOLD);
      rows.forEach((r, i) => { const y = CY - h / 2 + 170 + i * 120, a = R(lt, .5 + i * .35, .3); label(g, r[0], CX - 330, y, 32, SERIF, 600, a, 0, false, null, 'left'); label(g, r[1], CX + 330, y, 38, NUMF, 800, a, 0, false, GOLD, 'right');
        dotted(g, CX - 330, y + 40, CX + 330, a * .4); }); } }; }
  if (f.stage === 'callback') { const top = (D.top_songs || [])[0] || {}; return { pts: textStars(top.title || '', { y: CY - 80, size: 100, maxW: W - 120, col: 'cream', a: .8 }).concat(numStars(`${top.n || ''}`, { y: CY + 130, size: 200, col: 'gold' })) }; }
  return { pts: [{ x: CX, y: CY, c: 'gold', a: 1, s: 4 }], anim: (p, i, lt) => i === 0 ? { a: .4 + .6 * Math.abs(Math.sin(lt * 1.6)) } : null };
};
function dotted(g, x0, y, x1, a) { g.save(); g.globalAlpha = a * OVA; g.fillStyle = '#d9cbb0'; for (let x = x0; x <= x1; x += 12) g.fillRect(x, y, 3, 3); g.restore(); }

// 清晰文字（字幕以外的小字）
let OVA = 1;
function label(g, text, x, y, size, family, weight, a, track = 0, center = false, color = null, align = 'center') {
  a *= OVA; if (a <= .003 || !text) return; g.save(); g.globalAlpha = clamp(a); g.font = `${weight} ${size}px ${family}`; g.textAlign = align; g.textBaseline = center ? 'middle' : 'alphabetic';
  if (track) g.letterSpacing = track + 'px';
  const w = g.measureText(text).width, m = 28;   // 不出画
  if (align === 'right') x = Math.max(x, m + w); else if (align === 'left') x = Math.min(x, W - m - w); else x = clamp(x, m + w / 2, W - m - w / 2);
  g.shadowColor = 'rgba(0,0,0,.85)'; g.shadowBlur = 14; g.fillStyle = color || INK; g.fillText(text, x, y); g.restore();
}

// ─── 时间轴：每句一个画面 ───────────────────────────────────
const BEATS = TM.beats;                 // [{id, start, end, voice}]
const BMAP = Object.fromEntries(S.beats.map(b => [b.id, b]));
const LEAD = TM.lead || 0.8, TOTAL = TM.total;
const MORPH = 1.05;
let SCENES = [], START = [], CAMSTART = [];
function init() {
SCENES = BEATS.map(bt => { const b = BMAP[bt.id]; const fn = SC[b.scene] || SC.open; const s = fn(b.focus || {}, b) || { pts: [] };
  s.pts = (s.pts || []).slice(0, N); s.cam = s.cam || { x: CX, y: CY, z: 1 }; return s; });
// 每个画面开始时每颗星的位置（由上一个画面在那一刻的位置决定）——提前算好，保证任意时刻都能直接算出画面
for (let k = 0; k < SCENES.length; k++) { START[k] = new Array(N);
  for (let i = 0; i < N; i++) { if (k === 0) { START[k][i] = SKYPOS(i); continue; } const v = evalStar(k - 1, i, BEATS[k].start); START[k][i] = { x: v.x, y: v.y, a: v.a, s: v.s, c: v.cmix < .5 ? v.c0 : v.c1 }; } }
for (let k = 0; k < SCENES.length; k++) CAMSTART[k] = k === 0 ? { x: CX, y: CY, z: 1 } : camAt(k - 1, BEATS[k].start);
}
const SKYPOS = i => { const p = POOL[i]; return { x: p.hx, y: p.hy, c: 'cream', a: .16 * p.b, s: .6 * p.size }; };
function targetOf(k, i) { const s = SCENES[k]; return i < s.pts.length ? s.pts[i] : null; }
function evalStar(k, i, t) {
  // 第 k 个画面里，第 i 颗星在时刻 t 的状态
  if (k < 0) return Object.assign(SKYPOS(i), { cam: null });
  const st = START[k][i], tg = targetOf(k, i) || SKYPOS(i), bt = BEATS[k], p = POOL[i];
  const lt = t - bt.start; const e = ease((lt - p.dl) / MORPH); let x = lerp(st.x, tg.x, e), y = lerp(st.y, tg.y, e);
  const swirl = Math.sin(Math.PI * e) * p.sw * (st.x === tg.x && st.y === tg.y ? 0 : 1); const dx = tg.x - st.x, dy = tg.y - st.y, L = Math.hypot(dx, dy) || 1;
  x += -dy / L * swirl; y += dx / L * swirl;
  let a = lerp(st.a, tg.a, e), s = lerp(st.s, tg.s, e); let c = e < .5 ? st.c : tg.c; let cmix = e;
  const an = SCENES[k].anim && targetOf(k, i) ? SCENES[k].anim(tg, i, lt) : null;
  if (an) { const w = ease((lt - .15) / .8); if (an.x !== undefined) { x = lerp(x, an.x, w); y = lerp(y, an.y, w); } if (an.a !== undefined && an.a !== null) a = lerp(a, tg.a * an.a, w); if (an.c) { c = an.c; return { x, y, a, s, c, c0: c, c1: c, cmix: 1 }; } }
  return { x, y, a, s, c, c0: st.c, c1: tg.c, cmix };
}
function camAt(k, t) { if (k < 0) return { x: CX, y: CY, z: 1 }; const a = CAMSTART[k], b = SCENES[k].cam, e = ease((t - BEATS[k].start) / 1.3); return { x: lerp(a.x, b.x, e), y: lerp(a.y, b.y, e), z: lerp(a.z, b.z, e) }; }
const beatAt = t => { let k = -1; for (let i = 0; i < BEATS.length; i++) if (BEATS[i].start <= t) k = i; return k; };

// ─── 字幕 ──────────────────────────────────────────────
// 断行：书名、引号、英文词、数字不拆；不让标点打头；高亮词不拆；尽量断在逗号后；两行放不下先缩字号
const NOHEAD = /^[，。；：、！？》”）…—]/;
const SUBC = new Map();
function subLayout(b, g) {
  if (SUBC.has(b.id)) return SUBC.get(b.id);
  const text = b.text, maxW = W - 110;
  const toks = text.match(/《[^》]*》|“[^”]*”|[A-Za-z0-9][A-Za-z0-9,.'’%&+\-]*(?: [A-Za-z][A-Za-z0-9.'’&\-]*)*|——|……|[\s\S]/gu) || [text];
  const kwR = []; for (const k of (b.kw || []).filter(Boolean)) { let i = text.indexOf(k); while (i >= 0) { kwR.push([i, i + k.length]); i = text.indexOf(k, i + 1); } }
  const pos = [0]; for (const t of toks) pos.push(pos[pos.length - 1] + t.length);
  const okAt = j => j > 0 && j < toks.length && !NOHEAD.test(toks[j]) && toks[j] !== ' ' && !kwR.some(([a, z]) => a < pos[j] && pos[j] < z);
  const join = (a, z) => toks.slice(a, z).join('').trim();
  let out = null;
  for (const fs of [46, 43, 40, 38]) {
    g.font = `600 ${fs}px ${SANS}`; const wd = x => g.measureText(x).width + x.length;
    if (wd(text) <= maxW) { out = { fs, lines: [text] }; break; }
    let best = null;
    for (let j = 1; j < toks.length; j++) { if (!okAt(j)) continue; const l1 = join(0, j), l2 = join(j, toks.length); const w1 = wd(l1), w2 = wd(l2); if (w1 > maxW || w2 > maxW) continue;
      const prev = toks[j - 1]; const sc = Math.max(w1, w2) - (/[，；：]|——/.test(prev) ? 420 : /^[的了和在是就把给]$/.test(prev) ? 90 : 0);
      if (!best || sc < best.sc) best = { sc, lines: [l1, l2] }; }
    if (best) { out = { fs, lines: best.lines }; break; }
  }
  if (!out) { const fs = 38; g.font = `600 ${fs}px ${SANS}`; const lines = []; let a = 0;
    while (a < toks.length) { let z = a + 1; while (z < toks.length && g.measureText(join(a, z + 1)).width <= maxW) z++; while (z < toks.length && z > a + 1 && !okAt(z)) z--; lines.push(join(a, z)); a = z; }
    out = { fs, lines }; }
  SUBC.set(b.id, out); return out;
}
function drawSub(g, b, a) {
  const { fs, lines } = subLayout(b, g); const lh = Math.round(fs * 1.36); const kws = (b.kw || []).filter(Boolean).sort((x, y) => y.length - x.length);
  const y0 = SUB_Y + 34 - (lines.length > 2 ? lh * .8 : 0);
  lines.forEach((ln, li) => { const y = y0 + li * lh;
    const segs = []; let i = 0; while (i < ln.length) { const kw = kws.find(k => ln.startsWith(k, i)); if (kw) { segs.push([kw, 1]); i += kw.length; } else { if (segs.length && !segs[segs.length - 1][1]) segs[segs.length - 1][0] += ln[i]; else segs.push([ln[i], 0]); i++; } }
    g.save(); g.font = `600 ${fs}px ${SANS}`; g.letterSpacing = '1px'; g.textBaseline = 'alphabetic'; const tw = segs.reduce((s, x) => s + g.measureText(x[0]).width, 0); let x = CX - tw / 2;
    g.globalAlpha = a; for (const [s, k] of segs) { g.shadowColor = 'rgba(0,0,0,.95)'; g.shadowBlur = 12; g.fillStyle = k ? GOLD : INK; g.fillText(s, x, y); g.shadowBlur = 24; g.shadowColor = 'rgba(0,0,0,.6)'; g.fillText(s, x, y); x += g.measureText(s).width; }
    g.restore(); });
}

// ─── 画一帧 ─────────────────────────────────────────────
const cv = document.getElementById('cv'); cv.width = W; cv.height = H; const g = cv.getContext('2d');
const GRAIN = (() => { const c = document.createElement('canvas'); c.width = c.height = 256; const x = c.getContext('2d'); const d = x.createImageData(256, 256); const r = rng(3);
  for (let i = 0; i < d.data.length; i += 4) { const v = r() * 255; d.data[i] = d.data[i + 1] = d.data[i + 2] = v; d.data[i + 3] = 10; } x.putImageData(d, 0, 0); return c; })();
const VIG = (() => { const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); const gr = x.createRadialGradient(CX, H / 2, H * .25, CX, H / 2, H * .78);
  gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,.55)'); x.fillStyle = gr; x.fillRect(0, 0, W, H); return c; })();

const BL1 = document.createElement('canvas'), BL2 = document.createElement('canvas'); BL1.width = W / 4; BL1.height = H / 4; BL2.width = W / 10; BL2.height = H / 10;
const b1 = BL1.getContext('2d'), b2 = BL2.getContext('2d');
function bloom() {
  b1.globalCompositeOperation = 'copy'; b1.filter = 'blur(3px)'; b1.drawImage(cv, 0, 0, BL1.width, BL1.height);
  b2.globalCompositeOperation = 'copy'; b2.filter = 'blur(3px)'; b2.drawImage(cv, 0, 0, BL2.width, BL2.height);
  g.save(); g.globalCompositeOperation = 'lighter'; g.imageSmoothingQuality = 'high'; g.globalAlpha = .55; g.drawImage(BL1, 0, 0, W, H); g.globalAlpha = .45; g.drawImage(BL2, 0, 0, W, H); g.restore();
}
let VIS = null;   // 3D 星图引擎（stage3d.js）；没有就用下面的 2D 画法
function frame3D(t) {
  VIS.render(t);
  g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'copy'; g.globalAlpha = 1; g.drawImage(VIS.canvas, 0, 0, W, H); g.globalCompositeOperation = 'source-over';
  VIS.drawOverlay(g, t);
  const k = beatAt(t);
  if (k >= 0) { const b = BMAP[BEATS[k].id]; const bt = BEATS[k]; const a = R(t, bt.start - .05, .12) * (1 - R(t, bt.end + .12, .12)); if (a > 0) drawSub(g, b, a); }
  const fade = Math.min(R(t, 0, LEAD), 1 - R(t, TOTAL - 1.2, 1.2)); if (fade < 1) { g.globalAlpha = 1 - fade; g.fillStyle = BG; g.fillRect(0, 0, W, H); g.globalAlpha = 1; }
}
function renderFrame(t) {
  if (VIS) return frame3D(t);
  g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1; g.fillStyle = BG; g.fillRect(0, 0, W, H);
  const k = beatAt(t); const cam = camAt(k, t);
  const drift = 1 + .012 * Math.sin(t * .11);
  const z = cam.z * drift;
  const tx = (x) => CX + (x - cam.x) * z, ty = (y) => CY + (y - cam.y) * z;
  // 远处星空
  g.globalCompositeOperation = 'lighter';
  for (const s of SKY) { const tw = .7 + .3 * Math.sin(t * .8 + s.ph); const sz = s.s * 7; g.globalAlpha = s.a * tw; g.drawImage(SPR[0], s.x - sz / 2 + Math.sin(t * .02 + s.ph) * 4, s.y - sz / 2, sz, sz); }
  // 星池
  for (let i = 0; i < N; i++) { const v = evalStar(k, i, t); const p = POOL[i]; const tw = .82 + .18 * Math.sin(t * p.sp + p.ph); const a = clamp(v.a * p.b * tw); if (a < .01) continue;
    const sz = 14 * v.s * p.size * Math.sqrt(z); const x = tx(v.x), y = ty(v.y); if (x < -40 || x > W + 40 || y < -40 || y > H + 40) continue;
    if (v.c0 !== v.c1 && v.cmix > 0 && v.cmix < 1) { g.globalAlpha = a * (1 - v.cmix); g.drawImage(SPR[PI[v.c0] ?? 0], x - sz / 2, y - sz / 2, sz, sz); g.globalAlpha = a * v.cmix; g.drawImage(SPR[PI[v.c1] ?? 0], x - sz / 2, y - sz / 2, sz, sz); }
    else { g.globalAlpha = a; g.drawImage(SPR[PI[v.c] ?? 0], x - sz / 2, y - sz / 2, sz, sz); } }
  g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
  bloom();
  // 叠字（跟着画面淡入淡出）
  if (k >= 0 && SCENES[k].ov) { const lt = t - BEATS[k].start; const out = 1 - R(t, BEATS[k].end + (BEATS[k + 1] ? (BEATS[k + 1].start - BEATS[k].end) : 1) - .25, .25);
    g.save(); g.setTransform(z, 0, 0, z, CX - cam.x * z, CY - cam.y * z); OVA = out; SCENES[k].ov(g, lt); OVA = 1; g.restore(); }
  g.drawImage(VIG, 0, 0);
  g.globalAlpha = 1; g.drawImage(GRAIN, (t * 997) % 256 - 256, (t * 613) % 256 - 256, W + 512, H + 512);
  // 字幕
  if (k >= 0) { const b = BMAP[BEATS[k].id]; const bt = BEATS[k]; const a = R(t, bt.start - .05, .12) * (1 - R(t, bt.end + .12, .12)); if (a > 0) drawSub(g, b, a); }
  // 片头淡入、片尾淡出
  const fade = Math.min(R(t, 0, LEAD), 1 - R(t, TOTAL - 1.2, 1.2)); if (fade < 1) { g.globalAlpha = 1 - fade; g.fillStyle = BG; g.fillRect(0, 0, W, H); g.globalAlpha = 1; }
}

// ─── 声音：配音 + 配乐 + 音效 + 原曲片段，全在 audio.js（照 TIMING.music 排） ───────────
async function loadVoices(ctx) { return window.ULRAudio.load(ctx); }
function buildMix(ctx, A, from = 0, opts = {}) { MASTER = window.ULRAudio.build(ctx, A, from, opts); }

// ─── 播放控制 ───────────────────────────────────────────
let playing = false, ac = null, voices = null, tStart = 0, tFrom = 0, raf = 0, MASTER = null;
const now = () => playing ? (ac.currentTime - tStart + tFrom) : tFrom;
async function ensureAudio() { if (!ac) { ac = new AudioContext({ sampleRate: 48000 }); voices = await loadVoices(ac); } }
async function play(from = now()) { stop(); await ensureAudio(); if (ac.state === 'suspended') await ac.resume(); tFrom = from; buildMix(ac, voices, from); tStart = ac.currentTime + .05; playing = true; loop(); }
function stop() { if (!playing) return; tFrom = now(); playing = false; cancelAnimationFrame(raf); if (MASTER) { MASTER.disconnect(); MASTER = null; } }
function loop() { const t = now(); renderFrame(Math.min(t, TOTAL)); ui(t); if (t >= TOTAL) { stop(); tFrom = 0; return; } raf = requestAnimationFrame(loop); }
function ui(t) { const s = document.getElementById('seek'); if (s) s.value = String(t / TOTAL * 1000); const l = document.getElementById('clock'); if (l) l.textContent = `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')} / ${Math.floor(TOTAL / 60)}:${String(Math.floor(TOTAL % 60)).padStart(2, '0')}`; }

async function recordVideo() {
  stop(); const btn = document.getElementById('rec'); btn.disabled = true; btn.textContent = '录制中…（实时，别切走这个标签页）';
  if (ac) await ac.close(); ac = new AudioContext({ sampleRate: 48000 }); voices = await loadVoices(ac); const dest = ac.createMediaStreamDestination();
  Object.defineProperty(ac, 'destination', { value: dest, configurable: true });
  const stream = new MediaStream([...cv.captureStream(FPS).getVideoTracks(), ...dest.stream.getAudioTracks()]);
  const mime = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'].find(m => MediaRecorder.isTypeSupported(m));
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 16e6 }); const chunks = []; rec.ondataavailable = e => e.data.size && chunks.push(e.data);
  rec.start(1000); buildMix(ac, voices, 0); tFrom = 0; tStart = ac.currentTime + .05; playing = true;
  await new Promise(res => { const step = () => { const t = now(); renderFrame(Math.min(t, TOTAL)); ui(t); if (t >= TOTAL + .3) return res(); requestAnimationFrame(step); }; step(); });
  playing = false; rec.stop(); await new Promise(r => rec.onstop = r); await ac.close(); ac = null; voices = null; MASTER = null;
  const blob = new Blob(chunks, { type: mime }); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `年度听歌报告-未删减版.${mime.includes('mp4') ? 'mp4' : 'webm'}`; a.click();
  btn.disabled = false; btn.textContent = '导出视频（实时录制）';
}

// ─── 逐帧导出用（render.mjs 调） ─────────────────────────────
window.renderFrame = renderFrame;
window.TOTAL = TOTAL; window.W = W; window.H = H; window.FPS = FPS;
window.renderAudio = async (opts = {}) => { const sr = 48000; const off = new OfflineAudioContext(2, Math.ceil(sr * TOTAL), sr); const v = await loadVoices(off); buildMix(off, v, 0, opts);
  const buf = await off.startRendering(); window.__audio = buf; return { sr, length: buf.length, seconds: buf.duration }; };
window.audioChunk = (i, sec = 10) => { const b = window.__audio, sr = b.sampleRate, a = i * sec * sr, e = Math.min(b.length, a + sec * sr); if (a >= b.length) return '';
  const L = b.getChannelData(0), Rr = b.getChannelData(1), out = new Int16Array((e - a) * 2);
  for (let j = a, k = 0; j < e; j++) { out[k++] = Math.max(-32768, Math.min(32767, Math.round(L[j] * 32767))); out[k++] = Math.max(-32768, Math.min(32767, Math.round(Rr[j] * 32767))); }
  let s = ''; const u8 = new Uint8Array(out.buffer); for (let j = 0; j < u8.length; j += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(j, j + 0x8000)); return btoa(s); };

// 界面
window.addEventListener('load', async () => {
  const fams = [`700 40px ${SERIF}`, `600 40px ${SANS}`, `800 40px ${NUMF}`]; try { await Promise.all(fams.map(f => document.fonts.load(f, '年度听歌报告未删减版0123456789'))); } catch (e) {}
  VIS = window.STAGE3D ? await window.STAGE3D : null;
  if (!VIS) { GCACHE.clear(); init(); }
  renderFrame(0); ui(0); window.ready = true; window.engine = VIS ? '3d' : '2d';
  const P = new URLSearchParams(location.search); if (P.has('render')) { document.body.classList.add('render'); return; }
  document.getElementById('play').onclick = () => playing ? stop() : play(); document.getElementById('rec').onclick = recordVideo;
  const s = document.getElementById('seek'); s.oninput = () => { const t = s.value / 1000 * TOTAL; const was = playing; stop(); tFrom = t; renderFrame(t); ui(t); if (was) play(t); };
  addEventListener('keydown', e => { if (e.code === 'Space') { e.preventDefault(); playing ? stop() : play(); } });
});
})();
