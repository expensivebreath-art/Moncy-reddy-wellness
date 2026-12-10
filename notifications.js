/* One scheduler and one permission handler for every reminder category. */
(function(){
 'use strict';
 const sent=new Set(),inFlight=new Set();
 let workerPromise,running=false,ready=false,saving=false,testing=false,lastError='';

 const pushUrl='https://wyexkukpmkxoyzudawqz.supabase.co/functions/v1/moncy-reminders';
 const vapidKey='BO6vwL4X8XF-QRwGBcS8cClHVIpGC3WDjxAu7-pa7P-w6h70K3sXPf64u2MZda4fTIq_H-D1H3w4Iian6J_Qs1E';
 const pushStorage='moncy-background-device-v1';
 let pushSettings=null, pushBusy=false, lastSchedule='', pendingPushSync=null;
 try{pushSettings=JSON.parse(localStorage.getItem(pushStorage)||'null');}catch(_){}

 function backgroundSchedule(){
  const prefs=state.preferences?.notifications||{},slots=[];
  const add=(kind,times)=>{if(prefs[kind]===true)for(const time of new Set(times))if(/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time||''))slots.push({kind,time});};
  add('journal',['21:00']);add('hydration',['11:00','15:00','19:00']);
  add('checkin',['08:00','14:00','21:00']);add('sleep',['22:00']);
  add('medication',(state.medications||[]).map(med=>med.clock));
  return {slots,timezone:Intl.DateTimeFormat().resolvedOptions().timeZone||'Asia/Kolkata'};
 }

 async function pushRequest(action,extra={}){
  const response=await fetch(pushUrl,{method:'POST',headers:{'Content-Type':'application/json'},
   body:JSON.stringify({action,token:pushSettings.token,...extra}),signal:AbortSignal.timeout(12000)});
  const result=await response.json();
  if(!response.ok){
   const error=new Error(result.error||'Background notification service is unavailable.');
   error.code=result.code;
   throw error;
  }
  return result;
 }

 function syncBackgroundSchedule(){
  if(!ready||!pushSettings?.enabled||pushBusy||pendingPushSync)return;
  const schedule=backgroundSchedule(),snapshot=JSON.stringify(schedule);
  if(snapshot===lastSchedule)return;
  pendingPushSync=pushRequest('sync',schedule)
   .then(()=>{lastSchedule=snapshot;})
   .catch(error=>{lastError=error.message;sync();})
   .finally(()=>{pendingPushSync=null;});
 }

 async function setBackgroundEnabled(enable){
  if(pushBusy)return;
  pushBusy=true;
  sync();
  try{
   if(pendingPushSync)await pendingPushSync;
   if(!enable){
    await pushRequest('disable');
    pushSettings.enabled=false;
    localStorage.setItem(pushStorage,JSON.stringify(pushSettings));
    lastSchedule='';lastError='Background reminders are off on this device.';
    return;
   }
   if(!await request())return;
   const registration=await worker();
   if(!registration?.pushManager)throw new Error('This browser does not support background push. Try Chrome on Android.');
   if(!pushSettings?.token){
    const token=Array.from(crypto.getRandomValues(new Uint8Array(32)),byte=>byte.toString(16).padStart(2,'0')).join('');
    pushSettings={token,enabled:false};
    localStorage.setItem(pushStorage,JSON.stringify(pushSettings));
   }
   const publicKey=Uint8Array.from(atob(vapidKey.replace(/-/g,'+').replace(/_/g,'/')+'='),character=>character.charCodeAt(0));
   const subscribe=()=>registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:publicKey});
   const subscription=await registration.pushManager.getSubscription()||await subscribe();
   const schedule=backgroundSchedule();
   try{
    await pushRequest('enable',{subscription:subscription.toJSON(),...schedule});
   }catch(error){
    if(error.code!=='subscription_in_use')throw error;
    await subscription.unsubscribe();
    const renewed=await subscribe();
    await pushRequest('enable',{subscription:renewed.toJSON(),...schedule});
   }
   pushSettings.enabled=true;
   localStorage.setItem(pushStorage,JSON.stringify(pushSettings));
   lastSchedule=JSON.stringify(schedule);
   lastError=schedule.slots.length
    ?'Background reminders enabled. Send a test notification to check this device.'
    :'Background reminders enabled. Choose which reminders to receive.';
   void check();
  }catch(error){lastError=error.message;}
  finally{pushBusy=false;sync();}
 }

 function setupBackgroundControls(dialog){
  const wrapper=document.createElement('div');
  wrapper.innerHTML='<p class="muted">Background reminders can arrive when this site is closed. Period estimates are available while the site is open.</p><button type="button" class="btn soft small" id="moncyPushOff" hidden>Turn off background reminders on this device</button>';
  dialog.append(wrapper);
  wrapper.querySelector('button').addEventListener('click',()=>void setBackgroundEnabled(false));
 }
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
   ?(pushSettings?.enabled?'Background reminders are enabled on this device.':'Browser permission is granted. Tap Allow notifications to turn on background reminders.')
   :current==='denied'?'Notifications are blocked. Allow them in your browser or device settings, then try again.'
   :current==='unsupported'||installNeeded()?unavailable():'Allow notifications, then choose the reminders you want.');
  for(const id of ['notificationStatus','notificationDialogStatus']){
   const status=document.getElementById(id);
   if(status)status.textContent=message;
  }
  for(const id of ['testNotification','dialogTestNotification']){
   const test=document.getElementById(id);
   if(test)test.textContent=pushSettings?.enabled?'Send test to all enabled devices':'Send test notification';
  }
  const allow=document.getElementById('allowNotifications');
  if(allow){
   allow.hidden=Boolean(pushSettings?.enabled)&&current==='granted';
   allow.disabled=pushBusy;
  }
  const off=document.getElementById('moncyPushOff');
  if(off){off.hidden=!pushSettings?.enabled;off.disabled=pushBusy;}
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
   for(const item of MoncyReminderPlan(state,now,period)){
    if(!pushSettings?.enabled||item.key.includes(':period:'))await sendOnce(item);
   }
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
   if (pushSettings?.enabled) {
    const {accepted,total}=await pushRequest('test');
    if(Number.isInteger(accepted)&&Number.isInteger(total)){
     lastError=accepted
      ? 'Test accepted for '+accepted+' of '+total+' enabled devices. Check each device’s notification tray.'
      : 'The test did not reach a push service for any enabled device.';
     if(accepted)toast('Background test sent.');
    }else lastError='Background test sent. Check your notification tray.';
    return;
   }
   if(await request()&&await show({key:'test:'+Date.now(),title:'Moncy Wellness test notification',body:'Notifications are working on this device.',view:'settings'})){
    lastError='Test sent. If you did not see a banner, check Notification Center and Focus or Do Not Disturb.';
    toast('Test notification sent.');
   }
  }catch(error){lastError=error.message;}finally{testing=false;button.disabled=false;sync();}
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
  setupBackgroundControls(dialog);
  document.body.append(dialog);
  dialog.querySelector('#allowNotifications').addEventListener('click',()=>void setBackgroundEnabled(true));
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
  const render=window.renderAll;window.renderAll=function(){render.apply(this,arguments);sync();syncBackgroundSchedule();};
  document.addEventListener('visibilitychange',()=>{sync();if(!document.hidden)check();});window.addEventListener('focus',()=>{sync();check();});
  navigator.serviceWorker?.addEventListener('message',event=>{if(event.data?.type==='moncy-reminder-open'&&['home','journal','health','settings'].includes(event.data.view))openView(event.data.view);});
  setInterval(()=>{syncBackgroundSchedule();check();},30000);sync();
  if(document.getElementById('appView')&&!document.getElementById('appView').classList.contains('hidden'))window.MoncyNotifications.loaded();
 }
 window.MoncyNotifications={check,sync,sendOnce,show,loaded(){ready=true;sync();syncBackgroundSchedule();const view=new URL(location.href).searchParams.get('reminder');if(['home','journal','health','settings'].includes(view))openView(view);check();}};
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();

