/* Dedicated Admin push subscription. The site's wellness reminder worker is separate. */
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));
self.addEventListener('push',event=>{
  let message;try{message=event.data?.json();}catch{return;}
  if(!message||typeof message.title!=='string'||typeof message.body!=='string')return;
  event.waitUntil(self.registration.showNotification(message.title,{body:message.body,tag:'moncy-admin:'+String(message.tag||'alert'),icon:new URL('../assets/moncy-wellness-logo.svg',self.location.href).href,data:{adminAlerts:true}}));
});
self.addEventListener('notificationclick',event=>{
  event.notification.close();
  const url=new URL('../',self.location.href);url.searchParams.set('adminAlerts','1');
  event.waitUntil(self.clients.openWindow(url.href));
});
