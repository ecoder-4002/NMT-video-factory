'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function atomic(file, value) {
  await fs.mkdir(path.dirname(file), {recursive:true});
  const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  try { await fs.writeFile(tmp, JSON.stringify(value, null, 2) + '\n'); await fs.rename(tmp, file); }
  finally { await fs.rm(tmp, {force:true}); }
}
// All CLI / HTTP writers use this same lock. Heartbeat prevents a live writer
// from being mistaken for a stale lock. Long renders hold a separate lock.
async function lock(dir, {stale=10000} = {}) {
  await fs.mkdir(path.dirname(dir), {recursive:true});
  const token = randomUUID();
  for (;;) {
    try { await fs.mkdir(dir); break; }
    catch (e) {
      if (e.code !== 'EEXIST') throw e;
      try { if (Date.now() - (await fs.stat(dir)).mtimeMs > stale) await fs.rm(dir, {recursive:true, force:true}); }
      catch (err) { if (err.code !== 'ENOENT') throw err; }
      await sleep(50);
    }
  }
  await fs.writeFile(path.join(dir, 'owner'), token);
  const timer = setInterval(() => fs.utimes(dir, new Date(), new Date()).catch(()=>{}), Math.min(2000, stale/3));
  timer.unref();
  return async () => {
    clearInterval(timer);
    try { if (await fs.readFile(path.join(dir, 'owner'), 'utf8') === token) await fs.rm(dir, {recursive:true, force:true}); }
    catch (e) { if (e.code !== 'ENOENT') throw e; }
  };
}
async function read(root) { return JSON.parse(await fs.readFile(path.join(root, 'state.json'), 'utf8')); }
async function update(root, change) {
  const release = await lock(path.join(root, 'state.lock'));
  try {
    let state;
    try { state = await read(root); } catch(e) { if (e.code !== 'ENOENT') throw e; state={shots:[],notes:[]}; }
    const result = await change(state);
    // note.json is a human-readable mirror, never a separate source of status.
    for (const n of state.notes) await atomic(path.join(root, 'notes', n.id, 'note.json'), n);
    await atomic(path.join(root, 'state.json'), state);
    return result;
  } finally { await release(); }
}
module.exports = {atomic, lock, read, update};
