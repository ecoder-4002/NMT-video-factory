'use strict';
// No framework. Global state comes only from /api/state + SSE. Local state is
// playback, draft strokes and the version pinned for the current shot entry.
const $=id=>document.getElementById(id);
const audio=$('audio'), videos=[$('videoA'),$('videoB')], compareVideo=$('compareVideo');
const canvas=$('annotation'), ctx=canvas.getContext('2d'), screen=$('screen');
let state=null, active=0, currentId=null, entryVersion=null, showingOld=false, split=false;
let wantPlaying=false, entering=false, switchSerial=0, loadingSerial=0, loopShot=null;
let tool='ellipse', strokes=[], drawing=null, hoverNote=null, filter='all', reopenTarget=null;
let toastTimer, bannerTimer, sendBusy=false;
const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
const fmt=t=>`${String(Math.floor(t/60)).padStart(2,'0')}:${(t%60).toFixed(3).padStart(6,'0')}`;
const media=file=>'/media/'+file.split('/').map(encodeURIComponent).join('/');
const shotById=id=>state?.shots.find(s=>s.id===id);
const currentShot=()=>shotById(currentId);
function atTime(t){return state.shots.find(s=>t>=s.k0/30&&t<s.k1/30)||state.shots.at(-1);}
function version(s,v){return s.versions.find(x=>x.v===v);}
function previous(s){return s.versions.filter(v=>v.v<entryVersion).at(-1);}
function displayVersion(s){return showingOld?(previous(s)?.v??entryVersion):entryVersion;}
function toast(message){$('toast').textContent=message;$('toast').classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').classList.remove('show'),3500);}
async function api(url,data){const res=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});const b=await res.json();if(!res.ok)throw Error(b.error||'请求失败');return b;}
function safe(fn){return (...a)=>{try{return Promise.resolve(fn(...a)).catch(e=>toast(e.message));}catch(e){toast(e.message);}};}
function setPlayingUI(){$('play').textContent=wantPlaying?'暂停':'播放';}
function pause(){wantPlaying=false;audio.pause();for(const v of [...videos,compareVideo])v.pause();setPlayingUI();draw();}
async function play(){wantPlaying=true;setPlayingUI();if(!entering){await audio.play();syncVideos(true);}}
function togglePlay(){if(wantPlaying)pause();else safe(play)();}
function playMuted(v){if(wantPlaying&&!audio.paused){if(v.paused)v.play().catch(e=>{if(e.name!=='AbortError')toast('视频播放失败：'+e.message);});}else if(!v.paused)v.pause();}
// Preloading is keyed by shot + version. Changing a hidden slot cancels its old
// listeners so rapid seeking cannot activate an obsolete file.
function loadVideo(v,s,vn){
  const key=s.id+':'+vn;
  if(v.dataset.key===key&&v.readyState>=2)return Promise.resolve();
  if(v.dataset.key===key&&v._ready)return v._ready;
  if(v._cancel)v._cancel();
  const ver=version(s,vn);if(!ver)return Promise.reject(Error('片段版本不存在'));
  v.dataset.key=key;v._pendingTime=undefined;v.pause();v.src=media(ver.file);v.load();
  v._ready=new Promise((resolve,reject)=>{
    const done=(error)=>{clearTimeout(timer);v.removeEventListener('loadeddata',ready);v.removeEventListener('error',bad);v._cancel=null;v._ready=null;error?reject(error):resolve();};
    const ready=()=>done(),bad=()=>done(Error('片段载入失败 '+s.id+' v'+vn));
    const timer=setTimeout(()=>done(Error('片段载入超时 '+s.id)),30000);
    v._cancel=()=>done(Object.assign(Error('已取消旧片段'),{cancelled:true}));v.addEventListener('loadeddata',ready);v.addEventListener('error',bad);
  });
  return v._ready;
}
function localTime(s,t,v){const vn=Number(v.dataset.key?.slice(v.dataset.key.lastIndexOf(':')+1)),ver=version(s,vn),k0=ver?.k0??s.k0,frames=ver?.frames??s.k1-s.k0;return clamp(t-k0/30,0,Math.max(0,(frames-1)/30));}
function seekVideo(v,s,t,force=false){
  const target=localTime(s,t,v);v.playbackRate=audio.playbackRate;
  if(force&&v.seeking)v._pendingTime=target;
  if(v.readyState>=2&&!v.seeking&&(force||Math.abs(v.currentTime-target)>1/30+1e-5))v.currentTime=target;
}
async function settled(v){if(!v.seeking&&v.readyState>=2)return;await new Promise((resolve,reject)=>{const done=()=>{clearTimeout(timer);v.removeEventListener('seeked',done);resolve();};const timer=setTimeout(()=>{v.removeEventListener('seeked',done);reject(Error('等待画面定位超时'));},10000);v.addEventListener('seeked',done);});}
// Keep the previous painted frame visible until the next slot has decoded and
// sought to its first needed frame. If preloading is late, freeze the audio
// clock briefly instead of showing a black frame or drifting into the next shot.
async function showShot(s,{newEntry=false}={}){
  const sequence = ++switchSerial;
  if(newEntry){currentId=s.id;entryVersion=s.current;if(loopShot)loopShot=s.id;showingOld=false;strokes=[];drawing=null;hoverNote=null;renderSidebar();}
  const vn=displayVersion(s),key=s.id+':'+vn;
  const slot=videos[active].dataset.key===key?active:1-active,v=videos[slot];
  entering=true;loadingSerial=sequence;
  if(v.dataset.key!==key||v.readyState<2){audio.pause();videos[active].pause();compareVideo.pause();$('loading').hidden=false;}
  try{
    await loadVideo(v,s,vn);if(sequence!==switchSerial)return;
    seekVideo(v,s,audio.currentTime,true);await settled(v);if(sequence!==switchSerial)return;
    videos[active].classList.remove('visible');videos[active].pause();active=slot;v.classList.add('visible');
    $('versionBadge').textContent=`${s.id} · v${vn}${showingOld?' 上一版':''}`;
    entering=false;$('loading').hidden=true;resizeCanvas();draw();renderSidebar();
    if(wantPlaying){await audio.play();playMuted(v);}
    prepareNext();updateComparison();
  }catch(e){if(sequence===switchSerial){entering=false;$('loading').hidden=true;pause();if(!e.cancelled)toast(e.message);}}
}
function prepareNext(){
  const i=state.shots.findIndex(s=>s.id===currentId),next=state.shots[i+1];
  if(next)loadVideo(videos[1-active],next,next.current).catch(e=>{if(!e.cancelled)console.warn(e.message);});
}
async function updateComparison(){
  const s=currentShot(),old=s&&previous(s);$('comparePane').hidden=!split;
  if(!split||!old){compareVideo.pause();resizeCanvas();return;}
  const id=s.id,vn=showingOld?entryVersion:old.v;
  try{await loadVideo(compareVideo,s,vn);if(!split||currentId!==id||compareVideo.dataset.key!==id+':'+vn)return;seekVideo(compareVideo,s,audio.currentTime,true);$('compareBadge').textContent=`${id} · v${vn}`;playMuted(compareVideo);resizeCanvas();}catch(e){if(!e.cancelled)toast(e.message);}
}
function syncVideos(force=false){const s=currentShot();if(!s||entering)return;seekVideo(videos[active],s,audio.currentTime,force);playMuted(videos[active]);if(split&&compareVideo.dataset.key?.startsWith(s.id+':')){seekVideo(compareVideo,s,audio.currentTime,force);playMuted(compareVideo);}}
function seek(t){if(!state)return;const time=clamp(t,0,state.end-1/30);audio.currentTime=time;const s=atTime(time);if(s.id!==currentId){safe(()=>showShot(s,{newEntry:true}))();}else if(!entering)syncVideos(true);strokes=[];drawing=null;draw();updatePosition();}
function frameStep(delta){pause();seek((Math.round(audio.currentTime*30)+delta)/30);}
function changeShot(delta){if(!state)return;const i=state.shots.findIndex(s=>s.id===currentId),s=state.shots[clamp(i+delta,0,state.shots.length-1)];seek(s.k0/30);}
function toggleLoop(){loopShot=loopShot?null:currentId;$('loop').setAttribute('aria-pressed',Boolean(loopShot));}
async function compareToggle(){const s=currentShot();if(!s||!previous(s))return;showingOld=!showingOld;await showShot(s);}
function updatePosition(){if(!state)return;const t=audio.currentTime;$('clock').textContent=fmt(t)+' / '+fmt(state.end);$('playhead').style.left=`${t/state.end*100}%`;document.querySelectorAll('.segment.active').forEach(el=>el.classList.remove('active'));const el=document.querySelector(`.segment[data-index="${state.shots.findIndex(s=>s.id===currentId)}"]`);el?.classList.add('active');}
function tick(){
  if(state){let t=audio.currentTime;const loop=shotById(loopShot);
    if(wantPlaying&&loop&&t>=loop.k1/30){seek(loop.k0/30);t=audio.currentTime;}
    if(t>=state.end){pause();seek(state.end-1/30);t=audio.currentTime;}
    const s=atTime(t);if(s.id!==currentId)safe(()=>showShot(s,{newEntry:true}))();
    syncVideos();updatePosition();if(!wantPlaying)draw();
  }
  requestAnimationFrame(tick);
}
// The canvas CSS rectangle follows object-fit:contain's actual picture, not the
// element box. Coordinates stored in JSON always remain normalized to [0,1].
function resizeCanvas(){
  const pane=$('mainPane').getBoundingClientRect(),v=videos[active];
  const ratio=(v.videoWidth||1920)/(v.videoHeight||1080),w=Math.min(pane.width,pane.height*ratio),h=w/ratio;
  Object.assign(canvas.style,{left:(pane.width-w)/2+'px',top:(pane.height-h)/2+'px',width:w+'px',height:h+'px'});draw();
}
function point(e){const b=canvas.getBoundingClientRect();return {x:clamp((e.clientX-b.left)/b.width,0,1),y:clamp((e.clientY-b.top)/b.height,0,1)};}
function paintShape(context,s,alpha=1){
  if(!s.points?.length)return;const w=context.canvas.width,h=context.canvas.height,p=s.points.map(p=>({x:p.x*w,y:p.y*h})),a=p[0],b=p.at(-1);
  context.save();context.globalAlpha=alpha;context.strokeStyle='#ff3b30';context.lineWidth=w*.004;context.lineCap='round';context.lineJoin='round';context.beginPath();
  if(s.type==='ellipse')context.ellipse((a.x+b.x)/2,(a.y+b.y)/2,Math.max(.1,Math.abs(b.x-a.x)/2),Math.max(.1,Math.abs(b.y-a.y)/2),0,0,Math.PI*2);
  else if(s.type==='rect')context.rect(a.x,a.y,b.x-a.x,b.y-a.y);
  else if(s.type==='arrow'){context.moveTo(a.x,a.y);context.lineTo(b.x,b.y);const theta=Math.atan2(b.y-a.y,b.x-a.x),len=w*.022;for(const angle of [-.5,.5]){context.moveTo(b.x,b.y);context.lineTo(b.x-len*Math.cos(theta+angle),b.y-len*Math.sin(theta+angle));}}
  else {context.moveTo(a.x,a.y);for(const p0 of p.slice(1))context.lineTo(p0.x,p0.y);}
  context.stroke();context.restore();
}
function draw(){ctx.clearRect(0,0,canvas.width,canvas.height);if(!wantPlaying&&state){const nearby=hoverNote||state.notes.find(n=>n.shot===currentId&&Math.abs(n.time-audio.currentTime)<=.5);if(nearby&&nearby.shot===currentId&&Math.abs(nearby.time-audio.currentTime)<=.5)for(const s of nearby.shapes)paintShape(ctx,s,.38);}for(const s of strokes)paintShape(ctx,s);if(drawing)paintShape(ctx,drawing);}
canvas.addEventListener('pointerdown',e=>{if(!currentId||entering||sendBusy)return;pause();canvas.setPointerCapture(e.pointerId);drawing={type:tool,points:[point(e),point(e)]};draw();e.preventDefault();});
canvas.addEventListener('pointermove',e=>{if(!drawing)return;const p=point(e);if(tool==='pen')drawing.points.push(p);else drawing.points[1]=p;draw();});
canvas.addEventListener('pointerup',e=>{if(drawing){strokes.push(drawing);drawing=null;draw();$('noteText').focus();}if(canvas.hasPointerCapture(e.pointerId))canvas.releasePointerCapture(e.pointerId);});
canvas.addEventListener('pointercancel',()=>{drawing=null;draw();});
function setTool(value){tool=value;document.querySelectorAll('[data-tool]').forEach(b=>b.classList.toggle('selected',b.dataset.tool===tool));}
function undo(){strokes.pop();draw();}function clear(){strokes=[];drawing=null;hoverNote=null;draw();}
// Capture only the displayed video + this draft. Historical translucent marks
// are guidance and must never be burned into a new note's marked.png.
async function sendNote(){
  if(sendBusy||entering||!currentId)return;
  if(!$('noteText').value.trim()&&!strokes.length){toast('请写下意见或画圈注');return;}
  pause();sendBusy=true;$('send').disabled=true;
  try{
    const v=videos[active],key=v.dataset.key,draft={shot:currentId,time:audio.currentTime,text:$('noteText').value,scope:$('global').checked?'global':'shot',to:$('assignee').value,shapes:structuredClone(strokes)};
    await settled(v);if(v.dataset.key!==key||currentId!==draft.shot||Math.abs(audio.currentTime-draft.time)>.001)throw Error('画面已切换，请定位后重新发送');
    const out=document.createElement('canvas');out.width=1920;out.height=1080;const c=out.getContext('2d');c.drawImage(v,0,0,1920,1080);
    clear();$('noteText').value='';screen.focus();toast('发送中…');
    const frame=out.toDataURL('image/png');for(const s of draft.shapes)paintShape(c,s);
    let result;try{result=await api('/api/notes',{...draft,frame,marked:out.toDataURL('image/png')});}catch(e){$('noteText').value=draft.text;strokes.push(...draft.shapes);draw();throw e;}
    toast('已发送 '+result.id+(result.to==='codex'?' · 交给 Codex':''));await refresh();
  }finally{sendBusy=false;$('send').disabled=false;}
}
function chapter(id){if(id.startsWith('H'))return 'H';if(/^[1-4]-/.test(id))return id[0];if(/^K\d/.test(id))return id[1];return null;}
function renderTimeline(){
  $('segments').replaceChildren();$('chapters').replaceChildren();let last=null;
  state.shots.forEach((s,i)=>{const el=document.createElement('div');el.className='segment';el.dataset.index=i;el.dataset.status=s.status;el.style.width=`${(s.k1-s.k0)/(state.end*30)*100}%`;el.title=`${s.id}  ${fmt(s.k0/30)} ~ ${fmt(s.k1/30)}\n${s.vo}`;if(s.versions.length>1){const n=document.createElement('small');n.textContent=s.current;el.append(n);}$('segments').append(el);const ch=chapter(s.id);if(ch&&ch!==last){const mark=document.createElement('span');mark.className='chapter';mark.style.left=`${s.k0/(state.end*30)*100}%`;mark.textContent=ch==='H'?'钩子 H':ch==='K'?'卡片 K':ch==='尾'?'尾':'第'+ch+'章';$('chapters').append(mark);last=ch;}});
  updatePosition();
}
function renderSidebar(){
  const s=currentShot();if(!s)return;
  $('shotHeading').replaceChildren(document.createTextNode(s.id));const label=document.createElement('span');label.textContent=s.status==='none'?'未标记':s.status;$('shotHeading').append(label);
  $('shotTime').textContent=`${fmt(s.k0/30)} ~ ${fmt(s.k1/30)} · ${s.k1-s.k0} 帧`;$('shotVo').textContent=s.vo||'（本镜无口播）';
  $('versions').replaceChildren();for(const ver of s.versions){const b=document.createElement('button');b.textContent='v'+ver.v;b.classList.toggle('selected',s.current===ver.v);b.title=ver.source+' · '+ver.createdAt;b.onclick=safe(async()=>{await api(`/api/shots/${encodeURIComponent(s.id)}/current`,{v:ver.v});await refresh();entryVersion=ver.v;showingOld=false;await showShot(shotById(s.id));});$('versions').append(b);}
  const hasPrevious=Boolean(previous(s));$('compare').disabled=!hasPrevious;$('split').disabled=!hasPrevious;$('compare').classList.toggle('selected',showingOld);$('compare').textContent=showingOld?'C 当前版':'C 上一版';$('split').classList.toggle('selected',split);
  if(!hasPrevious&&split){split=false;$('comparePane').hidden=true;resizeCanvas();}
  $('reviewActions').hidden=s.status!=='待看';
}
function startReopen(id){pause();reopenTarget=id;$('reopenForm').hidden=false;$('reopenText').value='';$('reopenText').focus();}
async function noteStatus(id,status,text){await api(`/api/notes/${id}/status`,{status,text});await refresh();}
function renderNotes(){
  const list=state.notes.filter(n=>filter==='all'||(filter==='open'?n.status!=='通过':n.status==='待看')).sort((a,b)=>a.time-b.time);$('notes').replaceChildren();
  if(!list.length){const p=document.createElement('p');p.className='hint';p.textContent='暂无意见';$('notes').append(p);}
  for(const n of list){const a=document.createElement('article');a.className='note';a.dataset.status=n.status;a.tabIndex=0;
    const head=document.createElement('div');head.className='note-head';const dot=document.createElement('i');dot.className='status-dot';head.append(dot,document.createTextNode(`${n.id} · ${n.shot} · ${fmt(n.time)} · ${n.status}${n.scope==='global'?' · 全片同类':''}`));a.append(head);
    if(n.stage&&n.status!=='通过'){const pr=document.createElement('div');pr.className='progress';const ago=t=>{const m=Math.max(0,Math.round((Date.now()-Date.parse(t))/60000));return m<1?'刚刚':m+' 分钟前';};let s=`${n.owner?n.owner+' · ':''}${n.stage}（${ago(n.stageAt||n.claimedAt)}）`;if(n.eta&&n.status==='改中'){const left=Math.round((Date.parse(n.eta)-Date.now())/60000);s+=left>0?` · 预计还要 ${left} 分钟`:' · 已超预计时间';}if(n.claimedAt&&n.doneAt)s+=` · 共用 ${Math.max(1,Math.round((Date.parse(n.doneAt)-Date.parse(n.claimedAt))/60000))} 分钟`;pr.textContent=s;a.append(pr);}
    const p=document.createElement('p');p.textContent=n.text||'（圈注）';a.append(p);
    for(const r of n.replies||[]){const p=document.createElement('p');p.className='reply';p.textContent=(r.from==='codex'?'Codex：':['claude','manual'].includes(r.from)?'回复：':'补充：')+r.text;a.append(p);}
    const img=document.createElement('img');img.src=media(`notes/${n.id}/marked.png`);img.loading='lazy';img.alt=n.id+' 带圈注截图';a.append(img);
    const jump=()=>{window.dispatchEvent(new CustomEvent('review-note',{detail:n}));pause();seek(n.time);hoverNote=n;draw();screen.focus();};a.onclick=jump;a.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();jump();}};
    if(n.status==='待看'){const actions=document.createElement('div');actions.className='noteActions';for(const word of ['通过','再改']){const b=document.createElement('button');b.textContent=word;b.onclick=safe(async e=>{e.stopPropagation();if(word==='通过')await noteStatus(n.id,word);else{seek(n.time);startReopen(n.id);}});actions.append(b);}a.append(actions);}
    if(['改中','待改'].includes(n.status)&&!(n.owner==='Codex'&&n.status==='改中'&&!/没做成/.test(n.stage||''))){const actions=a.querySelector('.noteActions')||a.appendChild(Object.assign(document.createElement('div'),{className:'noteActions'}));const b=document.createElement('button');b.textContent='转给 Codex';b.title='让 Codex 改这一条，改完自动重渲';b.onclick=safe(async e=>{e.stopPropagation();await api(`/api/notes/${n.id}/codex`,{});toast(n.id+' 已交给 Codex');await refresh();});actions.append(b);}
    $('notes').append(a);
  }
}
function applyState(next){
  const old=state;state=next;
  if(old)for(const s of next.shots){const prev=old.shots.find(x=>x.id===s.id);if(prev&&s.versions.length>prev.versions.length){const latest=s.versions.at(-1);$('banner').textContent=`${s.id} 已更新到 v${latest.v}`;clearTimeout(bannerTimer);bannerTimer=setTimeout(()=>$('banner').textContent='',7000);}}
  renderTimeline();renderNotes();
  if(!currentId){const s=atTime(audio.currentTime);safe(()=>showShot(s,{newEntry:true}))();}
  else {const s=currentShot();renderSidebar();
    // An active playing shot keeps its entryVersion. New media starts on the
    // next entry. Paused users may inspect the update immediately.
    if(s&&s.current!==entryVersion&&!wantPlaying&&!entering){entryVersion=s.current;showingOld=false;safe(()=>showShot(s))();}
    if(!entering)prepareNext();
  }
}
async function refresh(){const res=await fetch('/api/state',{cache:'no-store'});if(!res.ok)throw Error('无法读取审片数据');applyState(await res.json());}
// Pointer capture makes dragging outside the timeline stable.
function timelineSeek(e){const r=$('timeline').getBoundingClientRect();seek(clamp((e.clientX-r.left)/r.width,0,1)*state.end);}
let dragging=false;$('timeline').addEventListener('pointerdown',e=>{if(!state)return;dragging=true;$('timeline').setPointerCapture(e.pointerId);timelineSeek(e);});$('timeline').addEventListener('pointermove',e=>{if(dragging)timelineSeek(e);});$('timeline').addEventListener('pointerup',e=>{dragging=false;if($('timeline').hasPointerCapture(e.pointerId))$('timeline').releasePointerCapture(e.pointerId);});$('timeline').addEventListener('pointercancel',()=>dragging=false);
$('play').onclick=togglePlay;$('loop').onclick=toggleLoop;$('compare').onclick=safe(compareToggle);
$('split').onclick=()=>{if(!previous(currentShot()))return;split=!split;renderSidebar();safe(updateComparison)();};
document.querySelectorAll('[data-speed]').forEach(b=>b.onclick=()=>{audio.playbackRate=Number(b.dataset.speed);syncVideos();document.querySelectorAll('[data-speed]').forEach(x=>x.classList.toggle('selected',x===b));screen.focus();});
document.querySelectorAll('[data-tool]').forEach(b=>b.onclick=()=>setTool(b.dataset.tool));$('undo').onclick=undo;$('clear').onclick=clear;
$('noteForm').onsubmit=e=>{e.preventDefault();safe(sendNote)();};$('noteText').onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();safe(sendNote)();}};
$('assignee').value=localStorage.getItem('assignee')==='codex'?'codex':'manual';$('assignee').onchange=e=>localStorage.setItem('assignee',e.target.value);
$('filter').onchange=e=>{filter=e.target.value;renderNotes();};
$('approve').onclick=safe(async()=>{await api(`/api/shots/${encodeURIComponent(currentId)}/status`,{status:'通过'});await refresh();screen.focus();});
$('revise').onclick=()=>{const notes=state.notes.filter(n=>n.shot===currentId&&n.status!=='通过');if(notes.length)startReopen('shot:'+currentId);else{$('noteText').focus();toast('请写补充要求并发送新意见');}};
async function submitReopen(){const text=$('reopenText').value.trim();if(!text){toast('请写补充要求');return;}if(reopenTarget.startsWith('shot:'))await api(`/api/shots/${encodeURIComponent(reopenTarget.slice(5))}/status`,{status:'再改',text});else await noteStatus(reopenTarget,'再改',text);$('reopenForm').hidden=true;await refresh();screen.focus();}
$('reopenForm').onsubmit=e=>{e.preventDefault();safe(submitReopen)();};$('reopenText').onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();safe(submitReopen)();}};
document.addEventListener('keydown',e=>{
  if(window.voiceKeys?.(e))return;
  const input=e.target.matches('input,textarea,select,[contenteditable=true]');
  if(e.key==='Escape'){clear();document.activeElement.blur();screen.focus();return;}
  if(input||e.ctrlKey||e.metaKey||e.altKey||!state)return;
  const key=e.key.toLowerCase();
  if([' ','arrowleft','arrowright','arrowup','arrowdown','l','c','1','2','3','4','z'].includes(key))e.preventDefault();
  if(key===' ')togglePlay();else if(key==='arrowleft'||key==='arrowright')frameStep((key==='arrowleft'?-1:1)*(e.shiftKey?30:1));else if(key==='arrowup')changeShot(-1);else if(key==='arrowdown')changeShot(1);else if(key==='l')toggleLoop();else if(key==='c')safe(compareToggle)();else if('1234'.includes(key)&&key.length===1)setTool(['ellipse','arrow','rect','pen'][Number(key)-1]);else if(key==='z')undo();
});
audio.addEventListener('ended',pause);audio.addEventListener('error',()=>toast('音频载入失败，请运行 rv audio'));audio.addEventListener('seeked',()=>{if(!entering)syncVideos(true);});
for(const v of [...videos,compareVideo])v.addEventListener('seeked',()=>{const target=v._pendingTime;v._pendingTime=undefined;if(target!==undefined&&Math.abs(v.currentTime-target)>.001)v.currentTime=target;});
new ResizeObserver(resizeCanvas).observe($('mainPane'));
$('releaseBtn').onclick=safe(async()=>{if(!confirm('通过这一版？\n所有镜头和意见都会标成「通过」，然后后台出整片成片。'))return;await api('/api/release',{});toast('已开始出成片');});
function showRelease(r){const el=$('releaseStatus'),b=$('releaseBtn');if(!r){el.textContent='';return;}el.textContent=(r.busy?'出片中：':'')+r.phase;b.disabled=!!r.busy;}
fetch('/api/features').then(r=>r.json()).then(features=>{$('releaseBtn').hidden=!features.release;}).catch(()=>{});
const events=new EventSource('/api/events');events.addEventListener('state',safe(e=>{{const st=JSON.parse(e.data);applyState(st);showRelease(st.release);}$('connection').textContent='实时连接';}));events.onopen=()=>$('connection').textContent='实时连接';events.onerror=()=>$('connection').textContent='连接中断，自动重连…';
safe(refresh)();requestAnimationFrame(tick);

setInterval(()=>{try{renderNotes();}catch(e){}},30000); // 刷新“几分钟前/预计还要”

window.reviewVoiceHost={events,time:()=>audio.currentTime,pause,toast,reloadAudio(){const t=audio.currentTime;pause();audio.src='/media/audio.m4a?voice='+Date.now();audio.load();audio.currentTime=t;}};
