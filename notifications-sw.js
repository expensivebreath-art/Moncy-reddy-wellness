/* Notification display only. No page caching and no background scheduling claims. */
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('notificationclick',event=>{
 event.notification.close();
 const view=['home','journal','health','settings','planner'].includes(event.notification.data?.view)?event.notification.data.view:'home';
 event.waitUntil((async()=>{
  const scope=new URL('./',self.location.href).href;
  const tabs=await self.clients.matchAll({type:'window',includeUncontrolled:true});
  const tab=tabs.find(client=>client.url.startsWith(scope));
  if(tab){await tab.focus();tab.postMessage({type:'moncy-reminder-open',view});}
  else await self.clients.openWindow(scope+'?reminder='+view);
 })());
});


self.addEventListener('push', event => {
 let message;
 try { message=event.data?.json(); } catch { return; }
 if (!message || typeof message.title !== 'string' || typeof message.body !== 'string') return;
 const view=['home','journal','health','settings','planner'].includes(message.view)?message.view:'home';
 event.waitUntil(self.registration.showNotification(message.title,{
  body:message.body,tag:'moncy-background:'+message.tag,
  icon:new URL('assets/moncy-wellness-logo.svg',self.location.href).href,data:{view}
 }));
});
