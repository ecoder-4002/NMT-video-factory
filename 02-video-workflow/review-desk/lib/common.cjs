'use strict';
const fs = require('node:fs/promises'), path = require('node:path');
const {readFileSync} = require('node:fs');
const {spawn} = require('node:child_process');
function config(file) {
  file = path.resolve(file || './review/config.json');
  const root = path.dirname(file);
  const c = JSON.parse(readFileSync(file, 'utf8'));
  const resolve = (value, key) => {
    if (typeof value !== 'string' || !value.trim()) throw Error(`config 缺少 ${key} 路径`);
    return path.resolve(root, value);
  };
  for (const key of ['episode', 'film', 'audio']) c[key] = resolve(c[key], key);
  if (c.timeline) c.timeline = resolve(c.timeline, 'timeline');
  if (c.render) {
    c.render.script = resolve(c.render.script, 'render.script');
    if (c.render.page) c.render.page = resolve(c.render.page, 'render.page');
  }
  if (c.codex) {
    if (c.codex.command && /[\/]/.test(c.codex.command)) {
      c.codex.command = resolve(c.codex.command, 'codex.command');
    }
    if (c.codex.rules) c.codex.rules = c.codex.rules.map((value) => resolve(value, 'codex.rules'));
  }
  if ((c.previewFps ?? 30) !== 30) throw Error('当前审片网格固定 30fps');
  c.previewFps=30; c.workers=c.workers ?? 6; c.port=c.port ?? 4736;
  if (!Number.isInteger(c.workers)||c.workers<1||c.workers>6) throw Error('workers 必须为 1..6');
  if (!Number.isInteger(c.port)||c.port<1||c.port>65535) throw Error('port 无效');
  // 可选 cuts：口误剪辑表（引擎仍在旧时间轴，成片已去掉这些帧）。审片台的镜头、字幕、片段一律用剪后的新时间轴。
  if (c.cuts) { const p=resolve(c.cuts,'cuts'), t=JSON.parse(readFileSync(p,'utf8')), f=t.fps||60;
    c.cutTable={file:p,end:t.frames_new/f,cuts:t.cuts.map(x=>({a:x.frame_in/f,b:x.frame_out/f})).sort((x,y)=>x.a-y.a)}; }
  return {...c, root, configFile:file};
}
// 旧时间 → 新时间（落在剪掉的段里时归到切点）
function toNew(c,t){let r=t;for(const x of c.cutTable?.cuts||[]){if(t>=x.b)r-=x.b-x.a;else if(t>x.a)r-=t-x.a;}return r;}
// 新时间 → 旧时间；正好在切点上时 after=true 取切出点（区间起点用），false 取切入点（区间终点用）
function toOld(c,tn,after=true){let t=tn;for(const x of c.cutTable?.cuts||[]){const an=toNew(c,x.a);if(tn>an+1e-6||(after&&Math.abs(tn-an)<=1e-6))t+=x.b-x.a;}return t;}
// 旧时间轴渲出的片段（0 秒 = oldFrom）去掉落在剪辑段里的帧，并把后面的帧前移，得到新时间轴片段（0 秒 = toNew(oldFrom)）
async function dropCuts(c,src,oldFrom,oldTo,dst){
  const cuts=(c.cutTable?.cuts||[]).filter(x=>x.b>oldFrom+1e-6&&x.a<oldTo-1e-6); if(!cuts.length)return false;
  const t=`(t+${oldFrom})`, T=`(T+${oldFrom})`, sel=cuts.map(x=>`between(${t},${x.a-1e-6},${x.b-1e-6})`).join('+'), shift=cuts.map(x=>`-gte(${T},${x.b-1e-6})*${x.b-x.a}`).join(''); // select 用 t，setpts 用 T
  await run('ffmpeg',['-hide_banner','-loglevel','error','-nostdin','-y','-i',src,'-map','0:v:0','-vf',`select='not(${sel})',setpts='(T${shift})/TB'`,'-fps_mode','passthrough','-an','-c:v','libx264','-crf','10','-preset','ultrafast','-pix_fmt','yuv420p',dst]);
  return true;
}
function run(cmd, args, options={}) {
  return new Promise((resolve,reject)=>{
    const child=spawn(cmd,args,{cwd:options.cwd,env:process.env,stdio:['ignore','pipe','pipe']});
    let tail='', stdout='';
    for(const stream of [child.stdout,child.stderr]) stream.on('data', b=>{
      const s=String(b); tail=(tail+s).slice(-100000); if(stream===child.stdout) stdout+=s;
      if(options.log) options.log.write(s); if(options.live) process.stdout.write(s);
    });
    child.on('error',error=>{
      if(error.code==='ENOENT' && ['ffmpeg','ffprobe'].includes(cmd)) {
        reject(Error(`找不到 ${cmd}。请安装 FFmpeg 并检查 PATH。`));
      } else reject(error);
    }); child.on('close',code=>code===0?resolve(stdout):reject(Object.assign(Error(`${cmd} 退出 ${code}\n${tail.trim().split('\n').slice(-40).join('\n')}`),{tail})));
  });
}
async function engine(c) {
  let d;
  if (c.timeline) {
    d = c.timeline.endsWith('.json') ? JSON.parse(readFileSync(c.timeline, 'utf8')) : require(c.timeline);
    d = structuredClone(d);
    d.subs ??= [];
    for (const shot of d.shots ?? []) {
      shot.vo ??= d.subs.filter(cue => cue.t >= shot.t && cue.t < shot.t1)
        .map(cue => cue.text).join(' / ');
    }
  } else {
    const js=`const E=require(${JSON.stringify(path.join(c.episode,'style/render.cjs'))});console.log(JSON.stringify({end:E.END,subs:E.SUBS.map(x=>({t:x.t,text:x.text})),shots:E.FILM.shots.map(s=>({id:s.id,t:s.t,t1:s.t1,vo:E.SUBS.filter(x=>x.t>=s.t-.05&&x.t<s.t1-.05).map(x=>x.text).join(' / ')}))}));`;
    d=JSON.parse(await run(process.execPath,['-e',js],{cwd:c.episode}));
  }
  if (!Number.isFinite(d.end) || d.end <= 0 || !Array.isArray(d.shots) || !d.shots.length) {
    throw Error('时间表需要正数 end 和非空 shots');
  }
  if (!Array.isArray(d.subs) || d.subs.some((cue, i) => !Number.isFinite(cue.t)
    || cue.t < 0 || cue.t >= d.end || typeof cue.text !== 'string' || (i && cue.t < d.subs[i - 1].t))) {
    throw Error('字幕需按时间排序，每条有 t 和 text，并在成片时间范围内');
  }
  const ids = new Set();
  for (const s of d.shots) {
    if (typeof s.id !== 'string' || !/^[\p{L}\p{N}_-]+$/u.test(s.id) || ids.has(s.id)) {
      throw Error('镜号无效或重复：' + s.id);
    }
    if (!Number.isFinite(s.t) || !Number.isFinite(s.t1) || s.t < 0 || s.t1 <= s.t) {
      throw Error('镜头起止时间无效：' + s.id);
    }
    ids.add(s.id);
  }
  const first = d.shots[0], last = d.shots.at(-1);
  if (first.t !== 0 || Math.abs(last.t1 - d.end) > 1e-6
      || d.shots.some((s, i) => i && Math.abs(s.t - d.shots[i - 1].t1) > 1e-6)) {
    throw Error('镜头时间须从 0 首尾相接，覆盖到 end');
  }
  if(c.cutTable){for(const s of d.shots){s.tOld=s.t;s.t1Old=s.t1;s.t=toNew(c,s.t);s.t1=toNew(c,s.t1);}for(const x of d.subs)x.t=toNew(c,x.t);d.endOld=d.end;d.end=c.cutTable.end;}
  d.shots.forEach((s,i)=>{s.k0=Math.ceil(s.t*30-1e-6);s.k1=i===d.shots.length-1?Math.round(d.end*30):Math.ceil(s.t1*30-1e-6);});
  for(let i=0;i<d.shots.length;i++){const s=d.shots[i];if(s.k1<=s.k0 || s.k0!==(i?d.shots[i-1].k1:0))throw Error('镜头网格有间隙或重叠 '+s.id);}
  return d;
}
function renderer(c, from, to, fps, workers, out) {
  const {script, page} = c.render ?? {script: path.join(c.episode, 'style/render.cjs')};
  const options = ['--from', String(from), '--to', String(to), '--fps', String(fps),
    '--workers', String(workers), '--out', out];
  if (!c.render) return [script, 'video', ...options, '--crf', '18'];
  return [script, ...(page ? ['--page', page] : []), ...options];
}
async function probe(file) {
  return JSON.parse(await run('ffprobe',['-v','error','-select_streams','v:0','-count_frames','-show_entries','stream=nb_read_frames,width,height,r_frame_rate,codec_name,pix_fmt','-of','json',file])).streams[0];
}
async function valid(file, frames) {
  try {const p=await probe(file);return Number(p.nb_read_frames)===frames&&p.width===1920&&p.height===1080&&p.r_frame_rate==='30/1'&&p.codec_name==='h264'&&p.pix_fmt==='yuv420p';} catch {return false;}
}
async function cut(c, source, k0, k1, file, offset=0) {
  // Shift source timestamps onto the global timeline, fps BEFORE trim, then
  // trim integer PTS in fps's 1/30 time base. Fractional source offsets work too.
  const local=k0/30-offset;
  if(local<0)throw Error('输入文件没有覆盖镜头开头');
  const seek=Math.max(0,Math.floor(local)-1), n=k1-k0;
  await fs.mkdir(path.dirname(file),{recursive:true}); const tmp=file+`.${process.pid}.partial.mp4`;
  try {
    await run('ffmpeg',['-hide_banner','-loglevel','error','-nostdin','-y','-ss',String(seek),'-i',source,'-map','0:v:0','-vf',`setpts=PTS+(${offset+seek})/TB,fps=30,trim=start_pts=${k0}:end_pts=${k1},setpts=PTS-STARTPTS`,'-frames:v',String(n),'-an','-c:v','libx264','-crf','18','-preset','veryfast','-g','15','-pix_fmt','yuv420p','-threads','2','-filter_threads','1','-movflags','+faststart',tmp]);
    if(!await valid(tmp,n))throw Error('帧数或规格不正确 '+file); await fs.rename(tmp,file);
  } finally {await fs.rm(tmp,{force:true});}
}
async function audio(c) {
  const file=path.join(c.root,'audio.m4a'), tmp=file+'.partial.m4a';
  await run('ffmpeg',['-v','error','-nostdin','-y','-i',c.audio,'-vn','-c:a','aac','-b:a','192k','-movflags','+faststart',tmp]); await fs.rename(tmp,file);
}
async function pool(items,n,fn) {let cursor=0,error;await Promise.all(Array.from({length:Math.min(n,items.length)},async()=>{while(cursor<items.length&&!error){const i=cursor++;try{await fn(items[i],i);}catch(e){error=e;}}}));if(error)throw error;}
module.exports={config,run,engine,renderer,probe,valid,cut,audio,pool,toNew,toOld,dropCuts};
