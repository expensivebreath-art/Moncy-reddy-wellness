/* Moncy Reddy Wellness — shared cloud state, no login screen. */
const SUPABASE_URL = window.MONCY_SUPABASE_CONFIG?.url || '';
const SUPABASE_PUBLISHABLE_KEY = window.MONCY_SUPABASE_CONFIG?.publishableKey || '';
const cloudConfigured = Boolean(SUPABASE_URL && SUPABASE_PUBLISHABLE_KEY && window.supabase);
const client = cloudConfigured ? window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }) : null;
const $ = id => document.getElementById(id);
const today = () => new Date().toLocaleDateString('en-CA');
const fmt = d => { if(!d) return ''; const date = new Date(`${d}T12:00:00`); return date.toLocaleDateString(undefined,{day:'numeric',month:'short',year:'numeric'}); };
const blankState = () => ({periods:[],periodLogs:[],medications:[],water:{goal:2000,logs:[]},checkins:[],journal:[],planner:[],goals:[],favourites:[],letters:[],quickNotes:[],garden:[],comfortNotes:[],memories:[],profile:{photo:''},skills:{status:{},removed:[],custom:[],practice:{}},requests:[],sanctuary:{reflections:[],goodThings:[]},mindEntries:[],preferences:{appearance:'dark',skin:'bloom',themeCursors:{space:'galaxy',bloom:'petal'},notifications:{checkin:false,period:false,medication:false,hydration:false,journal:false,sleep:false}}});
let cycleCalendarMonth = new Date(new Date().getFullYear(),new Date().getMonth(),1);
let state = blankState(), confirmedState = null, lastAppliedUpdatedAt = null, saveQueue = Promise.resolve(), saveInProgress = false, pendingRemoteUpdate = false, selectedMood = 'Okay';
const knownRecordIds=new Set();function recordKey(group,id){return group+':'+id}function rememberRecords(){for(const [group,items] of Object.entries(state)){if(Array.isArray(items))for(const item of items)if(item?.id)knownRecordIds.add(recordKey(group,item.id));}for(const item of state.water?.logs||[])if(item?.id)knownRecordIds.add(recordKey('water.logs',item.id));}function stampNewRecords(){for(const [group,items] of Object.entries(state)){if(!Array.isArray(items))continue;for(const item of items){if(!item?.id||knownRecordIds.has(recordKey(group,item.id)))continue;if(!item.createdAt&&!item.at)item.createdAt=new Date().toISOString();item.timeZone ||= Intl.DateTimeFormat().resolvedOptions().timeZone;}}for(const item of state.water?.logs||[])if(item?.id&&!knownRecordIds.has(recordKey('water.logs',item.id))){item.at ||= new Date().toISOString();item.timeZone ||= Intl.DateTimeFormat().resolvedOptions().timeZone;}}
function toast(message){const t=$('toast');t.textContent=message;t.classList.add('show');clearTimeout(toast.timer);toast.timer=setTimeout(()=>t.classList.remove('show'),2800)}
document.getElementById('sixDigitSyncForm')?.addEventListener('submit',event=>{event.preventDefault();toast('Synced')});
function escapeHTML(v=''){return String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function normalizeState(value){return {...blankState(),...(value||{}),water:{...blankState().water,...(value?.water||{})},profile:{...blankState().profile,...(value?.profile||{})},skills:{...blankState().skills,...(value?.skills||{})},sanctuary:{...blankState().sanctuary,...(value?.sanctuary||{})},preferences:{...blankState().preferences,...(value?.preferences||{}),notifications:{...blankState().preferences.notifications,...(value?.preferences?.notifications||{})}}}}
async function loadState(){
  if(!client)throw new Error('Supabase client is not configured.');
  let {data,error}=await client.from('wellness_state').select('state,updated_at').eq('id',1).maybeSingle();
  if(error)throw error;
  if(!data){const {error:insertError}=await client.from('wellness_state').upsert({id:1,state:blankState(),updated_at:new Date().toISOString()},{onConflict:'id',ignoreDuplicates:true});if(insertError)throw insertError;({data,error}=await client.from('wellness_state').select('state,updated_at').eq('id',1).single());if(error)throw error;}
  state=normalizeState(data?.state);confirmedState=JSON.parse(JSON.stringify(state));rememberRecords();lastAppliedUpdatedAt=data?.updated_at||null;
}
async function refreshSharedState(force=false,checkVersionOnly=false){
  if(!client)return;
  if(checkVersionOnly&&!force&&lastAppliedUpdatedAt){
    const {data:version,error:versionError}=await client.from('wellness_state').select('updated_at').eq('id',1).maybeSingle();
    if(versionError)throw versionError;
    if(version?.updated_at===lastAppliedUpdatedAt)return;
  }
  const {data,error}=await client.from('wellness_state').select('state,updated_at').eq('id',1).maybeSingle();
  if(error)throw error;
  if(data&&(force||data.updated_at!==lastAppliedUpdatedAt)){state=normalizeState(data.state);confirmedState=JSON.parse(JSON.stringify(state));rememberRecords();lastAppliedUpdatedAt=data.updated_at;renderAll();applyMoodAmbience();applyAppearance(state.preferences?.appearance||'light');window.applyMoncySkin?.(state.preferences?.skin||'blush');window.applyThemeCursor?.();}
}
function subscribeSharedState(){
  if(!client)return;
  client.channel('moncy-wellness-shared-state').on('postgres_changes',{event:'*',schema:'public',table:'wellness_state',filter:'id=eq.1'},payload=>{
    const row=payload.new;
    if(!row||!row.state)return;
    if(saveInProgress){pendingRemoteUpdate=true;return;}
    if(row.updated_at===lastAppliedUpdatedAt)return;
    state=normalizeState(row.state);confirmedState=JSON.parse(JSON.stringify(state));rememberRecords();lastAppliedUpdatedAt=row.updated_at||null;renderAll();applyMoodAmbience();applyAppearance(state.preferences?.appearance||'light');window.applyMoncySkin?.(state.preferences?.skin||'blush');window.applyThemeCursor?.();
  }).subscribe(status=>{const el=$('settingsStorageStatus');if(el)el.textContent=status==='SUBSCRIBED'?'Connected · Live sync':status==='CHANNEL_ERROR'?'Connection error':status==='TIMED_OUT'?'Connection timed out':'Connecting…';});
}
/* Theme-aware save feedback; only success after cloud confirmation. */

const deleteMessages={
 journal:['Journal entry trashed','A page released. Your other entries are unchanged.','paper','Delete this journal entry permanently? This cannot be undone.'],
 mind:['Mood entry removed','Your remaining reflections are unchanged.','ripple','Remove this state of mind entry?'],
 water:['Water log undone','Your daily hydration total has been adjusted.','drain','Undo this water log?'],
 task:['Task removed','Your planner has been updated.','calendarOut','Remove this task and its reminder from your planner?'],
 goal:['Goal removed','Your goals list has been updated.','starOut','Remove this goal from your list?'],
 memory:['Memory trashed','Your collection has been updated.','photoOut','Delete this saved memory?'],
 letter:['Letter trashed','Your other letters remain unchanged.','letterOut','Delete this letter?'],
 fav:['Favourite removed','Your favourites list has been updated.','heartOut','Remove this favourite?'],
 garden:['Garden moment removed','Your garden has been updated.','flowerOut','Remove this garden moment?'],
 comfort:['Comfort note trashed','Your other notes are still here.','paper','Delete this comfort note?'],
 period:['Cycle entry removed','Your cycle history has been updated.','calendarOut','Delete this cycle entry? Estimates may change.'],
 'period-log':['Cycle note removed','Your daily history has been updated.','paper','Delete this daily cycle note?'],
 med:['Medication schedule removed','Your medication list has been updated.','capsule','Remove this medication schedule and its associated logs? This does not change your prescribed treatment.'],
 check:['Check-in removed','Your check-in history has been updated.','ripple','Delete this check-in?'],
 reflection:['Reflection trashed','Your other reflections remain.','paper','Delete this reflection permanently?']
};
function deletePrompt(type){if(type==="journal")return "trash this journal entry ?";const names={journal:"journal entry",mind:"state of mind entry",water:"water log",task:"task and its reminder",goal:"goal",memory:"memory",letter:"letter",fav:"favourite",garden:"garden moment",comfort:"comfort note",period:"cycle entry","period-log":"daily cycle note",med:"medication schedule and its associated logs",check:"check-in",reflection:"reflection"};const name=names[type]||"entry";return "trash "+name+" entry ?"+(type==="med"?" This does not change your prescribed treatment.":type==="period"?" Estimates may change.":"");}

const saveFeedback=(()=>{
 let source=null,seq=0,timer,box;const busy=new WeakSet();
 const labels={saveJournal:['Journal entry saved','Your thoughts have found a home.','Another page of your becoming.','A little closer to yourself, Moncy.'],saveMindEntry:['State of mind saved','Every feeling deserves a space.','You showed up for yourself today.'],addTask:['Task saved','One step closer to the day you envision.'],saveQuickNote:['Note saved','A thought tucked away.'],saveLetter:['Letter saved','Your words have a home.'],saveMemory:['Memory saved','A moment captured, a memory preserved.'],addGardenMoment:['Moment saved','Another little bloom in your garden.'],saveComfortNote:['Comfort note saved','Your feelings deserve a space.'],addGoal:['Goal saved','Small steps count.'],addFavourite:['Favourite saved','Keep what makes you feel at home.'],saveWaterGoal:['Water goal updated','A little care goes a long way.'],savePeriod:['Health entry saved','You made time for yourself.'],savePeriodDay:['Cycle note saved','Small acts of care matter.'],addMed:['Medication added','A moment of care for yourself.'],saveOverviewCheck:['Check-in saved','Be gentle with yourself today.'],saveDetailedCheck:['Check-in saved','You showed up for yourself today.']};

 const signatures={
 saveJournal:['ink','A moment turned into words.','Another page of your becoming.'],
 saveMindEntry:['heart','Your feelings matter.','Thank you for listening to yourself, Moncy.'],
 saveWaterGoal:['water','A little care goes a long way.','Your hydration goal is updated.'],
 addPlannerTask:['calendar','Your intention is set.','Your task has found its place.'],
 saveQuickNote:['ink','A thought tucked away.','Your words have a home.'],
 saveLetter:['letter','Words sealed with care.','A little letter for your future self.'],
 saveMemory:['photo','A moment, forever yours.','Tucked away among your little treasures.'],
 addGardenMoment:['flower','Look at you, blooming.','You chose yourself today.'],
 saveComfortNote:['feather','Your feelings deserve a space.','A gentle thought, safely kept.'],
 addGoal:['star','A little closer to your dreams.','Small steps count, Moncy.'],
 addFavourite:['heartFill','A little thing worth keeping.','Your favourites have been updated.'],
 quoteFavBtn:['heartFill','Favourites updated.','Your collection has been updated.'],
 savePeriod:['calendar','Your cycle entry is saved.','Your health history is updated.'],
 savePeriodDay:['ink','A moment of care.','Your daily cycle note is saved.'],
 addMed:['capsule','A moment of care for yourself.','Medication schedule saved.'],
 saveOverviewCheck:['heart','Your feelings matter.','You showed up for yourself.'],
 saveDetailedCheck:['heart','Your feelings matter.','Be gentle with yourself today.'],
 skillAdd:['star','A little step forward.','Your new skill is saved.'],
 reqSend:['letter','Your idea has found its place.','Request saved.'],
 pdSave:['photo','Your space, your way.','Profile photo updated.'],
 pdRemove:['photoOut','Profile photo removed.','Your profile has been updated.']
 };
 const waitingMessages={
 saveJournal:['Letting your words settle…','A little moment, just for you.'],
 saveMindEntry:['Holding space for your feelings…','Take a little moment for yourself.'],
 saveWaterGoal:['Making every little sip count…',''],
 addPlannerTask:['Giving your intentions a place…',''],
 saveQuickNote:['Finding a home for your words…',''],
 saveLetter:['Sealing your words with care…',''],
 saveMemory:['Preserving a little piece of today…',''],
 addGardenMoment:['Nurturing a little moment…','Good things grow gently.'],
 saveComfortNote:['Holding your words gently…',''],
 addGoal:['Bringing your dreams a little closer…',''],
 addFavourite:['Keeping what makes you smile…',''],
 quoteFavBtn:['Keeping what makes you smile…',''],
 savePeriod:['Making a moment for your well-being…',''],
 savePeriodDay:['Keeping track with care…',''],
 addMed:['Taking a moment for your care…',''],
 saveOverviewCheck:['Holding space for your feelings…',''],
 saveDetailedCheck:['Holding space for your feelings…',''],
 skillAdd:['Making room for something new…',''],
 reqSend:['Giving your idea a place…',''],
 pdSave:['Adding a personal touch…',''],
 pdRemove:['Making a little change…','']
 };
 function waitingFor(control,spec){
  if(spec[3]||/Out$/.test(spec[0])||control?.id==='pdRemove')return ['Gently letting go…','Updating your space.'];
  if(control?.hasAttribute('data-water'))return ['Making every little sip count…',''];
  if(control?.hasAttribute('data-take-med'))return ['Taking a moment for your care…',''];
  if(control?.hasAttribute('data-toggle-task'))return ['Giving your intentions a place…',''];
  if(control?.hasAttribute('data-toggle-goal')||control?.hasAttribute('data-sk'))return ['Taking another little step…',''];
  if(/save to shared space/i.test(control?.textContent||''))return ['Nurturing a little moment…','Good things grow gently.'];
  return waitingMessages[control?.id]||['Adding the finishing touches…',''];
 }
 function choose(b){
   if(!b)return ['edit','Changes saved.','Your space, your way.'];
   const attr=[...b.attributes].find(a=>a.name.startsWith('data-delete-'));
   const del=attr?.name.slice(12)||(/(delete|trash) this reflection/i.test(b.getAttribute('aria-label')||'')?'reflection':'');
   if(del){const d=deleteMessages[del]||['Entry removed','Your records have been updated.','paper'];return[d[2],d[0],d[1],true]}
   if(b.hasAttribute('data-water'))return ['water','A little more hydrated.','+'+b.dataset.water+' ml · Small sips, big care.'];
   if(b.hasAttribute('data-take-med'))return ['capsule','A moment of care for yourself.','Dose log recorded.'];
   if(b.hasAttribute('data-toggle-task'))return [/undo/i.test(b.textContent)?'calendarOut':'calendar',/undo/i.test(b.textContent)?'Task reopened.':'One little step completed.','Your planner is updated.'];
   if(b.hasAttribute('data-toggle-goal'))return [/undo/i.test(b.textContent)?'starOut':'star',/undo/i.test(b.textContent)?'Goal reopened.':'Look how far you have come.','Your goals are updated.'];
   if(b.hasAttribute('data-sk'))return b.dataset.sk==='remove'?['starOut','Skill removed.','Your skill list has been updated.',true]:['star','Small practice adds up.','Your skill progress is updated.'];
   if(b.id==='quoteFavBtn'&&b.getAttribute('aria-pressed')==='true')return ['heartOut','Favourite removed','Your favourites list has been updated.',true];
   if(/save to shared space/i.test(b.textContent))return ['flower','Look at you, blooming.','Your reflection is safely kept.'];
   return signatures[b.id]||['edit','Changes saved.','Your space, your way.'];
 }
 const artSVG={
 ink:'<rect x="23" y="10" width="54" height="80" rx="5" fill="#f2dce1" stroke="currentColor"/><g stroke="#98657c" opacity=".28"><path d="M30 28h40m-40 13h40m-40 13h40m-40 13h40"/></g><g fill="none" stroke="#85526e" stroke-width="1.8" stroke-linecap="round"><path class="sig-write" d="M31 26q5 -6 8 0t8 0t8 0t8 0"/><path class="sig-write" style="animation-delay:.25s" d="M31 39q5 -6 8 0t8 0t8 0t8 0"/><path class="sig-write" style="animation-delay:.5s" d="M31 52q5 -6 8 0t8 0t8 0"/><path class="sig-write" style="animation-delay:.75s" d="M31 65q5 -6 8 0t8 0"/></g><g class="sig-pencil" fill="currentColor"><path d="M77 19l5 4-24 35-7 3 1-8z"/></g>',
 heart:'<circle class="sig-ring" cx="50" cy="50" r="28" stroke="currentColor" fill="none"/><circle class="sig-ring" style="animation-delay:.25s" cx="50" cy="50" r="28" stroke="currentColor" fill="none"/><path class="sig-pulse" d="M50 75C4 45 32 24 50 43C68 24 96 45 50 75Z" fill="currentColor"/>',
 water:'<defs><clipPath id="ms-glass"><path d="M27 15h46l-6 70H33z"/></clipPath></defs><g clip-path="url(#ms-glass)"><path class="sig-fill" d="M20 45q15-10 30 0t30 0v45H20Z" fill="#79cbdc"/><circle class="sig-bubble" cx="43" cy="72" r="3" fill="#d3f8ff"/><circle class="sig-bubble" cx="58" cy="78" r="2" fill="#d3f8ff"/></g><path d="M27 15h46l-6 70H33z" stroke="currentColor" stroke-width="2" fill="none"/>',
 calendar:'<rect x="19" y="20" width="62" height="65" rx="8" stroke="currentColor" fill="currentColor" fill-opacity=".12"/><path d="M19 36h62M34 14v14M66 14v14" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><g fill="currentColor" opacity=".25"><rect x="27" y="44" width="10" height="10" rx="2"/><rect x="63" y="44" width="10" height="10" rx="2"/><rect x="27" y="66" width="10" height="10" rx="2"/></g><g class="sig-slide"><rect x="42" y="55" width="20" height="20" rx="4" fill="currentColor"/><path d="M47 65l4 4 7-9" fill="none" stroke="#40273a" stroke-width="2"/></g>',
 flower:'<g class="sig-grow"><path d="M50 40q-8 30 0 53" stroke="#8cb48a" fill="none" stroke-width="3"/><path d="M48 74Q18 48 22 71q12 12 26 3M48 65q31-24 29-8q-9 15-29 8" fill="#8cb48a"/></g><g class="sig-bloom">'+[0,60,120,180,240,300].map(a=>'<ellipse cx="50" cy="23" rx="11" ry="18" transform="rotate('+a+' 50 42)" fill="currentColor" opacity=".84"/>').join('')+'<circle cx="50" cy="42" r="9" fill="#eac18d"/></g>',
 star:'<path class="sig-trail" d="M12 82Q35 35 77 23" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><path class="sig-shoot" d="M77 8l4 11 12 4-12 4-4 12-4-12-12-4 12-4z" fill="currentColor"/>',
 letter:'<rect x="12" y="28" width="76" height="51" rx="5" fill="#cda3af" stroke="currentColor"/><path d="M12 78L50 47l38 31" fill="none" stroke="#9c687a"/><path class="sig-fold" d="M12 28L50 60L88 28Z" fill="#efd0d5" stroke="#9c687a"/><circle class="sig-seal" cx="50" cy="58" r="10" fill="#a74b70"/><path class="sig-seal" d="M50 62q-11-7-5-10q4-2 5 3q1-5 5-3q6 3-5 10" fill="#f2c3d7"/>',
 photo:'<g transform="rotate(-6 50 50)"><rect x="19" y="8" width="62" height="84" rx="3" fill="#f5e2d9"/><g class="sig-develop"><rect x="24" y="13" width="52" height="60" fill="#b48c9d"/><circle cx="61" cy="30" r="8" fill="#f4d7ad"/><path d="M24 73V55l15-20 15 21 10-11 12 15v13z" fill="#725467"/></g></g>',
 heartFill:'<path d="M50 78C4 48 32 27 50 46C68 27 96 48 50 78Z" stroke="currentColor" fill="none" stroke-width="2"/><path class="sig-bloom" d="M50 78C4 48 32 27 50 46C68 27 96 48 50 78Z" fill="currentColor"/>',
 capsule:'<g class="sig-capsule"><rect x="33" y="14" width="34" height="72" rx="17" stroke="currentColor" fill="#f1d9e2" stroke-width="2"/><path d="M33 50h34v19a17 17 0 0 1-34 0z" fill="currentColor"/></g>',
 feather:'<g class="sig-float"><path d="M19 81Q25 18 81 15Q89 67 30 76Z" fill="currentColor" opacity=".55"/><path d="M14 88L73 23M33 65l-2-22m20 4 18-2" stroke="currentColor" stroke-width="2" fill="none"/></g>',
 edit:'<path class="sig-write" d="M19 70q15-20 28-5t34-10" fill="none" stroke="currentColor" stroke-width="2"/><g class="sig-pencil"><path d="M72 12l10 10-32 32-15 5 5-15z" fill="currentColor"/><path d="M40 44l10 10" stroke="#40273a"/></g>',
 paper:'<g class="sig-away"><rect x="26" y="12" width="48" height="74" rx="4" stroke="currentColor" fill="currentColor" fill-opacity=".1"/><path d="M34 30h32m-32 12h32m-32 12h26" stroke="currentColor" opacity=".7"/></g>',
 ripple:'<circle class="sig-ring" cx="50" cy="50" r="30" fill="none" stroke="currentColor"/><circle class="sig-away" cx="50" cy="50" r="13" fill="currentColor" opacity=".65"/>'
 };
 function signature(mode){const aliases={drain:'water',calendarOut:'calendar',starOut:'star',photoOut:'photo',letterOut:'letter',heartOut:'heartFill',flowerOut:'flower'};const art=box.querySelector('.ms-art');art.innerHTML='<svg viewBox="0 0 100 100" aria-hidden="true" class="'+(aliases[mode]?'sig-remove':'')+'">'+(artSVG[aliases[mode]||mode]||artSVG.edit)+'</svg>'}

 function capture(e){const b=e.type==='submit'?e.submitter:e.target.closest?.('button');if(!b||b.closest('#moncy-save-feedback'))return;if(busy.has(b)){e.preventDefault();e.stopImmediatePropagation();return;}source=b;setTimeout(()=>{if(source===b)source=null},0);}
 document.addEventListener('click',capture,true);document.addEventListener('submit',capture,true);
 function init(){if(box)return;const style=document.createElement('style');style.textContent=`
 #moncy-save-feedback{--bg:#321e2d;--fg:#ffe8f4;--muted:#e1bdd2;--accent:#e7aacd;position:fixed;inset:auto 0 max(22px,env(safe-area-inset-bottom)) 0;margin:0 auto;width:min(340px,calc(100vw - 28px));box-sizing:border-box;padding:16px;z-index:2147483000;border:1px solid var(--accent);border-radius:22px;background:var(--bg);color:var(--fg);box-shadow:0 12px 40px #0005;display:none;align-items:center;gap:13px;text-align:left;overflow:visible}
 #moncy-save-feedback[data-open]{display:flex;animation:ms-in .25s ease-out}#moncy-save-feedback[data-big]{flex-direction:column;text-align:center;padding:24px}#moncy-save-feedback[data-theme=space]{--bg:#181d36;--fg:#edf0ff;--muted:#c7ccec;--accent:#b8baff}#moncy-save-feedback[data-theme=burgundy]{--bg:#34131f;--fg:#fff0e6;--muted:#e8c5c5;--accent:#e8bc91}
 #moncy-save-feedback strong{display:block;color:var(--fg);font-size:1rem}#moncy-save-feedback p{color:var(--muted);font-size:.82rem;margin:5px 0}#moncy-save-feedback small{color:var(--muted);font-size:.68rem}#moncy-save-feedback .ms-art{position:relative;display:grid;place-items:center;width:42px;height:42px;flex:none;border:1px solid var(--accent);border-radius:50%;color:var(--accent)}#moncy-save-feedback[data-big] .ms-art{width:70px;height:70px;box-shadow:0 0 25px color-mix(in srgb,var(--accent) 45%,transparent)}#moncy-save-feedback svg{width:60%;height:60%;overflow:visible}#moncy-save-feedback .ms-spin{animation:ms-spin .85s linear infinite}#moncy-save-feedback .ms-check{stroke-dasharray:32;animation:ms-check .45s both}#moncy-save-feedback .ms-p{position:absolute;left:50%;top:50%;color:var(--accent);opacity:0;pointer-events:none;animation:ms-burst 1.2s ease-out both}
 button.ms-busy{opacity:.75;cursor:progress;animation:ms-press .2s ease}#journalStreakValue.ms-streak{display:inline-block;animation:ms-streak .6s ease}
 @keyframes ms-in{from{opacity:0;transform:translateY(12px) scale(.96)}to{opacity:1;transform:none}}@keyframes ms-spin{to{transform:rotate(360deg)}}@keyframes ms-check{from{stroke-dashoffset:32}to{stroke-dashoffset:0}}@keyframes ms-burst{0%{opacity:0;transform:translate(-50%,-50%) scale(.2)}40%{opacity:1}100%{opacity:0;transform:translate(calc(-50% + var(--x)),calc(-50% + var(--y))) rotate(75deg)}}@keyframes ms-press{50%{transform:scale(.96)}}@keyframes ms-streak{50%{transform:scale(1.16)}}@media(prefers-reduced-motion:reduce){#moncy-save-feedback,#moncy-save-feedback *,button.ms-busy,#journalStreakValue.ms-streak{animation:none!important}}
 
#moncy-save-feedback .ms-art{border:0;box-shadow:none!important}#moncy-save-feedback[data-big] .ms-art{width:118px;height:118px}#moncy-save-feedback .ms-art svg{width:100%;height:100%}#moncy-save-feedback .ms-art .ms-spin{transform-origin:center}#moncy-save-feedback .ms-art:has(.ms-spin) svg{width:58%;height:58%}#moncy-save-feedback[data-big] strong{font-size:1.22rem}
.sig-write{stroke-dasharray:100;animation:sig-write 1s ease both}.sig-pencil{animation:sig-pencil 1.35s ease both}.sig-ring{transform-origin:50% 50%;animation:sig-ring 1.5s ease-out both}.sig-pulse{transform-origin:50% 50%;animation:sig-pulse 1.3s ease both}.sig-fill{transform-origin:50% 90%;animation:sig-fill 1.1s ease both}.sig-bubble{animation:sig-bubble 1.4s ease infinite}.sig-slide{animation:sig-slide .9s ease both}.sig-grow{transform-origin:50% 95%;animation:sig-fill .8s ease both}.sig-bloom{transform-origin:50% 45%;animation:sig-bloom 1.1s .15s ease both}.sig-trail{stroke-dasharray:110;animation:sig-write .9s ease both}.sig-shoot{animation:sig-slide .9s ease both}.sig-fold{transform-origin:50% 28%;animation:sig-fold .7s ease both}.sig-seal{animation:sig-bloom .5s .6s both;transform-origin:50% 58%}.sig-develop{animation:sig-develop 1.4s ease both}.sig-capsule{transform-origin:50% 50%;animation:sig-capsule .9s ease both}.sig-float{animation:sig-float 1.3s ease both}.sig-away,.sig-remove{animation:sig-away 1.3s ease forwards}.sig-remove .sig-fill{animation:sig-fill 1.1s ease reverse both}
@keyframes ms-leave{to{opacity:0;transform:translateY(12px)}}#moncy-save-feedback.ms-leaving{animation:ms-leave .28s ease forwards} @media(prefers-reduced-motion:reduce){#moncy-save-feedback.ms-leaving{animation:none!important}} @keyframes sig-write{from{stroke-dashoffset:100}to{stroke-dashoffset:0}}@keyframes sig-pencil{0%{transform:translate(-35px,-12px);opacity:0}20%{opacity:1}80%{transform:translate(0,12px);opacity:1}100%{opacity:0}}@keyframes sig-ring{from{transform:scale(.45);opacity:.9}to{transform:scale(1.7);opacity:0}}@keyframes sig-pulse{0%,45%{transform:scale(.8)}25%,65%{transform:scale(1.12)}100%{transform:scale(1)}}@keyframes sig-fill{from{transform:scaleY(.03)}to{transform:scaleY(1)}}@keyframes sig-bubble{from{transform:translateY(8px);opacity:0}50%{opacity:1}to{transform:translateY(-23px);opacity:0}}@keyframes sig-slide{from{transform:translate(30px,-25px);opacity:0}to{transform:none;opacity:1}}@keyframes sig-bloom{from{transform:scale(.05);opacity:0}to{transform:scale(1);opacity:1}}@keyframes sig-fold{from{transform:scaleY(-.6)}to{transform:scaleY(1)}}@keyframes sig-develop{from{opacity:.05;filter:brightness(1.8)}to{opacity:1;filter:none}}@keyframes sig-capsule{from{transform:rotate(-65deg)}to{transform:rotate(35deg)}}@keyframes sig-float{from{transform:translate(15px,-20px);opacity:0}to{transform:none;opacity:1}}@keyframes sig-away{from{transform:none;opacity:1}to{transform:translateY(-12px) scale(.8);opacity:.18}}@media(prefers-reduced-motion:reduce){#moncy-save-feedback svg,#moncy-save-feedback svg *{animation:none!important}}
`;document.head.append(style);box=document.createElement('div');box.id='moncy-save-feedback';box.setAttribute('role','status');box.setAttribute('aria-live','polite');box.setAttribute('aria-atomic','true');box.innerHTML='<div class="ms-art" aria-hidden="true"></div><div><strong></strong><p></p><small></small></div>';document.body.append(box);if(typeof box.showPopover==='function')box.setAttribute('popover','manual');}
 function show(){const skin=document.body.dataset.skin||'bloom';box.dataset.theme=/space/i.test(skin)?'space':/burgundy|wine/i.test(skin)?'burgundy':'bloom';box.setAttribute('data-open','');if(box.hasAttribute('popover'))try{if(!box.matches(':popover-open'))box.showPopover()}catch(e){box.removeAttribute('popover')}}
 function hide(){box.removeAttribute('data-open');if(box.hasAttribute('popover'))try{box.hidePopover()}catch(e){}} function dismiss(){box.classList.add('ms-leaving');timer=setTimeout(()=>{hide();box.classList.remove('ms-leaving')},280)}
 function icon(mode){const art=box.querySelector('.ms-art');art.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">'+(mode==='wait'?'<circle class="ms-spin" cx="12" cy="12" r="8" stroke-dasharray="28 23"/>':mode==='ok'?'<path class="ms-check" d="M5 12l4 4L19 6"/>':'<path d="M12 5v8m0 4h.01"/>')+'</svg>';if(mode==='ok'&&box.hasAttribute('data-big'))for(let i=0;i<8;i++){const p=document.createElement('span');p.className='ms-p';p.textContent=box.dataset.theme==='space'?'✦':box.dataset.theme==='burgundy'?'✧':'❀';p.style.setProperty('--x',Math.round(Math.cos(i*Math.PI/4)*58)+'px');p.style.setProperty('--y',Math.round(Math.sin(i*Math.PI/4)*58)+'px');art.append(p)}}
 function words(a,b,c){box.querySelector('strong').textContent=a;box.querySelector('p').textContent=b;box.querySelector('small').textContent=c||''}
 function begin(control=source){const token=++seq,id=control?.id||'',journal=id==='saveJournal';if(control){busy.add(control);control.classList.add('ms-busy');control.setAttribute('aria-busy','true')}init();clearTimeout(timer);box.classList.remove('ms-leaving');const spec=choose(control);box.toggleAttribute('data-big',!spec[3]&&['ink','letter','photo','flower','heart'].includes(spec[0]));words(...waitingFor(control,spec));show();icon('wait');return{token,control,id,journal,spec,streak:document.getElementById('journalStreakValue')?.textContent}}
 function end(op,ok){const {token,control,id,journal,streak,spec}=op;if(control){busy.delete(control);control.classList.remove('ms-busy');control.removeAttribute('aria-busy')}if(ok&&journal)setTimeout(()=>{const el=document.getElementById('journalStreakValue');if(el&&el.textContent!==streak){el.classList.remove('ms-streak');void el.offsetWidth;el.classList.add('ms-streak')}},80);if(token!==seq)return;clearTimeout(timer);box.classList.remove('ms-leaving');show();icon(ok?'ok':'error');if(ok){signature(spec[0]);words(spec[1],spec[2],(spec[3]?'✓ Moved to Trash':'✓ Successfully saved'));try{if(!spec[3]&&!matchMedia('(prefers-reduced-motion: reduce)').matches)navigator.vibrate?.(12)}catch(e){}timer=setTimeout(dismiss,box.hasAttribute('data-big')?3000:2200)}else{words(spec[3]?'Could not remove':'Could not save','Check your connection and try again.','Your changes could not be confirmed.');timer=setTimeout(dismiss,7500)}}
 return{begin,end};
})();
async function saveNewRecord(list,item,fields=[]){const draft=fields.map(id=>[$(id),$(id)?.value]);list.push(item);if(await saveState()===false){const i=list.indexOf(item);if(i>=0)list.splice(i,1);return false}for(const [el,v] of draft)if(el&&el.value===v)el.value='';return true}

// Recoverable removal is an explicit, per-browser choice, not silent retention.
let saveEpoch=0;
// Restore the last server-confirmed data even when the failed request left the revision unchanged.
async function recoverFailedSave(){
 try{await refreshSharedState(true);}catch(e){console.warn('Cloud refresh unavailable; showing last confirmed data',e);if(confirmedState){state=normalizeState(JSON.parse(JSON.stringify(confirmedState)));try{renderAll();applyMoodAmbience();applyAppearance(state.preferences?.appearance||'light');window.applyMoncySkin?.(state.preferences?.skin||'blush')}catch(err){console.warn('Recovery render failed',err)}}}
}
// A record-only save is safe only when the resulting snapshot matches that one journal mutation.
function journalSaveArguments(snapshot,baseline,mutation){
  if(!mutation||!baseline||!Array.isArray(baseline.journal)||!Array.isArray(snapshot.journal)||
     typeof mutation.id!=='string'||!mutation.id||typeof mutation.existing!=='boolean'||
     !['save','bookmark','burn'].includes(mutation.action))return null;
  const matches=record=>record?.id!=null&&String(record.id)===mutation.id;
  const previous=baseline.journal.filter(matches),updated=snapshot.journal.filter(matches);
  const removing=mutation.action==='burn';
  if(previous.length!==Number(mutation.existing)||updated.length!==(removing?0:1))return null;
  if((removing||mutation.action==='bookmark')&&!mutation.existing)return null;
  if(removing&&typeof mutation.expectedRecovery!=='boolean')return null;
  const entry=removing?null:updated[0];
  const journal=removing?baseline.journal.filter(record=>!matches(record)):
    mutation.existing?baseline.journal.map(record=>matches(record)?entry:record):[...baseline.journal,entry];
  if(JSON.stringify(snapshot)!==JSON.stringify({...baseline,journal}))return null;
  return {p_entry_id:mutation.id,p_entry:entry,p_existing:mutation.existing,
    p_expected_recovery:removing?mutation.expectedRecovery:null};
}
async function saveState(control,options={}){
 if(window.MoncyMaintenance?.active)return false;
 const op=options.quiet?null:saveFeedback.begin(control);const fail=()=>{if(op)saveFeedback.end(op,false);return false;};
 if(!client)return fail();
 stampNewRecords();const snapshot=JSON.parse(JSON.stringify(state));
 const journalArgs=journalSaveArguments(snapshot,confirmedState,options.journalMutation);
 const epoch=saveEpoch,base=lastAppliedUpdatedAt;
 saveQueue=saveQueue.then(async()=>{
   if(window.MoncyMaintenance?.active||epoch!==saveEpoch)return fail();
   // Queued local saves may use the version returned by the previous local save.
   // A remote update between local snapshots is not silently overwritten.
   if(base!==lastAppliedUpdatedAt&&lastAppliedUpdatedAt!==lastLocalSaveVersion){saveEpoch++;await recoverFailedSave();toast("Data changed on another device. Please try again.");return fail();}
   saveInProgress=true;
   const syncStarted=performance.now();
   const fullSave=()=>client.rpc("moncy_save_wellness",{p_state:snapshot,p_expected:lastAppliedUpdatedAt,p_recoverable:true});
   let result=journalArgs?await client.rpc("moncy_save_journal",{...journalArgs,p_expected:lastAppliedUpdatedAt}):await fullSave();
   // Older deployments may lack the new RPC. A missing-function response confirms no journal write ran.
   if(journalArgs&&result.error?.code==='PGRST202')result=await fullSave();
   const {data:updatedAt,error}=result;
   window.MoncyAnalytics?.sync(!error&&!!updatedAt,performance.now()-syncStarted);
   saveInProgress=false;
   if(error||!updatedAt){
     console.error("Cloud save failed",error);saveEpoch++;
     await recoverFailedSave();
     toast("Save could not complete. Check the latest entries and try again.");
     return fail();
   }
   lastAppliedUpdatedAt=updatedAt;lastLocalSaveVersion=updatedAt;confirmedState=snapshot;rememberRecords();
   try{renderAll()}catch(error){console.error("Saved but render failed",error)}
   if(pendingRemoteUpdate){pendingRemoteUpdate=false;try{await refreshSharedState()}catch(e){console.error("Could not refresh shared data",e)}}
   if(op)saveFeedback.end(op,true);return true;
 }).catch(async error=>{saveInProgress=false;saveEpoch++;console.error("Cloud save failed",error);await recoverFailedSave();return fail();});
 return saveQueue;
}
let lastLocalSaveVersion=null;
function setStorageStatus(){const el=$('settingsStorageStatus');if(el)el.textContent=cloudConfigured?'Connecting…':'Not configured';}
function showApp(){ window.MoncyCloudReady=true;$('authView').classList.add('hidden');$('appView').classList.remove('hidden');setStorageStatus();$('todayLabel').textContent=new Date().toLocaleDateString(undefined,{weekday:'long',month:'long',day:'numeric'});applyAppearance(state.preferences?.appearance||'light');window.applyMoncySkin?.(state.preferences?.skin||'blush');renderAll();applyMoodAmbience();subscribeSharedState();window.MoncyNotifications?.loaded();window.dispatchEvent(new Event('moncy-cloud-ready'));}
function showAuth(message=''){ window.MoncyCloudReady=false;$('appView').classList.add('hidden');$('authView').classList.remove('hidden');if(message)$('authMessage').textContent=message; }
let adminConnectionReportPending=false;
function reportAdminConnectionFailure(){
  if(!navigator.onLine){adminConnectionReportPending=true;return}
  adminConnectionReportPending=false;
  fetch('https://vteokpkquyqldftepxqs.supabase.co/functions/v1/moncy-admin-alerts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'connection-report'}),keepalive:true}).catch(()=>{adminConnectionReportPending=true;});
}
window.addEventListener('offline',()=>{adminConnectionReportPending=true});
window.addEventListener('online',()=>{if(adminConnectionReportPending)reportAdminConnectionFailure()});
async function start(){
  if(!cloudConfigured){reportAdminConnectionFailure();$('connectionTitle').textContent='Cloud setup needed';showAuth('Supabase could not load. Check your internet connection and supabase-config.js.');return}
  $('connectionTitle').textContent='Connecting to your shared space';
  try{await loadState();showApp()}catch(e){reportAdminConnectionFailure();$('connectionTitle').textContent='Database setup needed';showAuth('Run supabase-setup.sql in the Supabase SQL Editor for this project, then refresh. Details: '+e.message)}
}
function switchView(id){const commit=()=>{document.querySelectorAll('.view').forEach(v=>v.classList.toggle('active-view',v.id===id));document.querySelectorAll('.nav-item[data-view]').forEach(b=>b.classList.toggle('active',b.dataset.view===id));window.scrollTo({top:0,behavior:id==='journal'?'instant':'smooth'})};if(window.MoncyJournalTransition?.(id,commit))return;commit()}
document.querySelectorAll('[data-view]').forEach(b=>b.addEventListener('click',()=>switchView(b.dataset.view)));document.querySelectorAll('[data-goto]').forEach(b=>b.addEventListener('click',()=>switchView(b.dataset.goto)));
function switchHealthTab(tab){document.querySelectorAll('[data-health-tab]').forEach(b=>b.classList.toggle('active',b.dataset.healthTab===tab));document.querySelectorAll('.health-panel').forEach(p=>p.classList.toggle('hidden',p.id!=='health-'+tab));if(tab==='overview')$('health-overview').classList.remove('hidden')}
document.querySelectorAll('[data-health-tab]').forEach(b=>b.addEventListener('click',()=>switchHealthTab(b.dataset.healthTab)));
function waterToday(){return state.water.logs.filter(x=>x.date===today()).reduce((n,x)=>n+x.ml,0)}
function renderWater(){const total=waterToday(),goal=Number(state.water.goal||2000),pct=Math.min(100,Math.round(total/goal*100));['waterTotal','waterBigTotal'].forEach(id=>$(id).textContent=total.toLocaleString());$('waterGoalLabel').textContent='Goal: '+goal+' ml';$('waterProgress').style.width=pct+'%';$('waterBigProgress').style.width=pct+'%';$('waterGoal').value=goal;$('waterHistory').innerHTML=state.water.logs.filter(x=>x.date===today()).slice().reverse().map(x=>entryHTML('+'+x.ml+' ml',new Date(x.at).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'}),`<button class="mini-btn danger" data-delete-water="${x.id}">Trash</button>`)).join('')||'<div class="empty-state">Your water log will appear here.</div>'}
document.querySelectorAll('[data-water]').forEach(b=>b.addEventListener('click',async()=>{await saveNewRecord(state.water.logs,{id:crypto.randomUUID(),date:today(),ml:Number(b.dataset.water),at:new Date().toISOString()})}));$('saveWaterGoal').addEventListener('click',async()=>{const n=Number($('waterGoal').value);if(n<250||n>6000){toast('Choose a goal between 250 and 6000 ml.');return}state.water.goal=n;await saveState()});
function entryHTML(title,desc,actions=''){return `<div class="entry-item"><div><strong>${escapeHTML(title)}</strong><p>${escapeHTML(desc||'')}</p></div><div class="entry-actions">${actions}</div></div>`}
function dateDiffDays(from,to=today()){const a=new Date(from+'T12:00:00'),b=new Date(to+'T12:00:00');return Math.floor((b-a)/86400000)}
function periodStats(){const periods=state.periods.slice().filter(x=>x.start).sort((a,b)=>a.start.localeCompare(b.start));const latest=periods[periods.length-1];let cycle=Number(latest?.cycle)||28;if(periods.length>=2){const gaps=[];for(let i=1;i<periods.length;i++){const gap=dateDiffDays(periods[i-1].start,periods[i].start);if(gap>=15&&gap<=60)gaps.push(gap)}if(gaps.length)cycle=Math.round(gaps.reduce((a,b)=>a+b,0)/gaps.length)}const cycleDay=latest?Math.max(1,dateDiffDays(latest.start)+1):null;const next=latest?new Date(latest.start+'T12:00:00'):null;if(next)next.setDate(next.getDate()+cycle);return {periods,latest,cycle,cycleDay,next,nextText:next?next.toLocaleDateString('en-CA'):''}}
function renderPeriods(){const stats=periodStats(),p=stats.periods.slice().reverse(),latest=stats.latest;$('cycleSummary').textContent=latest?'Cycle day '+stats.cycleDay+' · Started '+fmt(latest.start):'Your cycle, your way';$('cycleHint').textContent=latest?`Estimated cycle length: ${stats.cycle} days · ${p.length} period start${p.length===1?'':'s'} recorded. Predictions are estimates only.`:'Log a period start date to begin your personal calendar.';$('periodPrediction').textContent=latest?'Estimated next period: '+fmt(stats.nextText)+`. You are on cycle day ${stats.cycleDay} by the logged start date. This is an estimate; cycles naturally vary.`:'Add a period start date to see an estimated next date.';$('periodHistory').innerHTML=p.map(x=>entryHTML(`${fmt(x.start)}${x.end?' – '+fmt(x.end):''}`,`Cycle length: ${x.cycle||28} days · Period length: ${x.length||5} days · Flow: ${x.flow||'Not logged'}${x.symptoms?' · Symptoms: '+x.symptoms:''}`,`<button class="mini-btn danger" data-delete-period="${x.id}">Trash</button>`)).join('')||'<div class="empty-state">No period entries yet. Add a start date whenever you want.</div>';renderCycleCalendar(stats);renderPeriodDayLogs();renderPeriodHealthInsights(stats);renderHomeHealth(stats)}
function dateKey(d){return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`}
function renderCycleCalendar(stats=periodStats()){
 const month=cycleCalendarMonth,year=month.getFullYear(),m=month.getMonth();$('cycleMonthLabel').textContent=month.toLocaleDateString(undefined,{month:'long',year:'numeric'});
 const first=new Date(year,m,1),offset=(first.getDay()+6)%7,daysInMonth=new Date(year,m+1,0).getDate();
 const dayNames=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];let out=dayNames.map(d=>`<div class="calendar-weekday">${d}</div>`).join('');
 for(let i=0;i<offset;i++)out+='<div class="calendar-day blank" aria-hidden="true"></div>';
 for(let day=1;day<=daysInMonth;day++){const d=new Date(year,m,day),key=dateKey(d);let cls=['calendar-day'];if(key===today())cls.push('is-today');let label='';
  if(stats.periods.some(p=>{const end=p.end||dateKey(new Date(new Date(p.start+'T12:00:00').getTime()+((Number(p.length)||5)-1)*86400000));return key>=p.start&&key<=end;})){cls.push('is-period');label='Logged period';}
  if(stats.latest&&stats.next){const start=stats.next,plen=Number(stats.latest.length)||5;const predictedEnd=new Date(start.getTime()+(plen-1)*86400000);if(key>=dateKey(start)&&key<=dateKey(predictedEnd)&&!cls.includes('is-period')){cls.push('is-predicted');label='Predicted period';}const fertileStart=new Date(start.getTime()-14*86400000-5*86400000),fertileEnd=new Date(start.getTime()-14*86400000+1*86400000);if(key>=dateKey(fertileStart)&&key<=dateKey(fertileEnd)&&!cls.includes('is-period')&&!cls.includes('is-predicted')){cls.push('is-fertile');label='Estimated fertile window';}}
  out+=`<div class="${cls.join(' ')}" ${label?`title="${label}"`:''}><span>${day}</span>${label?'<i></i>':''}</div>`;
 }
 $('cycleCalendar').innerHTML=out;
 if(stats.latest&&stats.next){const ov=new Date(stats.next.getTime()-14*86400000),fs=new Date(ov.getTime()-5*86400000),fe=new Date(ov.getTime()+1*86400000);$('cycleInsights').innerHTML=`<div class="cycle-insight"><span>Next period estimate</span><strong>${fmt(stats.nextText)}</strong></div><div class="cycle-insight"><span>Estimated fertile window</span><strong>${fmt(dateKey(fs))} – ${fmt(dateKey(fe))}</strong></div><div class="cycle-insight"><span>Estimated ovulation</span><strong>${fmt(dateKey(ov))}</strong></div><p class="small-note">Fertile-window and ovulation dates are rough calendar estimates, not reliable contraception. They can be inaccurate, especially with irregular cycles.</p>`;}else $('cycleInsights').innerHTML='<div class="empty-state">Log a period start date to unlock cycle estimates.</div>';
}
function renderPeriodDayLogs(){const logs=(state.periodLogs||[]).slice().sort((a,b)=>b.date.localeCompare(a.date));$('periodDayHistory').innerHTML=logs.map(x=>entryHTML(fmt(x.date),[x.flow&&`Flow: ${x.flow}`,x.symptoms&&`Symptoms: ${x.symptoms}`,x.pain&&`Pain: ${x.pain}`,x.mood&&`Mood: ${x.mood}`,x.discharge&&`Discharge: ${x.discharge}`,x.energy&&`Energy: ${x.energy}`,x.notes].filter(Boolean).join(' · ')||'No extra details',`<button class="mini-btn danger" data-delete-period-log="${x.id}">Trash</button>`)).join('')||'<div class="empty-state">Your daily cycle notes will appear here.</div>'}
function renderPeriodHealthInsights(stats=periodStats()){const periods=stats.periods,logs=state.periodLogs||[],gaps=[];for(let i=1;i<periods.length;i++){const d=dateDiffDays(periods[i-1].start,periods[i].start);if(d>=1&&d<=90)gaps.push(d)}const avg=gaps.length?Math.round(gaps.reduce((a,b)=>a+b,0)/gaps.length):null;const range=gaps.length?`${Math.min(...gaps)}–${Math.max(...gaps)} days`:'Need 2+ start dates';const lengths=periods.map(x=>x.end?dateDiffDays(x.start,x.end)+1:Number(x.length)||null).filter(x=>x&&x>0&&x<20);const avgLen=lengths.length?(lengths.reduce((a,b)=>a+b,0)/lengths.length).toFixed(1):null;const recent=logs.filter(x=>dateDiffDays(x.date)<=90);const symptoms={};recent.forEach(x=>(x.symptoms||'').split(/,|;/).map(y=>y.trim()).filter(Boolean).forEach(y=>symptoms[y]=(symptoms[y]||0)+1));const common=Object.entries(symptoms).sort((a,b)=>b[1]-a[1]).slice(0,3).map(x=>`${x[0]} (${x[1]})`);const severe=recent.filter(x=>String(x.pain||'').startsWith('3')).length;const cards=[['Average cycle length',avg?`${avg} days`:'Not enough data',gaps.length?`Based on ${gaps.length} interval${gaps.length===1?'':'s'} between logged starts.`:'Log at least two period start dates to calculate your personal average.'],['Cycle variation',range,gaps.length>1?'A wider range means your cycle has varied across logged months.':'More logged cycles help show your usual pattern.'],['Typical period length',avgLen?`${avgLen} days`:'Not enough data',lengths.length?'Based on saved period lengths or start/end dates.':'Add an end date or period length to build this insight.'],['Common logged symptoms',common.length?common.join(', '):'No pattern yet','Summary of symptom words you entered in the last 90 days; this is not a clinical finding.'],['Pain check-ins',`${severe} severe pain log${severe===1?'':'s'}`,severe?'If severe pain is recurring, worsening, or disrupts daily life, consider speaking with a clinician.':'Keep tracking pain levels if useful; seek help for severe or sudden pain.'],['Data coverage',`${periods.length} period start${periods.length===1?'':'s'} · ${recent.length} daily log${recent.length===1?'':'s'}`,'Insights become more useful with consistent logs; missing entries can make patterns misleading.']];$('periodHealthSummary').innerHTML=cards.map(c=>`<article class="health-insight-card"><span>${c[0]}</span><strong>${c[1]}</strong><p>${c[2]}</p></article>`).join('')}
$('cyclePrevMonth').addEventListener('click',()=>{cycleCalendarMonth=new Date(cycleCalendarMonth.getFullYear(),cycleCalendarMonth.getMonth()-1,1);renderCycleCalendar()});$('cycleNextMonth').addEventListener('click',()=>{cycleCalendarMonth=new Date(cycleCalendarMonth.getFullYear(),cycleCalendarMonth.getMonth()+1,1);renderCycleCalendar()});
$('savePeriodDay').addEventListener('click',async()=>{const flow=$('todayPeriodFlow').value,symptoms=$('todayPeriodSymptoms').value.trim(),notes=$('todayPeriodNotes').value.trim(),pain=$('todayPeriodPain').value,mood=$('todayPeriodMood').value,discharge=$('todayPeriodDischarge').value,energy=$('todayPeriodEnergy').value;if(!flow&&!symptoms&&!notes&&!pain&&!mood&&!discharge&&!energy)return toast('Add at least one detail first.');await saveNewRecord(state.periodLogs,{id:crypto.randomUUID(),date:today(),flow,symptoms,notes,pain,mood,discharge,energy,createdAt:new Date().toISOString()},['todayPeriodFlow','todayPeriodSymptoms','todayPeriodNotes','todayPeriodPain','todayPeriodMood','todayPeriodDischarge','todayPeriodEnergy'])});
function renderHomeHealth(stats=periodStats()){const latest=stats.latest,water=waterToday(),goal=Number(state.water.goal||2000),pct=Math.min(100,Math.round(water/goal*100));$('homeCycleDay').textContent=stats.cycleDay?'Day '+stats.cycleDay:'Not started';$('homeCycleNote').textContent=latest?`Estimated cycle length: ${stats.cycle} days`:'Add your first period start date';$('homeNextPeriod').textContent=stats.next?fmt(stats.nextText):'—';$('homeNextNote').textContent=stats.next?`${Math.max(0,dateDiffDays(today(),stats.nextText))} days from today (estimate)`:'Appears after your first entry';$('homeLastPeriod').textContent=latest?fmt(latest.start):'—';$('homeLastNote').textContent=latest?`${stats.periods.length} start date${stats.periods.length===1?'':'s'} recorded`:'Your history starts here';$('homeWater').textContent=water.toLocaleString();$('homeWaterProgress').style.width=pct+'%';$('homeWaterNote').textContent=`${pct}% of ${goal.toLocaleString()} ml goal`;
const check=state.checkins.find(x=>x.date===today());$('homeMood').textContent=check?check.mood:'Not yet';$('homeMoodNote').textContent=check?[check.energy&&`Energy: ${check.energy}`,check.sleep&&`Sleep: ${check.sleep}h`,check.stress&&`Stress: ${check.stress}`].filter(Boolean).join(' · ')||'Check-in saved':'How are you feeling today?';const total=state.medications.length,taken=state.medications.filter(m=>(m.logs||[]).some(l=>l.date===today())).length;$('homeMeds').textContent=`${taken} / ${total}`;$('homeMedsNote').textContent=total?'scheduled medicines logged today':'No medicines scheduled';$('homeHealthFoot').textContent=latest?`Tracking began from the period start date ${fmt(latest.start)}. Cycle day and next-period date update daily; dates are estimates and may vary. Add each new period start to improve your personal averages.`:'Start with one period start date in Health & wellness. From that date, your cycle day and estimated next period will update automatically.'}
$('savePeriod').addEventListener('click',async()=>{const start=$('periodStart').value;if(!start){toast('Choose a period start date first.');return}const end=$('periodEnd').value;if(end&&end<start){toast('End date should be on or after the start date.');return}await saveNewRecord(state.periods,{id:crypto.randomUUID(),start,end,cycle:Number($('cycleLength').value)||28,length:Number($('periodLength').value)||5,flow:$('periodFlow').value,symptoms:$('periodSymptoms').value.trim(),createdAt:new Date().toISOString()},[])});
function renderMeds(){const meds=state.medications;$('medCount').textContent=meds.length+' scheduled';$('medSummary').textContent=meds.length?meds.length+' medicine'+(meds.length===1?'':'s')+' in your list':'No medicines added';$('medList').innerHTML=meds.map(m=>{const taken=(m.logs||[]).some(l=>l.date===today());return entryHTML(m.name,`${m.dose} · ${m.time} · ${m.clock}${m.instructions?' · '+m.instructions:''}`,`${taken?'<span class="soft-pill">Logged today</span>':`<button class="mini-btn" data-take-med="${m.id}">Log taken</button>`}<button class="mini-btn danger" data-delete-med="${m.id}">Trash</button>`)}).join('')||'<div class="empty-state">Your medication schedule will appear here.</div>'}
$('addMed').addEventListener('click',async()=>{const name=$('medName').value.trim(),dose=$('medDose').value.trim();if(!name||!dose){toast('Add a medicine name and its prescribed dose/notes.');return}await saveNewRecord(state.medications,{id:crypto.randomUUID(),name,dose,time:$('medTime').value,clock:$('medClock').value,instructions:$('medInstructions').value.trim(),logs:[]},['medName','medDose','medInstructions'])});
function renderCheckins(){const list=state.checkins.slice().sort((a,b)=>b.date.localeCompare(a.date));const html=list.map(c=>entryHTML(`${fmt(c.date)} · ${c.mood}`,`Energy: ${c.energy||'—'} · Sleep: ${c.sleep||'—'} h · Stress: ${c.stress||'—'}${c.symptoms?' · Symptoms: '+c.symptoms:''}${c.notes?'\n'+c.notes:''}`,`<button class="mini-btn danger" data-delete-check="${c.id}">Trash</button>`)).join('')||'<div class="empty-state">Your check-ins will appear here.</div>';$('checkHistory').innerHTML=html;document.querySelectorAll('[data-mood]').forEach(b=>b.classList.toggle('selected',b.dataset.mood===selectedMood));}
const moodSuggestions={Lovely:'Keep the good feeling going: take a short walk or write down one thing you appreciate.',Okay:'Try a two-minute stretch or a glass of water, then see how you feel.',Tired:'A small reset may help: rest your eyes, stretch gently, or take a quiet break.',Overwhelmed:'Pause for three slow breaths and choose just one small next step.',Low:'Be gentle with yourself: try a comforting song, sunlight, or a message to someone you trust.'};document.querySelectorAll('[data-mood]').forEach(b=>b.addEventListener('click',()=>{selectedMood=b.dataset.mood;document.querySelectorAll('[data-mood]').forEach(x=>x.classList.toggle('selected',x.dataset.mood===selectedMood));const suggestion=moodSuggestions[selectedMood];if(suggestion)toast(suggestion)}));
async function saveCheckin(detailed){const item={id:crypto.randomUUID(),date:today(),mood:selectedMood,energy:detailed?$('energy').value:'',sleep:detailed?$('sleepHours').value:'',symptoms:detailed?$('checkSymptoms').value.trim():'',stress:detailed?$('stress').value:'',notes:detailed?$('checkNotes').value.trim():$('overviewCheckNote').value.trim()};const previous=state.checkins;state.checkins=previous.filter(x=>x.date!==today());state.checkins.push(item);if(await saveState()===false)return;renderCheckins();applyMoodAmbience()} $('saveOverviewCheck').addEventListener('click',()=>saveCheckin(false));$('saveDetailedCheck').addEventListener('click',()=>saveCheckin(true));
function renderSimpleList(key,container,mapper){$(container).innerHTML=state[key].slice().reverse().map(mapper).join('')||"<div class=\"empty-state\">Nothing here yet. Add your first one whenever you're ready.</div>"}
$('saveJournal').addEventListener('click',async()=>{const button=$('saveJournal');if(button.disabled)return;const title=$('journalTitle').value.trim(),body=$('journalBody').value.trim(),media=window.getJournalMediaPayload?.()||{},mood=$('journalMood')?.value||'',prompt=$('journalPrompt')?.value||'';if(!title&&!body&&!media.photos?.length&&!media.media?.length&&!media.audio&&!mood)return toast('Add a thought, mood, photo, or voice note first.');const item={id:crypto.randomUUID(),createdAt:new Date().toISOString(),timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone,title:title||'A little reflection',body,date:today(),mood,prompt,photos:media.photos||[],media:media.media||[],audio:media.audio||'',location:media.location||''};button.disabled=true;state.journal.push(item);try{if(await saveState(button)===false){state.journal=state.journal.filter(x=>x.id!==item.id);return;}$('journalTitle').value='';$('journalBody').value='';$('journalMood').value='';$('journalPrompt').value='';window.resetJournalMedia?.();}finally{button.disabled=false;}});
$('saveQuickNote').addEventListener('click',async()=>{const note=$('quickNote').value.trim();if(!note){toast('Write a quick thought first.');return}await saveNewRecord(state.quickNotes,{id:crypto.randomUUID(),note,date:today()},['quickNote'])});
const plannerTimePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
function plannerWhenLabel(when) {
  if (!plannerTimePattern.test(when || '')) return when || 'Anytime';
  return new Intl.DateTimeFormat(undefined, {hour:'numeric',minute:'2-digit',timeZone:'UTC'})
    .format(new Date('2000-01-01T'+when+':00Z'));
}
$('addPlannerTask').addEventListener('click', async () => {
  const button = $('addPlannerTask'), taskField = $('plannerTask'), timeField = $('plannerWhen');
  if (button.disabled) return;
  const text = taskField.value.trim(), time = timeField.value;
  if (!text) return toast('Add a task first.');
  if (!timeField.reportValidity()) return;
  if (time && time < new Date().toTimeString().slice(0,5)) return toast('Choose a reminder time later today.');
  const task = {id:crypto.randomUUID(),text,when:time || 'Anytime',reminder:Boolean(time),done:false,date:today()};
  button.disabled = true;
  state.planner.push(task);
  try {
    if (await saveState(button) === false) {
      state.planner = state.planner.filter(item => item.id !== task.id);
      renderAll();
      return;
    }
    if (taskField.value.trim() === text) taskField.value = '';
    if (timeField.value === time) timeField.value = '';

  } finally {
    button.disabled = false;
  }
});
$('addGoal').addEventListener('click',async()=>{const text=$('goalText').value.trim();if(!text)return toast('Add a goal first.');await saveNewRecord(state.goals,{id:crypto.randomUUID(),text,step:$('goalStep').value.trim(),done:false},['goalText','goalStep'])});
$('addFavourite').addEventListener('click',async()=>{const title=$('favouriteTitle').value.trim();if(!title)return toast('Add a title first.');await saveNewRecord(state.favourites,{id:crypto.randomUUID(),title,type:$('favouriteType').value,note:$('favouriteNote').value.trim()},['favouriteTitle','favouriteNote'])});
$('saveLetter').addEventListener('click',async()=>{const body=$('letterBody').value.trim();if(!body)return toast('Write a few words first.');await saveNewRecord(state.letters,{id:crypto.randomUUID(),title:$('letterTitle').value.trim()||'A letter to myself',body,date:today(),unlockDate:$('letterUnlock').value||''},['letterTitle','letterBody','letterUnlock'])});
const comfortIdeas={Anxious:'Place both feet on the floor. Let your exhale be a little longer than your inhale, and name five things you can see.',Sad:'You do not have to turn this feeling into a lesson. Get comfortable, have some water, and consider writing one honest sentence.',Overwhelmed:'Make the world smaller for a moment. Choose just one next step that takes less than five minutes; the rest can wait.',Lonely:'Consider sending a small message to someone safe, or spend a few minutes with a familiar song or comforting memory.',Exhausted:'If possible, lower the demands on yourself. Eat or drink something appropriate, rest your eyes, and postpone what can safely wait.'};
function renderGarden(){const list=state.garden||[];$('gardenCount').textContent=list.length+' moments nurtured';$('gardenTitle').textContent=list.length>=10?'A garden full of care':list.length>=4?'Your garden is growing':'A little seed of care';$('gardenCopy').textContent=list.length?'Every saved moment is proof that small care counts.':'Journal, care for yourself, or complete a small goal to nurture your garden.';$('gardenScene').style.setProperty('--blooms',Math.min(12,list.length+1));$('gardenList').innerHTML=list.slice().reverse().map(x=>entryHTML(x.text,fmt(x.date),`<button class="mini-btn danger" data-delete-garden="${x.id}">Trash</button>`)).join('')||'<div class="empty-state">Your first little moment will bloom here.</div>'}
$('addGardenMoment').addEventListener('click',async()=>{const text=$('gardenMoment').value.trim();if(!text)return toast('Write one kind thing first.');await saveNewRecord(state.garden,{id:crypto.randomUUID(),text,date:today()},['gardenMoment'])});
document.querySelectorAll('[data-comfort]').forEach(b=>b.addEventListener('click',()=>{$('comfortSuggestion').textContent=comfortIdeas[b.dataset.comfort];document.querySelectorAll('[data-comfort]').forEach(x=>x.classList.toggle('selected',x===b));document.body.dataset.ambience=b.dataset.comfort.toLowerCase()}));
$('saveComfortNote').addEventListener('click',async()=>{const text=$('comfortNote').value.trim();if(!text)return toast('Write anything you want to keep first.');await saveNewRecord(state.comfortNotes,{id:crypto.randomUUID(),text,date:today()},['comfortNote'])});
function renderComfort(){$('comfortList').innerHTML=(state.comfortNotes||[]).slice().reverse().map(x=>entryHTML('A note to yourself',fmt(x.date)+'\n'+x.text,`<button class="mini-btn danger" data-delete-comfort="${x.id}">Trash</button>`)).join('')||'<div class="empty-state">Your saved comfort notes will appear here.</div>'}
$('saveMemory').addEventListener('click',async()=>{const title=$('memoryTitle').value.trim(),note=$('memoryNote').value.trim();if(!title&&!note)return toast('Add a title or a few words first.');await saveNewRecord(state.memories,{id:crypto.randomUUID(),title:title||'A little memory',date:$('memoryDate').value||today(),link:$('memoryLink').value.trim(),note},['memoryTitle','memoryDate','memoryLink','memoryNote'])});
function renderMuseum(){$('memoryList').innerHTML=(state.memories||[]).slice().reverse().map(x=>entryHTML(x.title,fmt(x.date)+(x.note?'\n'+x.note:'')+(x.link?'\n'+x.link:''),`<button class="mini-btn danger" data-delete-memory="${x.id}">Trash</button>`)).join('')||'<div class="empty-state">Your keepsakes will live here.</div>'}
function applyMoodAmbience(){const latest=(state.checkins||[]).slice().sort((a,b)=>b.date.localeCompare(a.date))[0];document.body.dataset.ambience=(latest?.mood||'gentle').toLowerCase()}
function renderAll(){renderWater();renderPeriods();renderMeds();renderCheckins();renderHomeHealth();renderSimpleList('journal','journalList',x=>entryHTML(x.title,(window.MoncyRecords.timestamp(x)+' · '+(x.mood||'No mood selected')+(x.prompt?' · Prompt: '+x.prompt:'')+(x.location?' · '+x.location:'')+'\n'+x.body+(x.photos?.length?'\n📷 '+x.photos.length+' photo(s)':'')+(x.audio?'\n🎙 Voice note attached':'')),`<button class="mini-btn danger" data-delete-journal="${x.id}">Trash</button>`));renderSimpleList('planner','plannerList',x=>entryHTML((x.done?'✓ ':'')+x.text,(x.reminder?'Reminder at ':'')+plannerWhenLabel(x.when)+' · '+window.MoncyRecords.timestamp(x),`<button class="mini-btn" data-toggle-task="${x.id}">${x.done?'Undo':'Done'}</button><button class="mini-btn danger" data-delete-task="${x.id}">Trash</button>`));renderSimpleList('goals','goalList',x=>entryHTML((x.done?'✓ ':'')+x.text,x.step+' · '+window.MoncyRecords.timestamp(x),`<button class="mini-btn" data-toggle-goal="${x.id}">${x.done?'Undo':'Done'}</button><button class="mini-btn danger" data-delete-goal="${x.id}">Trash</button>`));renderSimpleList('favourites','favouriteList',x=>entryHTML(x.title,x.type+(x.note?' · '+x.note:'')+' · '+window.MoncyRecords.timestamp(x),`<button class="mini-btn danger" data-delete-fav="${x.id}">Trash</button>`));renderSimpleList('letters','letterList',x=>{const locked=x.unlockDate&&x.unlockDate>today();return entryHTML(x.title,locked?'Opens on '+fmt(x.unlockDate):window.MoncyRecords.timestamp(x)+'\n'+x.body,locked?'<span class="soft-pill">Sealed for later</span>':`<button class="mini-btn danger" data-delete-letter="${x.id}">Trash</button>`)});renderGarden();renderComfort();renderMuseum();}
document.addEventListener('click',async e=>{const b=e.target.closest('button');if(!b)return;const del=(attr,key)=>{if(b.hasAttribute(attr)){state[key]=state[key].filter(x=>x.id!==b.getAttribute(attr));return true}return false};if(b.dataset.takeMed){const m=state.medications.find(x=>x.id===b.dataset.takeMed);if(m){m.logs=m.logs||[];await saveNewRecord(m.logs,{date:today(),at:new Date().toISOString()});}return}const operations=[['data-delete-water','water.logs'],['data-delete-garden','garden'],['data-delete-comfort','comfortNotes'],['data-delete-memory','memories'],['data-delete-period','periods'],['data-delete-period-log','periodLogs'],['data-delete-med','medications'],['data-delete-check','checkins'],['data-delete-journal','journal'],['data-delete-task','planner'],['data-delete-goal','goals'],['data-delete-fav','favourites'],['data-delete-letter','letters']];for(const [attr,path] of operations){if(b.hasAttribute(attr)){const [parent,child]=path.split('.');if(child)state[parent][child]=state[parent][child].filter(x=>x.id!==b.getAttribute(attr));else state[parent]=state[parent].filter(x=>x.id!==b.getAttribute(attr));if(await saveState()===false)return;return}}if(b.dataset.toggleTask){const x=state.planner.find(x=>x.id===b.dataset.toggleTask);if(x)x.done=!x.done;await saveState()}if(b.dataset.toggleGoal){const x=state.goals.find(x=>x.id===b.dataset.toggleGoal);if(x)x.done=!x.done;await saveState()}});
// Notification delivery is managed by notifications.js.
start().catch(e=>showAuth('Setup issue: '+e.message));

// Appearance preference is part of the shared cloud state, so it follows Moncy across browsers.
function applyAppearance(theme='light'){
  const lightBtn=document.getElementById('lightThemeBtn');
  const darkBtn=document.getElementById('darkThemeBtn');
  if(!lightBtn||!darkBtn)return;
  theme=theme==='dark'?'dark':'light';
  document.body.dataset.theme=theme;
  const dark=theme==='dark';
  lightBtn.classList.toggle('active',!dark);darkBtn.classList.toggle('active',dark);
  lightBtn.setAttribute('aria-pressed',String(!dark));darkBtn.setAttribute('aria-pressed',String(dark));
  const meta=document.querySelector('meta[name="theme-color"]');if(meta)meta.content=dark?'#171419':'#fff7f4';
}
(function setupAppearance(){
  const lightBtn=document.getElementById('lightThemeBtn');
  const darkBtn=document.getElementById('darkThemeBtn');
  if(!lightBtn||!darkBtn)return;
  applyAppearance('light');
  lightBtn.addEventListener('click',async()=>{state.preferences=state.preferences||{};state.preferences.appearance='light';applyAppearance('light');await saveState()});
  darkBtn.addEventListener('click',async()=>{state.preferences=state.preferences||{};state.preferences.appearance='dark';applyAppearance('dark');await saveState()});
})();

// Birthday surprise sequence: gift unwraps (sparkles + music) → letter → photo memories → cake → colourful blast.
(function setupBirthdayGift(){
  const overlay=document.getElementById('birthdayGift'); if(!overlay)return;
  const box=document.getElementById('unwrapGiftBtn'), cake=document.getElementById('birthdayCakeStage'), blast=document.getElementById('birthdayBlast'), photos=document.getElementById('giftPhotosStage');
  const BE=()=>window.BirthdayExtras||null;
  // Birthday greeting popup intentionally disabled; all original content and assets are preserved.
  const unwrap=()=>{overlay.classList.add('unwrapped');box.disabled=true;try{BE()?.burst(overlay);BE()?.music.start()}catch(e){console.warn(e)}};
  const showPhotos=()=>{overlay.classList.add('photo-time');setTimeout(()=>photos?.scrollIntoView({behavior:'smooth',block:'center'}),80);};
  const showCake=()=>{overlay.classList.remove('photo-time');overlay.classList.add('cake-time');setTimeout(()=>cake.scrollIntoView({behavior:'smooth',block:'center'}),80);};
  const cutCake=()=>{overlay.classList.add('cake-cut');setTimeout(()=>{overlay.classList.add('birthday-fireworks');blast.scrollIntoView({behavior:'smooth',block:'center'});},700);};
  const close=()=>{overlay.classList.add('hidden');document.body.classList.remove('gift-open');try{BE()?.music.stop()}catch(e){}};
  box?.addEventListener('click',unwrap);
  document.getElementById('toCakeBtn')?.addEventListener('click',showPhotos);
  document.getElementById('toCakeFromPhotos')?.addEventListener('click',showCake);
  document.getElementById('cutCakeBtn')?.addEventListener('click',cutCake);
  document.getElementById('enterGiftBtn')?.addEventListener('click',close);
  document.getElementById('skipGiftBtn')?.addEventListener('click',close);
  document.getElementById('giftMusicBtn')?.addEventListener('click',()=>{try{BE()?.music.toggle()}catch(e){}});
})();

// Theme-specific cursor preferences are saved with the shared wellness state.
function applyCursorStyle(style){
  const classes=['botanical-cursor','cursor-petal','cursor-sparkle','cursor-soft','cursor-galaxy','cursor-planet','cursor-trail','cursor-blackhole','cursor-astronaut'];
  document.body.classList.remove(...classes);
  const classMap={petal:'cursor-petal',galaxy:'cursor-galaxy'};
  if(classMap[style]) document.body.classList.add(classMap[style]);
  document.querySelectorAll('[data-theme-cursor]').forEach(btn=>btn.setAttribute('aria-pressed',String(btn.dataset.cursorStyle===style && btn.dataset.themeCursor===document.body.dataset.skin)));
}
window.applyThemeCursor=()=>{
  state.preferences=state.preferences||{};state.preferences.themeCursors=state.preferences.themeCursors||{space:'galaxy',bloom:'petal'};
  const skin=document.body.dataset.skin==='space'?'space':'bloom';
  let chosen=state.preferences.themeCursors[skin]||(skin==='space'?'galaxy':'petal');if(skin==='space'&&!['galaxy','default'].includes(chosen))chosen='galaxy';if(skin==='bloom'&&!['petal','default'].includes(chosen))chosen='petal';state.preferences.themeCursors[skin]=chosen;applyCursorStyle(chosen);
};
// Context-aware click effects: each control gets a matching space or floral burst.
(function setupThemeEffects(){
  document.addEventListener('click',e=>{
    if(window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;
    const target=e.target.closest('button,a,[role="button"],input,select,textarea,.feature-card,.panel'); if(!target)return;
    const space=document.body.dataset.skin==='space';
    const effect=document.createElement('span'); effect.className='theme-click-effect '+(space?'space-effect':'bloom-effect');
    effect.textContent=space?(['✦','✧','·','✦'][Math.floor(Math.random()*4)]):(['✿','❀','✧','♡'][Math.floor(Math.random()*4)]);
    effect.style.left=e.clientX+'px';effect.style.top=e.clientY+'px';document.body.append(effect);setTimeout(()=>effect.remove(),1050);
  },{passive:true});
})();
(function setupBrandSettings(){
  const toggle=document.getElementById('cursorToggle');
  document.querySelectorAll('[data-theme-cursor]').forEach(btn=>btn.addEventListener('click',async()=>{
    const theme=btn.dataset.themeCursor,style=btn.dataset.cursorStyle;
    state.preferences=state.preferences||{};state.preferences.themeCursors=state.preferences.themeCursors||{space:'galaxy',bloom:'petal'};
    state.preferences.themeCursors[theme]=style;
    if((document.body.dataset.skin==='space'?'space':'bloom')===theme)applyCursorStyle(style);
    document.querySelectorAll(`[data-theme-cursor="${theme}"]`).forEach(b=>b.setAttribute('aria-pressed',String(b===btn)));
    if(toggle && (document.body.dataset.skin==='space'?'space':'bloom')===theme)toggle.checked=style!=='default';
    await saveState(btn);
  }));
  if(toggle)toggle.addEventListener('change',async()=>{
    const theme=document.body.dataset.skin==='space'?'space':'bloom';
    state.preferences=state.preferences||{};state.preferences.themeCursors=state.preferences.themeCursors||{space:'galaxy',bloom:'petal'};
    if(!toggle.checked)state.preferences.themeCursors[theme]='default';
    else if(state.preferences.themeCursors[theme]==='default')state.preferences.themeCursors[theme]=theme==='space'?'galaxy':'petal';
    window.applyThemeCursor?.();await saveState();
  });
  window.applyThemeCursor?.();
})();


