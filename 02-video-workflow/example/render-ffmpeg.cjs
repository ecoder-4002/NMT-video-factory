#!/usr/bin/env node
'use strict';
// 提供与审片台相同的区间渲染接口，样片可以只用 FFmpeg 跑。
const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {parseArgs} = require('node:util');
const timeline = require('./timeline.js');

function render() {
  const {values} = parseArgs({
    options: Object.fromEntries(['from', 'to', 'fps', 'workers', 'out']
      .map(key => [key, {type: 'string'}])),
  });
  const from = Number(values.from ?? 0);
  const to = Number(values.to ?? timeline.end);
  const fps = Number(values.fps ?? 30);
  if (!values.out || !Number.isFinite(fps) || fps <= 0 || from < 0 || to > timeline.end
      || !Number.isFinite(from) || !Number.isFinite(to) || Math.round((to - from) * fps) < 1) {
    throw Error('请指定有效的 --from / --to / --fps 和 --out 文件.mp4');
  }
  const out = path.resolve(values.out);
  fs.mkdirSync(path.dirname(out), {recursive: true});
  const fonts = process.platform === 'darwin'
    ? ['/System/Library/Fonts/Supplemental/Arial.ttf', '/System/Library/Fonts/Helvetica.ttc']
    : ['/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
      '/usr/share/fonts/truetype/liberation2/LiberationSans-Regular.ttf',
      '/usr/share/fonts/dejavu-sans-fonts/DejaVuSans.ttf'];
  const font = process.env.WORKFLOW_FONT_FILE || fonts.find(file => fs.existsSync(file));
  if (process.env.WORKFLOW_FONT_FILE && !fs.existsSync(font)) {
    throw Error('WORKFLOW_FONT_FILE 指向的字体文件不存在');
  }
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'video-workflow-'));
  const ffmpeg = process.env.FFMPEG || 'ffmpeg';
  const run = (args) => execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', ...args],
    {cwd: temp, stdio: 'inherit'});
  try {
    if (font) fs.symlinkSync(path.resolve(font), path.join(temp, 'label-font'));
    const fontOption = font ? ':fontfile=label-font' : '';
    const segments = [];
    const codec = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-threads', '2'];
    for (const shot of timeline.shots) {
      const a = Math.max(0, Math.round((shot.t - from) * fps));
      const b = Math.min(Math.round((to - from) * fps), Math.round((shot.t1 - from) * fps));
      if (b <= a) continue;
      const index = segments.length;
      const textfile = 'label-' + index + '.txt';
      const clip = 'segment-' + index + '.mp4';
      fs.writeFileSync(path.join(temp, textfile), shot.label);
      const [x, y, w, h] = shot.box;
      const text = 'drawtext=textfile=' + textfile + ':expansion=none:fontsize=76:fontcolor=' +
        shot.background + ':x=(w-tw)/2:y=(h-th)/2' + fontOption;
      const offset = Math.max(0, from - shot.t);
      const drop = "70*(1-min(1,(t+" + offset + ")/0.75))";
      run(['-f', 'lavfi', '-i', 'color=' + shot.background + ':s=1920x1080:r=' + fps,
        '-f', 'lavfi', '-i', 'color=' + shot.accent + ':s=' + w + 'x' + h + ':r=' + fps,
        '-filter_complex_threads', '1', '-filter_complex',
        "[1:v]" + text + "[block];[0:v][block]overlay=x=" + x + ":y='" + y + "+" + drop + "'",
        '-frames:v', String(b - a), '-an', ...codec, clip]);
      segments.push("file '" + clip + "'");
    }
    fs.writeFileSync(path.join(temp, 'segments.txt'), segments.join('\n') + '\n');
    run(['-f', 'concat', '-safe', '1', '-i', 'segments.txt', '-c', 'copy', '-movflags', '+faststart', out]);
    console.log('示例渲染完成', out);
  } finally {
    fs.rmSync(temp, {recursive: true, force: true});
  }
}

try {
  render();
} catch (error) {
  console.error(error.code === 'ENOENT'
    ? '找不到 ffmpeg。请安装 FFmpeg 并检查 PATH。'
    : '示例渲染失败。请检查 FFmpeg 是否提供 libx264 和 drawtext，或用网页渲染。\n' + error.message);
  process.exitCode = 1;
}
