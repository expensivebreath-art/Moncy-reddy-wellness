(() => {
  'use strict';
  const endpoint = 'https://vteokpkquyqldftepxqs.supabase.co/functions/v1/moncy-admin-alerts';
  const deviceKey = 'moncy-admin-alert-device-v1';
  const categories = [
    {name:'Sessions',events:[
      ['session_new','New active session','New session · Active for 2m'],
      ['session_long','Longer active session','Session active for 15m'],
      ['session_end','Session ended','Session ended · Active 24m'],
      ['session_returning','Returning session','Returning session · Mobile · Android · Chrome'],
      ['session_new_profile','New browser/device profile','New browser/device profile · Desktop · Windows · Edge']
    ]},
    {name:'Journal activity',events:[
      ['journal_new','New journal entry','New journal · A wonderful day'],
      ['journal_edit','Journal edited','Journal updated · A wonderful day'],
      ['journal_burn','Page burned','Journal page burned · A wonderful day'],
      ['journal_restore','Page restored','Journal restored · A wonderful day'],
      ['journal_keyword','Journal keyword detected','Journal keyword detected · Title: My day · Matched: stress']
    ]},
    {name:'Wellness activity',events:[
      ['mood','Mood check-in','A state-of-mind entry was saved.'],
      ['planner','New planner task','A planner task was added.'],
      ['goal','Goal completed','A wellness goal was completed.']
    ]},
    {name:'Technical alerts',events:[
      ['save_failure','Cloud save failed','Cloud save failed · Desktop · Windows'],
      ['connection_failure','Connection failure reported','A wellness browser reported a connection failure.'],
      ['delivery_failure','Admin alert delivery failed','Admin alert delivery failed · Admin phone'],
      ['device_registered','Admin alert device registered','Admin alert device registered · Admin tablet']
    ]},
    {name:'Activity summary',events:[['daily_summary','Daily activity summary','3 sessions · 24 active min · 2 journal pages dated today']]}
  ];
  const byId = id => document.getElementById(id);
  const element = (tag,text='',className='') => { const node=document.createElement(tag); if(text)node.textContent=text;if(className)node.className=className;return node; };
  const button = (text,handler,primary=false) => { const node=element('button',text,'btn '+(primary?'primary':'soft')+' small');node.type='button';node.addEventListener('click',()=>void handler(node));return node; };
  const label = (caption,input) => { const node=element('label');node.append(element('span',caption),input);return node; };
  const input = (type,value='',placeholder='') => {const node=document.createElement('input');node.type=type;node.value=value;node.placeholder=placeholder;return node;};
  let getSession=null, snapshot=null, pending=false, generation=0;
  const status = (message,failed=false) => {const node=byId('adminAlertStatus');if(node){node.textContent=message;node.dataset.error=String(failed);}};
  function localId(){try{return localStorage.getItem(deviceKey)||'';}catch{return '';}}
  function rememberId(id){try{localStorage.setItem(deviceKey,id);}catch{}}

  async function request(action,data={}){
    const session=getSession?.();
    if(!session)throw new Error('Sign in to Admin.');
    const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,session,...data}),signal:AbortSignal.timeout(16000)});
    const result=await response.json().catch(()=>({error:'Admin Alerts service unavailable.'}));
    if(!response.ok)throw new Error(result.error||'Admin Alerts service unavailable.');
    return result;
  }
  async function work(control,task){
    if(pending)return;pending=true;if(control)control.disabled=true;status('');
    const version=generation;
    try{await task(version);}catch(error){if(version===generation)status(error.message||'Admin Alerts request failed.',true);}
    finally{if(version===generation){pending=false;if(control)control.disabled=false;}}
  }
  function formatDate(value){return value?new Date(value).toLocaleString():'';}
  const fmtTime=value=>value?String(value).slice(0,5):'';

  function renderDevices(){
    const host=byId('adminAlertDevices');host.replaceChildren();
    const devices=snapshot.devices||[];
    byId('adminAlertDeviceCount').textContent=String(devices.filter(device=>device.enabled).length);
    if(!devices.length)host.append(element('p','No Admin alert devices are registered yet.','admin-alert-empty'));
    for(const device of devices){
      const card=element('article','','admin-alert-device');
      const top=element('div','','admin-alert-device-top');
      const name=element('strong',device.name+(device.id===localId()?' · this browser':''));
      top.append(name,element('span',device.enabled?'Enabled':'Paused','admin-alert-device-state'));
      const nameInput=input('text',device.name);nameInput.maxLength=80;
      const quietStart=input('time',fmtTime(device.quiet_start)),quietEnd=input('time',fmtTime(device.quiet_end));
      const fields=element('div','','admin-alert-device-fields');fields.append(label('Device name',nameInput),label('Quiet hours start',quietStart),label('Quiet hours end',quietEnd));
      const actions=element('div','','admin-alert-actions');
      actions.append(button('Save device',control=>work(control,async()=>{await request('device-update',{id:device.id,name:nameInput.value,quietStart:quietStart.value,quietEnd:quietEnd.value});await load();status('Admin device settings saved.');})),
        button(device.enabled?'Pause device':'Resume device',control=>work(control,async()=>{await request('device-update',{id:device.id,enabled:!device.enabled});await load();status('Admin device updated.');})));
      if(device.enabled)actions.append(button('Send test',control=>work(control,async()=>{await request('test',{id:device.id});status('Test accepted by the push service. Check the selected Admin device.');})));
      card.append(top,element('p',device.timezone,'muted'),fields,actions);host.append(card);
    }
  }

  function renderKeywords(row){
    const box=element('div','','admin-alert-keywords');
    box.append(element('strong','Custom words and phrases'),element('p','Enter one word or phrase per box. New entries and edits that introduce a match can trigger this alert.','muted'));
    const fields=element('div','','admin-alert-keyword-fields');
    const addKeyword=value=>{
      if(fields.children.length>=50)return;
      const line=element('div','','admin-alert-keyword-line');
      const word=input('text',value,'e.g. stress');word.maxLength=80;word.dataset.alertKeyword='1';word.setAttribute('aria-label','Custom journal word or phrase');
      const remove=button('Remove',()=>{line.remove();if(!fields.children.length)addKeyword('');});
      line.append(word,remove);fields.append(line);
    };
    const keywords=snapshot.journalKeywords||[];
    (keywords.length?keywords:['','','']).forEach(addKeyword);
    box.append(fields,button('Add another word or phrase',()=>addKeyword('')));
    row.append(box);
  }

  function renderRoutes(){
    const host=byId('adminAlertRoutes');host.replaceChildren();
    const devices=snapshot.devices||[],routes=snapshot.routes||[];
    byId('adminAlertEnabledCount').textContent=String(new Set(routes.map(route=>route.kind)).size);
    for(const category of categories){
      const card=element('section','','admin-alert-category');const heading=element('div','','admin-alert-category-title');
      heading.append(element('h4',category.name),element('span',`${category.events.filter(([kind])=>routes.some(route=>route.kind===kind)).length} enabled`,'muted'));
      card.append(heading);
      for(const [kind,title,preview] of category.events){
        const activeRoutes=routes.filter(route=>route.kind===kind);
        const row=element('div','','admin-alert-event');row.dataset.alertKind=kind;
        const head=element('label','','admin-alert-event-head');const description=element('div');description.append(element('strong',title),element('small',preview,'muted'));
        const toggle=input('checkbox');toggle.checked=activeRoutes.length>0;toggle.dataset.alertEnabled='1';toggle.setAttribute('aria-label',`Enable ${title}`);
        head.append(description,toggle);row.append(head);
        const routing=element('div','','admin-alert-route');routing.hidden=!toggle.checked;
        if(!devices.length)routing.append(element('p','Register an Admin device to route this alert.','muted'));
        for(const device of devices){
          const existing=activeRoutes.find(route=>route.device_id===device.id);
          const line=element('div','','admin-alert-route-device');
          const select=input('checkbox');select.checked=!!existing;select.dataset.alertDevice=device.id;
          select.setAttribute('aria-label',`${title}: send to ${device.name}`);
          const target=label(device.name+(device.enabled?'':' (paused)'),select);target.className='admin-alert-route-choice';
          const detail=input('checkbox');detail.checked=existing?.detailed!==false;detail.dataset.alertDetail=device.id;detail.setAttribute('aria-label',`${title}: detailed message for ${device.name}`);
          const detailLabel=label('Detailed',detail);detailLabel.className='admin-alert-route-choice admin-alert-detail';
          detail.disabled=!select.checked;select.addEventListener('change',()=>{detail.disabled=!select.checked;});
          line.append(target,detailLabel);routing.append(line);
        }
        toggle.addEventListener('change',()=>{routing.hidden=!toggle.checked;});row.append(routing);
        if(kind==='journal_keyword')renderKeywords(row);
        card.append(row);
      }
      host.append(card);
    }
  }

  function renderHistory(){
    const host=byId('adminAlertHistory');host.replaceChildren();
    const history=snapshot.history||[];
    byId('adminAlertLastDelivery').textContent=history.find(item=>item.status==='accepted')?.finished_at?formatDate(history.find(item=>item.status==='accepted').finished_at):'No delivery yet';
    if(!history.length){host.append(element('p','Sent and attempted Admin alerts will appear here.','admin-alert-empty'));return;}
    for(const entry of history){
      const row=element('article','','admin-alert-history-row');
      const text=element('div');text.append(element('strong',entry.event?.title||'Admin alert'),element('p',entry.event?.body||'','muted'),element('small',`${entry.device?.name||'Admin device'} · ${formatDate(entry.finished_at||entry.event?.created_at)}`,'muted'));
      if(entry.last_error)text.append(element('small',entry.last_error,'muted'));
      const badge=element('span',entry.status==='accepted'?'Accepted':entry.status,'admin-alert-history-status');badge.dataset.state=entry.status;
      row.append(text,badge);host.append(row);
    }
  }
  async function load(version=generation){
    const result=await request('load');if(version!==generation)return;
    snapshot=result;byId('adminAlertSessionMinutes').value=String(result.sessionMinutes);byId('adminAlertLongMinutes').value=String(result.longMinutes);byId('adminAlertIdleMinutes').value=String(result.idleMinutes);byId('adminAlertSummaryTime').value=result.summaryTime;
    renderDevices();renderRoutes();renderHistory();
  }

  function getRoutes(){
    const routes=[];
    for(const row of byId('adminAlertRoutes').querySelectorAll('[data-alert-kind]')){
      if(!row.querySelector('[data-alert-enabled]').checked)continue;
      const selected=[...row.querySelectorAll('[data-alert-device]:checked')];
      if(!selected.length)throw new Error(`Select an Admin device for ${row.querySelector('strong').textContent}.`);
      for(const destination of selected)routes.push({kind:row.dataset.alertKind,device_id:destination.dataset.alertDevice,detailed:row.querySelector(`[data-alert-detail="${destination.dataset.alertDevice}"]`).checked});
    }
    return routes;
  }
  function getKeywords(){
    const keywords=[...byId('adminAlertRoutes').querySelectorAll('[data-alert-keyword]')].map(field=>field.value.trim()).filter(Boolean);
    const normalized=keywords.map(word=>word.toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim());
    if(keywords.length>50||keywords.some(word=>[...word].length>80)||normalized.some(word=>!word)||new Set(normalized).size!==keywords.length)throw new Error('Enter up to 50 unique words or phrases, each 1–80 characters.');
    return keywords;
  }
  async function save(control){await work(control,async()=>{
    if(!snapshot)throw new Error('Reload Admin Alerts first.');
    const rules={revision:snapshot.revision,routes:getRoutes(),journalKeywords:getKeywords(),sessionMinutes:Number(byId('adminAlertSessionMinutes').value),longMinutes:Number(byId('adminAlertLongMinutes').value),idleMinutes:Number(byId('adminAlertIdleMinutes').value),summaryTime:byId('adminAlertSummaryTime').value};
    if(rules.routes.some(route=>route.kind==='journal_keyword')&&!rules.journalKeywords.length)throw new Error('Enter at least one custom word or phrase before enabling keyword alerts.');
    if(!Number.isInteger(rules.sessionMinutes)||rules.sessionMinutes<1||rules.sessionMinutes>120||!Number.isInteger(rules.longMinutes)||rules.longMinutes<rules.sessionMinutes||rules.longMinutes>480||!Number.isInteger(rules.idleMinutes)||rules.idleMinutes<1||rules.idleMinutes>120||!/^\d\d:\d\d$/.test(rules.summaryTime))throw new Error('Check the session durations and summary time.');
    await request('save-rules',rules);await load();status('Admin alert selections saved.');
  });}

  function decodeKey(key){return Uint8Array.from(atob(key.replace(/-/g,'+').replace(/_/g,'/')+'='),character=>character.charCodeAt(0));}
  async function adminWorker(){
    const url=new URL('admin-alerts/sw.js',document.baseURI);
    const scope=new URL('admin-alerts/',document.baseURI).pathname;
    const registration=await navigator.serviceWorker.register(url,{scope});
    if(registration.active)return registration;
    await new Promise((resolve,reject)=>{
      const candidate=registration.installing||registration.waiting;
      const timer=setTimeout(()=>reject(new Error('Admin notification service did not start.')),12000);
      const check=()=>{if(registration.active||candidate?.state==='activated'){clearTimeout(timer);resolve();}else if(candidate?.state==='redundant'){clearTimeout(timer);reject(new Error('Admin notification service could not start.'));}};
      candidate?.addEventListener('statechange',check);check();
    });return registration;
  }
  async function register(control){await work(control,async()=>{
    if(!snapshot?.vapidPublic)throw new Error('Reload Admin Alerts first.');
    const apple=/iPhone|iPad|iPod/.test(navigator.userAgent||'')||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
    if(apple&&!navigator.standalone&&!window.matchMedia('(display-mode: standalone)').matches)throw new Error('On iPhone or iPad, open this site in Safari, choose Share → Add to Home Screen, then open it from its Home Screen icon to register Admin alerts.');
    if(!window.isSecureContext)throw new Error('Open Moncy Wellness using its HTTPS website address to enable Admin alerts.');
    if(typeof window.Notification?.requestPermission!=='function')throw new Error(apple?'Notification permission is unavailable. Use the installed Moncy Wellness web app on iOS/iPadOS 16.4 or later.':'This browser does not provide notification permission. Open Moncy Wellness in Chrome, Edge, Firefox or Safari outside an in-app or private browser.');
    if(typeof navigator.serviceWorker?.register!=='function')throw new Error('This browser does not allow background service workers. Open Moncy Wellness in a regular browser window or its installed web app.');
    const name=byId('adminAlertDeviceName').value.trim();if(!name)throw new Error('Enter a name for this Admin device.');
    const permission=window.Notification.permission==='default'?await window.Notification.requestPermission():window.Notification.permission;
    if(permission!=='granted')throw new Error(permission==='denied'?(apple?'Notifications are blocked. Open iPhone or iPad Settings → Notifications → Moncy Wellness and allow notifications.':'Notifications are blocked. Allow notifications for this website in your browser settings, then retry.'):'Tap Register this device and choose Allow when the notification request appears.');
    let registration;
    try{registration=await adminWorker();}catch(error){throw new Error(`The Admin notification worker could not start (${error.name||'error'}). Reload the web app and try again.`);}
    const pushManager=registration.pushManager;
    if(typeof pushManager?.getSubscription!=='function'||typeof pushManager?.subscribe!=='function')throw new Error(apple?'Background push is unavailable inside this web app. Check that Moncy Wellness opens as a Home Screen web app on iOS/iPadOS 16.4 or later.':'Background push is unavailable for this browser. In Brave, enable Use Google Services for Push Messaging in Privacy and Security; otherwise try a regular browser window.');
    let subscription;
    try{subscription=await pushManager.getSubscription()||await pushManager.subscribe({userVisibleOnly:true,applicationServerKey:decodeKey(snapshot.vapidPublic)});}
    catch(error){throw new Error(`Background push registration failed (${error.name||'error'}). Check this web app’s notification permission and try again.`);}
    const result=await request('register',{id:localId()||crypto.randomUUID(),name,timezone:Intl.DateTimeFormat().resolvedOptions().timeZone||'Asia/Kolkata',subscription:subscription.toJSON()});
    rememberId(result.id);await load();status('This browser is registered for Admin alerts. Select its notification categories below.');
  });}

  function clear(){generation++;getSession=null;snapshot=null;pending=false;for(const id of ['adminAlertDevices','adminAlertRoutes','adminAlertHistory'])byId(id)?.replaceChildren();status('');}
  function open(session){getSession=session;const version=++generation;pending=false;status('Loading Admin Alerts…');void work(null,async()=>{await load(version);if(version===generation)status('');});}
  function init(){
    byId('adminAlertRegister')?.addEventListener('click',event=>void register(event.currentTarget));
    byId('adminAlertSave')?.addEventListener('click',event=>void save(event.currentTarget));
    byId('adminAlertRefresh')?.addEventListener('click',event=>void work(event.currentTarget,async()=>{await load();status('Admin Alerts refreshed.');}));
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
  window.MoncyAdminAlerts={open,clear};
})();
