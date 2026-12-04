#!/usr/bin/env node
'use strict';
const fs = require('node:fs/promises'), fss = require('node:fs'), path = require('node:path');
const S = require('./lib/state.cjs'), C = require('./lib/common.cjs'), V=require('./lib/voice.cjs');
const now=()=>new Date().toISOString();
function args(argv) {
  const cmd=argv.shift(), opt={}, positional=[];
  const flags=new Set(['all','force','neighbors']);
  for(let i=0;i<argv.length;i++) {
    if(argv[i].startsWith('--')) {const key=argv[i].slice(2); if(!['all','force','neighbors','config','notes','workers','from-file','offset','owner','eta'].includes(key))throw Error('未知参数 '+argv[i]); opt[key]=flags.has(key)?true:argv[++i];if(opt[key]===undefined)throw Error('参数缺少值 '+key);}
    else positional.push(argv[i]);
  }
  // A config path may follow the command, or be supplied by --config anywhere.
  const ci=positional.findIndex(x=>/\.json$/i.test(x));
  if(ci>=0&&!opt.config)opt.config=positional.splice(ci,1)[0];
  return {cmd,opt,ids:positional};
}
function shot(state,id){const s=state.shots.find(x=>x.id===id);if(!s)throw Error('没有镜头 '+id);return s;}
function note(state,id){const n=state.notes.find(x=>x.id===id);if(!n)throw Error('没有意见 '+id);return n;}
async function init(c,opt) {
  const release=await S.lock(path.join(c.root,'rerender.lock'));
  try {
    const e=await C.engine(c);
    await S.update(c.root,st=>{
      if(st.shots.length) {
        if(JSON.stringify(st.shots.map(s=>[s.id,s.k0,s.k1]))!==JSON.stringify(e.shots.map(s=>[s.id,s.k0,s.k1])))throw Error('引擎时序已变化，请用 rerender 更新；init 不覆盖已有审片数据');
      } else st.shots=e.shots.map(s=>({...s,status:'none',current:1,versions:[]}));
      st.fps=30;st.end=e.end;st.subs=e.subs;st.renders ??=[];
    });
    const rows=[];
    await C.pool(e.shots,c.workers,async(s,i)=>{
      const rel=`clips/${s.id}/v1.mp4`, file=path.join(c.root,rel), n=s.k1-s.k0;
      const skip=!opt.force&&await C.valid(file,n);
      if(!skip)await C.cut(c,c.film,s.k0,s.k1,file);
      await S.update(c.root,st=>{const x=shot(st,s.id);if(!x.versions.some(v=>v.v===1))x.versions.unshift({v:1,file:rel,frames:n,createdAt:now(),source:'成片v1'});});
      rows[i]=`${s.id}\t${s.k0}\t${s.k1}\t${n}\tOK`;
      console.log(`${skip?'跳过':'切出'} ${s.id} ${n}帧 (${i+1}/${e.shots.length})`);
    });
    if(opt.force||!fss.existsSync(path.join(c.root,'audio.m4a')))await C.audio(c);
    await fs.writeFile(path.join(c.root,'queue.jsonl'),'',{flag:'a'});
    const total=e.shots.reduce((a,s)=>a+s.k1-s.k0,0);
    await fs.writeFile(path.join(c.root,'qa-init.txt'),`镜号\tk0\tk1\t帧数\t结果\n${rows.join('\n')}\nTOTAL\t${e.shots.length} 镜\t${total} 帧\t${total===Math.round(e.end*30)?'OK':'FAIL'}\n核验时间 ${now()}\n`);
    console.log(`初始化完成 ${e.shots.length}镜 ${total}帧`);
  } finally {await release();}
}
function groups(shots,selected) {
  const result=[];
  for(let i=0;i<shots.length;i++)if(selected.has(shots[i].id)) {
    const last=result.at(-1);if(last&&last.at(-1).k1===shots[i].k0)last.push(shots[i]);else result.push([shots[i]]);
  }
  return result;
}
async function produce(c,ids,opt,render) {
  if(!ids.length)throw Error('请指定镜号');
  console.log('等待单镜作业锁…');const release=await S.lock(path.join(c.root,'rerender.lock'));
  const started=Date.now();let selected, noteIds=[],log,logFile;
  try {
    const before=await S.read(c.root), e=await C.engine(c), selectedIds=new Set(ids);
    for(const id of ids){shot(before,id);if(!e.shots.some(s=>s.id===id))throw Error('引擎不存在镜头 '+id);}
    if(e.shots.length!==before.shots.length||e.shots.some((s,i)=>s.id!==before.shots[i].id))throw Error('镜头 ID 或顺序变化，需新建 review 目录后重新 init');
    for(let i=0;i<e.shots.length;i++) {
      const s=e.shots[i],old=before.shots[i];
      if(s.t!==old.t||s.t1!==old.t1||s.k0!==old.k0||s.k1!==old.k1) {
        console.warn(`镜头时长变了，相邻镜也需要重切/重渲：${s.id}`);
        for(const x of e.shots.slice(Math.max(0,i-1),i+2))selectedIds.add(x.id);
      }
    }
    if(opt.neighbors)for(const id of [...selectedIds]){const i=e.shots.findIndex(s=>s.id===id);for(const s of e.shots.slice(Math.max(0,i-1),i+2))selectedIds.add(s.id);}
    selected=e.shots.filter(s=>selectedIds.has(s.id));
    noteIds=opt.notes?opt.notes.split(',').filter(Boolean):before.notes.filter(n=>selectedIds.has(n.shot)&&n.status!=='通过').map(n=>n.id);
    for(const id of noteIds)if(!selectedIds.has(note(before,id).shot))throw Error(`${id} 不属于本次镜头`);
    if(!render&&!opt['from-file'])throw Error('cut 必须给 --from-file');
    const source=opt['from-file']?path.resolve(opt['from-file']):null,offset=Number(opt.offset??0);
    if(!Number.isFinite(offset))throw Error('offset 无效');
    await S.update(c.root,st=>{
      for(const s of selected)shot(st,s.id).status='改中';
      for(const id of noteIds){const n=note(st,id),t=now();n.status='改中';n.stage='重渲中';n.stageAt=t;(n.log??=[]).push({at:t,stage:'重渲中'});}
    });
    const tmp=path.join(c.root,'clips/_tmp');await fs.mkdir(tmp,{recursive:true});
    const tag=`${Date.now()}-${process.pid}`;logFile=path.join(tmp,`${tag}.log`); log=fss.createWriteStream(logFile);
    const staged=[];
    for(const [gi,g] of groups(e.shots,selectedIds).entries()) {
      const a=g[0].k0,b=g.at(-1).k1, out=path.join(tmp,`${tag}-${gi}.mp4`);
      if(render) {
        const workers=Number(opt.workers??c.workers);if(!Number.isInteger(workers)||workers<1||workers>6)throw Error('workers 必须为 1..6');
        // 有口误剪辑表时：引擎按旧时间轴渲，再去掉剪辑段的帧，切片仍按新时间轴 k0/k1
        const oa=C.toOld(c,a/30,true),ob=C.toOld(c,b/30,false);
        console.log(`重渲 ${g.map(s=>s.id).join(', ')} ${a/30}..${b/30}`+(c.cutTable?`（引擎旧时间 ${oa.toFixed(4)}..${ob.toFixed(4)}）`:''));
        // 区间里有剪辑段时按 60fps 渲（剪辑段边界在 60fps 帧上；30fps 会错半帧、末帧串到下一镜），去帧后再由 cut 采样回 30fps
        const hasCut=!!c.cutTable?.cuts.some(x=>x.b>oa+1e-6&&x.a<ob-1e-6),rfps=hasCut?60:30;
        await C.run(process.execPath,C.renderer(c,oa,ob,rfps,workers,out),{cwd:c.episode,log,live:true});
        if(hasCut){const p=await C.probe(out);if(Number(p.nb_read_frames)!==Math.round((ob-oa)*60))throw Error('渲染区间帧数不正确');}
        else if(!await C.valid(out,Math.round((ob-oa)*30)))throw Error('渲染区间帧数或规格不正确');
        const dropped=out.replace(/\.mp4$/,'-cut.mp4');if(await C.dropCuts(c,out,oa,ob,dropped))g.src=dropped;
      }
      for(const s of g) {
        const v=Math.max(0,...shot(before,s.id).versions.map(x=>x.v))+1,rel=`clips/${s.id}/v${v}.mp4`;
        await C.cut(c,render?(g.src||out):source,s.k0,s.k1,path.join(c.root,rel),render?a/30:offset);
        staged.push({id:s.id,version:{v,file:rel,frames:s.k1-s.k0,k0:s.k0,k1:s.k1,createdAt:now(),source:render?'重渲':'切入',notes:noteIds.filter(id=>note(before,id).shot===s.id),...(render?{}:{fromFile:source,offset})}});
      }
    }
    const elapsed=(Date.now()-started)/1000;
    await S.update(c.root,st=>{
      // Publish a new timeline only when all affected clips are ready. Preserve
      // old version ranges so comparison still refers to the same global time.
      for(const old of st.shots)for(const v of old.versions){v.k0??=old.k0;v.k1??=old.k1;}
      st.end=e.end;st.subs=e.subs;
      for(const s of e.shots)Object.assign(shot(st,s.id),s);
      for(const {id,version} of staged){const s=shot(st,id);s.versions.push(version);s.current=version.v;s.status='待看';}
      for(const id of noteIds){const n=note(st,id),t=now();n.status='待看';n.stage='已重渲 · 待你看';n.stageAt=t;n.eta=null;n.doneAt=t;(n.log??=[]).push({at:t,stage:n.stage});}
      st.renders??=[];st.renders.push({type:render?'rerender':'cut',shots:selected.map(s=>s.id),elapsedSeconds:elapsed,createdAt:now(),log:path.relative(c.root,logFile)});
    });
    console.log(`完成 ${selected.map(s=>s.id).join(', ')}，耗时 ${elapsed.toFixed(3)} 秒`);
  } catch(e) {
    if(selected)await S.update(c.root,st=>{for(const s of selected)shot(st,s.id).status='改中';for(const id of noteIds)note(st,id).status='改中';});
    console.error('出片失败，保留原版本。日志最后 40 行：');
    if(logFile&&fss.existsSync(logFile))console.error(fss.readFileSync(logFile,'utf8').trim().split('\n').slice(-40).join('\n'));
    throw e;
  } finally {if(log)await new Promise(r=>log.end(r));await release();}
}
async function main() {
  const {cmd,opt,ids}=args(process.argv.slice(2));
  if(!cmd||cmd==='help'){console.log('rv init <config> [--force] | list [--all] | show N001 | claim N001… | reply N001 文字 | rerender H02 [--neighbors] [--notes N001,N002] [--workers 6] | cut H02 --from-file 片段.mp4 --offset 1.4 | audio | status | voice check/list/render\n所有命令支持 --config <路径>，默认 ./review/config.json');return;}
  const c=C.config(opt.config);await fs.mkdir(c.root,{recursive:true});
  if(cmd==='voice'){
    const action=ids[0];if(!['check','list','render'].includes(action))throw Error('用法：rv voice check | list | render');
    if(action==='render'){const release=await S.lock(path.join(c.root,'voice.lock'));try{console.log(JSON.stringify(await V.render(c)));}finally{await release();}return;}
    const {doc,info}=await V.check(c);if(action==='check')console.log(`校验通过 ${doc.edits.length} 处，${info.frames} 采样帧，${info.duration} 秒`);
    else for(const e of doc.edits)console.log(`${e.id}\t${e.enabled?'启用':'停用'}\t${e.note||''}\t${e.w0}..${e.w1}\t${e.label||''}`);return;
  }
  if(cmd==='init')return init(c,opt);
  if(cmd==='audio'){await C.audio(c);console.log('已更新 audio.m4a');return;}
  if(cmd==='rerender'||cmd==='cut')return produce(c,ids,opt,cmd==='rerender');
  if(cmd==='progress')return S.update(c.root,st=>{ // rv progress N001,N002 "阶段" [--owner Codex] [--eta 20]
    const list=String(ids[0]||'').split(',').filter(Boolean),stage=ids.slice(1).join(' ');if(!list.length||!stage)throw Error('用法：rv progress N001[,N002] 阶段文字 [--owner X] [--eta 分钟]');
    for(const id of list){const n=note(st,id),t=now();if(n.status!=='改中'){n.status='改中';shot(st,n.shot).status='改中';}n.claimedAt??=t;n.stage=stage;n.stageAt=t;if(opt.owner)n.owner=opt.owner;n.eta=opt.eta?new Date(Date.now()+Number(opt.eta)*60000).toISOString():null;(n.log??=[]).push({at:t,stage,owner:n.owner});}
  });
  if(cmd==='claim'||cmd==='reply')return S.update(c.root,st=>{
    if(!ids.length)throw Error('请指定意见编号');
    if(cmd==='claim')for(const id of ids){const n=note(st,id);n.status='改中';shot(st,n.shot).status='改中';n.claimedAt??=now();n.owner=opt.owner||n.owner||'手动';n.stage='已认领';n.stageAt=now();}
    else {if(!ids[1])throw Error('回复不能为空');note(st,ids[0]).replies.push({from:'manual',text:ids.slice(1).join(' '),createdAt:now()});}
  });
  const st=await S.read(c.root);
  if(cmd==='list')for(const n of st.notes.filter(n=>opt.all||['待改','改中'].includes(n.status)).sort((a,b)=>a.time-b.time))console.log(`${n.id}\t${n.shot}\t${n.time.toFixed(3)}\t${n.status}\t${n.text.replace(/\n/g,' / ')}`);
  else if(cmd==='show') {const n=note(st,ids[0]);console.log(JSON.stringify(n,null,2));for(const f of ['frame.png','marked.png'])console.log(path.join(c.root,'notes',n.id,f));}
  else if(cmd==='status') {for(const [label,list] of [['镜头',st.shots],['意见',st.notes]]){const counts={};for(const x of list)counts[x.status]=(counts[x.status]||0)+1;console.log(label+' '+JSON.stringify(counts));}console.log('最近 5 次重渲：');for(const r of (st.renders||[]).filter(r=>r.type==='rerender').slice(-5))console.log(`${r.createdAt} ${r.shots.join(',')} ${r.elapsedSeconds.toFixed(3)}s`);}
  else throw Error('未知命令 '+cmd);
}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={main,args,groups};
