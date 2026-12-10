/* Pure reminder rules: stable daily keys, short grace windows, no stale backlog. */
(function(root){
 'use strict';
 function localDate(now){
  return [now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');
 }
 function plannerSlots(state, now=new Date()){
  const day=localDate(now),times=new Set();
  for(const task of state.planner||[]){
   if(task.reminder!==true||task.done||task.date!==day||!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(task.when||''))continue;
   times.add(task.when);
  }
  return [...times].sort().map(time=>({kind:'planner',time,date:day}));
 }
 function plan(state, now, period){
  const day=localDate(now);
  const minute=now.getHours()*60+now.getMinutes(),prefs=state.preferences?.notifications||{},out=[];
  const due=(time,grace=10)=>{if(!/^\d{2}:\d{2}$/.test(time||''))return false;const [h,m]=time.split(':').map(Number);return h<24&&m<60&&minute>=h*60+m&&minute<=h*60+m+grace};
  const add=(key,title,body,view='home')=>out.push({key:`${day}:${key}`,title,body,view});
  if(prefs.medication===true)for(const med of state.medications||[]){
   if(due(med.clock,5)&&!(med.logs||[]).some(log=>log.date===day))add('med:'+med.id+':'+med.clock,'Medication reminder',`${med.name} · ${med.dose}. Scheduled ${med.clock}. Follow your prescribed instructions.`,'health');
  }
  if(prefs.period===true&&period?.nextText&&minute>=9*60&&minute<22*60){
   const from=new Date(day+'T12:00:00'),to=new Date(period.nextText+'T12:00:00'),days=Math.round((to-from)/86400000);
   if(days>=0&&days<=2)add('period:'+period.nextText,days===0?'Estimated period date today':'Period estimate coming up',`Your estimated period date is ${period.nextText}. Predictions can vary.`,'health');
  }
  if(prefs.checkin===true)for(const [time,slot] of [['08:00','Morning'],['14:00','Afternoon'],['21:00','Night']]){
   if(due(time)&&!(state.mindEntries||[]).some(item=>item.date===day&&item.slot===slot))add('mind:'+slot,'State of mind · '+slot,'Take a gentle moment to notice how you feel.');
  }
  if(prefs.hydration===true){
   const total=(state.water?.logs||[]).filter(log=>log.date===day).reduce((n,log)=>n+Number(log.ml||0),0);
   if(total<Number(state.water?.goal||2000))for(const time of ['11:00','15:00','19:00'])if(due(time))add('water:'+time,'Hydration reminder','A gentle nudge to have some water if you need it.','health');
  }
  if(prefs.journal===true&&due('21:00')&&!(state.journal||[]).some(item=>item.date===day))add('journal','Journaling reminder','Would a few quiet lines help you close the day?','journal');
  if(prefs.sleep===true&&due('22:00'))add('sleep','Bedtime wind-down','Begin easing into a calmer evening when you can.');
  for(const slot of plannerSlots(state,now))if(due(slot.time,2))
   add('planner:'+slot.time,'Day Planner reminder','A planned task is due.','planner');
  return out;
 }
 root.MoncyReminderPlan=plan;
 root.MoncyPlannerSlots=plannerSlots;
})(typeof window==='undefined'?globalThis:window);

