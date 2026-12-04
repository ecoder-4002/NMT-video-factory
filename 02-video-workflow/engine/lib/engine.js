// 浏览器动效时间轴。用 R.shot({...}) 注册镜头。
// 约定：任意时刻画面只由 t 决定（renderAt(t) 可以乱序调用），不许用 Math.random()/Date/requestAnimationFrame 驱动画面。
(function () {
  const CFG = window.CFG ?? {};
  const W = 1920, H = 1080, END = CFG.end;
  const stage = document.getElementById('stage');
  const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, p) => a + (b - a) * p;
  const seg = (t, a, b) => clamp((t - a) / (b - a)); // t 在 [a,b] 里的线性进度
  function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
  // 缓动。imp = 冲量曲线（速度 v/v0 = 0.3e^(-t/0.1) + 0.7e^(-t/0.6)，按时长归一）；用于模拟快速起步和缓慢制动
  const impRaw = (s) => 0.3 * 0.1 * (1 - Math.exp(-s / 0.1)) + 0.7 * 0.6 * (1 - Math.exp(-s / 0.6));
  const mkSw = (k, th) => { const N = 400, a = [0]; let c = 0; for (let i = 1; i <= N; i++) { const q = i / N; c += Math.pow(q, k) * Math.exp(-q / th); a.push(c); } return a.map(v => v / c); };
  const SW35 = mkSw(3.5, .1), SW55 = mkSw(5.5, .1);
  const swTab = (T, p) => { p = clamp(p) * (T.length - 1); const i = Math.floor(p), f = p - i; return i >= T.length - 1 ? 1 : T[i] + (T[i + 1] - T[i]) * f; };
  // wh = 运镜的速度形状：速度先指数上升（时间常数 a）到峰值 pk，再双指数刹住（b1 快、b2 慢，各占 60%/40%）
  const mkWh = (pk, a, b1, b2) => { const N = 600, T = [0]; let c = 0; for (let i = 1; i <= N; i++) { const q = i / N; c += q < pk ? Math.exp((q - pk) / a) : .6 * Math.exp(-(q - pk) / b1) + .4 * Math.exp(-(q - pk) / b2); T.push(c); } return T.map(v => v / c); };
  const WH = {wh: mkWh(.45, .1, .1, .1), whA: mkWh(.8, .3, .05, .05), whS: mkWh(.33, .06, .05, .2), whE: mkWh(.12, .03, .08, .35), whT: mkWh(.86, .2, .04, .04), whP: mkWh(.5, .15, .06, .2)};
  const E = {
    lin: (p) => clamp(p),
    io: (p) => { p = clamp(p); return p < .5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2; },
    out: (p) => 1 - Math.pow(1 - clamp(p), 3),
    in: (p) => Math.pow(clamp(p), 2.2),
    imp: (p, D = 2.5) => impRaw(clamp(p) * D) / impRaw(D),   // D=2.5：尾巴停稳（原 D=1 结束时还剩 13% 速度＝急停）
    // sw = 先加速再长尾减速（速度 ∝ p^3.5·e^(-p/0.1)，峰值在 35%）；sw6 峰值在 55%。适用于幅度较大的运镜
    sw: (p) => swTab(SW35, p), wh: (p) => swTab(WH.wh, p), whA: (p) => swTab(WH.whA, p), whS: (p) => swTab(WH.whS, p), whE: (p) => swTab(WH.whE, p), whT: (p) => swTab(WH.whT, p), whP: (p) => swTab(WH.whP, p), sw6: (p) => swTab(SW55, p),
  };
  Object.assign(E, {punch: E.imp, glide: E.io, windup: E.in, drift: E.lin});
  // 关键帧插值：kf(t, [[t0,v0],[t1,v1,'imp'],...]) —— 每段用终点那一项写的缓动（默认 io）；v 可以是数或数组
  function kf(t, keys) {
    if (t <= keys[0][0]) return keys[0][1];
    for (let i = 1; i < keys.length; i++) {
      const [t1, v1, ez] = keys[i], [t0, v0] = keys[i - 1];
      if (t <= t1) { const p = (E[ez || 'io'] || E.io)(seg(t, t0, t1)); return Array.isArray(v0) ? v0.map((x, j) => lerp(x, v1[j], p)) : lerp(v0, v1, p); }
    }
    return keys[keys.length - 1][1];
  }
  // 建元素：el('div', {cls, css, html, text, src}, parent)
  function el(tag, o = {}, parent) {
    const e = document.createElement(tag);
    if (o.cls) e.className = o.cls; if (o.html != null) e.innerHTML = o.html; if (o.text != null) e.textContent = o.text;
    if (o.src) e.src = o.src; if (o.css) Object.assign(e.style, o.css);
    if (tag === 'img') e.decoding = 'sync';
    if (parent) parent.appendChild(e); return e;
  }
  // 设变换：put(e, {x,y,s,sx,sy,r,rx,ry,z,o,blur,bright,origin,persp})；x/y 是相对自身原位的位移（px）
  function put(e, v) {
    const tr = [];
    if (v.persp) tr.push(`perspective(${v.persp}px)`);
    tr.push(`translate3d(${v.x || 0}px,${v.y || 0}px,${v.z || 0}px)`);
    if (v.rx) tr.push(`rotateX(${v.rx}deg)`); if (v.ry) tr.push(`rotateY(${v.ry}deg)`); if (v.r) tr.push(`rotate(${v.r}deg)`);
    const s = v.s ?? 1; tr.push(`scale(${(v.sx ?? 1) * s},${(v.sy ?? 1) * s})`);
    e.style.transform = tr.join(' ');
    if (v.origin) e.style.transformOrigin = v.origin;
    if ('o' in v) e.style.opacity = v.o;
    const f = []; if (v.blur) f.push(`blur(${v.blur}px)`); if (v.bright != null && v.bright !== 1) f.push(`brightness(${v.bright})`);
    if (v.filter) f.push(v.filter); e.style.filter = f.join(' ');
  }
  // ---------- 镜头 ----------
  const SHOTS = [];
  const recipeLog = window.RECIPE_LOG = [];
  let recipeCall;
  const recipes = new Proxy({}, {
    set(target, name, factory) {
      const source = document.currentScript?.src;
      target[name] = typeof factory !== 'function' ? factory : new Proxy(factory, {
        apply(fn, receiver, args) {
          const previous = recipeCall;
          const options = args[0];
          recipeCall = {source};
          if (name === 'deal') Object.assign(recipeCall, {
            mode: options?.mode ?? 'deal',
            hold: options?.hold,
            title: options?.title,
          });
          try { return Reflect.apply(fn, receiver, args); }
          finally { recipeCall = previous; }
        },
      });
      return true;
    },
  });
  // shot({id, from, to, z, build(root, S), update(t, S)})：root 只在 [from, to) 显示；z 大的在上。转场重叠时两个镜头的 [from,to) 可以重叠
  function shot(s, recipe = 'free') {
    SHOTS.push(s);
    recipeLog.push({recipe, id: s.id, from: s.from, to: s.to, ...recipeCall,
      ...(s.mode === undefined ? {} : {mode: s.mode})});
  }
  // ---------- 素材预载 ----------
  const pending = [];
  function img(src, o = {}, parent) { const e = el('img', Object.assign({ src }, o), parent); pending.push(e.decode().catch(() => { console.error('图片加载失败 ' + src); })); return e; }
  // ---------- 字幕 ----------
  let subEl, SUBS = [];
  async function readJSON(src) {
    if (!src) return [];
    // Chrome 的部分无头版本不支持用 fetch 读取 file: URL。
    if (new URL(src, document.baseURI).protocol === 'file:') {
      return new Promise((resolve, reject) => {
        const request = new XMLHttpRequest();
        request.open('GET', src);
        request.responseType = 'json';
        const fail = () => reject(new Error(`JSON 加载失败 ${src} (状态 ${request.status})`));
        request.onload = () => {
          if ((request.status === 200 || request.status === 0) && request.response !== null) resolve(request.response);
          else fail();
        };
        request.onerror = fail;
        request.send();
      });
    }
    const response = await fetch(src);
    if (!response.ok) throw new Error(`加载失败 ${src} (HTTP ${response.status})`);
    return response.json();
  }
  // ---------- 总控 ----------
  const roots = [];
  window.DURATION = END; window.CUES = [];
  window.ready = (async () => {
    // 页面脚本注册完镜头后再构建。
    if (document.readyState === 'loading') {
      await new Promise((resolve) => document.addEventListener('DOMContentLoaded', resolve, {once: true}));
    }
    SUBS = await readJSON(CFG.subs);
    if (CFG.subs) subEl = el('div', {cls: 'sub'}, document.getElementById('subs'));
    for (const s of SHOTS) {
      const root = el('div', { cls: 'shot', css: { zIndex: s.z || 0 } }, stage); root.dataset.id = s.id;
      const lintFonts = window.__recipeLintFonts;
      if (lintFonts) lintFonts.shot = s.id;
      try { s.S = (await s.build(root, s)) || {}; }
      finally { if (lintFonts) lintFonts.shot = null; }
      roots.push([s, root]);
    }
    await document.fonts.ready; await Promise.all(pending);
    return true;
  })();
  window.renderAt = (t, cameras) => {
    let covered = false;
    for (const [s, root] of roots) {
      const on = t >= s.from && t < s.to;
      root.style.display = on ? 'block' : 'none';
      if (on) {
        covered = true;
        const lintFonts = window.__recipeLintFonts;
        if (lintFonts) lintFonts.shot = s.id;
        try {
          const cam = s.update(t, s.S);
          cameras?.set(root, cam);
        }
        finally { if (lintFonts) lintFonts.shot = null; }
      }
    }
    if (!covered && t < window.DURATION) console.error(`no shot at t=${t}`);
    if (subEl) {
      const sb = SUBS.find((x) => t >= x.t && t < x.end);
      subEl.textContent = sb ? sb.text : '';
    }
  };
  const F = {body: 'sans-serif', title: 'serif', mono: 'monospace'};
  window.R = { W, H, END, clamp, lerp, seg, rng, E, F, kf, el, put, img, shot, recipe: recipes };
})();
