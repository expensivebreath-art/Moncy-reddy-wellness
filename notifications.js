/* One scheduler and one permission handler for every reminder category. */
(function(){
 'use strict';
 const sent=new Set(),inFlight=new Set();
 let workerPromise,running=false,ready=false,saving=false,testing=false,lastError='';
 const appleMobile=()=>/iPhone|iPad|iPod/.test(navigator.userAgent||'')||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
 const installNeeded=()=>appleMobile()&&!navigator.standalone&&!window.matchMedia('(display-mode: standalone)').matches;
 const unavailable=()=>installNeeded()?'On iPhone or iPad, open this site in Safari, choose Share → Add to Home Screen, then open it from the new icon.':'Notifications need HTTPS and a browser that supports them.';
 const supported=()=>isSecureContext&&'Notification'in window;
 const permission=()=>supported()?Notification.permission:'unsupported';
 function sync(){
  if(typeof state==='undefined')return;
  document.querySelectorAll('[data-notify-pref]').forEach(input=>{
   input.disabled=saving;
   if(!saving)input.checked=state.preferences?.notifications?.[input.dataset.notifyPref]===true;
  });
  const current=permission();
  const message=lastError||(current==='granted'
   ?'Notifications are allowed. Scheduled reminders need this site to be open.'
   :current==='denied'?'Notifications are blocked. Allow them in your browser or device settings, then try again.'
   :current==='unsupported'||installNeeded()?unavailable():'Allow notifications, then choose the reminders you want.');
  for(const id of ['notificationStatus','notificationDialogStatus']){
   const status=document.getElementById(id);
   if(status)status.textContent=message;
  }
  const allow=document.getElementById('allowNotifications');
  if(allow)allow.hidden=current==='granted';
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
   if(registration?.showNotification){
    try{await registration.showNotification(item.title,options);lastError='';return true;}
    catch(_){/* Desktop browsers may still support direct notifications. */}
   }
   const notification=new Notification(item.title,options);
   notification.onclick=()=>{window.focus();switchView(item.view||'home');notification.close();};
   lastError='';return true;
  }catch(_){lastError='This browser could not show a notification. Check your browser and device notification settings.';sync();return false;}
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
  if(!supported()||installNeeded()){lastError=unavailable();sync();return false;}
  try{
   const result=Notification.permission==='default'?await Notification.requestPermission():Notification.permission;
   lastError=result==='granted'?'':result==='denied'?'Notifications are blocked. Allow this site in your browser settings.':'Permission was not granted. Tap Allow notifications to try again.';
   sync();return result==='granted';
  }catch(_){lastError='The permission request could not open. Try your browser settings.';sync();return false;}
 }
 function openView(view){if(ready){switchView(view);if(view==='home')document.querySelector('.mood-check, #stateOfMind')?.scrollIntoView({behavior:'smooth',block:'center'});}}
 async function savePreference(key,enabled,previous){
  state.preferences.notifications[key]=enabled;
  try{if(await saveState()!==false)return true;}
  catch(_){/* Restore the previous choice when saving fails. */}
  state.preferences.notifications[key]=previous;
  lastError='The reminder choice could not be saved. Please try again.';
  return false;
 }
 async function testNotification(event){
  if(testing)return;
  testing=true;
  const button=event.currentTarget;
  button.disabled=true;
  try{
   if(await request()&&await show({key:'test:'+Date.now(),title:'Moncy Wellness test notification',body:'Notifications are working on this device.',view:'settings'})){
    lastError='Test sent. If you did not see a banner, check Notification Center and Focus or Do Not Disturb.';
    toast('Test notification sent.');
   }
  }finally{testing=false;button.disabled=false;sync();}
 }
 function createDialog(bell){
  const dialog=document.createElement('dialog');
  dialog.id='notificationDialog';
  dialog.className='notification-dialog';
  dialog.setAttribute('aria-labelledby','notificationTitle');
  dialog.innerHTML='<header><h2 id="notificationTitle">Notifications</h2><form method="dialog"><button class="btn soft small" aria-label="Close notifications">Close</button></form></header><p>Choose the reminders you want to receive.</p><div class="notification-actions"><button type="button" class="btn soft small" id="allowNotifications">Allow notifications</button><button type="button" class="btn soft small" id="dialogTestNotification">Send test notification</button></div><p id="notificationDialogStatus" role="status"></p><div class="notification-options"></div>';
  const options=dialog.querySelector('.notification-options');
  document.querySelectorAll('[data-notify-pref]').forEach(input=>{
   const row=input.closest('.setting-row').cloneNode(true);
   options.append(row);
   const name=row.querySelector('strong').textContent;
   row.querySelector('input').setAttribute('aria-label',name);
   input.setAttribute('aria-label',name);
  });
  document.body.append(dialog);
  dialog.querySelector('#allowNotifications').addEventListener('click',async()=>{if(await request())check();});
  dialog.querySelector('#dialogTestNotification').addEventListener('click',testNotification);
  dialog.addEventListener('click',event=>{if(event.target===dialog)dialog.close();});
  bell.addEventListener('click',()=>{sync();dialog.showModal();});
 }
 function init(){
  const bell=document.getElementById('notifyBtn');
  if(bell&&document.createElement)createDialog(bell);
  document.querySelectorAll('[data-notify-pref]').forEach(input=>input.addEventListener('change',async()=>{
   if(saving)return;
   const key=input.dataset.notifyPref,enabled=input.checked,previous=state.preferences.notifications[key]===true;
   saving=true;
   sync();
   try{
    if(enabled&&!await request())return;
    if(await savePreference(key,enabled,previous)){
     lastError='';
     toast(enabled?'Reminder enabled.':'Reminder turned off.');
     if(enabled)void check();
    }
   }finally{saving=false;sync();}
  }));
  document.getElementById('testNotification')?.addEventListener('click',testNotification);
  const render=window.renderAll;window.renderAll=function(){render.apply(this,arguments);sync();};
  document.addEventListener('visibilitychange',()=>{sync();if(!document.hidden)check();});window.addEventListener('focus',()=>{sync();check();});
  navigator.serviceWorker?.addEventListener('message',event=>{if(event.data?.type==='moncy-reminder-open'&&['home','journal','health','settings'].includes(event.data.view))openView(event.data.view);});
  setInterval(check,30000);sync();
  if(document.getElementById('appView')&&!document.getElementById('appView').classList.contains('hidden'))window.MoncyNotifications.loaded();
 }
 window.MoncyNotifications={check,sync,sendOnce,show,loaded(){ready=true;sync();const view=new URL(location.href).searchParams.get('reminder');if(['home','journal','health','settings'].includes(view))openView(view);check();}};
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();

