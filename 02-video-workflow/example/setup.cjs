#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {parseArgs} = require('node:util');
const {end, shots} = require('./timeline.js');

function setup() {
  const {values} = parseArgs({options: {ffmpeg: {type: 'boolean'}}});
  const root = __dirname;
  const rendered = path.join(root, 'rendered');
  const review = path.join(root, 'review');
  if (fs.existsSync(path.join(review, 'state.json'))) {
    throw Error('这个示例已经初始化。可直接用 rv rerender，也可以复制一份工作流重新跑 setup。');
  }
  fs.mkdirSync(rendered, {recursive: true});
  fs.mkdirSync(review, {recursive: true});
  const audio = path.join(rendered, 'tone.wav');
  const film = path.join(rendered, 'preview.mp4');
  const still = path.join(rendered, 'picture.mp4');
  const ffmpeg = process.env.FFMPEG || 'ffmpeg';
  const run = (args) => execFileSync(ffmpeg, ['-v', 'error', '-nostdin', '-y', ...args], {stdio: 'inherit'});
  const gates = shots.map(({t}) => {
    const dt = '(t-' + (t + 0.12) + ')';
    return 'if(between(' + dt + ',0,0.18),sin(PI*' + dt + '/0.18),0)';
  });
  run(['-f', 'lavfi', '-i', "aevalsrc='0.15*sin(2*PI*660*t)*(" + gates.join('+') + ")':s=48000",
    '-t', String(end), '-c:a', 'pcm_s16le', audio]);
  const render = values.ffmpeg
    ? {script: '../render-ffmpeg.cjs'}
    : {script: '../../engine/render.mjs', page: '../index.html'};
  const args = [path.resolve(review, render.script)];
  if (render.page) args.push('--page', path.resolve(review, render.page));
  args.push('--from', '0', '--to', String(end), '--fps', '30', '--workers', '2', '--out', still);
  execFileSync(process.execPath, args, {cwd: root, stdio: 'inherit'});
  run(['-i', still, '-i', audio, '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy',
    '-c:a', 'aac', '-movflags', '+faststart', film]);
  fs.unlinkSync(still);
  const cfg = {episode: '..', film: '../rendered/preview.mp4', audio: '../rendered/tone.wav',
    timeline: '../timeline.js', render, workers: 2, port: 4736};
  const configFile = path.join(review, 'config.json');
  fs.writeFileSync(configFile, JSON.stringify(cfg, null, 2) + '\n');
  console.log('审片配置生成完成', configFile);
}

try {
  setup();
} catch (error) {
  console.error(error.code === 'ENOENT' ? '找不到 ffmpeg。请安装 FFmpeg 并检查 PATH。' : error.message);
  process.exitCode = 1;
}
