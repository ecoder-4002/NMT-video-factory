// 声音：配音 + 配乐（assets/music 渲好的循环和点）+ 音效 + 原曲片段。
// 全部照 TIMING.music（build 时 ulr/music.py 排好的表）放；画面的落点也读同一张表里的 hits。
// 对外：window.ULRAudio = { load(ctx) → 素材, build(ctx, 素材, from, {voice, music}) → 总线（停止时 disconnect）, hits }
(() => {
'use strict';
const TM = window.TIMING, MU = TM.music || { cues: [], hits: [], duck: {} }, BEATS = TM.beats, TOTAL = TM.total;
const SONGS = TM.songs || [];
const DB = d => 10 ** (d / 20), clamp01 = x => Math.min(1, Math.max(0, x));
const DK = Object.assign({ level_db: -3, speech_db: -3.5, gap_db: 0, gap_min: 0.7, song_db: -1 }, MU.duck || {});

async function fetchBuf(ctx, url) {
  try { return await ctx.decodeAudioData(await (await fetch(url)).arrayBuffer()); }
  catch (e) { console.warn('读不到声音文件', url, e); return null; }
}
async function load(ctx) {
  const voices = {}, music = {}, songs = {};
  await Promise.all([
    ...BEATS.filter(b => b.voice).map(async b => { voices[b.id] = await fetchBuf(ctx, b.voice); }),
    ...[...new Set(MU.cues.map(c => c.file))].map(async f => { music[f] = await fetchBuf(ctx, f); }),
    ...SONGS.map(async s => { songs[s.file] = await fetchBuf(ctx, s.file); })]);
  return { voices, music, songs };
}
// 按「有声部分」的均方根对齐电平（每句一样响）；a、z 是秒，可只量一段
function activeRms(buf, a = 0, z = Infinity) {
  const d = buf.getChannelData(0), sr = buf.sampleRate; let s = 0, n = 0;
  for (let i = Math.max(0, Math.floor(a * sr)), I = Math.min(d.length, Math.floor(z * sr)); i < I; i += 4) { const v = d[i]; if (Math.abs(v) > .01) { s += v * v; n++; } }
  return Math.sqrt(s / Math.max(1, n));
}
// 估一拍多长（秒）：起音包络的自相关，限 70–180 BPM；估不出来按 0.48 秒
function beatLen(buf, a, z) {
  const d = buf.getChannelData(0), sr = buf.sampleRate, hop = Math.round(sr / 100), win = 2 * hop, fr = [];
  for (let i = Math.floor(a * sr), I = Math.min(d.length - win, Math.floor(z * sr)); i < I; i += hop) { let q = 0; for (let k = 0; k < win; k += 2) q += d[i + k] * d[i + k]; fr.push(Math.log(Math.sqrt(q / (win / 2)) + 1e-6)); }
  const on = []; for (let i = 1; i < fr.length; i++) on.push(Math.max(0, fr[i] - fr[i - 1]));
  if (on.length < 120) return .48;
  const m = on.reduce((x, y) => x + y, 0) / on.length; for (let i = 0; i < on.length; i++) on[i] -= m;
  let best = -Infinity, lag = 48;
  for (let L = Math.ceil(100 * 60 / 180); L <= Math.floor(100 * 60 / 70); L++) { let c = 0; for (let i = 0; i + L < on.length; i++) c += on[i] * on[i + L]; if (c > best) { best = c; lag = L; } }
  return lag / 100;
}
// 按断点排一条自动化：pts = [[时刻, 值, 'exp'?], …]，时刻递增；从 s（可能在中途）开始排
function sched(p, s, pts) {
  const val = t => { if (t <= pts[0][0]) return pts[0][1];
    for (let i = 1; i < pts.length; i++) { const [t1, v1, k] = pts[i], [ta, va] = pts[i - 1]; if (t <= t1) { const u = (t - ta) / Math.max(1e-6, t1 - ta); return k === 'exp' ? va * (v1 / va) ** u : va + (v1 - va) * u; } }
    return pts[pts.length - 1][1]; };
  p.setValueAtTime(val(s), s);
  for (const [t, v, k] of pts) if (t > s) (k === 'exp' ? p.exponentialRampToValueAtTime(v, t) : p.linearRampToValueAtTime(v, t));
}
function impulse(ctx, sec, decay) {
  const n = Math.floor(ctx.sampleRate * sec), b = ctx.createBuffer(2, n, ctx.sampleRate); let s = 12345;
  const r = () => ((s = (s * 1103515245 + 12345) >>> 0) / 4294967296) * 2 - 1;
  for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < n; i++) d[i] = r() * Math.pow(1 - i / n, decay); }
  return b;
}
// 一个包络：at 起 fi 秒淡入到 lvl，end 前 fo 秒淡出到 0；从 s（可能在中途）开始排
function envelope(p, s, at, end, fi, fo, lvl) {
  const v = t => { if (t <= at) return fi > 0 ? 0 : lvl; if (t < at + fi) return lvl * (t - at) / fi; if (t >= end) return 0; if (t > end - fo) return lvl * (end - t) / fo; return lvl; };
  p.setValueAtTime(v(s), s);
  if (fi > 0 && s < at + fi) { p.setValueAtTime(v(Math.max(s, at)), Math.max(s, at)); p.linearRampToValueAtTime(lvl, at + fi); }
  if (fo > 0) { if (end - fo > s) p.setValueAtTime(lvl, end - fo); p.linearRampToValueAtTime(0, Math.max(s + .005, end)); }
  else p.setValueAtTime(0, Math.max(s + .005, end));
}

function build(ctx, A, from = 0, opts = {}) {
  const useV = opts.voice !== false, useM = opts.music !== false;
  const live = !(ctx instanceof OfflineAudioContext);
  const now = ctx.currentTime, t0 = now + (live ? .05 : 0) - from;      // 片子时刻 t ↔ 音频时钟 t0 + t
  const master = ctx.createGain(); master.gain.value = 1;
  const lim = ctx.createDynamicsCompressor();                           // 只防爆音的限幅
  lim.threshold.value = -6; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = .002; lim.release.value = .15;
  master.connect(lim); lim.connect(ctx.destination);
  // 配乐总线：说话时压下去，句间长停顿抬回来
  const mus = ctx.createGain(); mus.gain.value = useM ? DB(DK.level_db) : 0;
  const duck = ctx.createGain(); mus.connect(duck); duck.connect(master);
  const fx = ctx.createGain(); fx.gain.value = useM ? DB(DK.level_db) : 0; fx.connect(master);
  const dg = duck.gain; dg.setValueAtTime(DB(DK.gap_db), now);
  for (let i = 0; i < BEATS.length; i++) {
    const b = BEATS[i]; if (!b.voice) continue; const a = t0 + b.start - .15, z = t0 + b.end + .1; if (z < now) continue;
    const nx = BEATS[i + 1], gap = nx ? nx.start - b.end : 9;
    dg.setTargetAtTime(DB(DK.speech_db), Math.max(now, a), .07);
    if (gap > DK.gap_min) dg.setTargetAtTime(DB(DK.gap_db), Math.max(now, z), .35);
  }
  // 配乐与音效
  for (const c of MU.cues) {
    const buf = A.music[c.file]; if (!buf) continue;
    const loopLen = c.seconds && c.seconds <= buf.duration ? c.seconds : buf.duration;
    const at = t0 + c.at, end = c.loop ? t0 + c.end : at + buf.duration;
    if (end <= now) continue;
    const s = Math.max(at, now);
    const src = ctx.createBufferSource(); src.buffer = buf;
    if (c.loop) { src.loop = true; src.loopStart = 0; src.loopEnd = loopLen; }
    const g = ctx.createGain(); let node = src;
    if (c.muffle) {
      const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = .5; const m = c.muffle;
      const u = clamp01((s - t0 - m.t0) / (m.t1 - m.t0));
      f.frequency.setValueAtTime(20000 * (m.f1 / 20000) ** u, s);
      if (t0 + m.t0 > s) f.frequency.setValueAtTime(20000, t0 + m.t0);
      f.frequency.exponentialRampToValueAtTime(m.f1, Math.max(s + .01, t0 + m.t1));
      node.connect(f); node = f;
    }
    node.connect(g); g.connect(c.duck ? mus : fx);
    envelope(g.gain, s, at, end, c.fade_in || 0, c.fade_out || 0, DB(c.gain_db || 0));
    const off = c.loop ? ((s - at) % loopLen) : Math.max(0, s - at);
    if (!c.loop && off >= buf.duration) continue;
    src.start(s, off); src.stop(end + .05);
  }
  // 原曲片段（和示例片正片同一套做法）：
  //   B 进：从片段起点前 0.8 秒闷着进来（低通 300 Hz、−7 dB，像从别人耳机里漏出来），起点前 0.15 → 后 0.35 秒打开成全频；
  //   D 出：切点 10 毫秒干切，最后 0.5 秒送混响和三下附点回声（0.75 拍，低通 2.5 kHz），湿声在切点后 0.6 → 1.6 秒收完。
  //   配乐的让位和回来在 ulr/music.py 里排。
  if (SONGS.length) {
    const sbus = ctx.createGain(); sbus.gain.value = useM ? DB(DK.song_db) : 0; sbus.connect(master);
    const IR = impulse(ctx, 3.2, 2.6), nyq = ctx.sampleRate / 2, MUF = DB(-7);
    for (const so of SONGS) {
      const buf = A.songs[so.file]; if (!buf) continue;
      const a = t0 + so.at, e = a + so.dur, pre = Math.min(.8, so.from || 0), s0 = a - pre;
      if (e + 1.7 <= now) continue;
      const s = Math.max(s0, now); if (s >= e) continue;
      const lvl = DB(so.gain_db || 0) * Math.min(4, .095 / Math.max(.01, activeRms(buf, so.from || 0, (so.from || 0) + so.dur)));  // 按有声部分对齐到比人声低约 2 dB
      const src = ctx.createBufferSource(); src.buffer = buf;
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = .7071;
      const g = ctx.createGain(); src.connect(lp); lp.connect(g); g.connect(sbus);
      const fi = Math.max(s0 + .05, a - .55), op = Math.max(fi, a - .15);
      sched(g.gain, s, [[s0, 0], [fi, lvl * MUF], [op, lvl * MUF], [a + .35, lvl], [e - .01, lvl], [e, 0]]);
      sched(lp.frequency, s, [[s0, 300], [op, 300], [a + .35, Math.min(18000, nyq), 'exp'], [a + .5, Math.min(18000, nyq)]]);
      lp.frequency.setValueAtTime(nyq, Math.max(s, a + .5));                                          // 打开后低通让到奈奎斯特，等于直通
      // 湿声：最后 0.5 秒送混响和回声
      const send = ctx.createGain(), wet = ctx.createGain(); lp.connect(send); wet.connect(sbus);
      sched(send.gain, s, [[e - .5, 0], [e - .48, lvl], [e, lvl], [e + .01, 0]]);
      sched(wet.gain, s, [[e + .6, 1], [e + 1.6, 0]]);
      const hall = ctx.createConvolver(); hall.buffer = IR; const hg = ctx.createGain(); hg.gain.value = .5; send.connect(hall); hall.connect(hg); hg.connect(wet);
      const dl = ctx.createDelay(1.5); dl.delayTime.value = Math.min(1.4, .75 * beatLen(buf, so.from || 0, (so.from || 0) + so.dur));
      const dlf = ctx.createBiquadFilter(); dlf.type = 'lowpass'; dlf.frequency.value = 2500; const fb = ctx.createGain(); fb.gain.value = .514; const tap = ctx.createGain(); tap.gain.value = .35;
      send.connect(dl); dl.connect(dlf); dlf.connect(fb); fb.connect(dl); dlf.connect(tap); tap.connect(wet);
      src.start(s, (so.from || 0) - pre + (s - s0)); src.stop(e + .05);
    }
  }
  // 配音
  const vg = ctx.createGain(); vg.gain.value = useV ? 1 : 0; vg.connect(master);
  for (const b of BEATS) {
    const buf = A.voices[b.id]; if (!buf) continue; const at = t0 + b.start; if (at + buf.duration < now) continue;
    const src = ctx.createBufferSource(); src.buffer = buf; const g = ctx.createGain(); g.gain.value = Math.min(4, .12 / Math.max(.01, activeRms(buf)));
    src.connect(g); g.connect(vg); src.start(Math.max(at, now), Math.max(0, now - at));
  }
  // 片尾 1.2 秒收干净
  const endAt = t0 + TOTAL; if (endAt - 1.2 > now) { master.gain.setValueAtTime(1, endAt - 1.2); master.gain.linearRampToValueAtTime(0, endAt); }
  return master;
}

window.ULRAudio = { load, build, hits: MU.hits || [] };
})();
