'use strict';
const el=id=>document.getElementById(id);
const params=new URLSearchParams(location.search);
const audio=el('audio'), dialog=el('zoom'), canvas=el('ink'), ctx=canvas.getContext('2d');
let board, boardId, base, selection, notes=[], strokes=[], line=null, activeBeat=-1, saving=false;
const clock=t=>Math.floor(t/60).toString().padStart(2,'0')+':'+(t%60).toFixed(2).padStart(5,'0');
function child(tag,parent,label,cls){
  const n=document.createElement(tag);
  if(label!==undefined)n.textContent=label;
  if(cls)n.className=cls;
  parent.append(n);
  return n;
}
async function read(url){const r=await fetch(url,{cache:'no-store'});if(!r.ok)throw Error('读取失败 '+r.status);return r.json();}
function prefix(b,i){return '['+board.title+' · '+boardId+' / '+board.variants[i]+' / '+clock(b.start)+']';}
function showHistory(){
  const {b,i}=selection;
  const previous=notes.filter(n=>n.shot===b.shot&&n.text.startsWith(prefix(b,i)));
  const history=el('history');history.replaceChildren();
  for(const n of previous){
    const link=child('a',history,n.id+'　'+(n.text.slice(prefix(b,i).length).trim()||'图片圈注')+' ↗');
    link.href='/media/notes/'+encodeURIComponent(n.id)+'/marked.png';link.target='_blank';link.rel='noopener';
    history.append(document.createTextNode('\n'));
  }
}
function openFrame(b,i,snapshot){
  audio.pause();document.querySelector('#motion video').pause();selection={b,i};const frame=b.frames[i];
  el('zoomTitle').textContent=board.variants[i]+' · '+b.vo;
  el('full').src=snapshot||base+encodeURIComponent(frame.file);el('full').alt=frame.caption;
  el('detail').textContent=clock(b.start)+'　'+frame.caption;
  el('message').value='';el('result').textContent='';strokes=[];line=null;draw();showHistory();dialog.showModal();
}
function renderMotion(m){
  const video=el('motion').querySelector('video'), controls=el('motionControls');
  video.src=base+encodeURIComponent(m.file);
  if(m.poster)video.poster=base+encodeURIComponent(m.poster);
  el('motion').hidden=false;
  function frameNow(){return Math.min(m.frames-1,Math.floor(video.currentTime*m.fps+0.0001));}
  function seekFrame(index){
    video.pause();
    video.currentTime=(Math.max(0,Math.min(m.frames-1,index))+.02)/m.fps;
  }
  function button(label,action){
    const btn=child('button',controls,label);btn.type='button';btn.onclick=action;btn.disabled=video.readyState<1;
  }
  for(const cue of m.cues||[])button(cue.label,()=>seekFrame(cue.frame));
  button('上一帧',()=>seekFrame(frameNow()-1));
  button('下一帧',()=>seekFrame(frameNow()+1));
  button('圈注当前帧',()=>{
    if(video.readyState<2)return;
    video.pause();
    const t=board.start+frameNow()/m.fps;
    const beat=board.beats.findLast(b=>b.start<=t)||board.beats[0];
    const capture=document.createElement('canvas');capture.width=video.videoWidth;capture.height=video.videoHeight;
    capture.getContext('2d').drawImage(video,0,0);
    openFrame({...beat,start:t,noteTime:t,frames:[{caption:'样片当前帧'}]},0,capture.toDataURL('image/png'));
  });
  const position=child('output',controls);
  const update=()=>{position.textContent=clock(board.start+frameNow()/m.fps);};
  video.addEventListener('loadedmetadata',()=>{for(const b of controls.querySelectorAll('button'))b.disabled=false;update();});
  video.addEventListener('timeupdate',update);video.addEventListener('seeked',update);
}
function render(){
  el('episode').textContent=board.episode||'';el('title').textContent=board.title;document.title=board.title+' · 审片台';
  if(board.motion)renderMotion(board.motion);
  if(board.stillPlayer){
    el('stillPlayer').hidden=false;
    const seek=el('stillSeek');
    seek.max=board.end-board.start;seek.hidden=false;
    seek.oninput=()=>{audio.currentTime=Number(seek.value);tick();};
    el('stillFrame').onclick=()=>openFrame(board.beats[activeBeat],0);
  }
  board.beats.forEach((b,index)=>{
    const section=child('section',el('beats'),undefined,'beat');section.id='beat-'+(index+1);
    const head=child('div',section,undefined,'beat-head');
    child('span',head,clock(b.start)+' – '+clock(b.end),'beat-time');child('h2',head,b.vo);
    const frames=child('div',section,undefined,'frames');frames.style.setProperty('--cols',Math.min(2,b.frames.length));
    b.frames.forEach((f,i)=>{
      const fig=child('figure',frames);child('h3',fig,board.variants[i]);
      const button=child('button',fig,undefined,'frame');button.type='button';button.setAttribute('aria-label','放大并圈注 '+board.variants[i]+' '+b.vo);
      const img=child('img',button);img.src=base+encodeURIComponent(f.file);img.alt=f.caption;button.onclick=()=>openFrame(b,i);child('figcaption',fig,f.caption);
    });
  });
  el('audioTools').hidden=!(board.audio||board.overview);
  if(board.overview){el('overview').href=base+encodeURIComponent(board.overview);el('overview').hidden=false;}
  if(board.audio){audio.src=base+encodeURIComponent(board.audio);tick();}else el('listen').hidden=true;
}
function tick(){
  const absolute=(board.start||0)+audio.currentTime;el('time').textContent=clock(absolute);
  if(board.stillPlayer)el('stillSeek').value=audio.currentTime;
  const index=board.beats.findLastIndex(b=>b.start<=absolute);
  if(index!==activeBeat&&board.stillPlayer&&index>=0){
    const b=board.beats[index], frame=b.frames[0];
    el('stillImage').src=base+encodeURIComponent(frame.file);
    el('stillImage').alt=frame.caption;
  }
  if(board.stillPlayer&&index>=0){
    const b=board.beats[index];
    const line=board.speech?.findLast(s=>s.start<=absolute&&absolute<s.end);
    const text=board.speech?(line?.text||(b.shot==='T'?'片名':'')):b.vo;
    const label=b.shot+(text?'　'+text:'');
    if(el('stillCue').textContent!==label)el('stillCue').textContent=label;
  }
  if(index!==activeBeat){document.querySelector('.beat.active')?.classList.remove('active');const beat=el('beat-'+(index+1));beat?.classList.add('active');if(beat&&!audio.paused&&!board.stillPlayer)beat.scrollIntoView({block:'nearest'});activeBeat=index;}
}
el('listen').onclick=async()=>{try{if(audio.paused){if(audio.ended)audio.currentTime=0;await audio.play();}else audio.pause();}catch(e){el('status').textContent=e.message;}};
let frameRequest;
function followAudio(){tick();if(!audio.paused)frameRequest=requestAnimationFrame(followAudio);}
audio.ontimeupdate=tick;audio.onseeked=tick;
audio.onplay=()=>{el('listen').textContent='暂停口播';if(board.stillPlayer)followAudio();};
audio.onpause=()=>{el('listen').textContent='播放这段口播';cancelAnimationFrame(frameRequest);};
el('close').onclick=()=>dialog.close();dialog.addEventListener('cancel',e=>{if(saving)e.preventDefault();});
function point(e){const r=canvas.getBoundingClientRect();const clamp=x=>Math.min(1,Math.max(0,x));return {x:clamp((e.clientX-r.left)/r.width),y:clamp((e.clientY-r.top)/r.height)};}
function paint(c,s){
  c.beginPath();s.points.forEach((p,i)=>{if(i)c.lineTo(p.x*c.canvas.width,p.y*c.canvas.height);else c.moveTo(p.x*c.canvas.width,p.y*c.canvas.height);});
  c.strokeStyle='#ff5949';c.lineWidth=c.canvas.width/320;c.lineCap='round';c.lineJoin='round';c.stroke();
}
function draw(){ctx.clearRect(0,0,canvas.width,canvas.height);strokes.forEach(s=>paint(ctx,s));}
canvas.onpointerdown=e=>{if(saving)return;canvas.setPointerCapture(e.pointerId);line={type:'pen',points:[point(e)]};strokes.push(line);};
canvas.onpointermove=e=>{if(line){line.points.push(point(e));draw();}};
canvas.onpointerup=e=>{if(line){line.points.push(point(e));line=null;draw();}};
canvas.onpointercancel=()=>{if(line)strokes.pop();line=null;draw();};
el('undo').onclick=()=>{if(!saving){strokes.pop();draw();}};
el('note').onsubmit=async e=>{
  e.preventDefault();if(saving)return;
  const message=el('message').value.trim();if(!message&&!strokes.length){el('result').textContent='写下意见或在图片上圈注';return;}
  saving=true;el('send').disabled=true;el('close').disabled=true;el('result').textContent='正在保存';
  try{
    const {b,i}=selection;
    const src=el('full');await src.decode();const out=document.createElement('canvas');out.width=1920;out.height=1080;const c=out.getContext('2d');c.drawImage(src,0,0,out.width,out.height);
    const frame=out.toDataURL('image/png');strokes.forEach(s=>paint(c,s));
    const payload={shot:b.shot,time:b.noteTime??b.start,scope:'shot',text:prefix(b,i)+' '+message,shapes:strokes,frame,marked:out.toDataURL('image/png')};
    const r=await fetch('/api/notes',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
    const n=await r.json();if(!r.ok)throw Error(n.error||'保存失败');notes.push(n);showHistory();strokes=[];line=null;draw();el('message').value='';el('result').textContent='已保存 '+n.id;
  }catch(err){el('result').textContent=err.message;}finally{saving=false;el('send').disabled=false;el('close').disabled=false;}
};
async function init(){
  const boards=await read('/api/boards');if(!boards.length){el('status').textContent='本期还没有静帧分镜。';return;}
  const set=el('sets');boards.forEach(b=>set.add(new Option(b.title,b.id)));set.hidden=boards.length<2;
  boardId=params.get('set')||boards[0].id;if(!boards.some(b=>b.id===boardId))throw Error('找不到这组静帧');
  set.value=boardId;set.onchange=()=>{location.search=new URLSearchParams({set:set.value});};
  base='/media/boards/'+encodeURIComponent(boardId)+'/';
  const [data,state]=await Promise.all([read(base+'board.json'),read('/api/state')]);board=data;notes=state.notes||[];render();
}
init().catch(e=>{el('status').textContent=e.message;});
