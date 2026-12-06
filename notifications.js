/* One scheduler and one permission handler for every reminder category. */
(function(){
 'use strict';
 const sent=new Set(),inFlight=new Set(),pending=new Set();let workerPromise,running=false,ready=false,lastError='';
 const supported=()=>isSecureContext&&'Notification'in window;
 const permission=()=>supported()?Notification.permission:'unsupported';
 function sync(){
  if(typeof state==='undefined')return;
  document.querySelectorAll('[data-notify-pref]').forEach(input=>{if(!pending.has(input.dataset.notifyPref))input.checked=state.preferences?.notifications?.[input.dataset.notifyPref]===true;});
  const status=document.getElementById('notificationStatus');
  if(status)status.textContent=lastError||(permission()==='granted'?'Browser permission allowed. Selected reminders run while this page can run.':permission()==='denied'?'Notifications are blocked in your browser settings. Saved choices will work after you allow this site.':permission()==='unsupported'?'Notifications need HTTPS and a supported browser.':'Browser permission has not been granted. Enable a category or use the bell to request it.');
 }
 async function worker(){
  if(!('serviceWorker'in navigator))return null;
  if(!workerPromise)workerPromise=(async()=>{
   const registration=await navigator.serviceWorker.register(new URL('notifications-sw.js',document.baseURI),{scope:new URL('./',document.baseURI).pathname});
   if(registration.active)return registration;
   await new Promise((resolve,reject)=>{
    const candidate=registration.installing||registration.waiting;
    const timer=setTimeout(()=>reject(new Error('Notification service did not start.')),6000);
    const check=()=>{if(registration.active||candidate?.state==='activated'){clearTimeout(timer);resolve();}else if(candidate?.state==='redundant'){clearTimeout(timer);reject(new Error('Notification service could not start.'));}};
    candidate?.addEventListener('statechange',check);check();
   });return registration;
  })().catch(()=>{workerPromise=null;return null;});
  return workerPromise;
 }
 async function show(item){
  if(permission()!=='granted')return false;
  const options={body:item.body,tag:'moncy:'+item.key,icon:new URL('assets/moncy-wellness-logo.svg',document.baseURI).href,data:{view:item.view||'home'}};
  try{
   const registration=await worker();
   if(registration?.showNotification)await registration.showNotification(item.title,options);
   else {const notification=new Notification(item.title,options);notification.onclick=()=>{window.focus();switchView(item.view||'home');notification.close();};}
   lastError='';return true;
  }catch(_){lastError='This browser could not show a notification. Try HTTPS, or an installed website app on your phone.';sync();return false;}
 }
 async function sendOnce(item){
  const storageKey='moncy-notification-v2:'+item.key;
  const send=async()=>{
   if(sent.has(storageKey)||inFlight.has(storageKey))return;
   try{if(localStorage.getItem(storageKey))return;}catch(_){/* In-memory deduplication remains available. */}
   inFlight.add(storageKey);
   try{if(await show(item)){sent.add(storageKey);try{localStorage.setItem(storageKey,'sent');}catch(_){/* Storage may be blocked. */}}}finally{inFlight.delete(storageKey);}
  };
  if(navigator.locks?.request)await navigator.locks.request(storageKey,send);else await send();
 }
 async function check(now=new Date()){
  if(!ready||running||permission()!=='granted')return;
  running=true;
  try{let period=null;try{period=periodStats();}catch(_){}
   for(const item of MoncyReminderPlan(state,now,period))await sendOnce(item);
  }catch(_){lastError='A reminder could not be checked. Please retry.';}finally{running=false;sync();}
 }
 async function request(){
  if(!supported()){lastError='Notifications need HTTPS and a supported browser.';sync();return false;}
  try{
   const result=Notification.permission==='default'?await Notification.requestPermission():Notification.permission;
   lastError=result==='granted'?'':result==='denied'?'Notifications are blocked. Allow this site in your browser settings.':'Permission was not granted. Your reminder remains off.';
   sync();return result==='granted';
  }catch(_){lastError='The permission request could not open. Try your browser settings.';sync();return false;}
 }
 function openView(view){if(ready){switchView(view);if(view==='home')document.querySelector('.mood-check, #stateOfMind')?.scrollIntoView({behavior:'smooth',block:'center'});}}
 function init(){
  document.querySelectorAll('[data-notify-pref]').forEach(input=>input.addEventListener('change',async()=>{
   const key=input.dataset.notifyPref,enabled=input.checked,previous=state.preferences?.notifications?.[key]===true;
   pending.add(key);input.disabled=true;
   try{
    if(enabled&&!await request()){input.checked=previous;return;}
    state.preferences.notifications[key]=enabled;
    if(await saveState()===false){state.preferences.notifications[key]=previous;input.checked=previous;return;}
    toast(enabled?'Reminder enabled.':'Reminder turned off.');
   }finally{pending.delete(key);input.disabled=false;sync();}
  }));
  document.getElementById('notifyBtn')?.addEventListener('click',async()=>{if(await request()){switchView('settings');document.getElementById('tabReminders')?.click();document.getElementById('notificationStatus')?.scrollIntoView({behavior:'smooth',block:'center'});toast('Choose reminder categories in Settings.');}});
  document.getElementById('testNotification')?.addEventListener('click',async event=>{const button=event.currentTarget;button.disabled=true;try{if(await request()&&await show({key:'test',title:'Moncy wellness · test notification',body:'Notifications are working in this browser.',view:'settings'}))toast('Test notification sent.');}finally{button.disabled=false;sync();}});
  const render=window.renderAll;window.renderAll=function(){render.apply(this,arguments);sync();};
  document.addEventListener('visibilitychange',()=>{sync();if(!document.hidden)check();});window.addEventListener('focus',()=>{sync();check();});
  navigator.serviceWorker?.addEventListener('message',event=>{if(event.data?.type==='moncy-reminder-open'&&['home','journal','health','settings'].includes(event.data.view))openView(event.data.view);});
  setInterval(check,30000);sync();
  if(document.getElementById('appView')&&!document.getElementById('appView').classList.contains('hidden'))window.MoncyNotifications.loaded();
 }
 window.MoncyNotifications={check,sync,sendOnce,show,loaded(){ready=true;sync();const view=new URL(location.href).searchParams.get('reminder');if(['home','journal','health','settings'].includes(view))openView(view);check();}};
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();

