/* Journal Hug 38: the original reader lives in its own CSS/animation context.
   All saved records stay in the existing Wellness cloud state. */
(()=>{
'use strict';
const journal=document.getElementById('journal'),frame=document.getElementById('moncyJournalFrame'),legacy=document.getElementById('moncyLegacyJournal'),gate=document.getElementById('moncyMaintenanceGate');
let settings={},ready=false,verified=false,active=false,wasOpen=false,mutating=false;
const app=document.getElementById('appView'),auth=document.getElementById('authView'),welcomeGate=document.getElementById('moncyWelcomeGate'),welcomeFrame=document.getElementById('moncyWelcomeFrame');
let welcomeResolved=false,welcomeLoading=false,welcomeTimer=0,welcomeCounted=false,letterInfo=null;
function copy(v){return JSON.parse(JSON.stringify(v))}
// Keep older attachments in their original fields. Expose a read-only compatibility view.
function legacyAttachments(r){
 const list=[],seen=new Set();
 function add(kind,src,name){if(typeof src!=='string'||!src)return;if(seen.has(src))return;seen.add(src);list.push({kind,src,name:typeof name==='string'?name:''});}
 const allPhotos=Array.isArray(r.photos)?r.photos:[];
 const editablePhotos=allPhotos.filter(p=>typeof p==='string'&&p.startsWith('data:image/')).slice(0,6);
 for(const p of editablePhotos)seen.add(p);
 for(const p of allPhotos){if(typeof p==='string')add('image',p);else if(p&&typeof p==='object')add('image',p.url||p.src,p.name);}
 if(typeof r.photo==='string')add('image',r.photo);
 if(typeof r.audio==='string')add('audio',r.audio);
 for(const m of Array.isArray(r.media)?r.media:[]){if(!m||typeof m!=='object')continue;const kind=String(m.type||'').split('/')[0];add(['image','audio','video'].includes(kind)?kind:'file',m.url||m.src,m.name);}
 const voiceItems=Array.isArray(r.voices)?r.voices:[];
 const videoItems=Array.isArray(r.videos)?r.videos:[];
 const voiceOK=v=>typeof v?.src==='string'&&v.src.length<=650000&&/^data:(?:audio\/[\w.+-]+|video\/(?:webm|mp4|ogg));base64,[A-Za-z0-9+/=]+$/i.test(v.src);
 const videoOK=v=>typeof v?.src==='string'&&v.src.length<=820000&&/^data:video\/(?:webm|mp4|quicktime|ogg|3gpp);base64,[A-Za-z0-9+/=]+$/i.test(v.src)&&Number(v.seconds)>0&&Number(v.seconds)<=8.5;
 const voices=voiceItems.filter(voiceOK).slice(0,3),videos=videoItems.filter(videoOK).slice(0,2);
 for(const v of [...voices,...videos])seen.add(v.src);
 for(const v of voiceItems)add('audio',v?.src||v?.url,v?.name);
 for(const v of videoItems)add('video',v?.src||v?.url,v?.name);
 return {photos:editablePhotos,voices,videos,legacy:list};
}
function projection(r){
 const date=r.createdAt||r.at||r.date||'';
 const {photos,voices,videos,legacy}=legacyAttachments(r);
 return {id:String(r.id),title:r.title||'Untitled page',body:r.body||'',mood:r.mood||'',date,photos,voices,videos,legacy,location:typeof r.location==='string'?r.location:'',leafStyle:r.leafStyle||null,sample:false};
}
function version(){return window.MoncyCloudReady?lastAppliedUpdatedAt:null}
function read(){return window.MoncyCloudReady?copy((state.journal||[]).filter(r=>r&&r.id).map(projection)):[]}
function same(a,b){return JSON.stringify(a)===JSON.stringify(b)}
function retainUneditable(raw,editable,next){const chosen=new Set(editable);return [...next,...(Array.isArray(raw)?raw.filter(v=>!chosen.has(v)):[])];}
async function recoveryStatus(){if(!window.MoncyCloudReady)return null;try{const {data,error}=await client.rpc('moncy_get_recovery_policy');return !error&&(data===true||data===false)?data:null}catch{return null}}
async function mutate(action,r,previous,expectedRecovery){
 if(active||!welcomeResolved||!window.MoncyCloudReady||mutating||!r||!['save','burn','bookmark'].includes(action))return false;
 mutating=true;
 try{
  // Refresh first, so an edit or burn never silently overwrites a newer cloud record.
  await saveQueue;
  if(saveInProgress)return false;
  await refreshSharedState();
  if(active||saveInProgress)return false;
  if(action==='burn'){const policy=await recoveryStatus();if(policy===null||policy!==expectedRecovery)return false;}
  if(active||saveInProgress)return false;
  const before=state.journal||[],old=before.find(x=>String(x.id)===r.id);
  if(previous?!old||!same(projection(old),previous):!!old)return false;
  if(action!=='save'&&!old)return false;
  let next;
  if(action==='burn')next=before.filter(x=>String(x.id)!==r.id);
  else if(action==='bookmark')next=before.map(x=>x===old?{...x,leafStyle:copy(r.leafStyle)}:x);
  else{
   const stamp=new Date().toISOString(),newItem=old?{...old}:{id:r.id,createdAt:stamp,timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone,date:today(),prompt:'',location:'',audio:'',media:[]};
   Object.assign(newItem,{title:r.title,body:r.body,mood:r.mood,photos:copy(r.photos||[]),voices:copy(r.voices||[]),videos:copy(r.videos||[]),leafStyle:copy(r.leafStyle),updatedAt:stamp});
   // Keep attachments the demo cannot display (legacy media, audio, location, and original dates).
   if(old){const oldView=legacyAttachments(old);newItem.photos=retainUneditable(old.photos,oldView.photos,newItem.photos);newItem.voices=retainUneditable(old.voices,oldView.voices,newItem.voices);newItem.videos=retainUneditable(old.videos,oldView.videos,newItem.videos);}
   next=old?before.map(x=>x===old?newItem:x):[...before,newItem];
  }
  state.journal=next;
  const ok=await saveState(undefined,{quiet:true});
  if(!ok&&state.journal===next)state.journal=before;
  return !!ok;
 }catch(e){console.warn('Journal cloud operation could not complete',e);return false}
 finally{mutating=false}
}
function canShowWelcome(source){return !active&&!welcomeResolved&&welcomeLoading&&verified&&source===welcomeFrame.contentWindow;}
function finishWelcome(source){if(source&&source!==welcomeFrame.contentWindow)return;clearTimeout(welcomeTimer);welcomeResolved=true;welcomeLoading=false;if(welcomeGate.open)welcomeGate.close();welcomeGate.hidden=true;welcomeFrame.removeAttribute('src');app.removeAttribute('data-welcome-pending');app.inert=active;syncFrame();}
function welcomeShown(source){if(!canShowWelcome(source)||welcomeCounted)return;clearTimeout(welcomeTimer);welcomeCounted=true;const {key,seen}=letterInfo;try{localStorage.setItem(key,JSON.stringify({count:seen.count+1,at:Date.now()}))}catch{}}
function beginWelcome(){
 if(welcomeResolved)return;
 if(active){finishWelcome();return;}
 if(!ready||!window.MoncyCloudReady||welcomeLoading)return;
 if(!verified){finishWelcome();return;}
 const max=Number.isSafeInteger(settings.letterMax)?settings.letterMax:1,days=Number.isSafeInteger(settings.letterDays)?settings.letterDays:0,key='moncy-wellness-letter-count-'+(settings.letterEpoch||'1');
 let seen={count:0,at:0};try{const v=JSON.parse(localStorage.getItem(key)||'null');if(v&&Number.isFinite(v.count)&&Number.isFinite(v.at))seen=v}catch{}
 if(max===0||(max!==-1&&seen.count>=max)||Date.now()-seen.at<days*86400000){finishWelcome();return;}
 letterInfo={key,seen};welcomeLoading=true;app.inert=true;welcomeGate.hidden=false;welcomeGate.showModal();welcomeFrame.src='journal-hug38.html?v=hug38-2&mode=welcome';
 welcomeTimer=setTimeout(()=>{if(!welcomeCounted)finishWelcome()},15000);
}
window.MoncyJournalBridge={read,version,mutate,recoveryStatus,config:()=>copy(settings),skin:()=>document.body.dataset.skin==='space'?'space':'bloom',canShowWelcome,welcomeShown,finishWelcome,exitHome,writingFocus};
welcomeGate.addEventListener('cancel',e=>{e.preventDefault();finishWelcome()});
welcomeFrame.addEventListener('error',()=>{if(welcomeLoading)finishWelcome()});
window.MoncyMaintenance={get active(){return active}};
const veil=document.getElementById('moncyJournalTransition');
let transitioning=false,writing=false,writingPaper='',previousThemeColor=null;
const butterflyStyle=document.createElement('style');butterflyStyle.id='moncy-butterfly-transition-v2';butterflyStyle.textContent="#moncyJournalTransition[data-scene=butterfly]{background:radial-gradient(ellipse at 50% 36%,#45233d 0%,#251526 44%,#100e1b 100%);transition:opacity .32s ease,visibility 0s}#moncyJournalTransition[data-scene=butterfly][data-palette=space]{background:radial-gradient(ellipse at 50% 36%,#263455,#161c33 42%,#080b18 100%)}#moncyJournalTransition[data-scene=butterfly].is-revealing{opacity:0;transition:opacity .65s cubic-bezier(.2,.7,.3,1)}.bt-scene{display:none;position:absolute;inset:0;overflow:hidden;pointer-events:none;isolation:isolate}#moncyJournalTransition[data-scene=butterfly] .bt-scene{display:block}.bt-haze{position:absolute;inset:-15%;background:radial-gradient(ellipse at 22% 32%,#bd709831,transparent 46%),radial-gradient(ellipse at 74% 52%,#d0a36b23,transparent 46%);filter:blur(24px);animation:btHaze 6s ease-in-out infinite alternate}.bt-dust{position:absolute;inset:0;width:100%;height:100%}.bt-fly{position:absolute;left:0;top:0;width:clamp(100px,17vmin,172px);aspect-ratio:1;will-change:transform;filter:drop-shadow(0 0 11px #f8cb9770) drop-shadow(0 0 25px #eb9c9d40)}.bt-fly svg{width:100%;height:100%;overflow:visible}.bt-wing-l,.bt-wing-r{transform-origin:0px 0px;transform-box:view-box;animation:btFlapL .45s ease-in-out infinite alternate}.bt-wing-r{animation-name:btFlapR}.bt-portal{position:absolute;left:50%;top:43%;width:clamp(180px,48vmin,430px);aspect-ratio:1;transform:translate(-50%,-50%);opacity:0;transition:opacity .65s ease}.bt-portal i{position:absolute;inset:0;border:1px solid #f7d8a85e;border-radius:50%;box-shadow:0 0 30px #d6a16c21,inset 0 0 30px #d6a16c14;animation:btRing 2.6s ease-in-out infinite}.bt-portal i:nth-child(2){inset:6%;border-style:dashed;animation-delay:-.7s}.bt-portal i:nth-child(3){inset:13%;border-color:#f7d8a82b;animation-delay:-1.3s}.bt-scene.bt-arrived .bt-portal{opacity:1}.bt-letter{position:absolute;top:68%;left:50%;width:min(90%,430px);text-align:center;transform:translate(-50%,12px);opacity:0;transition:opacity .6s ease,transform .75s ease;color:#f8e6d3;text-shadow:0 2px 22px #09070e}.bt-scene.bt-arrived .bt-letter{opacity:1;transform:translate(-50%,0)}.bt-letter span{display:block;color:#e8c38e;font-size:16px;margin-bottom:10px}.bt-letter small{font:500 10px/1.4 system-ui,sans-serif;letter-spacing:.31em;color:#d5b691}.bt-letter p{font:italic clamp(24px,5.5vmin,38px)/1.18 Georgia,serif;margin:12px 0 18px}.bt-rule{height:1px;width:86px;margin:auto;background:linear-gradient(90deg,transparent,#f8d7aa,transparent)}@keyframes btFlapL{from{transform:scaleX(1) rotate(-3deg)}to{transform:scaleX(.35) rotate(5deg)}}@keyframes btFlapR{from{transform:scaleX(-1) rotate(-3deg)}to{transform:scaleX(-.35) rotate(5deg)}}@keyframes btRing{0%,100%{transform:scale(.97);opacity:.5}50%{transform:scale(1.04);opacity:1}}@keyframes btHaze{to{transform:translate(4%,-3%) scale(1.12)}}.bt-scene.bt-finishing .bt-portal{transform:translate(-50%,-50%) scale(1.4);transition:transform .65s ease,opacity .65s ease;opacity:0}.bt-scene.bt-finishing .bt-letter{opacity:0;transform:translate(-50%,-10px)}@media(prefers-reduced-motion:reduce){.bt-scene *{animation:none!important;transition:none!important}}";document.head.append(butterflyStyle);veil.style.zIndex='2147483000';
veil.insertAdjacentHTML('beforeend',"<div class=\"bt-scene\"><div class=\"bt-haze\"></div><canvas class=\"bt-dust\"></canvas><div class=\"bt-portal\"><i></i><i></i><i></i></div><div class=\"bt-fly\"><svg viewBox=\"-150 -125 300 250\" xmlns=\"http://www.w3.org/2000/svg\"><defs><linearGradient id=\"btWing\" x1=\"0\" y1=\"0\" x2=\"1\" y2=\"1\"><stop stop-color=\"#fce7bd\"/><stop offset=\".23\" stop-color=\"#e8b9a9\"/><stop offset=\".48\" stop-color=\"#a75579\"/><stop offset=\".78\" stop-color=\"#612c50\"/><stop offset=\"1\" stop-color=\"#301b43\"/></linearGradient><linearGradient id=\"btSheen\"><stop stop-color=\"#fff5d7\"/><stop offset=\"1\" stop-color=\"#ffd3b3\" stop-opacity=\"0\"/></linearGradient></defs><g class=\"bt-wing-l\"><path d=\"M0 0 C-27 -55 -95 -96 -116 -65 C-141 -30 -101 9 -47 26 C-98 12 -122 43 -98 76 C-70 112 -19 63 0 0Z\" fill=\"url(#btWing)\" stroke=\"#f6d59a\" stroke-width=\"1.15\"/><path d=\"M-5 -3 Q-36 -63 -106 -68 M-5 0 Q-69 -46 -116 -33 M-6 5 Q-65 -10 -105 1 M-5 9 Q-58 35 -93 66 M-5 12 Q-27 62 -56 77\" fill=\"none\" stroke=\"#fce0ac\" stroke-width=\".9\" opacity=\".73\"/><path d=\"M-112 -59 Q-92 -82 -55 -56 Q-23 -35 -5 -6 Q-42 -40 -78 -45Z\" fill=\"url(#btSheen)\" opacity=\".8\"/><path d=\"M-101 45 Q-79 68 -62 66 Q-39 49 -18 23 Q-42 75 -74 83 Q-97 77 -101 45Z\" fill=\"#f4b6ad\" opacity=\".3\"/><g fill=\"#ffe5b9\"><circle cx=\"-108\" cy=\"-49\" r=\"2.5\"/><circle cx=\"-115\" cy=\"-35\" r=\"1.7\"/><circle cx=\"-109\" cy=\"-19\" r=\"2\"/><circle cx=\"-97\" cy=\"57\" r=\"2\"/><circle cx=\"-83\" cy=\"73\" r=\"1.7\"/><circle cx=\"-68\" cy=\"76\" r=\"1.4\"/></g></g><g class=\"bt-wing-r\" transform=\"scale(-1 1)\"><path d=\"M0 0 C-27 -55 -95 -96 -116 -65 C-141 -30 -101 9 -47 26 C-98 12 -122 43 -98 76 C-70 112 -19 63 0 0Z\" fill=\"url(#btWing)\" stroke=\"#f6d59a\" stroke-width=\"1.15\"/><path d=\"M-5 -3 Q-36 -63 -106 -68 M-5 0 Q-69 -46 -116 -33 M-6 5 Q-65 -10 -105 1 M-5 9 Q-58 35 -93 66 M-5 12 Q-27 62 -56 77\" fill=\"none\" stroke=\"#fce0ac\" stroke-width=\".9\" opacity=\".73\"/><path d=\"M-112 -59 Q-92 -82 -55 -56 Q-23 -35 -5 -6 Q-42 -40 -78 -45Z\" fill=\"url(#btSheen)\" opacity=\".8\"/><path d=\"M-101 45 Q-79 68 -62 66 Q-39 49 -18 23 Q-42 75 -74 83 Q-97 77 -101 45Z\" fill=\"#f4b6ad\" opacity=\".3\"/><g fill=\"#ffe5b9\"><circle cx=\"-108\" cy=\"-49\" r=\"2.5\"/><circle cx=\"-115\" cy=\"-35\" r=\"1.7\"/><circle cx=\"-109\" cy=\"-19\" r=\"2\"/><circle cx=\"-97\" cy=\"57\" r=\"2\"/><circle cx=\"-83\" cy=\"73\" r=\"1.7\"/><circle cx=\"-68\" cy=\"76\" r=\"1.4\"/></g></g><path d=\"M0 -20 Q-12 -41 -22 -44 M0 -20 Q12 -41 22 -44\" fill=\"none\" stroke=\"#f9d9a2\" stroke-width=\"1.6\" stroke-linecap=\"round\"/><ellipse cy=\"8\" rx=\"4\" ry=\"26\" fill=\"#e8c396\"/><ellipse cy=\"-19\" rx=\"5\" ry=\"6\" fill=\"#f7e1b6\"/></svg></div><div class=\"bt-letter\"><span>✦</span><small>MONCY’S JOURNAL</small><p>Follow the light<br>back to yourself.</p><div class=\"bt-rule\"></div></div></div>");
const bt=veil.querySelector('.bt-scene'),btCanvas=bt.querySelector('canvas'),btFly=bt.querySelector('.bt-fly');
let btRAF=0,btStart=0,btLast=0,btPoints=[],btPrev=null,btW=1,btH=1,btRatio=1,btCtx=null,btFinishing=false,btFinishAt=0;
function stopButterfly(){cancelAnimationFrame(btRAF);btRAF=0;btPoints=[];btPrev=null;bt.classList.remove('bt-arrived','bt-finishing');btCtx?.clearRect(0,0,btW,btH);}
function butterflyFrame(now){
 const w=Math.max(1,veil.clientWidth),h=Math.max(1,veil.clientHeight);
 if(w!==btW||h!==btH||!btCtx){btW=w;btH=h;btRatio=Math.min(1.5,devicePixelRatio||1);btCanvas.width=Math.round(w*btRatio);btCanvas.height=Math.round(h*btRatio);btCtx=btCanvas.getContext('2d');if(!btCtx)return;btCtx.setTransform(btRatio,0,0,btRatio,0,0);btPrev=null;}
 const t=(now-btStart)/1000,dt=Math.min(.05,(now-btLast)/1000||.016);btLast=now;
 const p=Math.min(1,t/1.55),ease=p*p*(3-2*p),rx=Math.min(w*.31,180),ry=Math.min(h*.12,90);
 let x,y;
 if(p<1){x=w*(-.13+.63*ease)+Math.sin(p*Math.PI*2)*rx*.45;y=h*(.74-.31*ease)-Math.sin(p*Math.PI)*ry*1.7;}
 else{const a=(t-1.55)*1.15;x=w*.5+Math.sin(a)*rx*.43;y=h*.43-Math.sin(a*2)*ry*.48;}
 if(btFinishing){const f=Math.min(1,(now-btFinishAt)/650);x+=w*.22*f;y-=h*.25*f;}
 const angle=btPrev?Math.max(-32,Math.min(32,(x-btPrev.x)*3)):12;btFly.style.transform='translate3d('+x+'px,'+y+'px,0) translate(-50%,-50%) rotate('+angle+'deg) scale('+(0.72+.28*ease)+')';
 if(btPrev){const d=Math.hypot(x-btPrev.x,y-btPrev.y),n=Math.min(8,Math.max(2,Math.ceil(d/3)));for(let i=0;i<n;i++){const k=i/n;btPoints.push({x:btPrev.x+(x-btPrev.x)*k+(Math.random()-.5)*13,y:btPrev.y+(y-btPrev.y)*k+(Math.random()-.5)*13,vx:(Math.random()-.5)*23,vy:-8-Math.random()*24,age:0,life:.65+Math.random()*1.4,r:.6+Math.random()*2.1,star:Math.random()<.12});}}
 btPrev={x,y};if(btPoints.length>330)btPoints.splice(0,btPoints.length-330);
 const c=btCtx;c.clearRect(0,0,w,h);c.globalCompositeOperation='lighter';
 for(let i=0;i<42;i++){const xx=(Math.sin(i*91.7)*.5+.5)*w,yy=(Math.cos(i*31.2)*.5+.5)*h,a=(.14+.20*Math.sin(t*.75+i)**2);c.fillStyle='rgba(242,213,177,'+a+')';c.beginPath();c.arc(xx,yy, .45+(i%3)*.24,0,Math.PI*2);c.fill();}
 btPoints=btPoints.filter(o=>{o.age+=dt;if(o.age>=o.life)return false;o.x+=o.vx*dt;o.y+=o.vy*dt;const a=(1-o.age/o.life)**1.5,rad=o.r*(1+o.age*.2);c.fillStyle='rgba(244,190,111,'+(a*.18)+')';c.beginPath();c.arc(o.x,o.y,rad*3,0,Math.PI*2);c.fill();c.fillStyle='rgba(255,232,190,'+(a*.9)+')';c.beginPath();c.arc(o.x,o.y,rad,0,Math.PI*2);c.fill();if(o.star){c.strokeStyle='rgba(255,234,191,'+a+')';c.lineWidth=.65;c.beginPath();c.moveTo(o.x-rad*3,o.y);c.lineTo(o.x+rad*3,o.y);c.moveTo(o.x,o.y-rad*3);c.lineTo(o.x,o.y+rad*3);c.stroke();}return true;});c.globalCompositeOperation='source-over';
 if(t>1.10)bt.classList.add('bt-arrived');btRAF=requestAnimationFrame(butterflyFrame);
}
function startButterfly(){stopButterfly();btStart=btLast=performance.now();btFinishing=false;btRAF=requestAnimationFrame(butterflyFrame);}

const themeMeta=document.querySelector('meta[name="theme-color"]');
function setWritingAppearance(on){
 document.body.classList.toggle('journal-writing',on);
 document.documentElement.classList.toggle('journal-writing',on);
 if(on){
  const color=writingPaper||(document.body.dataset.skin==='space'?'#f3ede5':'#fbefd9');
  document.documentElement.style.setProperty('--journal-writing-paper',color);
  if(themeMeta){if(previousThemeColor===null)previousThemeColor=themeMeta.getAttribute('content')||'';themeMeta.setAttribute('content',color);}
 }else{
  document.documentElement.style.removeProperty('--journal-writing-paper');
  if(themeMeta&&previousThemeColor!==null){themeMeta.setAttribute('content',previousThemeColor);previousThemeColor=null;}
 }
}
function writingFocus(source,on,color){
 if(source!==frame.contentWindow||!journal.classList.contains('active-view')||active||!welcomeResolved)return false;
 writing=!!on;
 writingPaper=typeof color==='string'&&/^#[0-9a-f]{6}$/i.test(color.trim())?color.trim():'';
 fitJournal();return true;
}
function fitJournal(){
 const shown=journal.classList.contains('active-view')&&window.MoncyCloudReady&&ready&&!active&&welcomeResolved;
 document.body.classList.toggle('journal-full-view',!!shown);
 document.documentElement.classList.toggle('journal-full-view',!!shown);
 if(!shown)writing=false;
 const editing=!!shown&&writing&&window.matchMedia('(max-width: 800px), (pointer: coarse)').matches;
 setWritingAppearance(editing);
 if(shown){
  const vv=window.visualViewport,unzoomed=vv&&Math.abs((vv.scale||1)-1)<.02;
  const layout=window.innerHeight,visible=unzoomed?Math.min(layout,vv.height):layout;
  // Keep the actual diary at its layout height. On overlay keyboards the real
  // paper, including its content, continues behind the native keyboard.
  // The visual viewport is only used as a scroll/caret boundary, not a clip.
  const height=editing?layout:visible;
  if(height>0)document.body.style.setProperty('--journal-viewport-height',Math.round(height)+'px');
  try{
   const rect=frame.getBoundingClientRect(),offset=unzoomed?(vv.offsetTop||0):0;
   const top=Math.max(0,offset-rect.top);
   const bottom=Math.min(height,offset+visible-rect.top);
   frame.contentWindow.MoncyJournalPage?.setKeyboardViewport(editing&&bottom>top?Math.round(bottom):null,Math.round(top));
  }catch{}
 }else{
  document.body.style.removeProperty('--journal-viewport-height');
  try{frame.contentWindow.MoncyJournalPage?.setKeyboardViewport(null)}catch{}
 }
}
function exitHome(source){
 if(source!==frame.contentWindow||active||!journal.classList.contains('active-view'))return false;
 switchView('home');return true;
}
window.MoncyJournalTransition=(id,commit)=>{
 const inJournal=journal.classList.contains('active-view');
 if(transitioning)return true;
 if(!window.MoncyCloudReady||!ready||active||!welcomeResolved||inJournal===(id==='journal')||window.matchMedia('(prefers-reduced-motion:reduce)').matches)return false;
 transitioning=true;
 if(id==='journal'){
  veil.dataset.scene='butterfly';veil.dataset.palette=document.body.dataset.skin==='space'?'space':'bloom';veil.dataset.direction='enter';veil.classList.remove('is-revealing');veil.classList.add('is-covering');btFly.style.transform='translate3d(-100px,60vh,0)';startButterfly();
  const start=performance.now();let done=false,poll=0,deadline=0;
  function finish(){if(done)return;done=true;clearInterval(poll);clearTimeout(deadline);btFinishing=true;btFinishAt=performance.now();bt.classList.add('bt-finishing');veil.classList.remove('is-covering');veil.classList.add('is-revealing');setTimeout(()=>{stopButterfly();veil.classList.remove('is-revealing');delete veil.dataset.scene;delete veil.dataset.palette;delete veil.dataset.direction;transitioning=false;},680);}
  setTimeout(()=>{if(active){finish();return;}try{commit();syncFrame();}catch(err){console.warn('Journal navigation issue',err);finish();return;}
   function check(){if(active){finish();return;}let loaded=false;try{loaded=!!frame.contentWindow.MoncyJournalPage&&frame.contentDocument.readyState==='complete';}catch{}if(loaded&&performance.now()-start>=2300)finish();}
   poll=setInterval(check,90);deadline=setTimeout(finish,12000);check();
  },340);
  return true;
 }
 const scene=document.body.dataset.skin==='space'?'space':'bloom';
 const sceneDuration=scene==='space'?1380:1040;
 veil.dataset.scene=scene;
 veil.dataset.direction=id==='journal'?'enter':'exit';
 veil.classList.add('is-covering');
 setTimeout(()=>{
  let revealed=false,loadTimer=0;
  function reveal(){
   if(revealed)return;revealed=true;clearTimeout(loadTimer);frame.removeEventListener('load',reveal);
   veil.classList.remove('is-covering');veil.classList.add('is-revealing');
   setTimeout(()=>{veil.classList.remove('is-revealing');delete veil.dataset.scene;delete veil.dataset.direction;transitioning=false;if(id==='home'&&!active)app.querySelector('#nav [data-view="home"]')?.focus({preventScroll:true});},450);
  }
  if(active){reveal();return;}
  const firstOpen=id==='journal'&&!frame.getAttribute('src');
  if(firstOpen){frame.addEventListener('load',reveal,{once:true});loadTimer=setTimeout(reveal,1400);}
  try{commit();syncFrame();}catch(err){console.warn('Journal navigation issue',err);reveal();return;}
  if(!firstOpen)requestAnimationFrame(()=>requestAnimationFrame(reveal));
 },sceneDuration);
 return true;
};
function syncFrame(){
 fitJournal();
 const open=journal.classList.contains('active-view')&&window.MoncyCloudReady&&ready&&!active&&welcomeResolved;
 if(open&&!wasOpen){
   if(!frame.getAttribute('src'))frame.src='journal-hug38.html?v=burn-paint-2&mode=embedded';
   else try{frame.contentWindow.MoncyJournalPage?.opened()}catch{}
 }
 wasOpen=open;
}
function apply(next,confirmed=true){
 settings=next||{};ready=true;verified=confirmed;active=settings.maintenance===true;
 gate.hidden=!active;
 if(active&&!welcomeResolved)finishWelcome();
 app.inert=active||!welcomeResolved;auth.inert=active;
 document.getElementById('moncyMaintenanceMessage').textContent=settings.maintenanceMessage||'A little care is being added to your space. Please come back shortly.';
 if(active){
  if(!gate.open&&!document.getElementById('moncyAdmin').open)gate.showModal();
 }else if(gate.open)gate.close();
 beginWelcome();syncFrame();
}
window.MoncyApplyJournalSettings=apply;
if(window.MoncyPublishedConfig)apply(window.MoncyPublishedConfig,window.MoncyPublishedConfigVerified!==false);
gate.addEventListener('cancel',e=>e.preventDefault());
document.getElementById('moncyAdmin').addEventListener('close',()=>{if(active&&!gate.open)gate.showModal()});
document.getElementById('moncyMaintenanceAdmin').addEventListener('click',()=>document.getElementById('openMoncyAdmin').click());
new MutationObserver(syncFrame).observe(journal,{attributes:true,attributeFilter:['class']});
window.addEventListener('moncy-cloud-ready',()=>{beginWelcome();syncFrame()});
if(window.MoncyCloudReady){beginWelcome();syncFrame();}
window.addEventListener('resize',fitJournal);
window.visualViewport?.addEventListener('resize',fitJournal);
new MutationObserver(()=>{if(wasOpen)try{frame.contentWindow.MoncyJournalPage?.setTheme(window.MoncyJournalBridge.skin())}catch{}}).observe(document.body,{attributes:true,attributeFilter:['data-skin']});
window.addEventListener('focus',()=>{if(wasOpen)try{frame.contentWindow.MoncyJournalPage?.refresh()}catch{}});
setInterval(()=>{if(wasOpen)try{frame.contentWindow.MoncyJournalPage?.refresh()}catch{}},15000);
// Legacy markup remains mounted for existing modules, but is not visible.
legacy.hidden=true;
})();
