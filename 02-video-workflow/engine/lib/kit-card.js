// 出镜侧卡组件 infoCard。
// 规则见 handbook/制作手册.md「出镜侧卡」节。用法：
//   const card = R.K.infoCard(root, {x, y, w, h, theme: 'dark'|'light', title: {pre, key, post}, english, ghost,
//     image, img: {x, y, w, h}, spin: {cx, cy, r, speed}, halo, tags: [{t, parts: [[text, kind]]}],
//     enter: {t0, mode: 'expose'|'fade', dur}, seed});
//   每帧 card.update(t)
// kind: 'plain' 白字 | 'hand' 手写蓝 | 'hand2' 手写青 | 'hl' 青底黑字高亮
(() => {
  const {el, put, seg, lerp, clamp, E} = R;
  const hash = R.K.hash;
  const px = (v) => `${v}px`;
  const abs = {position: 'absolute'};
  const HAND = "'Xingkai SC','STXingkai','Kaiti SC','STKaiti',cursive";

  function infoCard(parent, o) {
    const {x, y, w, h, theme = 'dark', seed = 1} = o;
    const dark = theme === 'dark';
    const wrap = el('div', {css: {...abs, left: px(x), top: px(y), width: px(w), height: px(h)}}, parent);
    // 外圈：白描边＋冷色外辉光＋落地阴影
    const rim = el('div', {css: {
      ...abs, inset: '-2px', borderRadius: '5px', border: `2px solid ${dark ? '#ffffffd0' : '#ffffffee'}`,
      boxShadow: `0 0 5px #ffffffa0, 0 0 26px ${dark ? '#b4c4ff55' : '#c8d2ff66'}, 0 0 70px #9fb0ff22, 0 22px 60px #0008`,
    }}, wrap);
    const body = el('div', {css: {
      ...abs, inset: '0', overflow: 'hidden', borderRadius: '4px',
      background: dark ? 'linear-gradient(#202126,#0c0d10 70%)' : 'linear-gradient(#f6f6f8,#e4e4e8 75%)',
    }}, wrap);

    // 图区：底图＋（可选）单独转动的主体＋辉光副本＋曝光白层
    const I = o.img || {x: 0, y: h * .5, w, h: h * .6};
    const imgBox = el('div', {css: {...abs, left: px(I.x), top: px(I.y), width: px(I.w), height: px(I.h)}}, body);
    if (o.halo) el('div', {css: {...abs, inset: '-20%', background: `radial-gradient(circle at 50% 40%, ${o.halo} 0%, #0000 55%)`, mixBlendMode: 'screen'}}, imgBox);
    const mk = (css = {}) => el('img', {css: {...abs, inset: '0', width: '100%', height: '100%', objectFit: 'cover', ...css}}, imgBox);
    const base = mk(dark ? {} : {mixBlendMode: 'multiply'});
    base.src = o.image;
    let spinner = null, spinGlow = null;
    if (o.spin) {
      const {cx, cy, r} = o.spin;  // 相对图区的像素
      base.style.webkitMaskImage = base.style.maskImage = `radial-gradient(circle ${r}px at ${cx}px ${cy}px, #0000 ${r - 3}px, #000 ${r}px)`;
      const disk = (filter, blend) => {
        const d = el('div', {css: {...abs, left: px(cx - r), top: px(cy - r), width: px(2 * r), height: px(2 * r), borderRadius: '50%', overflow: 'hidden', filter, mixBlendMode: blend || 'normal'}}, imgBox);
        const im = el('img', {css: {...abs, left: px(r - cx), top: px(r - cy), width: px(I.w), height: px(I.h), objectFit: 'cover'}}, d);
        im.src = o.image;
        return d;
      };
      spinner = disk('');
      spinGlow = disk('blur(10px) brightness(1.9)', 'screen');
    }
    const glow = mk({filter: 'blur(12px) brightness(1.7)', mixBlendMode: 'screen', opacity: dark ? .32 : 0});
    glow.src = o.image;
    const flash = el('div', {css: {...abs, inset: '-30%', background: 'radial-gradient(ellipse at 50% 45%, #fff 0%, #fffffff0 30%, #ffffff80 55%, #fff0 75%)', opacity: 0}}, imgBox);
    // 图区上缘渐隐进卡底色，标题区干净
    imgBox.style.webkitMaskImage = imgBox.style.maskImage = `linear-gradient(#0000, #000 ${Math.round(h * .16)}px)`;

    // 标题：小字＋关键词（大、渐变）＋小字，下面一行英文；浅卡可在后面压斜体虚影字
    const head = el('div', {css: {...abs, left: '0', right: '0', top: px(h * .085), textAlign: 'center'}}, body);
    if (o.ghost) el('div', {text: o.ghost, css: {...abs, left: '0', right: '0', top: '-46px', font: `italic 700 150px/1 Didot, 'Bodoni 72', serif`, color: dark ? '#ffffff14' : '#8e86d455', letterSpacing: '-4px'}}, head);
    const row = el('div', {css: {position: 'relative', display: 'flex', justifyContent: 'center', alignItems: 'baseline', gap: '14px', whiteSpace: 'nowrap'}}, head);
    const T = o.title || {};
    const small = {font: `600 ${Math.round(w * .075)}px/1 Sans`, color: dark ? '#c9c9cf' : '#26315f'};
    if (T.pre) el('span', {text: T.pre, css: small}, row);
    const key = el('span', {text: T.key, css: {
      font: `900 ${Math.round(w * (T.pre || T.post ? .22 : .17))}px/1 Sans`, letterSpacing: '-2px',
      backgroundImage: T.gradient || (dark ? 'linear-gradient(#ffd9c9,#f29a86 60%,#ffe2d4)' : 'linear-gradient(#2a3d86,#1d2a63)'),
      WebkitBackgroundClip: 'text', backgroundClip: 'text', color: 'transparent',
      filter: dark ? 'drop-shadow(0 0 10px #ff9d8a55)' : 'none',
    }}, row);
    if (T.post) el('span', {text: T.post, css: small}, row);
    if (o.english) el('div', {text: o.english, css: {position: 'relative', marginTop: '12px', font: `700 ${Math.round(w * .03)}px/1 Sans`, color: dark ? '#8f9097' : '#7b7f8f', letterSpacing: '.5px'}}, head);

    // 标签条：随口播关键词逐条故障闪入
    const tags = (o.tags || []).map((tg, i) => {
      const line = el('div', {css: {...abs, left: px(w * .07), top: px(h * .37 + i * w * .125), display: 'flex', alignItems: 'center', whiteSpace: 'nowrap', opacity: 0}}, body);
      const strip = el('div', {css: {display: 'flex', alignItems: 'center', gap: '6px', padding: `3px 12px 4px 18px`, background: '#151a33', boxShadow: '0 2px 6px #0004', position: 'relative'}}, line);
      el('div', {css: {...abs, left: '5px', top: '6px', width: '5px', height: '5px', background: '#fff'}}, strip);
      for (const [text, kind = 'plain'] of tg.parts) {
        const css = {font: `600 ${Math.round(w * .05)}px/1.3 Sans`, color: '#f2f3f7'};
        if (kind === 'hand') Object.assign(css, {font: `${Math.round(w * .082)}px/1 ${HAND}`, color: '#5aa8ff', textShadow: '0 0 8px #4a8dff99'});
        if (kind === 'hand2') Object.assign(css, {font: `${Math.round(w * .082)}px/1 ${HAND}`, color: '#3fe0cf', textShadow: '0 0 8px #2fd8c899'});
        if (kind === 'hl') Object.assign(css, {background: '#29d3c9', color: '#0b1630', padding: '0 4px', fontWeight: 800});
        el('span', {text, css}, strip);
      }
      return {line, strip, t: tg.t, i};
    });

    // 质感：横向扫描线＋顶部细黑条两端小三角
    el('div', {css: {...abs, inset: '0', pointerEvents: 'none', background: `repeating-linear-gradient(0deg, ${dark ? '#ffffff08' : '#00000010'} 0 1px, #0000 1px 3px)`}}, body);
    const bar = el('div', {css: {...abs, left: '0', right: '0', top: '0', height: '15px', background: '#0b0b0d', borderBottom: '1px solid #ffffff30'}}, body);
    const tri = (side) => el('div', {css: {...abs, top: '3px', [side]: '6px', width: '0', height: '0', borderTop: '4.5px solid transparent', borderBottom: '4.5px solid transparent', [side === 'left' ? 'borderRight' : 'borderLeft']: '8px solid #f2f2f2'}}, bar);
    tri('left'); tri('right');

    const en = o.enter || {t0: 0, mode: 'expose', dur: 1.4};
    function update(t) {
      const p = seg(t, en.t0, en.t0 + (en.dur || 1.4));
      const show = t >= en.t0 ? 1 : 0;
      const bob = 4 * Math.sin((t - en.t0) * Math.PI * 2 / 3.2 + seed);
      if (en.mode === 'fade') {
        // 浅卡：半透明＋虚化淡入，同时轻微放大落定
        const e = E.out(p);
        put(wrap, {y: bob, s: lerp(1.05, 1, e), blur: 12 * (1 - e), o: show * lerp(.35, 1, E.io(p))});
      } else {
        // 深卡：卡先出（很快），图从过曝虚焦落到正常（慢）
        const q = seg(t, en.t0, en.t0 + .25);
        put(wrap, {y: bob, s: lerp(1.04, 1, E.out(q)), blur: 6 * (1 - q), o: show * q});
        const e = E.io(p);
        flash.style.opacity = (1 - e) * .95;
        imgBox.style.filter = `blur(${16 * (1 - e)}px) brightness(${lerp(3.2, 1, e)})`;
      }
      // 图里一直在动：主体转、整体慢推、辉光呼吸
      const life = Math.max(0, t - en.t0);
      if (spinner) {
        const a = life * (o.spin.speed ?? 9);
        spinner.style.transform = spinGlow.style.transform = `rotate(${a}deg)`;
        spinGlow.style.opacity = .25 + .55 * (1 - E.out(p)) + .08 * Math.sin(life * 2.1);
      }
      put(imgBox, {s: 1 + .025 * life / 6});
      if (dark) glow.style.opacity = .22 + .5 * (1 - E.out(p)) + .06 * Math.sin(life * 1.7 + seed);
      // 标签：0.3 秒故障闪入（闪烁＋横向抖＋RGB 分离），之后稳定
      for (const tg of tags) {
        const k = seg(t, tg.t, tg.t + .3);
        if (t < tg.t) { tg.line.style.opacity = 0; continue; }
        const fr = Math.floor((t - tg.t) * 30);
        const on = k >= 1 ? 1 : (hash(fr, seed + tg.i * 7) > .3 ? .35 + .65 * k : .1);
        const jx = k >= 1 ? 0 : (hash(fr, 3 + tg.i) * 2 - 1) * 14 * (1 - k);
        tg.line.style.opacity = on;
        tg.line.style.transform = `translateX(${jx}px)`;
        const split = 5 * (1 - k);
        tg.strip.style.filter = split > .2 ? `drop-shadow(${split}px 0 0 #ff2a5a99) drop-shadow(${-split}px 0 0 #22e6ff99)` : 'none';
        tg.strip.style.clipPath = k >= 1 ? 'none' : `inset(${hash(fr, 11) * 30}% 0 ${hash(fr, 13) * 30}% 0)`;
      }
    }
    return {wrap, update};
  }

  // 出镜侧卡的小光效：主体背后一圈光环、主体边缘泛光
  function cardHalo(parent, {x, y, size, color = '#ffffff'}) {
    return el('div', {css: {
      ...abs, left: px(x - size / 2), top: px(y - size / 2), width: px(size), height: px(size), borderRadius: '50%', mixBlendMode: 'screen',
      background: `radial-gradient(circle, ${color}30 0%, ${color}12 35%, #0000 36%, ${color}0c 48%, #0000 49%, ${color}08 62%, #0000 63%, #0000 100%)`,
      filter: 'blur(2px)',
    }}, parent);
  }


  // 主体背后的同心光环，一圈圈往外扩、边扩边淡
  // ripple(parent, {x, y, r0, r1, n, period, color, width}) → update(t)
  function ripple(parent, o) {
    const n = o.n ?? 3, period = o.period ?? 2.4, r0 = o.r0 ?? 60, r1 = o.r1 ?? 220, col = o.color || '255,255,255';
    const rings = Array.from({length: n}, () => el('div', {css: {...abs, left: px(o.x), top: px(o.y), width: '0', height: '0', borderRadius: '50%',
      border: `${o.width ?? 9}px solid rgba(${col},1)`, filter: 'blur(3px)', mixBlendMode: 'screen', pointerEvents: 'none'}}, parent));
    return function update(t) {
      rings.forEach((ring, i) => {
        const ph = ((t / period + i / n) % 1 + 1) % 1, r = lerp(r0, r1, ph);
        Object.assign(ring.style, {width: px(2 * r), height: px(2 * r), marginLeft: px(-r), marginTop: px(-r),
          opacity: (o.alpha ?? .12) * Math.sin(Math.PI * ph)});
      });
    };
  }
  // 主体自己的光：一层泛光副本慢慢呼吸（不是常亮）
  function breathe(node, t, {base = .3, amp = .12, period = 3.1, seed = 0} = {}) {
    node.style.opacity = base + amp * Math.sin(t * Math.PI * 2 / period + seed);
  }

  Object.assign(R.K, {infoCard, cardHalo, ripple, breathe});
})();
