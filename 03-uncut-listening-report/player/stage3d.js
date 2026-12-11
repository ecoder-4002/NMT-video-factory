// 年度听歌报告 · 未删减版 · 3D 星图引擎
// 画面只由绝对时间 t 决定：render(t) 画 WebGL，drawOverlay(g, t) 把小字画进 2D 画布。
// 一年 = 一条螺旋，一个月绕一圈，一分钟一颗星（分钟太多时一颗星代表 UNIT 分钟）。
// 每句口播选哪个镜头配方在 scenes3d.js；配方只读 story.json 里的真实数据，时刻对 TIMING.music.hits。
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

export { THREE };
export const S = window.STORY, TM = window.TIMING, D = S.data || {}, YEAR = +S.year;
export const W = 1080, H = TM.ratio === '9:16' ? 1920 : 1440, FPS = 30;
// 竖 9:16 时保持和 3:4 一样的水平视野，镜头配方两种画幅通用
export const FOV = 2 * Math.atan(Math.tan(20 * Math.PI / 180) * H / 1440) * 180 / Math.PI;
export const SUB_TOP = TM.ratio === '9:16' ? 1540 : 1222;      // 字幕区上沿：小字不许往下压
export const SANS = '"PingFang SC","Hiragino Sans GB","Noto Sans CJK SC","Noto Sans SC","Microsoft YaHei","Source Han Sans SC",sans-serif';
export const SERIF = '"Songti SC","STSong","Noto Serif CJK SC","Noto Serif SC","Source Han Serif SC","SimSun",serif';
export const NUMF = '"Helvetica Neue","Arial",' + SANS;
export const MONO = '"SF Mono","Menlo","Consolas","DejaVu Sans Mono",' + SANS;

// ─── 数学 ────────────────────────────────────────────────────
export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const ease = x => (x = clamp(x), x * x * (3 - 2 * x));
export const ease5 = x => (x = clamp(x), x * x * x * (x * (x * 6 - 15) + 10));
export const easeOut = x => (x = clamp(x), 1 - (1 - x) ** 3);
export const R = (t, a, d) => ease(clamp((t - a) / d));
export const RO = (t, a, d) => easeOut(clamp((t - a) / d));
export const lerp = (a, b, k) => a + (b - a) * k;
export const lerp3 = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
export const add3 = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
export const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const len3 = a => Math.hypot(a[0], a[1], a[2]);
export const norm3 = a => { const l = len3(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const rnd = s => () => ((s = Math.imul(s ^ (s >>> 15), 2246822507) ^ Math.imul(s ^ (s >>> 13), 3266489909), (s >>>= 0) / 4294967296));
export const hashStr = s => { let h = 2166136261; for (const c of String(s)) h = Math.imul(h ^ c.codePointAt(0), 16777619); return h >>> 0; };
export const gauss = r => { let u = 0; while (!u) u = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(6.2832 * r()); };
export const mix = (a, b, k) => a.map((x, i) => x + (b[i] - x) * k), mul = (a, k) => a.map(x => x * k);
export const fmt = n => Math.round(n).toLocaleString('en-US');
export const CREAM = [1, .9, .74], AMBER = [1, .62, .2], GOLD = [1, .74, .26], RED = [1, .2, .12], COLD = [.55, .66, 1], ICE = [.45, .66, 1], PINK = [1, .45, .7], GRAY = [.25, .28, .36], WHITE = [1, .97, .92];

// ─── 渲染器与后期（照成片：真高斯 bloom + 调色、暗角、颗粒） ─────────────
export const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
renderer.setSize(W, H, false); renderer.setPixelRatio(1);
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = .95;
export const canvas = renderer.domElement;
export const scene = new THREE.Scene();
scene.background = new THREE.Color(0x030407);
export const cam = new THREE.PerspectiveCamera(FOV, W / H, .03, 1200);
const rtOpts = { type: THREE.HalfFloatType };
const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(W, H, rtOpts));
composer.renderToScreen = false;
composer.addPass(new RenderPass(scene, cam));
const bloom = new UnrealBloomPass(new THREE.Vector2(W, H), .85, .5, .22); composer.addPass(bloom);
bloom.separableBlurMaterials.forEach(m => { const kr = m.defines.KERNEL_RADIUS, sg = kr / 2;
  m.uniforms.gaussianCoefficients.value = Array.from({ length: kr }, (_, i) => Math.exp(-.5 * i * i / (sg * sg))); });
composer.addPass(new OutputPass());
const grade = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, uSeed: { value: 0 }, uDim: { value: 0 }, uVig: { value: .32 }, uGrain: { value: .028 }, uLift: { value: [.006, .008, .014] } },
  vertexShader: 'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
  fragmentShader: `uniform sampler2D tDiffuse; uniform float uSeed, uDim, uVig, uGrain; uniform vec3 uLift; varying vec2 vUv;
    float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233)) + uSeed) * 43758.5453); }
    void main(){ vec2 c = vUv - .5; c.x *= ${(W / H).toFixed(4)};
      float ca = .0012 * dot(c, c) * 4.;
      vec3 col = vec3(texture2D(tDiffuse, vUv + c * ca).r, texture2D(tDiffuse, vUv).g, texture2D(tDiffuse, vUv - c * ca).b);
      col = col + uLift * (1. - col);
      col *= 1. - uVig * smoothstep(.25, .95, length(c) * 1.25);
      col += (h(gl_FragCoord.xy) - .5) * uGrain;
      col *= 1. - uDim;
      gl_FragColor = vec4(col, 1.); }`
});
composer.addPass(grade);
const accRT = new THREE.WebGLRenderTarget(W, H, rtOpts);
const fsCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), fsScene = new THREE.Scene();
const fsMat = new THREE.ShaderMaterial({ uniforms: { t: { value: null }, k: { value: 1 } }, transparent: true, blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false,
  vertexShader: 'varying vec2 u;void main(){u=uv;gl_Position=vec4(position.xy,0.,1.);}', fragmentShader: 'uniform sampler2D t;uniform float k;varying vec2 u;void main(){gl_FragColor=vec4(texture2D(t,u).rgb*k,1.);}' });
fsScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), fsMat));
const cpMat = new THREE.ShaderMaterial({ uniforms: { t: { value: null } }, depthTest: false, depthWrite: false,
  vertexShader: 'varying vec2 u;void main(){u=uv;gl_Position=vec4(position.xy,0.,1.);}', fragmentShader: 'uniform sampler2D t;varying vec2 u;void main(){gl_FragColor=vec4(texture2D(t,u).rgb,1.);}' });
const cpScene = new THREE.Scene(); cpScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), cpMat));

// ─── 粒子材质：每颗星按离焦距离变成散景圆（景深） ─────────────────────
const PX = H / 2 / Math.tan(FOV * Math.PI / 360);
const DOF_GLSL = `uniform float uFocus, uAperture, uPx, uOpacity, uTime, uTwinkle, uSizeK;
  varying vec3 vColor; varying float vBlur, vA;
  void dofOut(vec3 p, float size, vec3 col, float alpha, float dof){
    vec4 mv = modelViewMatrix * vec4(p, 1.); float d = max(-mv.z, .03);
    float base = max(size * uSizeK * uPx / d, 1.1); float coc = min(uAperture * dof * abs(d - uFocus) / d, 150.);
    float ps = base + coc; gl_PointSize = ps; vA = clamp((base * base) / (ps * ps), .01, 1.) * alpha * uOpacity; vBlur = clamp(coc / ps, 0., 1.);
    if (mv.z > -.03) vA = 0.;
    vColor = col; gl_Position = projectionMatrix * mv; }`;
const FRAG = `varying vec3 vColor; varying float vBlur, vA;
  void main(){ if (vA < .002) discard; float r = length(gl_PointCoord - .5) * 2.; if (r > 1.) discard;
    float a = mix(exp(-r * r * 5.), smoothstep(1., .82, r) * (.75 + .25 * r), vBlur) * vA; gl_FragColor = vec4(vColor * a, 1.); }`;
const baseU = () => ({ uFocus: { value: 10 }, uAperture: { value: 20 }, uPx: { value: PX }, uOpacity: { value: 1 }, uTime: { value: 0 }, uTwinkle: { value: .18 }, uSizeK: { value: 1 } });
const allMats = new Set();
function mkMat(uniforms, vs) {
  const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, uniforms: { ...baseU(), ...uniforms }, vertexShader: vs, fragmentShader: FRAG });
  allMats.add(m); return m;
}
const TWINKLE = `float tw(float s){ return 1. - uTwinkle + uTwinkle * (.5 + .5 * sin(uTime * (1.1 + 2.3 * s) + s * 61.)); }
  vec3 drift(float s, float a){ return a * vec3(sin(uTime * .47 + s * 31.), sin(uTime * .41 + s * 17.), cos(uTime * .37 + s * 23.)); }`;

// ─── 演员：每帧先清零透明度，镜头配方 show() 时累加（上一镜淡出 + 这一镜淡入），最后统一生效 ───
const ACTORS = new Set();
function actor(obj, apply) { obj._o = 0; obj._apply = apply; ACTORS.add(obj); scene.add(obj); obj.visible = false; return obj; }
const opApply = o => function () { const v = Math.min(1, this._o); this.material.uniforms.uOpacity.value = v * (this._k ?? 1); this.visible = v > .002; this._o = 0; };

/** 静态点：[{p, c, s, dof?}]；show(o) */
export function points(pts, { twinkle = .18, drift = 0 } = {}) {
  const n = pts.length, g = new THREE.BufferGeometry();
  const P = new Float32Array(n * 3), C = new Float32Array(n * 3), Sz = new Float32Array(n), F = new Float32Array(n), Sd = new Float32Array(n), r = rnd(n + 7);
  pts.forEach((p, i) => { P.set(p.p, i * 3); C.set(p.c, i * 3); Sz[i] = p.s; F[i] = p.dof ?? 1; Sd[i] = r(); });
  [['position', P, 3], ['aColor', C, 3], ['aSize', Sz, 1], ['aDof', F, 1], ['aSeed', Sd, 1]].forEach(([k, a, s]) => g.setAttribute(k, new THREE.BufferAttribute(a, s)));
  const m = new THREE.Points(g, mkMat({ uDrift: { value: drift } }, `attribute vec3 aColor; attribute float aSize, aDof, aSeed; uniform float uDrift; ${DOF_GLSL} ${TWINKLE}
    void main(){ dofOut(position + drift(aSeed, uDrift), aSize, aColor * tw(aSeed), 1., aDof); }`));
  m.frustumCulled = false; m.material.uniforms.uTwinkle.value = twinkle;
  m.show = (o, gain = 1) => { m._o += o; m._k = gain; return m; };
  return actor(m, opApply(m));
}
/** 聚散粒子：每颗从 a 飞到 b（二次贝塞尔、随机绕 swirl），颜色 ca→cb；show(k, o) */
export function morph(list, { span = .55, arc = [0, 0, 0], swirl = 0, twinkle = .15, land = 0 } = {}) {
  const n = list.length, g = new THREE.BufferGeometry(), r = rnd(n + 3);
  const A = new Float32Array(n * 3), B = new Float32Array(n * 3), CA = new Float32Array(n * 3), CB = new Float32Array(n * 3), Sz = new Float32Array(n * 2), Dl = new Float32Array(n), Sd = new Float32Array(n), F = new Float32Array(n * 2), Df = new Float32Array(n);
  list.forEach((q, i) => { A.set(q.a, i * 3); B.set(q.b, i * 3); CA.set(q.ca, i * 3); CB.set(q.cb ?? q.ca, i * 3); Sz[i * 2] = q.s; Sz[i * 2 + 1] = q.sb ?? q.s; Dl[i] = q.delay ?? r(); Sd[i] = r(); F[i * 2] = q.fa ?? 1; F[i * 2 + 1] = q.fb ?? 1; Df[i] = q.dof ?? 1; });
  [['position', A, 3], ['aB', B, 3], ['aCA', CA, 3], ['aCB', CB, 3], ['aS', Sz, 2], ['aDelay', Dl, 1], ['aSeed', Sd, 1], ['aF', F, 2], ['aDof', Df, 1]].forEach(([k, a, s]) => g.setAttribute(k, new THREE.BufferAttribute(a, s)));
  const m = new THREE.Points(g, mkMat({ uK: { value: 0 }, uSpan: { value: span }, uArc: { value: new THREE.Vector3(...arc) }, uSwirl: { value: swirl }, uLand: { value: land }, uGainM: { value: new THREE.Vector3(1, 1, 1) } },
    `attribute vec3 aB, aCA, aCB; attribute vec2 aS, aF; attribute float aDelay, aSeed, aDof; uniform float uK, uSpan, uSwirl, uLand; uniform vec3 uArc, uGainM; ${DOF_GLSL} ${TWINKLE}
    void main(){ float k = clamp((uK - aDelay * (1. - uSpan)) / uSpan, 0., 1.); k = k * k * k * (k * (k * 6. - 15.) + 10.);
      vec3 sw = normalize(vec3(sin(aSeed * 91.), cos(aSeed * 37.), sin(aSeed * 13. + 1.))) * uSwirl * (.4 + aSeed);
      vec3 mid = (position + aB) * .5 + uArc * (.6 + .8 * aSeed) + sw;
      vec3 p = mix(mix(position, mid, k), mix(mid, aB, k), k) + drift(aSeed, uLand * k);
      dofOut(p, mix(aS.x, aS.y, k), mix(aCA, aCB, k) * uGainM * tw(aSeed), mix(aF.x, aF.y, k), aDof); }`));
  m.frustumCulled = false; m.material.uniforms.uTwinkle.value = twinkle;
  m.show = (k, o, gain = 1) => { m.material.uniforms.uK.value = k; const g = m.material.uniforms.uGainM.value; Array.isArray(gain) ? g.set(...gain) : g.setScalar(gain); m._o += o; return m; };
  return actor(m, opApply(m));
}

// ─── 这一年：螺旋 ────────────────────────────────────────────
const leap = YEAR % 4 === 0 && (YEAR % 100 !== 0 || YEAR % 400 === 0);
export const ML = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31], RAD = 5, TURN = 1.08, Y0 = -6.2;
export const EST_DAYS = !Object.keys(D.daily || {}).length;     // 没有逐日记录：每月分钟摊到当月每天，只用来画星，不出现在任何数字里
export const DAYS = (EST_DAYS ? Object.entries(D.monthly || {}).filter(([m]) => +m.slice(0, 4) === YEAR).flatMap(([m, v]) => {
  const n = ML[+m.slice(5, 7) - 1]; return Array.from({ length: n }, (_, i) => [`${m}-${String(i + 1).padStart(2, '0')}`, v / n]); })
  : Object.entries(D.daily).filter(([d]) => +d.slice(0, 4) === YEAR)).sort((a, b) => a[0] < b[0] ? -1 : 1);
export const NDAYS = Math.max(1, DAYS.length);
export const DAYI = Object.fromEntries(DAYS.map(([d], i) => [d, i]));
export const dayPos = (m, dd, r = RAD) => { const th = -Math.PI / 2 + 2 * Math.PI * (dd - 1) / ML[m]; return [r * Math.cos(th), Y0 + (m + (dd - 1) / ML[m]) * TURN, r * Math.sin(th)]; };
export const mOf = date => +String(date).slice(5, 7) - 1, dOf = date => +String(date).slice(8, 10);
export const posOf = (date, r = RAD) => dayPos(mOf(date), dOf(date), r);
export const outOf = date => { const p = posOf(date); return norm3([p[0], 0, p[2]]); };
export const monthY = m => Y0 + (m + .5) * TURN;
export const inYear = date => !!date && +String(date).slice(0, 4) === YEAR && mOf(date) >= 0 && mOf(date) < 12;
const TOTALMIN = DAYS.reduce((a, [, v]) => a + v, 0);
export const UNIT = Math.max(1, Math.ceil(TOTALMIN / 60000));            // 一颗星 = UNIT 分钟
const beatFocus = (scene, stage) => (S.beats.find(b => b.scene === scene && (!stage || b.focus?.stage === stage)) || {}).focus || null;
// 歌手最狠的那个月：按真实占比染红
const REDM = (() => { const pk = beatFocus('artist', 'peak'), sh = beatFocus('artist', 'share'); const month = pk?.month || null, share = sh?.share ?? null;
  return month && share ? { m: mOf(month + '-01'), share: clamp(share) } : null; })();
const STREAK = (() => { const f = beatFocus('streak'); if (!f?.start || !f.days) return null; const a = DAYI[f.start]; return a == null ? null : { a, b: a + f.days }; })();
export { REDM, STREAK };

function buildHelix() {
  const r = rnd(7), rn = rnd(19), list = [];
  DAYS.forEach(([date, min], di) => {
    const m = mOf(date), dd = dOf(date), c = dayPos(m, dd), n = Math.round(min / UNIT);
    const sig = .05 + .013 * Math.sqrt(n * UNIT), redK = REDM && REDM.m === m ? Math.round(n * REDM.share) : 0;
    for (let k = 0; k < n; k++) {
      const p = [c[0] + gauss(r) * sig, c[1] + gauss(r) * sig * .55, c[2] + gauss(r) * sig], warm = r(), b = r();
      const base = mix(CREAM, AMBER, warm * warm);
      list.push({ p, c, kind: 0, day: di, m, col: mul(base, .22 + b * .36), cool: mul(mix(base, ICE, .72), .16 + b * .36), red: mul(mix(RED, AMBER, b * .25), .3 + b * .35),
        night: 0, ared: k < redK ? 1 : 0, ord: k / Math.max(1, n), s: .012 + r() * .018 });
    }
    if (min > 0) {
      const e = dd < ML[m] ? dayPos(m, dd + 1) : (m < 11 ? dayPos(m + 1, 1) : c), lum = Math.min(1, .15 + min / 260);
      for (let k = 0; k < 30; k++) { const u = k / 30, p = lerp3(c, e, u);
        list.push({ p, c: p, kind: 1, day: di + u, m, col: mul(AMBER, .5 * lum * lum), cool: mul(COLD, .22 * lum), red: mul(AMBER, .5 * lum * lum), night: 0, ared: 0, ord: u, s: .026 }); }
    } else for (let k = 0; k < 24; k++) { const a = k / 24 * 6.2832, p = [c[0] + Math.cos(a) * .16, c[1] + Math.sin(a) * .16, c[2]];
      list.push({ p, c, kind: 2, day: di, m, col: GRAY, cool: GRAY, red: GRAY, night: 0, ared: 0, ord: k / 24, s: .014 }); }
  });
  // 凌晨星：每月按真实凌晨分钟数抽（固定种子）
  const nbm = D.night_by_month || {};
  { const byM = Array.from({ length: 12 }, () => []); list.forEach((q, i) => { if (q.kind === 0) byM[q.m].push(i); });
    byM.forEach((ids, m) => { const want = Math.round((nbm[`${YEAR}-${String(m + 1).padStart(2, '0')}`] || 0) / UNIT);
      for (let i = ids.length - 1; i > 0; i--) { const j = Math.floor(rn() * (i + 1)); [ids[i], ids[j]] = [ids[j], ids[i]]; }
      ids.slice(0, want).forEach(i => list[i].night = 1); }); }
  const n = list.length, g = new THREE.BufferGeometry(), f3 = () => new Float32Array(n * 3), f1 = () => new Float32Array(n);
  const P = f3(), Cn = f3(), C0 = f3(), C1 = f3(), C3 = f3(), Sz = f1(), Dy = f1(), Mo = f1(), Ki = f1(), Ni = f1(), Ar = f1(), Or = f1(), Sd = f1(), rs = rnd(5);
  list.forEach((q, i) => { P.set(q.p, i * 3); Cn.set(q.c, i * 3); C0.set(q.col, i * 3); C1.set(q.cool, i * 3); C3.set(q.red, i * 3); Sz[i] = q.s; Dy[i] = q.day; Mo[i] = q.m; Ki[i] = q.kind; Ni[i] = q.night; Ar[i] = q.ared; Or[i] = q.ord; Sd[i] = rs(); });
  const at = (k, a, s) => g.setAttribute(k, new THREE.BufferAttribute(a, s));
  at('position', P, 3); at('aCenter', Cn, 3); at('aCol', C0, 3); at('aCool', C1, 3); at('aRed', C3, 3); at('aSize', Sz, 1); at('aDay', Dy, 1); at('aMonth', Mo, 1); at('aKind', Ki, 1); at('aNight', Ni, 1); at('aARed', Ar, 1); at('aOrd', Or, 1); at('aSeed', Sd, 1);
  const U = { uGain: 1, uStar: 1, uThread: 1, uEmpty: 1, uReveal: NDAYS + 10, uRevealSoft: 1.5, uSpread: 1, uRed: 0, uNight: 0, uStreak: 0, uStreakA: 0, uStreakB: 0, uBreak: 0, uBreakDay: -99,
    uHead: 0, uPen: -99, uPenAmt: 0, uPenTrail: 0, uNDays: NDAYS, uMA: Array(12).fill(1), uMB: Array(12).fill(0), uMC: Array(12).fill(0) };
  const uniforms = Object.fromEntries(Object.entries(U).map(([k, v]) => [k, { value: Array.isArray(v) ? v.slice() : v }]));
  const mat = mkMat(uniforms, `attribute vec3 aCenter, aCol, aCool, aRed; attribute float aSize, aDay, aMonth, aKind, aNight, aARed, aOrd, aSeed;
    uniform float uGain, uStar, uThread, uEmpty, uReveal, uRevealSoft, uSpread, uRed, uNight, uStreak, uStreakA, uStreakB, uBreak, uBreakDay, uHead, uPen, uPenAmt, uPenTrail, uNDays;
    uniform float uMA[12], uMB[12], uMC[12];
    ${DOF_GLSL} ${TWINKLE}
    void main(){
      bool star = aKind < .5, thread = aKind > .5 && aKind < 1.5;
      int mi = int(clamp(aMonth + .5, 0., 11.));
      vec3 col = mix(aCol, aCool, uMC[mi]);
      if (star && aARed > .5) col = mix(col, aRed, uRed);
      float a = star ? uStar : (thread ? uThread : uEmpty);
      float size = aSize;
      if (thread && aDay >= uStreakA && aDay < uStreakB) { col = mix(col, vec3(1., .72, .32), uStreak); size = mix(size, .036, uStreak); }
      if (thread && abs(aDay - uBreakDay) < uBreak * 3.2) a = 0.;
      if (star) { a *= mix(1., aNight, uNight); col = mix(col, mix(vec3(1., .62, .2), vec3(.55, .7, 1.), .55) * (.25 + .4 * aSeed) * 1.4, uNight * aNight); }
      if (thread) col *= 1. - .76 * uNight;
      a *= uMA[mi]; col *= 1. + uMB[mi];
      float rv = clamp((uReveal - aDay) / uRevealSoft, 0., 1.);
      if (star) rv = clamp((uReveal - aDay - aOrd * .6) / uRevealSoft, 0., 1.);
      a *= rv;
      col += vec3(1., .75, .45) * uHead * exp(-pow((uReveal - aDay) * 1.2, 2.)) * (thread ? 1.2 : .5);
      float pen = uPenAmt * exp(-pow((uPen - aDay) * .9, 2.));
      col += vec3(1., .78, .5) * pen * (thread ? 1.4 : .45) + col * uPenTrail * step(aDay, uPen);
      float sk = clamp(uSpread * 1.6 - aDay / uNDays * .6, 0., 1.); sk = sk * sk * (3. - 2. * sk);
      vec3 p = star ? mix(aCenter, position, sk) : position;
      p += drift(aSeed, star ? .012 : .004);
      dofOut(p, size, col * uGain * tw(aSeed), a, 1.);
    }`);
  const pts = new THREE.Points(g, mat); pts.frustumCulled = false; scene.add(pts);
  return { obj: pts, uniforms, defaults: U, stars: list.filter(q => q.kind === 0).length };
}

// 背景星空：一首歌一颗（有十年歌曲数时；否则 9,000 颗示意）
export const SKY_N = clamp(Math.round(+D.songs_alltime || +(S.beats.find(b => b.scene === 'account' && b.focus?.songs)?.focus.songs) || 9000), 2000, 30000);
function buildSky() {
  const r = rnd(11), pts = [];
  for (let i = 0; i < SKY_N; i++) { const u = r() * 2 - 1, a = r() * 6.2832, rr = 34 + r() * 70, s = Math.sqrt(1 - u * u);
    pts.push({ p: [rr * s * Math.cos(a), rr * u * .7, rr * s * Math.sin(a) - 16], c: mul(mix(COLD, CREAM, r()), .08 + r() * .22), s: .05 + r() * .08, dof: .12 }); }
  const n = pts.length, g = new THREE.BufferGeometry(), P = new Float32Array(n * 3), C = new Float32Array(n * 3), Sz = new Float32Array(n), F = new Float32Array(n), Ix = new Float32Array(n), Sd = new Float32Array(n), rs = rnd(3);
  pts.forEach((p, i) => { P.set(p.p, i * 3); C.set(p.c, i * 3); Sz[i] = p.s; F[i] = p.dof; Ix[i] = i; Sd[i] = rs(); });
  [['position', P, 3], ['aColor', C, 3], ['aSize', Sz, 1], ['aDof', F, 1], ['aIdx', Ix, 1], ['aSeed', Sd, 1]].forEach(([k, a, s]) => g.setAttribute(k, new THREE.BufferAttribute(a, s)));
  const mat = mkMat({ uGain: { value: 1 }, uCount: { value: n } }, `attribute vec3 aColor; attribute float aSize, aDof, aIdx, aSeed; uniform float uGain, uCount; ${DOF_GLSL} ${TWINKLE}
    void main(){ float a = clamp(uCount - aIdx, 0., 1.); dofOut(position, aSize, aColor * uGain * tw(aSeed), a, aDof); }`);
  mat.uniforms.uTwinkle.value = .3;
  const o = new THREE.Points(g, mat); o.frustumCulled = false; scene.add(o); return { obj: o, uniforms: mat.uniforms, positions: pts.map(p => p.p) };
}
export const helix = buildHelix(), sky = buildSky();

// ─── 文字取样：字 → 一团星（星团做法：步长随字号、固定抖动、大小亮度各异、约 7% 亮星） ───────
const glyphCache = new Map();
export function glyphs(text, { font, step = 9 }) {
  const key = text + '|' + font + '|' + step; if (glyphCache.has(key)) return glyphCache.get(key);
  const mc = document.createElement('canvas').getContext('2d'); mc.font = font; const tw = Math.max(1, Math.ceil(mc.measureText(text).width));
  const fs = +font.match(/(\d+)px/)[1], cw = tw + 40, ch = Math.ceil(fs * 1.4), cv = document.createElement('canvas'); cv.width = cw; cv.height = ch;
  const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, cw / 2, ch / 2);
  const px = g.getImageData(0, 0, cw, ch).data, pts = [];
  for (let y = 0; y < ch; y += step) for (let x = 0; x < cw; x += step) if (px[(y * cw + x) * 4] > 128) pts.push({ x: (x - cw / 2) / tw, y: (ch / 2 - y) / tw, u: x / cw });
  const res = { pts, aspect: ch / tw, fs, tw, step }; glyphCache.set(key, res); return res;
}
/** 正对某个机位的平面基 */
export function basis(fromPos, toPos, up = [0, 1, 0]) { const fw = norm3(sub3(toPos, fromPos)); const rx = norm3(cross3(fw, up)); const uy = cross3(rx, fw); return { rx, uy, fw }; }
/** 机位 pose 下屏幕坐标 (nx, ny ∈ -1..1) 在距离 dist 处的世界点 */
export function screenAt(pose, nx, ny, dist) {
  const c = new THREE.PerspectiveCamera(pose.fov ?? FOV, W / H, .03, 1200); c.position.set(...pose.pos); c.up.set(0, 1, 0); c.lookAt(...pose.tgt); c.updateMatrixWorld();
  const v = new THREE.Vector3(nx, ny, .5).unproject(c).sub(c.position).normalize(); return c.position.clone().add(v.multiplyScalar(dist)).toArray();
}
/** 屏幕上的一块平面：中心在 (nx, ny)、离机位 dist；返回 {c, rx, uy, pxW(世界单位/像素)} */
export function front(pose, nx, ny, dist) {
  const c = screenAt(pose, nx, ny, dist), { rx, uy } = basis(pose.pos, c);
  const pxW = 2 * dist * Math.tan((pose.fov ?? FOV) * Math.PI / 360) / H; return { c, rx, uy, dist, pxW };
}
export const toScreen = w => { const v = new THREE.Vector3(...w).project(cam); return { x: (v.x + 1) / 2 * W, y: (1 - v.y) / 2 * H, vis: v.z < 1 && v.z > -1 }; };
/** 星团字：text 摆在平面 pl 上，字高 hPx（屏幕像素）、最宽 maxPx；从周围散开的尘聚拢（show(k, o)，k 0→1 聚拢） */
export function starText(text, pl, { hPx = 120, maxPx = W - 160, family = SERIF, weight = 800, col = GOLD, gain = .85, scatter = 2.2, size = 1, seed = 1 } = {}) {
  const fontPx = 300, step = 9;   // 固定在 300 px 上取样、步长 9（字号的 3%）：笔画多的中文字也认得出，缩小后自然变密
  const gp = glyphs(text, { font: `${weight} ${fontPx}px ${family}`, step });
  const wPx = Math.min(maxPx, gp.tw * hPx / fontPx), w = wPx * pl.pxW, r = rnd(hashStr(text) + seed), jit = .38 * step / gp.tw * w;
  const list = gp.pts.map(q => { const hot = r() < .07, lx = q.x * w + (r() * 2 - 1) * jit, ly = q.y * w + (r() * 2 - 1) * jit, b = add3(add3(pl.c, pl.rx, lx), pl.uy, ly);
    const dir = norm3([gauss(r), gauss(r), gauss(r)]), d = scatter * w * .25 * (.3 + r());
    const sz = (hot ? 1.5 + r() * .4 : .55 + r() * .75) * size * step / gp.tw * w * 1.25, br = hot ? 1.6 : .6 + r() * .6;
    return { a: add3(b, dir, d), b, ca: mul(col, gain * br * .25), cb: mul(col, gain * br), s: sz * .6, sb: sz, delay: clamp(q.u * .55 + r() * .45), fa: 0, fb: 1 }; });
  const m = morph(list, { span: .5, swirl: w * .05, land: .004 * w });
  m.wPx = wPx; return m;
}
// ─── 封面（可选）：TIMING.covers = {规范化歌名: 图片}（ulr.py covers 生成）；build 之前先读成像素 ───
export const normTitle = s => String(s || '').toLowerCase().replace(/[\s《》"'“”‘’「」]/g, '');   // 和 ulr/covers.py 的 norm 一致
const COVERS = {};
export async function loadCovers(N = 46) {
  await Promise.all(Object.entries(TM.covers || {}).map(([k, src]) => new Promise(res => {
    const im = new Image();
    im.onload = () => { try { const c = document.createElement('canvas'); c.width = c.height = N; const g = c.getContext('2d'), s = Math.min(im.width, im.height);
      g.drawImage(im, (im.width - s) / 2, (im.height - s) / 2, s, s, 0, 0, N, N); COVERS[k] = { n: N, px: g.getImageData(0, 0, N, N).data }; } catch (e) { console.warn('封面读不了，跳过：', src, e); } res(); };
    im.onerror = () => { console.warn('封面没加载到，跳过：', src); res(); };
    im.src = src; })));
}
export const coverOf = title => COVERS[normTitle(title)] || null;
/** 封面星图：N×N 颗星，颜色取封面像素，摆在平面 pl 上、边长 sizePx；从 from 点散开拼成（show(k)：k 0→1） */
export function coverStars(cv, pl, sizePx, from, seed = 1) {
  const r = rnd(seed), n = cv.n, S = sizePx * pl.pxW, cell = S / n, out = [];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = (y * n + x) * 4, c = [cv.px[i] / 255, cv.px[i + 1] / 255, cv.px[i + 2] / 255], lum = .3 * c[0] + .59 * c[1] + .11 * c[2];
    if (lum < .04 || r() > .3 + lum * 2.2) continue;   // 暗处星稀、纯黑处没有星（加法混合，黑就是没有）；不排成整齐的点阵
    const hot = r() < .05, lx = (x + .5 - n / 2) * cell + (r() * 2 - 1) * .46 * cell, ly = (n / 2 - y - .5) * cell + (r() * 2 - 1) * .46 * cell;
    out.push({ a: add3(from, [gauss(r) * .05, gauss(r) * .05, gauss(r) * .05]), b: add3(add3(pl.c, pl.rx, lx), pl.uy, ly), ca: mul(WHITE, .8),
      cb: mul(c.map(v => Math.pow(v, 1.15)), (hot ? 1.5 : .8 + r() * .4) * 1.05), s: cell * .4, sb: cell * (hot ? 1.6 : .7 + r() * .7),
      delay: clamp(Math.hypot(x + .5 - n / 2, y + .5 - n / 2) / (n * .72) + r() * .12) });
  }
  return morph(out, { span: .5, swirl: S * .05 });
}
/** 计数字：0-9 , . : / × % - + 每个字符预先取样，按当前值逐帧排布；show(str, pl, hPx, o, col) */
export function counter({ family = NUMF, weight = 800, color = AMBER, gain = .78, maxChars = 9, jit = .38 } = {}) {
  const font = `${weight} 400px ${family}`, st = 9, fs = 400;
  const chars = '0123456789,.:/×%-+ ', mc = document.createElement('canvas').getContext('2d'); mc.font = font;
  const adv = {}, gl = {};
  for (const ch of chars) { adv[ch] = mc.measureText(ch).width / fs; if (ch !== ' ') { const g = glyphs(ch, { font, step: st }); const w0 = mc.measureText(ch).width / fs; gl[ch] = g.pts.map(q => ({ x: q.x * w0, y: q.y * w0 })); } }
  const cap = Math.max(...Object.values(gl).map(a => a.length)) * maxChars, r = rnd(17);
  const J = Array.from({ length: cap }, () => { const hot = r() < .07; return { jx: r() * 2 - 1, jy: r() * 2 - 1, sz: hot ? 1.55 + r() * .4 : .55 + r() * .85, b: hot ? 1.7 : .6 + r() * .65 }; });
  const obj = points(J.map(j => ({ p: [0, 0, 0], c: mul(color, gain * j.b), s: j.sz, dof: 1 })), { twinkle: .2 });
  const P = obj.geometry.attributes.position, C = obj.geometry.attributes.aColor, Sz = obj.geometry.attributes.aSize, base = C.array.slice(), sz0 = Sz.array.slice();
  obj.width = (text, hPx) => { let tw = 0; for (const ch of text) tw += adv[ch] ?? .5; return tw * hPx / .72; };
  obj.put = (text, pl, hPx, o = 1, col) => {
    const h = hPx * pl.pxW; let tw = 0; for (const ch of text) tw += adv[ch] ?? .5;
    let x = -tw / 2, n = 0; const jj = jit * st / fs * h / .72, s = h * .045;
    for (const ch of text) { const g = gl[ch]; if (g) for (const q of g) { if (n >= cap) break; const lx = (x + (adv[ch] ?? .5) / 2 + q.x) * h / .72 + J[n].jx * jj, ly = q.y * h / .72 + J[n].jy * jj;
        for (let k = 0; k < 3; k++) P.array[n * 3 + k] = pl.c[k] + pl.rx[k] * lx + pl.uy[k] * ly;
        Sz.array[n] = sz0[n] * s;
        const cc = col || color; for (let k = 0; k < 3; k++) C.array[n * 3 + k] = cc[k] * base[n * 3 + k] / (color[k] || 1);
        n++; } x += adv[ch] ?? .5; }
    for (let i = n; i < cap; i++) { P.array[i * 3] = 1e5; P.array[i * 3 + 1] = 1e5; P.array[i * 3 + 2] = 1e5; }
    P.needsUpdate = true; C.needsUpdate = true; Sz.needsUpdate = true; obj._o += o; return obj;
  };
  return obj;
}
/** 环：n 颗星排成圆（在平面 pl 上，半径 rPx 像素） */
export function ringList(pl, rPx, n, { col = CREAM, gain = .7, size = 1, a0 = Math.PI / 2, span = 2 * Math.PI, seed = 3 } = {}) {
  const r = rnd(seed), R0 = rPx * pl.pxW, out = [];
  for (let i = 0; i < n; i++) { const th = a0 - span * i / (span >= 6.28 ? n : Math.max(1, n - 1)), p = add3(add3(pl.c, pl.rx, Math.cos(th) * R0), pl.uy, Math.sin(th) * R0);
    out.push({ p, th, i, c: mul(col, gain * (.7 + .5 * r())), s: (.022 + .012 * r()) * size * pl.dist / 10 }); }
  return out;
}

// ─── 报告卡（音乐软件那张「体面的明信片」：通用样式，不带任何平台标识） ───────────
let cardCanvas;
export function reportCanvas() {
  if (cardCanvas) return cardCanvas;
  const w = 600, h = 840, cv = document.createElement('canvas'); cv.width = w; cv.height = h; const g = cv.getContext('2d');
  const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, '#ffb3dc'); gr.addColorStop(.45, '#b892ff'); gr.addColorStop(1, '#6fc6ff');
  g.fillStyle = gr; g.beginPath(); g.roundRect(0, 0, w, h, 46); g.fill();
  const hl = g.createLinearGradient(0, 0, w, h * .6); hl.addColorStop(0, 'rgba(255,255,255,.55)'); hl.addColorStop(.35, 'rgba(255,255,255,0)'); g.fillStyle = hl; g.fill();
  const r = rnd(3); for (let i = 0; i < 140; i++) { g.fillStyle = `rgba(255,255,255,${.3 + r() * .6})`; g.beginPath(); g.arc(r() * w, r() * h, r() * 2.6, 0, 7); g.fill(); }
  g.fillStyle = 'rgba(255,255,255,.95)'; g.textAlign = 'center';
  g.font = `900 150px ${NUMF}`; g.fillText(String(YEAR), w / 2, 250);
  g.font = `800 54px ${SANS}`; g.fillText('你的', w / 2, 400); g.font = `900 66px ${SANS}`; g.fillText('年度听歌', w / 2, 490); g.fillText('报告', w / 2, 570);
  g.font = `500 30px ${SANS}`; g.fillStyle = 'rgba(255,255,255,.8)'; g.fillText('分享到朋友圈', w / 2, 730);
  return cardCanvas = cv;
}
const billboards = new Set();
/** 报告卡网格：高光扫过（sheen -1..2）、右下角翘起（curl 0..1）；show({o, sheen, curl, bright}) */
export function reportCard(height = 6.2) {
  const cv = reportCanvas(), tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  const u = { map: { value: tex }, uO: { value: 1 }, uSheen: { value: -1 }, uCurl: { value: 0 }, uB: { value: .42 } };
  const m = new THREE.Mesh(new THREE.PlaneGeometry(height * 600 / 840, height, 24, 32), new THREE.ShaderMaterial({ uniforms: u, transparent: true, depthWrite: false, depthTest: false,
    vertexShader: `uniform float uCurl; varying vec2 vUv; void main(){ vUv = uv; vec3 p = position;
      float d = max(0., (uv.x - .62) + (.38 - uv.y)); p.z += uCurl * d * d * 2.4; p.x -= uCurl * d * d * .5; p.y += uCurl * d * d * .4;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.); }`,
    fragmentShader: `uniform sampler2D map; uniform float uO, uSheen, uB; varying vec2 vUv; void main(){ vec4 c = texture2D(map, vUv);
      float band = exp(-pow((vUv.x * .7 + (1. - vUv.y) * .7) - uSheen, 2.) * 40.) * .32;
      gl_FragColor = vec4(c.rgb * uB + band * c.a * vec3(1., .95, 1.) * uB * 1.6, c.a * uO); }` }));
  m.renderOrder = 3;
  m.show = ({ o = 1, sheen = -1, curl = 0, bright = .42 } = {}) => { m._o += o; u.uSheen.value = sheen; u.uCurl.value = curl; u.uB.value = bright; return m; };
  m.place = pos => { m.position.set(...pos); return m; };
  m.face = p => { m.lookAt(...p); return m; };
  return actor(m, function () { const v = Math.min(1, this._o); u.uO.value = v; this.visible = v > .002; this._o = 0; });
}
export function reportPixels(height = 6.2, step = 6) {
  const cv = reportCanvas(), px = cv.getContext('2d').getImageData(0, 0, 600, 840).data, out = [], sc = height / 840;
  for (let y = 0; y < 840; y += step) for (let x = 0; x < 600; x += step) { const i = (y * 600 + x) * 4; if (px[i + 3] < 100) continue;
    out.push({ x: (x - 300) * sc, y: (420 - y) * sc, u: x / 600, v: y / 840, c: [px[i] / 255, px[i + 1] / 255, px[i + 2] / 255] }); }
  return out;
}

// ─── 机位 ───────────────────────────────────────────────────
export const pose = (pos, tgt, extra = {}) => ({ pos, tgt, fov: FOV, ...extra });
export function fly(a, b, k, { arc = 0 } = {}) {
  k = clamp(k); const e = ease5(k);
  const pos = lerp3(a.pos, b.pos, e), tgt = lerp3(a.tgt, b.tgt, e);
  if (arc) pos[1] += Math.sin(Math.PI * e) * arc;
  const o = { pos, tgt, fov: lerp(a.fov ?? FOV, b.fov ?? FOV, e), roll: lerp(a.roll ?? 0, b.roll ?? 0, e) };
  for (const key of ['focus', 'ap']) if (a[key] != null && b[key] != null) o[key] = lerp(a[key], b[key], e); else if (b[key] != null) o[key] = b[key];
  return o;
}
export function orbit(p, deg) { const a = deg * Math.PI / 180, dx = p.pos[0] - p.tgt[0], dz = p.pos[2] - p.tgt[2];
  return { ...p, pos: [p.tgt[0] + dx * Math.cos(a) - dz * Math.sin(a), p.pos[1], p.tgt[2] + dx * Math.sin(a) + dz * Math.cos(a)] }; }
/** 绕经过点 c 的竖轴转整个机位（机位和看点一起转）：c 在画面上的位置不变，前后景有视差 */
export function orbitAbout(p, c, deg) { const a = deg * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a);
  const rot = q => { const dx = q[0] - c[0], dz = q[2] - c[2]; return [c[0] + dx * ca - dz * sa, q[1], c[2] + dx * sa + dz * ca]; };
  return { ...p, pos: rot(p.pos), tgt: rot(p.tgt) }; }
/** 沿机位→c 的连线推近（k>0）或拉远（k<0）；c 在画面上的位置不变 */
export function pushTo(p, c, k) { const d = sub3(c, p.pos), dl = len3(d); return { ...p, pos: add3(p.pos, d, k), tgt: add3(p.tgt, d, k), ...(p.focus != null ? { focus: Math.max(.5, p.focus - k * dl) } : {}) }; }
/** 中文字宽（像素）：和 starText 用同一种取样字体 */
export function textW(text, hPx, { family = SERIF, weight = 800 } = {}) { const g = document.createElement('canvas').getContext('2d'); g.font = `${weight} 300px ${family}`; return g.measureText(text).width * hPx / 300; }
export function dolly(p, k) { const d = sub3(p.tgt, p.pos); return { ...p, pos: add3(p.pos, d, k), ...(p.focus != null ? { focus: p.focus * (1 - k) } : {}) }; }
export const WIDE = pose([0, 8.5, 21.5], [0, -1.6, 0], { focus: 22, ap: 16 });

// ─── 时间：口播与音乐事件（音画同源：都读 TIMING） ─────────────────
export const BEATS = TM.beats, BT = Object.fromEntries(BEATS.map(b => [b.id, b]));
export const HITS = (TM.music && TM.music.hits) || [];
export const hit = (kind, id) => HITS.find(h => h.kind === kind && (id == null || h.id === id)) || null;
export const LAND = .55;

// ─── 镜头调度 ───────────────────────────────────────────────
export const SHOTS = [];
const SKY_DEF = { gain: 1, count: SKY_N };
const POST_DEF = { bloom: [.85, .5, .22], exposure: .95, dim: 0, vig: .32, grain: .028 };
const blendObj = (a, b, w, def) => { const o = {}; for (const k of new Set([...Object.keys(def), ...Object.keys(a || {}), ...Object.keys(b || {})])) {
  const va = a?.[k] ?? def[k], vb = b?.[k] ?? def[k]; o[k] = Array.isArray(va) ? va.map((x, i) => lerp(x, vb[i], w)) : (typeof va === 'number' ? lerp(va, vb, w) : (w < .5 ? va : vb)); } return o; };
const poseEndMemo = new Map();
export function camAt(i, t) {
  const s = SHOTS[i], p = s.land(t), pr = SHOTS[i - 1];
  if (!pr || s.cut || (s.key && s.key === pr.key)) return p;
  return fly(poseEnd(i - 1), p, (t - s.start) / s.fly, { arc: s.arc ?? 0 });
}
export function poseEnd(i) { if (!poseEndMemo.has(i)) poseEndMemo.set(i, camAt(i, SHOTS[i].t1)); return poseEndMemo.get(i); }
/** 加一个镜头：s = {id, start, key?, cut?, fly?, entry?, land(t), world?(t), sky?(t), post?(t), update?(t, w), labels?(t)} */
export function addShot(s) { const o = { fly: 1.3, entry: .9, ...s }; SHOTS.push(o); return o; }
export function finalizeShots() {
  SHOTS.sort((a, b) => a.start - b.start);
  SHOTS.forEach((s, i) => s.t1 = i + 1 < SHOTS.length ? SHOTS[i + 1].start : TM.total + 1);
}
// 音乐重音 → 画面闪一下（bloom 冲高再落回）：标题、标签揭晓、计数停住、断线
const FLASH = HITS.filter(h => ['title', 'label', 'stop', 'snap', 'land'].includes(h.kind)).map(h => ({ t: h.t, k: { title: .9, label: .7, stop: .8, snap: .5, land: .35 }[h.kind] }));
const flashAt = t => FLASH.reduce((a, f) => a + (t >= f.t ? f.k * Math.exp(-(t - f.t) / .28) : 0), 0);

let cur = { i: 0, w: 1 };
function applyFrame(t) {
  const N = SHOTS.length; let i = 0; for (let k = 0; k < N; k++) if (SHOTS[k].start <= t) i = k;
  const s = SHOTS[i], pr = SHOTS[i - 1];
  const w = pr && !s.cut ? ease(clamp((t - s.start) / s.entry)) : 1;
  const st = blendObj(pr && w < 1 ? pr.world?.(t) : s.world?.(t), s.world?.(t), w, helix.defaults);
  for (const k in helix.uniforms) if (st[k] != null) helix.uniforms[k].value = st[k];
  const sk = blendObj(pr && w < 1 ? pr.sky?.(t) : s.sky?.(t), s.sky?.(t), w, SKY_DEF);
  sky.uniforms.uGain.value = sk.gain; sky.uniforms.uCount.value = sk.count;
  if (pr && w < 1) pr.update?.(t, 1 - w);
  s.update?.(t, w);
  for (const a of ACTORS) a._apply();
  const p = camAt(i, t);
  cam.fov = p.fov ?? FOV; cam.position.set(...p.pos); cam.up.set(0, 1, 0); cam.lookAt(...p.tgt); if (p.roll) cam.rotateZ(p.roll); cam.updateProjectionMatrix(); cam.updateMatrixWorld();
  const focus = p.focus ?? len3(sub3(p.tgt, p.pos)), ap = p.ap ?? 20;
  for (const m of allMats) { m.uniforms.uFocus.value = focus; m.uniforms.uAperture.value = ap; m.uniforms.uTime.value = t; }
  for (const b of billboards) if (b.visible) b.lookAt(cam.position);
  const po = blendObj(pr && w < 1 ? pr.post?.(t) : s.post?.(t), s.post?.(t), w, POST_DEF);
  bloom.strength = po.bloom[0] + flashAt(t); bloom.radius = po.bloom[1]; bloom.threshold = po.bloom[2];
  renderer.toneMappingExposure = po.exposure;
  grade.uniforms.uDim.value = po.dim; grade.uniforms.uVig.value = po.vig; grade.uniforms.uGrain.value = po.grain;
  cur = { i, w, po };
  return cur;
}
/** 画 t 时刻（WebGL）。sub：子帧数（运动模糊） */
export function render(t, { sub = 1, shutter = .5 } = {}) {
  renderer.setRenderTarget(accRT); renderer.setClearColor(0x000000, 1); renderer.clear();
  for (let k = 0; k < sub; k++) {
    const ts = sub > 1 ? t + ((k + .5) / sub - .5) * shutter / FPS : t;
    applyFrame(ts);
    grade.uniforms.uSeed.value = (Math.round(t * FPS) % 97) * 1.37 + k * .11;
    composer.render();
    fsMat.uniforms.t.value = composer.readBuffer.texture; fsMat.uniforms.k.value = 1 / sub;
    renderer.setRenderTarget(accRT); renderer.autoClear = false; renderer.render(fsScene, fsCam); renderer.autoClear = true;
  }
  if (sub > 1) applyFrame(t);
  cpMat.uniforms.t.value = accRT.texture; renderer.setRenderTarget(null); renderer.render(cpScene, fsCam);
  return cur;
}

// ─── 小字（画进 2D 画布）：{text, x?, y?, w?:[世界点], dx, dy, size, color, a, blur, ls(em), font, weight, align, glow, key} ───
const FAM = { mono: MONO, sans: SANS, serif: SERIF, num: NUMF };
export function appear(t, t0, t1 = 1e9, { fi = .45, fo = .35, blur = 6, ls = .06, lsFrom = .22 } = {}) {
  const a = R(t, t0, fi) * (1 - R(t, t1 - fo, fo)), k = RO(t, t0, fi * 1.4);
  return { a, blur: blur * (1 - k) + (t > t1 - fo ? blur * R(t, t1 - fo, fo) : 0), ls: lerp(lsFrom, ls, k) };
}
function drawLabel(g, l) {
  const a = clamp(l.a ?? 1); if (a < .004) return;
  if (l.dots) { g.save(); g.globalAlpha = a; g.fillStyle = l.color || 'rgba(217,203,176,.5)'; for (let x = l.dots[0]; x <= l.dots[1]; x += 12) g.fillRect(x, l.y, 3, 3); g.restore(); return; }
  if (!l.text) return;
  const fam = FAM[l.font || 'mono'], wt = l.weight ?? 600, sz = l.size || 28, ls = l.ls ?? .06;
  let x, y, al = l.align || (l.w ? 'left' : 'center');
  if (l.w) { const s = toScreen(l.w); if (!s.vis) return; x = s.x + (l.dx ?? 14); y = s.y + (l.dy ?? -16); if (l.center) al = 'center'; }
  else { x = l.x ?? W / 2; y = l.y; }
  g.save(); g.font = `${wt} ${sz}px ${fam}`; g.letterSpacing = (ls * sz).toFixed(1) + 'px'; g.textBaseline = 'top'; g.textAlign = al;
  const tw = g.measureText(l.text).width, m = 40;           // 不出画、不压字幕
  let fa = 1;
  if (l.w) {   // 挂在世界点上的小字：右边放不下就翻到点的左边；点本身出了画就跟着淡出（不在画边挤成一排）
    const ax = x - (l.dx ?? 14), dx = l.dx ?? 14;
    if (al === 'left' && x + tw > W - m && ax - dx - tw >= m) { x = ax - dx; al = 'right'; g.textAlign = al; }
    else if (al === 'right' && x - tw < m && ax - dx + tw <= W - m) { x = ax - dx; al = 'left'; g.textAlign = al; }
    const ay = y - (l.dy ?? -16);
    fa = (1 - clamp((Math.max(m - ax, ax - (W - m), 0) - 10) / 80)) * (1 - clamp((Math.max(-ay, ay - H, 0) - 10) / 80));
  }
  const x0 = x;
  if (al === 'left') x = clamp(x, m, W - m - tw); else if (al === 'right') x = clamp(x, m + tw, W - m); else x = clamp(x, m + tw / 2, W - m - tw / 2);
  if (l.w) fa *= 1 - clamp((Math.abs(x - x0) - 60) / 120);
  y = l.sub ? y : clamp(y, 30, SUB_TOP - sz * 1.3);
  if (fa < .004) { g.restore(); return; }
  g.globalAlpha = a * fa; if ((l.blur ?? 0) > .05) g.filter = `blur(${l.blur.toFixed(2)}px)`;
  g.shadowColor = l.glow ?? 'rgba(255,170,60,.55)'; g.shadowBlur = 12; g.fillStyle = l.color || 'rgba(255,222,176,.9)'; g.fillText(l.text, x, y);
  g.shadowColor = 'rgba(0,0,0,.6)'; g.shadowBlur = 2; g.fillText(l.text, x, y);
  g.restore();
}
/** 把当前镜头（和正在淡出的上一镜）的小字画进 g */
export function drawOverlay(g, t) {
  const { i, w } = cur, s = SHOTS[i], pr = SHOTS[i - 1], out = new Map(), list = [];
  const push = (l, k) => { const a = (l.a ?? 1) * k; if (l.key) { const o = out.get(l.key); if (o) { o.a = Math.min(1, o.a + a); return; } const c = { ...l, a }; out.set(l.key, c); list.push(c); } else list.push({ ...l, a }); };
  if (pr && w < 1) for (const l of pr.labels?.(t) || []) push(l, 1 - w);
  for (const l of s.labels?.(t) || []) push(l, w);
  // 原曲片段：放歌时没有口播，在字幕那一行标出处（picks.json 的 songs 写了 title 才标）
  for (const so of TM.songs || []) if (so.title) { const ap = appear(t, so.start + .15, so.end - .2);
    if (ap.a > 0) list.push({ text: `原曲 · ${so.title}${so.artist ? ' · ' + so.artist : ''}`, y: SUB_TOP + 34, sub: true, size: 30, font: 'sans', color: 'rgba(255,226,186,.95)', ...ap }); }
  for (const l of list) drawLabel(g, l);
}
export const shotAt = t => { let i = 0; for (let k = 0; k < SHOTS.length; k++) if (SHOTS[k].start <= t) i = k; return SHOTS[i]; };
