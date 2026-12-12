/* Journal Hug 38: the original reader lives in its own CSS/animation context.
   All saved records stay in the existing Wellness cloud state. */
(()=>{
'use strict';
const journal=document.getElementById('journal'),frame=document.getElementById('moncyJournalFrame'),legacy=document.getElementById('moncyLegacyJournal'),gate=document.getElementById('moncyMaintenanceGate');
let settings={},ready=false,active=false,wasOpen=false,mutating=false;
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
 if(active||!window.MoncyCloudReady||mutating||!r||!['save','burn','bookmark'].includes(action))return false;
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
window.MoncyJournalBridge={read,mutate,recoveryStatus,config:()=>copy(settings),skin:()=>state.preferences?.skin||'bloom'};
window.MoncyMaintenance={get active(){return active}};
function syncFrame(){
 const open=journal.classList.contains('active-view')&&window.MoncyCloudReady&&ready&&!active;
 if(open&&!wasOpen){
   if(!frame.getAttribute('src'))frame.src='journal-hug38.html?v=hug38-1';
   else try{frame.contentWindow.MoncyJournalPage?.opened()}catch{}
 }
 wasOpen=open;
}
function apply(next){
 settings=next||{};ready=true;active=settings.maintenance===true;
 gate.hidden=!active;
 const app=document.getElementById('appView'),auth=document.getElementById('authView');
 app.inert=active;auth.inert=active;
 document.getElementById('moncyMaintenanceMessage').textContent=settings.maintenanceMessage||'A little care is being added to your space. Please come back shortly.';
 if(active){
  if(!gate.open&&!document.getElementById('moncyAdmin').open)gate.showModal();
 }else if(gate.open)gate.close();
 syncFrame();
}
window.MoncyApplyJournalSettings=apply;
if(window.MoncyPublishedConfig)apply(window.MoncyPublishedConfig);
gate.addEventListener('cancel',e=>e.preventDefault());
document.getElementById('moncyAdmin').addEventListener('close',()=>{if(active&&!gate.open)gate.showModal()});
document.getElementById('moncyMaintenanceAdmin').addEventListener('click',()=>document.getElementById('openMoncyAdmin').click());
new MutationObserver(syncFrame).observe(journal,{attributes:true,attributeFilter:['class']});
window.addEventListener('moncy-cloud-ready',syncFrame);
window.addEventListener('focus',()=>{if(wasOpen)try{frame.contentWindow.MoncyJournalPage?.refresh()}catch{}});
setInterval(()=>{if(wasOpen)try{frame.contentWindow.MoncyJournalPage?.refresh()}catch{}},15000);
// Legacy markup remains mounted for existing modules, but is not visible.
legacy.hidden=true;
})();
