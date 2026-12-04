/* Shared, dependency-free sample model. read(startFrame, count) returns
   interleaved Float64 samples from the immutable base, never previous edits. */
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.VoiceModel=factory();})(typeof globalThis==='object'?globalThis:this,function(){
'use strict';
function S(t,sr=48000){const n=t*sr,f=Math.floor(n),d=n-f;return d===.5?(f%2?f+1:f):Math.round(n);}
function ensure(ok,msg){if(!ok)throw Error(msg);}
function validate(doc,{sampleRate=48000,frames=Infinity}={}){
 ensure(doc&&doc.version===1&&typeof doc.base==='string'&&Array.isArray(doc.edits),'编辑文件格式无效');
 const ids=new Set(),active=[];
 for(const e of doc.edits){
  ensure(e&&typeof e.id==='string'&&e.id.length>0&&!ids.has(e.id),'编辑 id 为空或重复');ids.add(e.id);
  ensure(typeof e.enabled==='boolean','enabled 必须是布尔值');
  ensure([e.w0,e.w1].every(Number.isFinite)&&e.w0>=0&&S(e.w1,sampleRate)<=frames&&S(e.w1,sampleRate)>S(e.w0,sampleRate),e.id+' 窗口越界或为空');
  ensure(Array.isArray(e.pieces)&&e.pieces.length>0&&e.pieces.length<=1000,'片段数量无效');
  const n=S(e.w1,sampleRate)-S(e.w0,sampleRate);let fixed=0,auto=0;
  for(const p of e.pieces){
   ensure(p&&((p.src!==undefined)!==(p.tone!==undefined)),'片段只能有 src 或 tone');
   if(p.src!==undefined){ensure(Array.isArray(p.src)&&p.src.length===2&&p.src.every(Number.isFinite)&&p.src[0]>=0&&S(p.src[1],sampleRate)<=frames&&S(p.src[1],sampleRate)>S(p.src[0],sampleRate),'来源越界或为空');const k=S(p.src[1],sampleRate)-S(p.src[0],sampleRate);fixed+=k;
    for(const f of ['fadeIn','fadeOut'])ensure(p[f]===undefined||(Number.isFinite(p[f])&&p[f]>=0&&p[f]<=.05&&S(p[f],sampleRate)<=k),'淡变须在 0–50 ms 且不超过片段长度');
    ensure(p.gainDb===undefined||(Number.isFinite(p.gainDb)&&p.gainDb>=-120&&p.gainDb<=36),'增益须为 -120..36 dB');
   }else if(p.tone==='auto')auto++;else{ensure(Number.isFinite(p.tone)&&p.tone>=0,'底噪时长无效');fixed+=S(p.tone,sampleRate);}
  }
  ensure(auto===1,e.id+' 必须恰有一个 auto 底噪');ensure(fixed<=n,e.id+' auto 底噪长度为负');
  ensure(e.postFadeIn===undefined||(Number.isFinite(e.postFadeIn)&&e.postFadeIn>=0&&e.postFadeIn<=.05&&S(e.w1,sampleRate)+S(e.postFadeIn,sampleRate)<=frames),'postFadeIn 越界或超过 50 ms');
  if(e.enabled)active.push(e);
 }
 active.sort((a,b)=>a.w0-b.w0);for(let i=1;i<active.length;i++)ensure(S(active[i].w0,sampleRate)>=S(active[i-1].w1,sampleRate)+S(active[i-1].postFadeIn||0,sampleRate),'编辑窗口或后淡入重叠');
 return doc;
}
function layout(e,sr=48000){const n=S(e.w1,sr)-S(e.w0,sr),fixed=e.pieces.reduce((s,p)=>s+(p.src?S(p.src[1],sr)-S(p.src[0],sr):p.tone==='auto'?0:S(p.tone,sr)),0);let pos=S(e.w0,sr);return e.pieces.map(p=>{const length=p.src?S(p.src[1],sr)-S(p.src[0],sr):p.tone==='auto'?n-fixed:S(p.tone,sr);const v={p,start:pos,length};pos+=length;return v;});}
function ramp(i,k,up){if(!k||i<0||i>=k)return 1;return k===1?(up?0:1):(up?i/(k-1):1-i/(k-1));}
function toneAt(t,c,tone,channels,sr){const L=tone.length/channels,xf=S(.02,sr),step=L-xf;let y=0;
 for(let q=Math.max(0,Math.floor((t-L)/step)+1);q<=Math.floor(t/step);q++){const i=t-q*step;if(i>=0&&i<L)y+=tone[i*channels+c]*ramp(i,xf,true)*ramp(i-(L-xf),xf,false);}
 return y;
}
async function renderRange(doc,start,count,{read,tone,channels=2,sampleRate=48000}){
 const end=start+count,out=Float64Array.from(await read(start,count));
 for(const e of doc.edits){if(!e.enabled)continue;const a=S(e.w0,sampleRate),b=S(e.w1,sampleRate),post=S(e.postFadeIn||0,sampleRate);
  if(end<=a||start>=b+post)continue;
  for(const {p,start:at,length} of layout(e,sampleRate)){const lo=Math.max(start,at),hi=Math.min(end,at+length);if(hi<=lo)continue;const offset=lo-at;
   const src=p.src?await read(S(p.src[0],sampleRate)+offset,hi-lo):null,fi=S(p.fadeIn||0,sampleRate),fo=S(p.fadeOut||0,sampleRate),gain=10**((p.gainDb||0)/20);
   for(let i=lo;i<hi;i++)for(let c=0;c<channels;c++){const j=i-at;out[(i-start)*channels+c]=src?src[(i-lo)*channels+c]*ramp(j,fi,true)*ramp(j-(length-fo),fo,false)*gain:toneAt(j,c,tone,channels,sampleRate);}
  }
  for(let i=Math.max(start,b);i<Math.min(end,b+post);i++)for(let c=0;c<channels;c++)out[(i-start)*channels+c]*=ramp(i-b,post,true);
 }
 return out;
}
// Plans use integer sample counts throughout, including compensation lengths.
function plan({kind,a,b,source,pause,delta=0,gainDb=0,fade=.005,id,note='',label=''},sr=48000){
 const A=S(a,sr),B=S(b,sr),D=B-A,F=Math.min(.05,Math.max(0,fade));ensure(D>0,'先选择一段口播');
 let w0=A,w1=B,pieces=[];const src=(x,y,extra={})=>{if(y>x)pieces.push({src:[x/sr,y/sr],fadeIn:Math.min(F,(y-x)/sr),fadeOut:Math.min(F,(y-x)/sr),...extra});};
 if(kind==='tone')pieces=[{tone:'auto'}];
 else if(kind==='gain'){src(A,B,{gainDb});pieces.push({tone:'auto'});}
 else if(kind==='move'){
  const d=S(delta,sr);ensure(d!==0&&Math.abs(d)<=S(.5,sr),'挪动范围为 ±0.5 s');
  w0=A-Math.abs(d);w1=B+Math.abs(d);ensure(w0>=0,'挪动越过开头');
  // A margin on both sides; shortening one quiet side creates space on the other.
  pieces=[{tone:d>0?2*Math.abs(d)/sr:0}];src(A,B);pieces.push({tone:'auto'});
 }else{
  const len=kind==='replace'?S(source[1],sr)-S(source[0],sr):0,diff=D-len;
  ensure(pause&&Number.isFinite(pause[0])&&Number.isFinite(pause[1]),'请选择补时停顿');const P=S(pause[0],sr),Q=S(pause[1],sr);
  ensure(Q<=A||P>=B,'停顿不能与目标重叠');ensure(Q-P+diff>=0,'停顿不够容纳时长差');
  if(Q<=A){w0=P;pieces.push({tone:'auto'});src(Q,A);if(kind==='replace')src(S(source[0],sr),S(source[1],sr));}
  else{w1=Q;if(kind==='replace')src(S(source[0],sr),S(source[1],sr));src(B,P);pieces.push({tone:'auto'});}
 }
 return {id,note,label:label||kind,enabled:true,w0:w0/sr,w1:w1/sr,postFadeIn:0,pieces};
}
function pauses(samples,start,{sampleRate=48000,channels=1,target=0,radius=4}={}){
 const hop=S(.01,sampleRate),result=[];let run=null;
 for(let i=0;i<samples.length/channels;i+=hop){let energy=0,n=Math.min(hop,samples.length/channels-i);for(let j=0;j<n;j++)for(let c=0;c<channels;c++)energy+=samples[(i+j)*channels+c]**2;const quiet=Math.sqrt(energy/(n*channels))<10**(-45/20);
  if(quiet&&run===null)run=i;if((!quiet||i+hop>=samples.length/channels)&&run!==null){const end=quiet?i+n:i;if(end-run>=S(.12,sampleRate)){const a=start+run/sampleRate,b=start+end/sampleRate;if(Math.abs((a+b)/2-target)<=radius)result.push([a,b]);}run=null;}
 }
 return result.sort((a,b)=>Math.abs((a[0]+a[1])/2-target)-Math.abs((b[0]+b[1])/2-target));
}
function zero(samples,index,radius=240,channels=1){let best=index,score=Infinity;for(let i=Math.max(1,index-radius);i<Math.min(samples.length/channels,index+radius);i++){const a=samples[(i-1)*channels],b=samples[i*channels];if(a*b<=0&&Math.abs(i-index)<score){best=i;score=Math.abs(i-index);}}return best;}
return {S,validate,layout,renderRange,plan,pauses,zero,ramp};
});
