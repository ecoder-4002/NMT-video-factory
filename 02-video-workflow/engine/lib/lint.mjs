import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {scanRecipe} from '../tools/curvecheck.mjs';

const INTERVAL = .5;
const LOOKAROUND = .1;
const FAST_PX_PER_FRAME = 2;
const MIN_TEXT_PX = 28;
const MAX_SHARE = .20;
const EPSILON = 1e-9;

function diversity(shots, duration) {
  const errors = [], warnings = [], recipeRuns = [], intervals = new Map(), holds = [];
  const ordered = shots.filter((shot) => shot.to > 0 && shot.from < duration && shot.to > shot.from)
    .sort((a, b) => a.from - b.from);
  for (const [index, shot] of ordered.entries()) {
    const run = recipeRuns.at(-1);
    if (run?.recipe === shot.recipe) run.ids.push(shot.id);
    else recipeRuns.push({recipe: shot.recipe, ids: [shot.id]});
    if (shot.recipe === 'free') continue;
    const times = intervals.get(shot.recipe) ?? [];
    const from = Math.max(0, shot.from), to = Math.min(duration, shot.to);
    if (times.length && from <= times.at(-1)[1]) times.at(-1)[1] = Math.max(to, times.at(-1)[1]);
    else times.push([from, to]);
    intervals.set(shot.recipe, times);
    if (shot.recipe === 'premiseSwap' && to - from < 4 - EPSILON) {
      errors.push({code: 'premise-duration', id: shot.id, seconds: to - from,
        message: `premiseSwap ${shot.id} 时长 ${(to - from).toFixed(2)} s，至少需要 4 s`});
    }
    if (shot.recipe !== 'deal') continue;
    if (shot.mode === 'hold') holds.push({shot, index});
    if (shot.mode !== 'return') continue;
    const match = holds.findLastIndex(({shot: hold}) => hold.hold === shot.hold &&
      (!hold.title || !shot.title || hold.title === shot.title));
    // A standalone return demo has no hold in its timeline.
    if (match < 0) continue;
    const [hold] = holds.splice(match, 1);
    const ids = [hold.shot.id, shot.id];
    const seconds = shot.from - hold.shot.to;
    const intervening = ordered.slice(hold.index + 1, index)
      .some((other) => other.from < shot.from - EPSILON && other.to > hold.shot.to + EPSILON);
    if (!intervening || seconds <= EPSILON) errors.push({code: 'deal-spacing', ids, seconds,
      message: `deal ${ids.join(' → ')} 的 hold 与 return 之间至少需要一个其他镜头`});
    if (seconds < 5 - EPSILON) warnings.push({code: 'deal-gap', ids, seconds,
      message: `deal ${ids.join(' → ')} 间隔 ${seconds.toFixed(2)} s，建议至少 5 s`});
  }
  for (const run of recipeRuns) {
    const limit = run.recipe === 'premiseSwap' ? 1 : 2;
    if (run.recipe !== 'free' && run.ids.length > limit) errors.push({code: 'consecutive', ...run,
      message: `${run.recipe} 连续 ${run.ids.length} 镜（${run.ids.join(', ')}）`});
  }
  const shares = [...intervals].map(([recipe, ranges]) => {
    const seconds = ranges.reduce((total, [from, to]) => total + to - from, 0);
    const share = seconds / duration;
    if (ordered.length > 1 && share > MAX_SHARE + EPSILON) errors.push({code: 'share', recipe, seconds, share,
      message: `${recipe} 占全片 ${(share * 100).toFixed(2)}%（${seconds.toFixed(2)} s）`});
    return {recipe, seconds, share};
  });
  return {errors, warnings, shares, free: ordered.filter(({recipe}) => recipe === 'free')};
}

// Puppeteer serializes this function. Install it before any page script runs.
export function captureCanvasFonts() {
  const fontLog = window.__recipeLintFonts = {shot: null, fonts: new Map(), ignored: new WeakSet()};
  for (const type of [window.CanvasRenderingContext2D, window.OffscreenCanvasRenderingContext2D]) {
    if (!type) continue;
    const proto = type.prototype;
    const font = Object.getOwnPropertyDescriptor(proto, 'font');
    if (!font?.set || !font.configurable) continue;
    const record = (ctx) => {
      if (fontLog.ignored.has(ctx)) return;
      const id = fontLog.shot ?? ctx.canvas?.closest?.('.shot')?.dataset.id ?? null;
      const fonts = fontLog.fonts.get(id) ?? new Set();
      fonts.add(font.get.call(ctx));
      fontLog.fonts.set(id, fonts);
    };
    Object.defineProperty(proto, 'font', {...font, set(value) { font.set.call(this, value); record(this); }});
    for (const method of ['fillText', 'strokeText']) {
      const draw = proto[method];
      proto[method] = function (...args) { record(this); return draw.apply(this, args); };
    }
  }
}

const recipeFile = ({source}) => source?.startsWith('file:') ? fileURLToPath(source) : null;
const families = (value) => (value.match(/"[^"]*"|'[^']*'|[^,]+/g) ?? [])
  .map((name) => name.trim().replace(/^(['"])(.*)\1$/, '$2').toLowerCase()).filter(Boolean);

function checkFonts(used, roleTable) {
  const errors = [], usage = [];
  const roles = Object.entries(roleTable).map(([role, stack]) => [role, families(stack)]);
  for (const {id, dom, canvas} of used) {
    const faces = new Set(), unknown = new Set();
    for (const stack of new Set([...dom, ...canvas])) {
      const [first, ...fallbacks] = families(stack);
      if (!first) continue;
      // A family on its own may be a primary face from one of the registered stacks.
      const matching = roles.find(([, names]) => names[0] === first) ??
        roles.find(([, names]) => names.slice(1, -1).includes(first));
      if (matching?.[0] !== 'mono') faces.add(matching?.[0] ?? first);
      if (!matching) unknown.add(first);
      for (const name of fallbacks) {
        if (!roles.some(([, names]) => names.includes(name))) unknown.add(name);
      }
    }
    if (unknown.size) errors.push({code: 'font-family', id, fonts: [...unknown],
      message: '[' + (id ?? '页面') + '] 使用 R.F 之外的字体 ' + [...unknown].join(', ')});
    if (id && faces.size > 3) {
      errors.push({code: 'font-count', id, fonts: [...faces],
        message: '[' + id + '] 使用 ' + faces.size + ' 种非等宽字体，最多允许 3 种'});
    }
    usage.push({id, dom, canvas, faces: [...faces]});
  }
  return {errors, usage};
}

export async function runLint(page, output) {
  const {shots, duration, warnings, skipped, missingCamera, sampled, used, roleTable} = await page.evaluate(
    async ({interval, lookaround, fast, minTextPx}) => {
      const {DURATION: duration, RECIPE_LOG: shots, renderAt} = window;
      if (!Number.isFinite(duration) || duration <= 0 || !Array.isArray(shots)) {
        throw new Error('--lint 需要有效的 DURATION 和 RECIPE_LOG');
      }

      const stage = document.getElementById('stage');
      const range = document.createRange();
      const ctx = document.createElement('canvas').getContext('2d');
      const fontLog = window.__recipeLintFonts;
      // Size measurement reuses the DOM font and should not create a canvas finding.
      fontLog?.ignored.add(ctx);
      const domFonts = new Map();
      const fontProbe = document.createElement('span').style;
      const warnings = [], skipped = [];
      const missingCamera = new Set();
      const ignored = '#subs,.sub,[data-subtitles],canvas,script,style,template,defs,svg title,svg desc';
      function collectFonts(root, id) {
        if (!root) return;
        const fonts = domFonts.get(id) ?? new Set();
        const eligible = (element) => !element.closest('canvas,script,style,template,defs,svg title,svg desc') &&
          (id || !element.closest('#stage .shot'));
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const parent = node.parentElement;
          if (!node.textContent.trim() || !eligible(parent)) continue;
          fonts.add(getComputedStyle(parent).fontFamily);
        }
        for (const element of root.querySelectorAll('input,textarea,select')) {
          if (eligible(element) && (element.value || element.placeholder)) fonts.add(getComputedStyle(element).fontFamily);
        }
        domFonts.set(id, fonts);
      }
      const cameraAt = (t) => {
        const cameras = new Map();
        renderAt(t, cameras);
        return cameras;
      };
      const cameraSpeed = (a, b, dt) => {
        const scale = ((a.s ?? 1) + (b.s ?? 1)) / 2;
        const pan = Math.hypot((a.x ?? 0) - (b.x ?? 0), (a.y ?? 0) - (b.y ?? 0)) * scale;
        const zoom = Math.abs((a.s ?? 1) - (b.s ?? 1));
        const roll = Math.abs((a.r ?? 0) - (b.r ?? 0)) * Math.PI / 180;
        return (pan + (zoom + roll * scale) * 600) / (dt * 30);
      };
      const intersect = (a, b, clipX = true, clipY = true) => ({
        left: clipX ? Math.max(a.left, b.left) : a.left, right: clipX ? Math.min(a.right, b.right) : a.right,
        top: clipY ? Math.max(a.top, b.top) : a.top, bottom: clipY ? Math.min(a.bottom, b.bottom) : a.bottom,
      });
      const visible = (r) => r.bottom > r.top && r.right > r.left;
      const displayClip = new Set(['hidden', 'clip', 'scroll', 'auto']);

      function insetClip(shape, rect) {
        const match = /^inset\(([^)]+)\)$/.exec(shape);
        if (!match) return rect;
        const [a, b = a, c = a, d = b] = match[1].split(' round ')[0].split(/\s+/);
        const length = (part, size) => parseFloat(part) * (part.endsWith('%') ? size / 100 : 1);
        if ([a, b, c, d].some((part) => !/^-?[\d.]+(?:%|px)?$/.test(part))) return rect;
        return {top: rect.top + length(a, rect.height), right: rect.right - length(b, rect.width),
          bottom: rect.bottom - length(c, rect.height), left: rect.left + length(d, rect.width)};
      }

      function inspect(root, t) {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        const view = stage.getBoundingClientRect();
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const parent = node.parentElement;
          const text = node.textContent.trim().replace(/\s+/g, ' ');
          if (!text || parent.closest(ignored)) continue;
          const style = getComputedStyle(parent);
          if (style.visibility !== 'visible' || style.fontSize === '0px') continue;
          range.selectNodeContents(node);
          const lines = Array.from(range.getClientRects());
          let rects = lines.map((r) => intersect(r, view)).filter(visible);
          if (!rects.length) continue;

          let opacity = 1;
          let matrix = new DOMMatrix();
          let hideBackface = false;
          for (let e = parent; e && rects.length; e = e.parentElement) {
            const css = getComputedStyle(e);
            opacity *= Number(css.opacity);
            hideBackface ||= css.backfaceVisibility === 'hidden';
            if (css.transform !== 'none') matrix = new DOMMatrix(css.transform).multiply(matrix);
            if (css.scale !== 'none') {
              const [x, y = x, z = 1] = css.scale.split(' ').map(Number);
              matrix = new DOMMatrix().scale(x, y, z).multiply(matrix);
            }
            if (opacity < .05 || css.display === 'none' || css.contentVisibility === 'hidden') {
              rects = [];
              break;
            }
            const clipX = displayClip.has(css.overflowX), clipY = displayClip.has(css.overflowY);
            if (clipX || clipY) rects = rects.map((r) => intersect(r, e.getBoundingClientRect(), clipX, clipY)).filter(visible);
            if (css.clipPath.startsWith('inset(')) {
              const clip = insetClip(css.clipPath, e.getBoundingClientRect());
              rects = rects.map((r) => intersect(r, clip)).filter(visible);
            }
            if (e === stage) break;
          }
          if (!rects.length) continue;
          if (hideBackface && matrix.m33 < 0) continue;

          // Range 找屏幕中的文字行。字高按同字形的墨迹量，旋转不会把文字的横向长度算成字高。
          ctx.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
          const glyph = ctx.measureText(text);
          const inkHeight = glyph.actualBoundingBoxAscent + glyph.actualBoundingBoxDescent;
          const nativeHeight = glyph.fontBoundingBoxAscent + glyph.fontBoundingBoxDescent;
          const height = matrix.is2D && (Math.abs(matrix.b) > 1e-6 || Math.abs(matrix.c) > 1e-6)
            ? inkHeight * Math.hypot(matrix.c, matrix.d)
            : Math.max(...lines.map((r) => r.height)) * inkHeight / nativeHeight;
          if (Number.isFinite(height) && height > 0 && height < minTextPx) {
            warnings.push({t, id: root.dataset.id, text, height: Number(height.toFixed(2))});
          }
        }
      }

      for (const root of stage.querySelectorAll(':scope > .shot')) collectFonts(root, root.dataset.id);
      let sampled = 0;
      const times = new Set();
      for (let i = 0; i * interval < duration; i++) times.add(i * interval);
      for (const {from, to} of shots) {
        const a = Math.max(0, from), b = Math.min(duration, to);
        if (b > a) {
          times.add(a);
          times.add((a + b) / 2);
          times.add(Math.max(a, b - 1 / 30));
        }
      }
      for (const t of [...times].sort((a, b) => a - b)) {
        const start = Math.max(0, t - lookaround);
        const end = Math.min(t + lookaround, duration - Math.min(.000001, (duration - t) / 2));
        const before = cameraAt(start), after = cameraAt(end);
        const current = cameraAt(t);
        stage.getBoundingClientRect();
        await document.fonts.ready;
        collectFonts(document.body, null);
        for (const [root, cam] of current) {
          collectFonts(root, root.dataset.id);
          const a = before.get(root) ?? cam, b = after.get(root) ?? cam;
          const dt = (before.has(root) ? t - start : 0) + (after.has(root) ? end - t : 0);
          const speed = a && b && dt > 0 ? cameraSpeed(a, b, dt) : null;
          if (!cam) missingCamera.add(root.dataset.id);
          if (speed > fast) {
            skipped.push({t, id: root.dataset.id, reason: 'camera', speed: Number(speed.toFixed(2))});
            continue;
          }
          inspect(root, t);
          sampled++;
        }
      }
      const canvasFonts = fontLog?.fonts ?? new Map();
      const used = [...new Set([...domFonts.keys(), ...canvasFonts.keys()])].map((id) => ({
        id, dom: [...(domFonts.get(id) ?? [])],
        canvas: [...(canvasFonts.get(id) ?? [])].map((font) => {
          fontProbe.font = '';
          fontProbe.font = font;
          return fontProbe.fontFamily;
        }).filter(Boolean),
      }));
      const roleTable = window.R?.F ?? {};
      return {shots, duration, warnings, skipped, missingCamera: [...missingCamera], sampled, used, roleTable};
    },
    {interval: INTERVAL, lookaround: LOOKAROUND, fast: FAST_PX_PER_FRAME, minTextPx: MIN_TEXT_PX},
  );

  const {errors, warnings: policyWarnings, shares, free} = diversity(shots, duration);
  const {errors: fontErrors, usage} = checkFonts(used, roleTable);
  errors.push(...fontErrors);
  const curveChecks = [];
  for (const file of new Set(shots.map(recipeFile).filter(Boolean))) {
    const findings = scanRecipe(file);
    curveChecks.push({file, findings: findings.length});
    for (const finding of findings) errors.push({code: 'curve', file, ...finding,
      message: `${file}:${finding.line} ${finding.rules.join('、')} ${finding.snippet}`});
  }
  const method = {
    intervalSeconds: INTERVAL, cameraLookaroundSeconds: LOOKAROUND, cameraThresholdPxPer30fpsFrame: FAST_PX_PER_FRAME,
    minTextPx: MIN_TEXT_PX, maxRecipeShare: MAX_SHARE, scope: '完整页面时间轴',
    camera: '比较同镜前后 0.1 s 的相机点、倍率和滚转。首尾和切点用同镜可用的一侧。速度大于门槛时跳过。自由镜头未返回相机数据时仍检查。',
    text: '取可见文字节点 Range 的屏幕范围，按同字体实际字形墨迹和累计变换量字高，排除字幕。无法逐像素判断遮挡。',
    limitation: '字体扫描构建及采样帧的 DOM 与 Canvas；字号限可见 DOM 字，图片内文字无法读取。',
  };
  const report = {duration, shots, shares, errors, free, warnings, policyWarnings, fonts: usage, curveChecks,
    sampling: {sampled, skipped, missingCamera}, method};
  const filename = output + '.lint.json';
  fs.mkdirSync(path.dirname(filename), {recursive: true});
  fs.writeFileSync(filename, JSON.stringify(report, null, 2) + '\n');

  for (const {message} of errors) console.error(`lint error: ${message}`);
  for (const {message} of policyWarnings) console.warn(`lint warning: ${message}`);
  console.log('lint free:', free.map(({id, from, to}) => `${id} [${from}, ${to})`).join(', ') || '无');
  for (const {t, id, text, height} of warnings) {
    console.warn(`lint warning: ${t.toFixed(2)} s [${id}] ${height.toFixed(2)} px「${text}」`);
  }
  console.log(`lint: ${errors.length} 个错误，${policyWarnings.length} 个规则警告，${warnings.length} 个字号警告，采样 ${sampled} 镜次，跳过 ${skipped.length} 镜次。 ${method.limitation}`);
  console.log('lint →', filename);
  return errors.length;
}
