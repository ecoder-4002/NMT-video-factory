// node render.mjs --page index.html [--from 0] [--to 6] [--fps 30] [--workers 6]
//     [--out 画面.mp4] [--audio 口播.wav] [--stills 1.5,2] [--stilldir stills] [--lint]
import {execFileSync, spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import {captureCanvasFonts, runLint} from './lib/lint.mjs';

const {values: args} = parseArgs({
  options: {
    ...Object.fromEntries(['page', 'from', 'to', 'fps', 'workers', 'out', 'audio', 'stills', 'stilldir']
      .map((key) => [key, {type: 'string'}])),
    lint: {type: 'boolean'},
  },
});
const VW = 1920, VH = 1080;
const fps = Number(args.fps ?? 30), workers = Number(args.workers ?? 6);
if (!args.page) throw new Error('请用 --page 指定 HTML 文件');
if (!Number.isFinite(fps) || fps <= 0) throw new Error('--fps 必须大于 0');
if (!Number.isInteger(workers) || workers < 1) throw new Error('--workers 必须是正整数');

const pagePath = path.resolve(args.page);
fs.accessSync(pagePath, fs.constants.R_OK);
const pageURL = pathToFileURL(pagePath).href + '?render=1';
const out = path.resolve(args.out ?? '画面.mp4');
const audio = args.audio === undefined ? null : path.resolve(args.audio);
const launchers = process.platform === 'darwin'
  ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium']
  : ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']
    .map((name) => spawnSync('which', [name], {encoding: 'utf8'}).stdout?.trim()).filter(Boolean);
const chrome = process.env.PUPPETEER_EXECUTABLE_PATH || launchers.find((file) => fs.existsSync(file));
if (!chrome || !fs.existsSync(chrome)) {
  throw new Error('找不到 Chrome 或 Chromium。请安装浏览器，或把 PUPPETEER_EXECUTABLE_PATH 设为可执行文件路径。');
}
fs.accessSync(chrome, fs.constants.X_OK);
const ffmpeg = process.env.FFMPEG || 'ffmpeg';
if (args.stills === undefined && spawnSync(ffmpeg, ['-version']).error) {
  throw new Error('找不到 ffmpeg。请安装 FFmpeg 并检查 PATH 或 FFMPEG。');
}
const puppeteer = (await import('puppeteer-core').catch((error) => {
  if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
  throw new Error('找不到 puppeteer-core，请在工作流根目录执行 npm ci。');
})).default;

const browsers = [];
const errors = [];
function pageError(message) {
  errors.push(message);
  if (errors.length <= 20) console.error(message);
}

async function openPage() {
  const browser = await puppeteer.launch({
    executablePath: chrome,
    headless: true,
    pipe: true,
    args: ['--allow-file-access-from-files', '--force-color-profile=srgb', '--hide-scrollbars',
      '--disable-renderer-backgrounding',
      '--disable-background-timer-throttling'],
    timeout: 20000,
  }).catch((error) => {
    throw new Error('Chrome 启动失败。请确认浏览器可以在当前系统和权限下运行。', {cause: error});
  });
  browsers.push(browser);
  const page = await browser.newPage();
  if (args.lint && browsers.length === 1) await page.evaluateOnNewDocument(captureCanvasFonts);
  await page.setViewport({width: VW, height: VH, deviceScaleFactor: 1});
  page.on('pageerror', (error) => pageError(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') pageError(`console: ${message.text()}`);
  });
  await page.goto(pageURL, {waitUntil: 'load'});
  await page.evaluate(async () => {
    if (!window.ready || typeof window.renderAt !== 'function') throw new Error('页面缺少 ready 或 renderAt');
    await window.ready;
  });
  return page;
}

async function screenshot(page, t) {
  await page.evaluate(async (time) => {
    window.renderAt(time);
    // 视频刚定位时，等到解码完成再截取当前帧。
    const videos = document.querySelectorAll('#stage .shot[style*="display: block"] video');
    await Promise.all(Array.from(videos, (video) => video.frameReady));
  }, t);
  // 只等待 Chrome 提交合成结果。页面的运动由 renderAt(time) 决定。
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  if (errors.length) throw new Error(`页面报告了 ${errors.length} 个错误`);
  return page.screenshot({type: 'png', clip: {x: 0, y: 0, width: VW, height: VH}});
}

let framesDir;
try {
  const first = await openPage();
  if (args.lint && await runLint(first, out)) process.exitCode = 1;
  if (args.stills !== undefined) {
    const times = args.stills.split(',');
    if (times.some((t) => !t.trim() || !Number.isFinite(Number(t)) || Number(t) < 0)) {
      throw new Error('--stills 需要用逗号分隔的非负秒数');
    }
    const dir = path.resolve(args.stilldir ?? 'stills');
    fs.mkdirSync(dir, {recursive: true});
    for (const time of times.map(Number)) {
      const name = `t${time.toFixed(2).padStart(6, '0')}.png`;
      fs.writeFileSync(path.join(dir, name), await screenshot(first, time));
    }
    console.log('stills →', dir, 'pageerrors:', errors.length);
  } else {
    const from = Number(args.from ?? 0);
    const to = args.to === undefined ? await first.evaluate(() => window.DURATION) : Number(args.to);
    const count = Math.round((to - from) * fps);
    if (!Number.isFinite(from) || from < 0 || !Number.isFinite(to) || count < 1) {
      throw new Error('需要有效的 --from 与 --to（或页面 CFG.end），且至少有一帧');
    }
    if (audio) fs.accessSync(audio, fs.constants.R_OK);
    fs.mkdirSync(path.dirname(out), {recursive: true});
    framesDir = fs.mkdtempSync(path.join(path.dirname(out), '.frames-'));

    const more = await Promise.allSettled(Array.from({length: Math.min(workers, count) - 1}, openPage));
    const failed = more.find((result) => result.status === 'rejected');
    if (failed) throw failed.reason;
    let next = 0, done = 0, stopped = false;
    const results = await Promise.allSettled([first, ...more.map((result) => result.value)].map(async (page) => {
      try {
        while (!stopped && next < count) {
          const index = next++;
          const name = String(index).padStart(5, '0') + '.png';
          fs.writeFileSync(path.join(framesDir, name), await screenshot(page, from + index / fps));
          if (++done % 150 === 0) console.log(`${done}/${count}`);
        }
      } catch (error) {
        stopped = true;
        throw error;
      }
    }));
    const failedRender = results.find((result) => result.status === 'rejected');
    if (failedRender) throw failedRender.reason;
    await Promise.all(browsers.splice(0).map((browser) => browser.close()));

    const command = ['-v', 'error', '-y', '-framerate', String(fps), '-i', path.join(framesDir, '%05d.png')];
    if (audio) {
      command.push('-ss', String(from), '-t', String(to - from), '-i', audio,
        '-map', '0:v:0', '-map', '1:a:0', '-c:a', 'aac', '-b:a', '256k', '-af', 'apad', '-shortest');
    }
    const encoded = path.join(framesDir, 'output' + path.extname(out));
    command.push('-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', encoded);
    execFileSync(ffmpeg, command, {stdio: 'inherit'});
    fs.renameSync(encoded, out);
    console.log('video →', out, 'frames:', count, 'pageerrors:', errors.length);
  }
} finally {
  await Promise.allSettled(browsers.map((browser) => browser.close()));
  if (framesDir) fs.rmSync(framesDir, {recursive: true, force: true});
}
