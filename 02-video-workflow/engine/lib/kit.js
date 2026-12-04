// 共用动效组件。通过 R.K 调用，例如 const {glowText, mosaic} = R.K;
// 原则：画面只由 t 决定；所有随机都用 hash(i)，不用 Math.random。
(function () {
  'use strict';
  const {el, put, seg, clamp, lerp, E} = R;
  const hash = (i, k = 0) => { let x = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return x - Math.floor(x); };

  // ---------- 泛光字 glowText ----------
  // 泛光 = 字本身微虚 + 贴边浓光晕 + 大范围把底色提亮。做法：一层本体 + 几层模糊副本叠在上面。
  // glowText(parent, text, css, {
  //   core: 本体虚化 px（泛光字本体都是软的，2–3）,
  //   bloom: [[半径px, 透明度, 亮度], ...]（默认三层：贴边浓、中等、大范围提亮底色）,
  //   slot: ch => 宽度px（等宽槽，数字跳动不抖）, charCss: 每个字的样式, slices: 横切条数（slice 入场用）})
  // 返回 {wrap, setText(s), enter(t, opts)}；wrap 用 put() 整体动。
  const BLOOM = [[10, .95, 1.35], [34, .6, 1.2], [110, .38, 1]];
  function glowText(parent, text, css = {}, o = {}) {
    const wrap = el('div', {css: {position: 'absolute', ...css}}, parent);
    const mk = () => el('div', {css: {position: 'absolute', inset: '0px', whiteSpace: 'nowrap', display: css.display || 'block', alignItems: css.alignItems, justifyContent: css.justifyContent, textAlign: css.textAlign}}, wrap);
    const layers = [mk()];
    for (const [r, a, b] of (o.bloom || BLOOM)) { const L = mk(); L.style.filter = `blur(${r}px) brightness(${b})`; L.style.opacity = a; L.style.mixBlendMode = 'screen'; layers.push(L); }
    if (o.core) layers[0].style.filter = `blur(${o.core}px)`;
    const n = o.slices || 0;
    const spans = layers.map(() => []);
    function build(s) {
      layers.forEach((L, li) => {
        L.textContent = ''; spans[li] = [];
        for (const ch of s) {
          const sp = el('span', {css: {display: 'inline-block', position: 'relative', whiteSpace: 'pre', ...(o.slot ? {width: o.slot(ch) + 'px', textAlign: 'center'} : {}), ...(o.charCss || {})}}, L);
          if (n) {   // 横切：一份占位（隐身）+ n 条可以各自错开的切片
            el('span', {text: ch, css: {visibility: 'hidden'}}, sp);
            sp._sl = Array.from({length: n}, (_, k) => el('span', {text: ch, css: {position: 'absolute', left: '0px', top: '0px', width: '100%', clipPath: `inset(${k / n * 100}% 0 ${(n - k - 1) / n * 100}% 0)`}}, sp));
          } else sp.textContent = ch;
          spans[li].push(sp);
        }
      });
    }
    build(text);
    let cur = text;
    return {
      wrap, layers, spans,
      setText(s) {   // 长度不变时只换字，不重建
        if (s.length === cur.length && !n) { layers.forEach((L, li) => [...s].forEach((ch, i) => { if (spans[li][i].textContent !== ch) spans[li][i].textContent = ch; })); }
        else build(s);
        cur = s;
      },
      // 逐字入场：enter(t, {t0, step, dur, type, dy, dx, rot, blur, order})
      //   rise：从下方 dy 升起，带竖向虚影，指数刹车（绿屏中文）
      //   wave：从右下方歪着落位，先虚后实（Recursive 英文）
      //   slice：横切成几条错开、带一下闪亮，再合拢（递归中文）
      //   fade：只做虚→实
      enter(t, q) {
        const N = spans[0].length, step = q.step ?? .05, dur = q.dur ?? .2, ty = q.type || 'rise';
        for (let i = 0; i < N; i++) {
          const k = q.order === 'rtl' ? N - 1 - i : i;
          const p = seg(t, q.t0 + k * step, q.t0 + k * step + dur), e = E.whE(p), r = 1 - e;
          const on = p > 0 ? 1 : 0;
          for (let li = 0; li < layers.length; li++) {
            const sp = spans[li][i];
            if (ty === 'rise') {
              const dy = q.dy ?? 22;
              put(sp, {y: dy * r, sy: 1 + .18 * r, o: on * clamp(p * 3), blur: (q.blur ?? 5) * r, origin: '50% 100%'});
              sp.style.textShadow = li === 0 && r > .02 ? `0 ${-dy * .7 * r}px ${3 * r}px rgba(255,255,255,${.45 * r})` : '';
            } else if (ty === 'wave') {
              put(sp, {x: (q.dx ?? 14) * r, y: (q.dy ?? 38) * r, r: (q.rot ?? 12) * r, o: on * clamp(p * 2.2), blur: (q.blur ?? 9) * r * r, origin: '0 100%'});
            } else if (ty === 'slice') {
              put(sp, {o: on * clamp(p * 4), bright: 1 + 1.6 * r * r, blur: (q.blur ?? 2) * r});
              if (sp._sl) sp._sl.forEach((s, j) => { const off = (hash(i * 7 + j, 3) - .5) * (q.dx ?? 70) * r * r; s.style.transform = `translateX(${off}px)`; });
            } else {
              put(sp, {o: on * E.out(p), blur: (q.blur ?? 8) * r});
            }
          }
        }
      },
    };
  }

  // ---------- 马赛克光团 mosaic ----------
  // Recursive 入场时，最前沿领着走的一团蓝色像素方块（闪烁、边缘稀疏），后面跟一团柔光。
  // mosaic(parent, {left, top, width, height, cell, color, glow}) → update(t, frontX, amount)
  function mosaic(parent, o) {
    const box = el('div', {css: {position: 'absolute', left: o.left + 'px', top: o.top + 'px', width: o.width + 'px', height: o.height + 'px', pointerEvents: 'none'}}, parent);
    const glow = el('div', {css: {position: 'absolute', left: '0px', top: '0px', width: '520px', height: o.height + 'px', background: `radial-gradient(ellipse at 50% 50%, ${o.glow || 'rgba(60,60,255,.75)'}, transparent 68%)`, filter: 'blur(26px)', mixBlendMode: 'screen'}}, box);
    const cell = o.cell || 22, cols = Math.ceil(o.width / cell), rows = Math.ceil(o.height / cell), sq = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      if (hash(i, 1) < .45) continue;   // 稀疏
      const s = hash(i, 2) < .25 ? 2 : 1;
      sq.push({c, r, i, e: el('div', {css: {position: 'absolute', left: c * cell + 'px', top: r * cell + 'px', width: cell * s - 3 + 'px', height: cell * s - 3 + 'px', background: hash(i, 4) < .3 ? '#7a72ff' : (o.color || '#3f3cff'), filter: 'blur(1.2px)', mixBlendMode: 'screen'}}, box)});
    }
    return {
      box,
      update(t, frontX, amount) {
        glow.style.transform = `translateX(${frontX - o.left - 260}px)`; glow.style.opacity = amount;
        const cy = o.height / 2;
        for (const q of sq) {
          const x = q.c * cell + cell / 2 + o.left, dxn = (x - frontX) / 210, dyn = (q.r * cell - cy) / (o.height * .42);
          const fall = Math.exp(-(dxn * dxn + dyn * dyn) * 1.4) * (dxn < 0 ? 1 : Math.exp(-dxn * 1.5));
          const flick = .55 + .45 * Math.sin(t * 23 + q.i * 1.7) * (hash(q.i, 5) < .5 ? 1 : -1);
          q.e.style.opacity = clamp(amount * fall * flick * 1.4);
        }
      },
    };
  }

  // 单调三次样条：按他实测的关键点走，保住速度曲线形状（从 a.js 挪来，各镜共用）
  function pchip(t, K) {
    const n = K.length; if (t <= K[0][0]) return K[0][1]; if (t >= K[n - 1][0]) return K[n - 1][1];
    const h = [], d = [];
    for (let i = 0; i < n - 1; i++) { h.push(K[i + 1][0] - K[i][0]); d.push((K[i + 1][1] - K[i][1]) / h[i]); }
    const m = K.map((_, i) => {
      if (i === 0) return d[0]; if (i === n - 1) return d[n - 2];
      if (d[i - 1] * d[i] <= 0) return 0;
      const w1 = 2 * h[i] + h[i - 1], w2 = h[i] + 2 * h[i - 1];
      return (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]);
    });
    let i = 0; while (t > K[i + 1][0]) i++;
    const q = (t - K[i][0]) / h[i], q2 = q * q, q3 = q2 * q;
    return (2 * q3 - 3 * q2 + 1) * K[i][1] + (q3 - 2 * q2 + q) * h[i] * m[i] + (-2 * q3 + 3 * q2) * K[i + 1][1] + (q3 - q2) * h[i] * m[i + 1];
  }


  // ---------- 切后回落 cutIn ----------
  // 他全片 72 个切点实测：切前画面已停稳；切进来第一帧偏大，按指数往回缩，0.1–0.3 s 走一半、0.5–0.7 s 走九成。
  // 普通镜头 amp .03–.09，重点镜头 .2；返回当前缩放倍数（乘到镜头的 s 上）。
  function cutIn(t, t0, o = {}) {
    const amp = o.amp ?? .06, tau = o.tau ?? .2;
    if (t < t0) return 1 + amp;
    return 1 + amp * Math.exp(-(t - t0) / tau);
  }

  // ---------- 背景四件套 bgSet ----------
  // 他的背景＝面＋光＋底纹＋景深，里面没有物体。bgSet(parent, {color, img, light:[x%,y%,强度], vignette, grain, dof})
  // 返回 {box, face}：东西放在 box 里另起层，别画进面里。
  function bgSet(parent, o = {}) {
    const box = el('div', {css: {position: 'absolute', inset: '0px', overflow: 'hidden', background: o.color || '#111'}}, parent);
    const face = el('div', {css: {position: 'absolute', left: '-480px', top: '-270px', width: '2880px', height: '1620px',
      background: o.img ? `url("${o.img}") center/cover` : (o.color || '#111')}}, box);
    const [lx, ly, li] = o.light || [50, 45, .35];
    el('div', {css: {position: 'absolute', inset: '0px', pointerEvents: 'none', mixBlendMode: o.dark === false ? 'soft-light' : 'screen',
      background: `radial-gradient(ellipse 55% 60% at ${lx}% ${ly}%, rgba(255,255,255,${li}), transparent 70%)`}}, box);
    if (o.grain !== 0) el('div', {css: {position: 'absolute', inset: '0px', pointerEvents: 'none', opacity: o.grain ?? .5, mixBlendMode: 'overlay',
      backgroundImage: "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='400' height='400'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='.8' numOctaves='2' seed='3'/><feColorMatrix values='0 0 0 0 .5  0 0 0 0 .5  0 0 0 0 .5  0 0 0 1.4 -.2'/></filter><rect width='100%' height='100%' filter='url(%23n)'/></svg>\")"}}, box);
    const layer = el('div', {css: {position: 'absolute', inset: '0px'}}, box);   // 东西放这里
    const fx = el('div', {css: {position: 'absolute', inset: '0px', pointerEvents: 'none', zIndex: 50}}, box);
    el('div', {css: {position: 'absolute', inset: '0px', background: `radial-gradient(ellipse at ${lx}% ${ly}%, transparent 40%, rgba(0,0,0,${o.vignette ?? .55}) 100%)`}}, fx);
    if (o.dof !== 0) el('div', {css: {position: 'absolute', inset: '-20px', backdropFilter: `blur(${o.dof ?? 5}px)`,
      maskImage: `radial-gradient(ellipse at ${lx}% ${ly}%, transparent 45%, #000 95%)`, webkitMaskImage: `radial-gradient(ellipse at ${lx}% ${ly}%, transparent 45%, #000 95%)`}}, fx);
    return {box, face, layer, fx};
  }

  // ---------- 暗色巨字 ghostText ----------
  // 线索墙背后占半屏的暗灰大字（「阶段一」），比底色略亮一点、虚、慢慢横移做视差。
  function ghostText(parent, text, o = {}) {
    return el('div', {text, css: {position: 'absolute', left: (o.x ?? 0) + 'px', top: (o.y ?? 120) + 'px', whiteSpace: 'nowrap',
      font: `${o.size ?? 760}px/1 SerifHeavy`, color: o.color || 'rgba(255,255,255,.06)', filter: `blur(${o.blur ?? 3}px)`, letterSpacing: '-20px'}}, parent);
  }

  // ---------- 虚线连线＋红钉 pinLine ----------
  // 线索墙上卡片之间的弧形虚线，末端红色菱形钉；draw(t, t0, dur) 按画出进度显示。
  let pinN = 0;
  function pinLine(parent, x1, y1, x2, y2, o = {}) {
    const bend = o.bend ?? -120, mx = (x1 + x2) / 2, my = (y1 + y2) / 2 + bend, id = 'pinm' + (pinN++), d = `M${x1} ${y1} Q${mx} ${my} ${x2} ${y2}`;
    const w = el('div', {css: {position: 'absolute', inset: '0px', pointerEvents: 'none'},
      html: `<svg width="1920" height="1080" style="position:absolute;left:0;top:0;overflow:visible"><defs><mask id="${id}" maskUnits="userSpaceOnUse" x="-6000" y="-6000" width="16000" height="16000"><path class="m" d="${d}" fill="none" stroke="#fff" stroke-width="10"/></mask></defs><path d="${d}" fill="none" stroke="${o.color || 'rgba(255,255,255,.55)'}" stroke-width="3" stroke-dasharray="9 9" mask="url(#${id})"/></svg>`}, parent);
    const m = w.querySelector('.m'), L = m.getTotalLength();
    m.setAttribute('stroke-dasharray', `${L} ${L}`);
    const pin = el('div', {css: {position: 'absolute', left: x2 - 11 + 'px', top: y2 - 11 + 'px', width: '22px', height: '22px', background: '#e01b24', transform: 'rotate(45deg)', boxShadow: '0 0 10px rgba(255,40,40,.6)'}}, parent);
    return {wrap: w, pin, draw(t, t0, dur = .5) { const p = clamp((t - t0) / dur), e = E.whE(p);
      m.setAttribute('stroke-dashoffset', L * (1 - e)); w.style.opacity = p > 0 ? 1 : 0;
      pin.style.opacity = clamp((p - .85) / .15); pin.style.transform = `rotate(45deg) scale(${1 + .6 * (1 - clamp((p - .85) / .15))})`; }};
  }


  // ---------- 带预备的运镜 antic / camPath（11-19，拆自他 1:40 线索墙逐帧光流） ----------
  // 他每一段运镜都不是一下子起步，三段式：
  //   预备：0.5–2 s 慢慢起速（幂次加速），常带一个反向小动作——先往下沉再往上升、先轻轻拉远再推近、先反滚；
  //   峰值：0.2–0.4 s，带运动模糊；
  //   刹车：指数衰减，1–2 s 才停，停了还在微漂。
  // antic(t, {t0, tp, t1, p}) → 0..1：t0 开始起速，tp 速度最大，t1 基本停（指数走完 98%）。
  function antic(t, o) {
    const p = o.p ?? 2.5, rise = o.tp - o.t0, tau = (o.t1 - o.tp) / 4;
    const A1 = rise / (p + 1), A2 = tau * (1 - Math.exp(-4));
    if (t <= o.t0) return 0;
    if (t < o.tp) return (rise * Math.pow((t - o.t0) / rise, p + 1) / (p + 1)) / (A1 + A2);
    return Math.min(1, (A1 + tau * (1 - Math.exp(-(t - o.tp) / tau))) / (A1 + A2));
  }
  // camPath(t, start, moves) → {x, y, s, r, speed}
  //   start: {x, y, s, r}（相机看的世界点＋缩放＋滚转）
  //   moves: [{t0, tp, t1, p, to: {x, y, s, r}, lag: {y: 秒}, back: {y: 量}, ...}]
  //     lag：某个通道整体晚多少秒（他转弯：先横移，竖向晚半拍）
  //     back：预备的反向小动作，加在该通道上，t0→tp 之间一个正弦鼓包（正负按需要写）
  function camPath(t, start, moves) {
    const st = {x: 0, y: 0, s: 1, r: 0, ...start};
    const at = (tt) => {
      const c = {...st};
      for (const m of moves) {
        for (const k of ['x', 'y', 's', 'r']) {
          const lag = m.lag?.[k] || 0, from = c[k];
          const q = {t0: m.t0 + lag, tp: m.tp + lag, t1: m.t1 + lag, p: m.p};
          if (m.to[k] !== undefined) c[k] = from + (m.to[k] - from) * antic(tt, q);
          if (m.back?.[k]) c[k] += m.back[k] * Math.sin(Math.PI * clamp((tt - q.t0) / (q.tp - q.t0)));
        }
      }
      return c;
    };
    const c = at(t), a = at(t - 1 / 60), b = at(t + 1 / 60);
    c.speed = Math.hypot(b.x - a.x, b.y - a.y) / 2 * c.s + Math.abs(b.s - a.s) / 2 * 600;   // 屏幕 px/帧（30fps）
    return c;
  }
  // 把相机套到一层上：屏幕 = (世界 − 相机点)·s，绕屏幕中心滚转；k 是视差系数（远景 <1）
  function camApply(node, c, k = 1, ks = 1) {
    const s = 1 + (c.s - 1) * ks;
    node.style.transformOrigin = '0 0';
    node.style.transform = `translate(960px,540px) rotate(${c.r * k}deg) scale(${s}) translate(${-c.x * k}px,${-c.y * k}px)`;
  }


  // ---------- 关键词运镜 beat / 停住微漂 drift（11-20 两种人 v8b 光流核实后定的默认值，别的对话直接用，不要自己调曲线） ----------
  // beat(T, to, o) → camPath 的一段：T＝关键词开口时刻，to＝落定时相机看的 {x, y, s, r}。
  //   默认：起势 T−1.45，峰值 T−0.75，刹车 1.8 s，起速指数 1.6 → 实测从 15% 到峰值 0.33–0.50 s，峰值 50–56 px/帧（他 0.42 s、45–55），到位约 T+0.2。
  //   o.lead（峰值提前量）/ o.rise（起速时长）/ o.brake（刹车时长）/ o.p 可改，但改之前先跑 tools/motioncheck.py 看数。
  //   o.lag / o.back 原样传给 camPath（转弯竖向晚半拍、反向预备）。
  //   反例：t0 卡在 T 上（画面晚了）；p≥2.5 且 rise≤0.45（起速 0.2 s，像猛甩，v8 线索墙峰值 80–98）；brake≤1.2（到位后急停）。
  function beat(T, to, o = {}) {
    const tp = T - (o.lead ?? .75), m = {t0: tp - (o.rise ?? .7), tp, t1: tp + (o.brake ?? 1.8), p: o.p ?? 1.6, to};
    if (o.lag) m.lag = o.lag; if (o.back) m.back = o.back; return m;
  }
  // drift(t, a) → {x, y}：停住时的微漂，加到相机上。a=1 时实测 0.2–0.5 px/帧（他 0.2–0.4）。不要死停。
  const drift = (t, a = 1) => (a *= 2.4, {x: a * (2.2 * Math.sin(t * 2.9 + 1) + 1.2 * Math.sin(t * 1.3)), y: a * 1.6 * Math.sin(t * 2.3 + 2)});
  // mblur(speed) → 运动模糊 px（camPath 返回的 speed）
  const mblur = (speed, k = 7) => Math.min(10, Math.max(0, speed - 6) / k);
  // An up-and-back excursion for a flip lift or glitch intensity. No overshoot.
  const pulse = (p) => p > 0 && p < 1 ? Math.sin(Math.PI * p) : 0;
  // Damped recoil after a contact. Elapsed seconds, decay in seconds, frequency in rad/s.
  // Multiply by the signed displacement in the caller. This is an offset, not a 0..1 tween.
  const impact = (t, {decay = .06, frequency = 50, phase = 0} = {}) =>
    t >= 0 ? Math.exp(-t / decay) * Math.sin(frequency * t + phase) : 0;
  const curves = Object.freeze({pulse, impact});
  R.K = {beat, drift, mblur, hash, glowText, mosaic, BLOOM, pchip, cutIn, bgSet, ghostText, pinLine, antic, camPath, camApply, curves};
})();
