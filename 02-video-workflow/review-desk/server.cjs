#!/usr/bin/env node
'use strict';
const http=require('node:http'), fs=require('node:fs'), fsp=require('node:fs/promises'), path=require('node:path');
const S=require('./lib/state.cjs'), C=require('./lib/common.cjs'), V=require('./lib/voice.cjs');
function createReviewServer(c,{listen=true}={}) {
const clients=new Set();let signature='';
const voice=V.controller(c,status=>{for(const client of clients)client.write(`event: voice\ndata: ${JSON.stringify(status)}\n\n`);});
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.mp4':'video/mp4','.m4a':'audio/mp4','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.json':'application/json; charset=utf-8'};
function fail(message,code=400){throw Object.assign(Error(message),{status:code});}
function json(res,value,status=200){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(value));}
function findShot(st,id){const s=st.shots.find(s=>s.id===id);if(!s)fail('镜头不存在',404);return s;}
function findNote(st,id){const n=st.notes.find(n=>n.id===id);if(!n)fail('意见不存在',404);return n;}
async function body(req){let size=0,chunks=[];for await(const b of req){size+=b.length;if(size>50*1024*1024)fail('请求超过 50MB',413);chunks.push(b);}try{return JSON.parse(Buffer.concat(chunks));}catch{fail('JSON 格式错误');}}
function png(value){if(typeof value!=='string'||!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(value))fail('需要 PNG data URL');const b=Buffer.from(value.split(',')[1],'base64');if(b.length>20*1024*1024||b.subarray(0,8).toString('hex')!=='89504e470d0a1a0a')fail('无效 PNG');return b;}
function text(value,optional=false){if(optional&&value===undefined)return '';if(typeof value!=='string'||value.length>20000)fail('文字须为 20000 字以内的字符串');return value.trim();}
function shapes(value){if(!Array.isArray(value)||value.length>1000)fail('圈注数量无效');for(const s of value){if(!s||!['ellipse','arrow','rect','pen'].includes(s.type)||!Array.isArray(s.points)||s.points.length>20000)fail('圈注格式错误');for(const p of s.points)if(!p||![p.x,p.y].every(n=>Number.isFinite(n)&&n>=0&&n<=1))fail('圈注坐标须为 0..1');}return value;}
function queue(value){return fsp.appendFile(path.join(c.root,'queue.jsonl'),JSON.stringify(value)+'\n');}
// 交给 Codex：起一个独立后台进程（codex-note.cjs），审片台重启不影响它。
function codex(id){const log=fs.openSync(path.join(c.root,'notes',id,'codex-runner.log'),'a');const child=require('node:child_process').spawn(process.execPath,[path.join(__dirname,'codex-note.cjs'),c.configFile,id],{cwd:c.episode,detached:true,stdio:['ignore',log,log]});child.unref();fs.closeSync(log);}
function toCodex(n,t){Object.assign(n,{to:'codex',owner:'Codex',status:'改中',stage:'Codex 已接',stageAt:t,eta:null});(n.log??=[]).push({at:t,stage:'Codex 已接',owner:'Codex'});}
function eventLine(type,n,extra={}){return {type,id:n.id,shot:n.shot,time:n.time,text:n.text,scope:n.scope,dir:path.join(c.root,'notes',n.id),...extra};}
function status(st,n,b){
  if(!['通过','再改'].includes(b.status))fail('status 只能为通过或再改');
  if(b.status==='通过')n.status='通过';else{n.status='待改';n.replies.push({from:'user',text:text(b.text,true),createdAt:new Date().toISOString()});}
  const s=findShot(st,n.shot);s.status=st.notes.filter(x=>x.shot===s.id).every(x=>x.status==='通过')?'通过':b.status==='再改'?'待改':s.status;
}
// Range is inclusive; suffix and open-ended requests are supported. Realpath
// containment blocks symlinks as well as ../ and encoded traversal.
async function serve(req,res,root,relative){
  if(relative.includes('\0')||relative.includes('\\')||relative.split('/').some(p=>p==='..'||p==='.'||p===''))fail('非法路径',403);
  const base=await fsp.realpath(root), file=await fsp.realpath(path.resolve(base,relative)).catch(()=>fail('文件不存在',404));
  if(!file.startsWith(base+path.sep))fail('非法路径',403);
  const stat=await fsp.stat(file);if(!stat.isFile())fail('文件不存在',404);
  const headers={'Content-Type':mime[path.extname(file)]||'application/octet-stream','Accept-Ranges':'bytes','Cache-Control':'no-cache','X-Content-Type-Options':'nosniff'};
  let a=0,b=stat.size-1,code=200;
  if(req.headers.range){const m=/^bytes=(\d*)-(\d*)$/.exec(req.headers.range);if(!m||(!m[1]&&!m[2])){res.writeHead(416,{'Content-Range':`bytes */${stat.size}`});return res.end();}
    if(!m[1]){a=Math.max(0,stat.size-Number(m[2]));}else{a=Number(m[1]);b=m[2]?Math.min(Number(m[2]),b):b;}
    if(!Number.isSafeInteger(a)||!Number.isSafeInteger(b)||a>b||a>=stat.size){res.writeHead(416,{'Content-Range':`bytes */${stat.size}`});return res.end();}
    code=206;headers['Content-Range']=`bytes ${a}-${b}/${stat.size}`;
  }
  headers['Content-Length']=Math.max(0,b-a+1);res.writeHead(code,headers);if(req.method==='HEAD'||!stat.size)return res.end();
  const stream=fs.createReadStream(file,{start:a,end:b});stream.on('error',()=>res.destroy());res.on('close',()=>stream.destroy());stream.pipe(res);
}
async function broadcast(){try{const stat=await fsp.stat(path.join(c.root,'state.json'));const next=stat.mtimeMs+':'+stat.size;if(next===signature)return;const state=await S.read(c.root);signature=next;const data=`event: state\ndata: ${JSON.stringify(state)}\n\n`;for(const client of clients)client.write(data);}catch(e){if(e.code!=='ENOENT')console.error('state 更新失败',e.message);}}
const server=http.createServer(async(req,res)=>{
  try{
    // No CORS; same-origin writes only. Host check also prevents DNS rebinding.
    const allowed=new Set([`127.0.0.1:${c.port}`,`localhost:${c.port}`]);
    if(!allowed.has(req.headers.host))fail('Host 不允许',403);
    if(req.headers.origin&&!new Set([`http://127.0.0.1:${c.port}`,`http://localhost:${c.port}`]).has(req.headers.origin))fail('Origin 不允许',403);
    const url=new URL(req.url,'http://127.0.0.1'), p=decodeURIComponent(url.pathname);
    if(['GET','HEAD'].includes(req.method)){
      if(p==='/api/boards'){
        const root=path.join(c.root,'boards');
        let entries;
        try{entries=await fsp.readdir(root,{withFileTypes:true});}catch(e){if(e.code==='ENOENT')return json(res,[]);throw e;}
        const boards=[];
        for(const entry of entries.filter(x=>x.isDirectory()).sort((a,b)=>a.name.localeCompare(b.name))){
          const file=path.join(root,entry.name,'board.json');
          try{if((await fsp.lstat(file)).isFile())boards.push({id:entry.name,title:JSON.parse(await fsp.readFile(file,'utf8')).title});}
          catch(e){if(e.code!=='ENOENT')console.warn('无法读取静帧组',entry.name,e.message);}
        }
        return json(res,boards);
      }
      if(p==='/api/voice/config'){if(!c.voice)return json(res,{configured:false});const {info}=await V.check(c);return json(res,{configured:true,...c.voice,sampleRate:info.sampleRate,channels:info.channels,frames:info.frames,duration:info.duration,status:voice.status});}
      if(p==='/api/voice/edits')return json(res,(await V.check(c)).doc);
      if(p==='/api/voice/asr')return json(res,JSON.parse(await fsp.readFile(V.settings(c).asr,'utf8')));
      if(p==='/api/voice/status')return json(res,voice.status);
      if(p==='/api/voice/pcm'){const r=await V.pcm(c,{which:url.searchParams.get('which')||'base',start:Number(url.searchParams.get('start')),end:Number(url.searchParams.get('end')),stereo:url.searchParams.get('stereo')==='1'});res.writeHead(200,{'Content-Type':'application/octet-stream','Cache-Control':'no-store','X-Sample-Rate':r.sampleRate,'X-Channels':r.channels,'X-Frames':r.frames,'X-Start':r.start,'Content-Length':r.data.length});return res.end(r.data);}
      if(p==='/api/features')return json(res,{release:Boolean(c.release)});
      if(p==='/api/state')return json(res,await S.read(c.root));
      if(p==='/api/events'){
        res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache','Connection':'keep-alive'});res.write(`event: state\ndata: ${JSON.stringify(await S.read(c.root))}\n\n`);res.write(`event: voice\ndata: ${JSON.stringify(voice.status)}\n\n`);clients.add(res);req.on('close',()=>clients.delete(res));return;
      }
      if(p.startsWith('/media/'))return await serve(req,res,c.root,p.slice(7));
      const file={'/':'index.html','/app.js':'app.js','/style.css':'style.css','/voice-model.js':'voice-model.js','/voice.js':'voice.js','/boards':'boards.html','/boards.js':'boards.js','/boards.css':'boards.css'}[p];if(file)return await serve(req,res,path.join(__dirname,'web'),file);
      fail('接口不存在',404);
    }
    if(req.method!=='POST')fail('方法不允许',405);
    const b=await body(req);
    if(p==='/api/voice/edits')return json(res,await V.save(c,b));
    if(p==='/api/release'){ // 通过这版：全部镜头/意见标通过，后台跑 config.release（出成片）
      if(!c.release)fail('本期没有配置 release 出片命令');
      const cur=(await S.read(c.root)).release;if(cur&&cur.busy)fail('已经在出片：'+cur.phase,409);
      const t0=new Date().toISOString();
      await S.update(c.root,st=>{for(const n of st.notes)if(n.status!=='通过'){n.status='通过';n.doneAt??=t0;}for(const s of st.shots)s.status='通过';st.release={busy:true,phase:'开始',startedAt:t0,log:'review/release.log'};});
      const logFile=path.join(c.root,'release.log');fs.writeFileSync(logFile,`通过这版 ${t0}\n$ ${c.release}\n`);
      const child=require('node:child_process').spawn(c.release,{shell:true,cwd:c.episode,stdio:['ignore','pipe','pipe'],detached:true});
      const set=patch=>S.update(c.root,st=>{st.release={...st.release,...patch};}).catch(()=>{});
      let buf='';const on=b=>{fs.appendFileSync(logFile,b);buf+=String(b);let i;while((i=buf.indexOf('\n'))>=0){const line=buf.slice(0,i);buf=buf.slice(i+1);const m=/^PHASE: (.*)$/.exec(line);if(m)set({phase:m[1]});}};
      child.stdout.on('data',on);child.stderr.on('data',on);
      child.on('close',code=>set({busy:false,endedAt:new Date().toISOString(),...(code===0?{}:{phase:'失败（退出码 '+code+'），看 review/release.log',failed:true})}));
      child.unref();return json(res,{ok:true},202);
    }
    if(p==='/api/voice/apply')return json(res,await voice.apply(b),202);
    if(p==='/api/notes'){
      const frame=png(b.frame),marked=png(b.marked),annotation=shapes(b.shapes),message=text(b.text);
      if(!message&&!annotation.length)fail('请写意见或画圈注');if(!['shot','global'].includes(b.scope))fail('scope 无效');
      const result=await S.update(c.root,async st=>{
        const shot=findShot(st,b.shot);if(!Number.isFinite(b.time)||b.time<shot.k0/30||b.time>=shot.k1/30)fail('时间不在镜头范围内');
        let num=Math.max(st.nextNote||1,1,...st.notes.map(n=>Number(n.id.slice(1))+1));
        const dirs=await fsp.readdir(path.join(c.root,'notes')).catch(()=>[]);for(const dir of dirs)if(/^N\d+$/.test(dir))num=Math.max(num,Number(dir.slice(1))+1);
        const id='N'+String(num).padStart(3,'0'),dir=path.join(c.root,'notes',id);st.nextNote=num+1;
        const sentence=(st.subs||[]).filter(x=>x.t<=b.time).at(-1)?.text||'';
        const note={id,shot:shot.id,time:b.time,text:message,scope:b.scope,shapes:annotation,status:'待改',createdAt:new Date().toISOString(),vo:shot.vo,sentence,replies:[]};
        await fsp.mkdir(dir,{recursive:true});await fsp.writeFile(path.join(dir,'frame.png'),frame);await fsp.writeFile(path.join(dir,'marked.png'),marked);
        note.to = b.to === 'codex' ? 'codex' : 'manual';
        note.log = [];
        if(note.to==='codex')toCodex(note,new Date().toISOString());
        await queue(eventLine(note.to==='codex'?'codex':'note',note));
        st.notes.push(note);shot.status=note.status;return note;
      });if(result.to==='codex')codex(result.id);return json(res,result,201);
    }
    let m;
    if((m=/^\/api\/notes\/(N\d+)\/status$/.exec(p))){const result=await S.update(c.root,async st=>{const n=findNote(st,m[1]);status(st,n,b);if(b.status==='再改'){if(n.to==='codex'){toCodex(n,new Date().toISOString());findShot(st,n.shot).status='改中';await queue(eventLine('codex',n,{text:text(b.text,true)}));}else await queue(eventLine('reopen',n,{text:text(b.text,true)}));}return n;});if(b.status==='再改'&&result.to==='codex')codex(result.id);return json(res,result);}
    // 已有意见转给 Codex（Claude 还没动手的、Codex 没做成退回的、等再改的）
    if((m=/^\/api\/notes\/(N\d+)\/codex$/.exec(p))){const result=await S.update(c.root,async st=>{const n=findNote(st,m[1]);if(n.status==='通过'||n.status==='待看')fail('这条意见现在不用改');if(n.owner==='Codex'&&n.status==='改中')fail('已经在 Codex 那里了',409);toCodex(n,new Date().toISOString());findShot(st,n.shot).status='改中';await queue(eventLine('codex',n));return n;});codex(result.id);return json(res,result);}
    if((m=/^\/api\/shots\/([^/]+)\/current$/.exec(p))){await S.update(c.root,st=>{const s=findShot(st,m[1]);if(!s.versions.some(v=>v.v===b.v))fail('版本不存在');s.current=b.v;});return json(res,{ok:true});}
    // Shot-level review also works for an unsolicited rerender with no note.
    if((m=/^\/api\/shots\/([^/]+)\/status$/.exec(p))){const sent=[];await S.update(c.root,async st=>{const s=findShot(st,m[1]),notes=st.notes.filter(n=>n.shot===s.id&&n.status!=='通过');if(b.status==='再改'&&!notes.length)fail('请在画面下方提交新的意见');if(!['通过','再改'].includes(b.status))fail('状态无效');for(const n of notes){status(st,n,b);if(b.status==='再改'){if(n.to==='codex'){toCodex(n,new Date().toISOString());sent.push(n.id);await queue(eventLine('codex',n,{text:text(b.text,true)}));}else await queue(eventLine('reopen',n,{text:text(b.text,true)}));}}s.status=b.status==='通过'?'通过':sent.length?'改中':'待改';});for(const id of sent)codex(id);return json(res,{ok:true});}
    fail('接口不存在',404);
  }catch(e){if(!res.headersSent)json(res,{error:e.message},e.status||500);else res.destroy();}
});
const cleanup=[];
function watch(root,file,notify){
  let watcher,timer;
  try{
    watcher=fs.watch(root,(_,changed)=>{if(!changed||changed===file){clearTimeout(timer);timer=setTimeout(notify,300);}});
    watcher.on('error',e=>{console.warn(`fs.watch 不可用，保留 2s 轮询：${e.code}`);watcher.close();});
  }catch(e){console.warn(`fs.watch 不可用，保留 2s 轮询：${e.code}`);}
  cleanup.push(()=>{clearTimeout(timer);watcher?.close();});
}
watch(c.root,'state.json',broadcast);
const poll=setInterval(broadcast,2000);
const heartbeat=setInterval(()=>{for(const client of clients)client.write(': keepalive\n\n');},15000);
function stop(){for(const close of cleanup)close();clearInterval(poll);clearInterval(heartbeat);for(const client of clients)client.end();server.close();server.closeAllConnections();process.removeListener('SIGINT',stop);process.removeListener('SIGTERM',stop);}
process.on('SIGINT',stop);process.on('SIGTERM',stop);
server.on('error',e=>{console.error(`无法监听 127.0.0.1:${c.port}：${e.message}`);stop();process.exitCode=1;});
server.stop=stop;server.voice=voice;
if(listen)server.listen(c.port,'127.0.0.1',()=>console.log(`审片台 http://127.0.0.1:${c.port}\n${c.root}`));
return server;
}
function startup(argv){
  if(argv.length>1 || argv.some(a=>a.startsWith('--')))throw Error('用法：node server.cjs [review/config.json]');
  return C.config(argv[0]);
}
if(require.main===module){
  try {createReviewServer(startup(process.argv.slice(2)));}
  catch(error){console.error(error.message);process.exitCode=1;}
}
module.exports={createReviewServer,startup};
