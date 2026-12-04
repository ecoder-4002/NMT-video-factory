#!/usr/bin/env node
'use strict';
// 把一条审片意见交给 Codex：Codex 只改代码 → 本脚本重渲那一镜 → 意见变「待看」。
// 用法：node codex-note.cjs <期目录/review/config.json> N001
// 审片台选「交给 Codex」时由 server.cjs 以独立后台进程启动（审片台重启不影响它）。
// 模型改代码，随后由当前本地进程重渲。
const fs = require('node:fs'), fsp = require('node:fs/promises'), path = require('node:path');
const {spawn, spawnSync} = require('node:child_process');
const S = require('./lib/state.cjs'), C = require('./lib/common.cjs');
const TIMEOUT = 30 * 60 * 1000, MAX_RUNNING = 2;
const now = () => new Date().toISOString();
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function progress(c, id, stage, extra = {}) {
  await S.update(c.root, st => {
    const n = st.notes.find(x => x.id === id), t = now();
    Object.assign(n, {stage, stageAt: t, ...extra});
    n.claimedAt ??= t;
    (n.log ??= []).push({at: t, stage, owner: n.owner});
  });
}
async function reply(c, id, text) {
  await S.update(c.root, st => { st.notes.find(x => x.id === id).replies.push({from: 'codex', text, createdAt: now()}); });
}

// 镜头代码在哪：在期目录、page/ 与 style/ 下找出现这个镜号的 .js/.cjs（不含备份）。
function codeFiles(c, shot) {
  const dirs = ['.', 'page', 'style', 'style/shots'].map(d => path.join(c.episode, d)).filter(d => fs.existsSync(d));
  const re = new RegExp(`['"\`]${shot}['"\`]|//\\s*${shot}\\b`);  // 镜号字符串，或注释里的「// E01」
  const out = [];
  for (const d of dirs) for (const f of fs.readdirSync(d)) {
    if (!/\.(c?js|mjs)$/.test(f) || f === 'render.cjs') continue;
    const file = path.join(d, f);
    if (fs.statSync(file).isFile() && re.test(fs.readFileSync(file, 'utf8'))) out.push(file);
  }
  return out;
}

// 同时最多 2 个 Codex；改同一个代码文件的任务排队。
async function waitTurn(c, id, files) {
  const dir = path.join(c.root, 'codex', 'running');
  await fsp.mkdir(dir, {recursive: true});
  for (let first = true; ; first = false) {
    const release = await S.lock(path.join(c.root, 'codex.lock'));
    try {
      const jobs = [];
      for (const f of await fsp.readdir(dir)) {
        const j = JSON.parse(await fsp.readFile(path.join(dir, f), 'utf8'));
        try { process.kill(j.pid, 0); jobs.push(j); } catch { await fsp.rm(path.join(dir, f), {force: true}); }
      }
      if (jobs.length < MAX_RUNNING && !jobs.some(j => j.files.some(f => files.includes(f)))) {
        await fsp.writeFile(path.join(dir, id + '.json'), JSON.stringify({id, pid: process.pid, files}));
        return () => fsp.rm(path.join(dir, id + '.json'), {force: true});
      }
      if (first) await progress(c, id, 'Codex 排队中（前面还有任务）');
    } finally { await release(); }
    await sleep(5000);
  }
}

function task(c, n, shot, files, dir) {
  const cfg = c.codex || {};
  const rules = cfg.rules || [];
  const history = (n.replies || []).map(r => `- ${r.from === 'user' ? '用户补充' : r.from === 'codex' ? 'Codex 上次说' : 'Claude 上次说'}：${r.text}`).join('\n');
  return `你在改一期短视频的某一个镜头。用户在审片台上对这一镜提了意见，你只按意见改这一镜的代码。

## 意见
- 编号 ${n.id}，镜头 ${n.shot}（${(shot.k0 / 30).toFixed(2)}–${(shot.k1 / 30).toFixed(2)} 秒），用户停在 ${n.time.toFixed(2)} 秒${n.scope === 'global' ? '，并勾了「全片同类都改」：别的镜头有同样问题也一起改' : ''}。
- 意见原话：${n.text || '（只画了圈注，没写字，看圈注图判断）'}
${history ? '- 来回记录：\n' + history + '\n' : ''}- 这一刻的口播：${n.sentence || '（无）'}
- 这一镜的口播：${shot.vo || '（无）'}
- 附图：第一张是用户画了圈注的画面（${path.join(dir, 'marked.png')}），第二张是同一帧的原图（${path.join(dir, 'frame.png')}）。圈注里的红圈、箭头是用户画的，不是画面内容。

## 代码
- 期目录：${c.episode}
- 这一镜的代码在：${files.length ? files.join('、') : '（没自动找到，请在项目中搜镜号 ' + n.shot + '）'}
- 画面 1920×1080，时间单位是秒，画面只由 t 决定。
${rules.length ? '- 本期硬规矩（必须先读，改完的代码也要守）：' + rules.join('、') + '\n' : ''}${cfg.notes ? '- 本期补充：' + cfg.notes + '\n' : ''}
## 要求
1. 改之前把要动的文件复制一份成 <原文件名>.bak-${n.id}。
2. 只改和这一镜（${n.shot}）有关的代码；${n.scope === 'global' ? '同类问题可以改别的镜头，但要在回复里列出改了哪些镜头；' : ''}不要动其他镜头、不要改镜头的起止时间、不要动 review/ 目录。
3. 先看附图。改完后本地审片台会自动重渲这一镜。请按坐标、字号、相机倍率自己算清楚落定画面，不确定的地方宁可保守。
${cfg.check ? '4. 改完运行检查：' + cfg.check.replaceAll('{files}', files.join(' ')) + '，必须通过。\n' : ''}
最后只回复一两句中文：改了什么（具体到数值），有没有没做到的地方。`;
}

async function main() {
  const [configFile, id] = process.argv.slice(2);
  if (!configFile || !/^N\d+$/.test(id || '')) throw Error('用法：node codex-note.cjs <config.json> N001');
  const c = C.config(configFile);
  const st = await S.read(c.root), n = st.notes.find(x => x.id === id);
  if (!n) throw Error('没有意见 ' + id);
  const shot = st.shots.find(s => s.id === n.shot), dir = path.join(c.root, 'notes', id);
  const files = codeFiles(c, n.shot);
  await S.update(c.root, s => {
    const x = s.notes.find(y => y.id === id), t = now();
    Object.assign(x, {status: '改中', owner: 'Codex', to: 'codex', stage: 'Codex 已接', stageAt: t, eta: null});
    x.claimedAt ??= t; (x.log ??= []).push({at: t, stage: 'Codex 已接', owner: 'Codex'});
    s.shots.find(y => y.id === x.shot).status = '改中';
  });
  const done = await waitTurn(c, id, files);
  const round = (n.log || []).filter(x => x.stage === 'Codex 改代码中').length + 1;
  const log = path.join(dir, `codex-${round}.log`), last = path.join(dir, `codex-${round}-回复.txt`);
  try {
    await progress(c, id, 'Codex 改代码中', {eta: new Date(Date.now() + 15 * 60000).toISOString()});
    const cwd = fs.realpathSync(c.episode);
    const fd = fs.openSync(log, 'a');
    const result = await new Promise((resolve, reject) => {
      const command = c.codex?.command || process.env.CODEX_EXECUTABLE_PATH || 'codex';
      const child = spawn(command, ['exec', '--skip-git-repo-check', '-s', 'workspace-write', '-C', cwd, '--json',
        '-o', last, '-i', path.join(dir, 'marked.png'), '-i', path.join(dir, 'frame.png'), '--', task(c, n, shot, files, dir)],
      {cwd, stdio: ['ignore', fd, fd], detached: true});
      let timedOut = false;
      const timer = setTimeout(() => { timedOut = true; try { process.kill(-child.pid, 'SIGKILL'); } catch {} }, TIMEOUT);
      child.on('error', e => { clearTimeout(timer); reject(e.code === 'ENOENT' ? Error(`找不到 ${command}。请安装 Codex CLI 或设置 codex.command。`) : e); });
      child.on('close', code => { clearTimeout(timer); resolve({code, timedOut}); });
    }).finally(() => fs.closeSync(fd));
    const said = fs.existsSync(last) ? fs.readFileSync(last, 'utf8').trim() : '';
    if (result.timedOut || result.code !== 0) throw Error(result.timedOut ? 'Codex 超过 30 分钟' : `Codex 退出码 ${result.code}`);
    if (said) await reply(c, id, said);
    await progress(c, id, '重渲中', {eta: null});
    const r = spawnSync(process.execPath, [path.join(__dirname, 'rv.cjs'), 'rerender', n.shot, '--notes', id, '--config', c.configFile],
      {cwd: c.episode, encoding: 'utf8'});
    fs.appendFileSync(log, '\n=== rerender ===\n' + r.stdout + r.stderr);
    if (r.status !== 0) throw Error('重渲失败（代码可能写错了）');
    console.log(`${id} 完成，待看`);
  } catch (e) {
    // 没做成：退回手动队列
    await progress(c, id, `Codex 没做成 · 待手动处理（${e.message}，日志 notes/${id}/${path.basename(log)}）`, {owner: null, to: 'manual', eta: null});
    await S.update(c.root, s => { const x = s.notes.find(y => y.id === id); x.status = '待改'; s.shots.find(y => y.id === x.shot).status = '待改'; });
    await fsp.appendFile(path.join(c.root, 'queue.jsonl'), JSON.stringify({type: 'codex-failed', id, shot: n.shot, time: n.time, text: n.text, scope: n.scope, dir, log}) + '\n');
    console.error(e.message); process.exitCode = 1;
  } finally { await done(); }
}
if (require.main === module) main().catch(e => { console.error(e.message); process.exitCode = 1; });
module.exports = {codeFiles, task};
