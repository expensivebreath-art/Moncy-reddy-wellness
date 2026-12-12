/* Journal Hug 38: the original reader lives in its own CSS/animation context.
   All saved records stay in the existing Wellness cloud state. */
(()=>{
'use strict';
const journal=document.getElementById('journal'),frame=document.getElementById('moncyJournalFrame'),legacy=document.getElementById('moncyLegacyJournal'),gate=document.getElementById('moncyMaintenanceGate');
let settings={},ready=false,verified=false,active=false,wasOpen=false,mutating=false;
const app=document.getElementById('appView'),auth=document.getElementById('authView'),welcomeGate=document.getElementById('moncyWelcomeGate'),welcomeFrame=document.getElementById('moncyWelcomeFrame');
let welcomeResolved=false,welcomeLoading=false,welcomeTimer=0,welcomeCounted=false,letterInfo=null;
function copy(v){return JSON.parse(JSON.stringify(v))}
function projection(r){
 const date=r.createdAt||r.at||r.date||'';
 const photos=Array.isArray(r.photos)?r.photos.filter(p=>typeof p==='string'&&p.startsWith('data:image/')):[];
 const voices=Array.isArray(r.voices)?r.voices:[];
 const videos=Array.isArray(r.videos)?r.videos:[];
 return {id:String(r.id),title:r.title||'Untitled page',body:r.body||'',mood:r.mood||'',date,photos,voices,videos,leafStyle:r.leafStyle||null,sample:false};
}
function read(){return window.MoncyCloudReady?copy((state.journal||[]).filter(r=>r&&r.id).map(projection)):[]}
function same(a,b){return JSON.stringify(a)===JSON.stringify(b)}
async function recoveryStatus(){if(!window.MoncyCloudReady)return null;try{const {data,error}=await client.rpc('moncy_get_recovery_policy');return !error&&(data===true||data===false)?data:null}catch{return null}}
async function mutate(action,r,previous,expectedRecovery){
 if(active||!welcomeResolved||!window.MoncyCloudReady||mutating||!r||!['save','burn','bookmark'].includes(action))return false;
 mutating=true;
 try{
  // Refresh first, so an edit or burn never silently overwrites a newer cloud record.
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
   if(old&&Array.isArray(old.photos)){const nonInline=old.photos.filter(p=>typeof p!=='string'||!p.startsWith('data:image/'));newItem.photos.push(...nonInline)}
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
window.MoncyJournalBridge={read,mutate,recoveryStatus,config:()=>copy(settings),skin:()=>document.body.dataset.skin==='space'?'space':'bloom',canShowWelcome,welcomeShown,finishWelcome,exitHome};
welcomeGate.addEventListener('cancel',e=>{e.preventDefault();finishWelcome()});
welcomeFrame.addEventListener('error',()=>{if(welcomeLoading)finishWelcome()});
window.MoncyMaintenance={get active(){return active}};
const veil=document.getElementById('moncyJournalTransition');
let transitioning=false;
function fitJournal(){
 const shown=journal.classList.contains('active-view')&&window.MoncyCloudReady&&ready&&!active&&welcomeResolved;
 document.body.classList.toggle('journal-full-view',!!shown);
 document.documentElement.classList.toggle('journal-full-view',!!shown);
 if(shown){const vv=window.visualViewport;const height=vv&&Math.abs((vv.scale||1)-1)<.02?Math.min(window.innerHeight,vv.height):window.innerHeight;if(height>0)document.body.style.setProperty('--journal-viewport-height',Math.round(height)+'px');}else document.body.style.removeProperty('--journal-viewport-height');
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
   if(!frame.getAttribute('src'))frame.src='journal-hug38.html?v=hug38-9&mode=embedded';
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
