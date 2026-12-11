// 逐帧导出 MP4（比浏览器里的实时录制稳：不掉帧、画质高）。
// 需要：Node 18+、ffmpeg，以及 puppeteer（npm i puppeteer）或 puppeteer-core + 本机 Chrome。
//   node render.mjs <film 目录> [--out 年度报告.mp4] [--from 0] [--to 秒] [--stems] [--audio-only] [--stills 3,12.5,40 --dir stills]
// 找不到 puppeteer 时：设 PUPPETEER_DIR=<装了 puppeteer 的目录>；用 puppeteer-core 时设 CHROME_PATH=<浏览器可执行文件>。
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execSync } from 'node:child_process';
import { createRequire } from 'node:module';

const argv = process.argv.slice(2);
const arg = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const film = path.resolve(argv.find(a => !a.startsWith('--') && !argv[argv.indexOf(a) - 1]?.startsWith('--')) || '.');
if (!fs.existsSync(path.join(film, 'index.html'))) { console.error('✗ 找不到', path.join(film, 'index.html'), '（先跑 python3 ulr.py build）'); process.exit(2); }

function loadPuppeteer() {
  const tries = [createRequire(import.meta.url), createRequire(path.join(film, 'x.js'))];
  if (process.env.PUPPETEER_DIR) tries.unshift(createRequire(path.join(process.env.PUPPETEER_DIR, 'package.json')));
  for (const req of tries) for (const name of ['puppeteer', 'puppeteer-core']) { try { return { pp: req(name), core: name === 'puppeteer-core' }; } catch (e) { /* 下一个 */ } }
  console.error('✗ 没找到 puppeteer。在这个文件夹里 npm i puppeteer，或者用浏览器里的「导出视频」按钮。'); process.exit(2);
}
function chromePath() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const c = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', 'C:/Program Files/Google/Chrome/Application/chrome.exe'];
  for (const p of c) if (fs.existsSync(p)) return p;
  try { return execSync('find "$HOME/.cache/puppeteer" -type f \\( -name chrome-headless-shell -o -name chrome \\) -print -quit').toString().trim() || undefined; } catch (e) { return undefined; }
}
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg', '.aac': 'audio/aac', '.flac': 'audio/flac', '.json': 'application/json' };
const server = http.createServer((q, r) => { const p = path.join(film, decodeURIComponent(q.url.split('?')[0]));
  if (!p.startsWith(film) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-type': MIME[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(r); });
await new Promise(res => server.listen(0, '127.0.0.1', res));
const port = server.address().port;

const { pp, core } = loadPuppeteer();
const browser = await pp.launch({ headless: true, executablePath: core ? chromePath() : undefined, protocolTimeout: 1200000,
  // 3D 星图要 WebGL：能用显卡就用（macOS 走 Metal），没有显卡时退到软件渲染（慢，但能出片）
  args: ['--autoplay-policy=no-user-gesture-required', '--font-render-hinting=none', '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])] });
const page = await browser.newPage();
page.on('pageerror', e => console.error('页面报错', e.message));
page.on('console', m => { if (m.type() === 'error' || m.type() === 'warn' || m.type() === 'warning') console.error('页面提示：', m.text()); });
const T = await (async () => { await page.setViewport({ width: 1080, height: 1920, deviceScaleFactor: 1 });
  await page.goto(`http://127.0.0.1:${port}/index.html?render=1`, { waitUntil: 'load' });
  await page.waitForFunction('window.ready === true', { timeout: 120000 });
  return page.evaluate(() => ({ total: window.TOTAL, W: window.W, H: window.H, fps: window.FPS, engine: window.engine })); })();
console.log('画面引擎：', T.engine === '3d' ? '3D 星图' : '2D（这个浏览器没有 WebGL）');
await page.setViewport({ width: T.W, height: T.H, deviceScaleFactor: 1 });
const cdp = await page.createCDPSession();
const grab = async () => Buffer.from((await cdp.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: T.W, height: T.H, scale: 1 }, captureBeyondViewport: false })).data, 'base64');

if (arg('stills')) {
  const dir = path.resolve(arg('dir', path.join(film, 'stills'))); fs.mkdirSync(dir, { recursive: true });
  for (const s of arg('stills').split(',').map(Number)) { await page.evaluate(t => window.renderFrame(t), s); fs.writeFileSync(path.join(dir, `t${s.toFixed(2).padStart(7, '0')}.png`), await grab()); }
  console.log('✓ 静帧在', dir); await browser.close(); server.close(); process.exit(0);
}

const from = +arg('from', 0), to = Math.min(+arg('to', T.total), T.total);
const out = path.resolve(arg('out', path.join(film, '..', '年度听歌报告-未删减版.mp4')));
// 声音：页面里用 OfflineAudioContext 混好，分段取回
async function writeAudio(opts, file) {
  const info = await page.evaluate(o => window.renderAudio(o), opts);
  const chunks = []; for (let i = 0; ; i++) { const b64 = await page.evaluate(i => window.audioChunk(i), i); if (!b64) break; chunks.push(Buffer.from(b64, 'base64')); }
  const pcm = Buffer.concat(chunks), h = Buffer.alloc(44); h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(2, 22); h.writeUInt32LE(info.sr, 24); h.writeUInt32LE(info.sr * 4, 28); h.writeUInt16LE(4, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(pcm.length, 40); fs.writeFileSync(file, Buffer.concat([h, pcm]));
}
const base = out.replace(/\.mp4$/, ''), wavPath = base + '.wav';
if (argv.includes('--stems')) { await writeAudio({ music: false }, base + '.人声.wav'); await writeAudio({ voice: false }, base + '.配乐.wav'); console.log('✓ 分轨：', base + '.人声.wav', base + '.配乐.wav'); }
if (argv.includes('--audio-only')) { await writeAudio({}, wavPath); console.log('✓ 混音：', wavPath); await browser.close(); server.close(); process.exit(0); }
console.log('… 混音');
await writeAudio({}, wavPath);
console.log('… 逐帧渲染', ((to - from) * T.fps) | 0, '帧');
const ff = spawn('ffmpeg', ['-y', '-v', 'error', '-f', 'image2pipe', '-framerate', String(T.fps), '-i', '-', '-ss', String(from), '-t', String(to - from), '-i', wavPath,
  '-vf', 'scale=out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+full_chroma_int+bitexact,format=yuv420p',
  '-c:v', 'libx264', '-preset', 'medium', '-crf', '16', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
  '-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart', '-shortest', out], { stdio: ['pipe', 'inherit', 'inherit'] });
const n = Math.round((to - from) * T.fps); const t0 = Date.now();
for (let f = 0; f < n; f++) { await page.evaluate(t => window.renderFrame(t), from + f / T.fps); const buf = await grab();
  if (!ff.stdin.write(buf)) await new Promise(r => ff.stdin.once('drain', r));
  if (f % 150 === 0) process.stdout.write(`\r  ${f}/${n}  ${((Date.now() - t0) / 1000).toFixed(0)}s`); }
ff.stdin.end(); await new Promise(r => ff.on('close', r));
await browser.close(); server.close();
console.log(`\n✓ 导出完成：${out}`);
