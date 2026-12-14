/* Admin intelligence UI; no visitor content or persistent device identifiers. */
window.MoncyAdminIntelligence = (() => {
"use strict";
const el=id=>document.getElementById(id);
const node=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=String(text);if(cls)n.className=cls;return n;};
const fmtDate=v=>v?new Date(v).toLocaleString("en-IN",{timeZone:"Asia/Kolkata"}):"—";
const bytes=v=>v==null?"—":v>=1048576?(v/1048576).toFixed(2)+" MB":(v/1024).toFixed(1)+" KB";
const duration=v=>Math.floor(v/60)+"m "+Math.floor(v%60)+"s";
const sum=(a,k)=>a.reduce((n,x)=>n+Number(x[k]||0),0);
let request,context,seq=0,data=null,page="",filter="all",days=7;
let refreshTimer=null,inactiveOpen=true,historySort="latest",expandedSessions=new Set(),refreshing=false,sessionSearch="",sessionDuration="all";
const roots=["intelActivity","intelConnections","intelInsights","intelSystem","intelStorage"];
function clear(){pause();inactiveOpen=false;historySort="latest";expandedSessions.clear();seq++;data=null;for(const id of roots)el(id)?.replaceChildren();}
function section(root,title,subtitle){const s=node("section",undefined,"admin-panel intel-card");s.append(node("h4",title));if(subtitle)s.append(node("p",subtitle,"muted"));root.append(s);return s;}
function metric(root,label,value,sub){const s=node("div",undefined,"intel-metric");s.append(node("small",label,"muted"),node("strong",value),node("small",sub,"muted"));root.append(s);}
function line(root,label,value){const d=node("div",undefined,"intel-line");d.append(node("span",label,"muted"),node("strong",value));root.append(d);}
function empty(root,text){root.append(node("p",text,"muted intel-empty"));}
function bars(root,entries){if(!entries.length){empty(root,"No data recorded.");return;}const max=Math.max(1,...entries.map(x=>x[1]));for(const [label,n] of entries){const d=node("div",undefined,"intel-bar-row");const track=node("div",undefined,"intel-track"),fill=node("div",undefined,"intel-fill");fill.style.width=(n/max*100)+"%";track.append(fill);d.append(node("span",label),track,node("strong",n));root.append(d);}}
function group(rows,key){const m=new Map();for(const r of rows)m.set(r[key]||"Other",(m.get(r[key]||"Other")||0)+1);return [...m].sort((a,b)=>b[1]-a[1]);}
function controls(root,withFilter=false){const wrap=node("div",undefined,"intel-controls");const select=node("select");select.setAttribute("aria-label","Date range");for(const d of [1,7,30])select.append(new Option(d===1?"Last 24 hours":"Last "+d+" days",String(d)));select.value=String(days);select.onchange=()=>{days=Number(select.value);void open(page);};wrap.append(select);if(withFilter){const f=node("select");f.setAttribute("aria-label","Device category");for(const v of ["all","Mobile","Tablet","Desktop","Other"])f.append(new Option(v==="all"?"All device types":v,v));f.value=filter;f.onchange=()=>{filter=f.value;render()};wrap.append(f);}const b=node("button","Refresh","btn soft small");b.type="button";b.onclick=()=>void open(page);wrap.append(b);root.append(wrap);}
function activity(root,rows){controls(root);const grid=node("div",undefined,"intel-grid");root.append(grid);const count=data.total;const successes=sum(rows,"sync_ok"),failures=sum(rows,"sync_failed"),requests=successes+failures;metric(grid,"Opted-in sessions",count??"—","Not unique devices");metric(grid,"Avg visible time",rows.length?duration(sum(rows,"active_seconds")/rows.length):"—","Approximate");metric(grid,"Save success",requests?(successes/requests*100).toFixed(1)+"%":"—",requests+" observed saves");metric(grid,"Avg save latency",requests?Math.round(sum(rows,"sync_ms")/requests)+" ms":"—","Observed save requests");
const traffic=section(root,"Session traffic","India time · opted-in sessions only");const buckets=new Map();const format=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit",day:"2-digit"});for(let i=days-1;i>=0;i--)buckets.set(format.format(new Date(Date.now()-i*86400000)),0);for(const r of rows){const key=format.format(new Date(r.started_at));buckets.set(key,(buckets.get(key)||0)+1);}bars(traffic,[...buckets].map(([k,n])=>[k.slice(5),n]));
const layout=node("div",undefined,"intel-two");root.append(layout);const devices=section(layout,"Device categories");bars(devices,group(rows,"device"));const browsers=section(layout,"Browsers");bars(browsers,group(rows,"browser"));const os=section(root,"Operating systems");bars(os,group(rows,"os"));
const heat=section(root,"Visiting hours","IST · session start times");const matrix=Array.from({length:7},()=>Array(24).fill(0));for(const r of rows){const t=new Date(Date.parse(r.started_at)+19800000);matrix[(t.getUTCDay()+6)%7][t.getUTCHours()]++;}const mx=Math.max(1,...matrix.flat());const gridHeat=node("div",undefined,"intel-heat");for(let i=0;i<7;i++){gridHeat.append(node("span",["Mon","Tue","Wed","Thu","Fri","Sat","Sun"][i]));for(let h=0;h<24;h++){const cell=node("span",undefined,"intel-cell");cell.style.opacity=String(.12+.88*matrix[i][h]/mx);cell.title=["Mon","Tue","Wed","Thu","Fri","Sat","Sun"][i]+" "+h+":00 · "+matrix[i][h];gridHeat.append(cell);}}heat.append(gridHeat);heat.append(node("p","00:00                          12:00                         23:00","muted"));
const exportBtn=node("button","Export aggregated CSV","btn soft small");exportBtn.type="button";exportBtn.onclick=()=>{const csv=["date,session_count",...[...buckets].map(([k,v])=>k+","+v)].join("\n");const u=URL.createObjectURL(new Blob([csv],{type:"text/csv"}));const a=node("a");a.href=u;a.download="moncy-activity.csv";a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);};root.append(exportBtn);}
function isRecent(r,now){const age=now-Date.parse(r.last_seen);return r.visible===true&&Number.isFinite(age)&&age>=-5000&&age<90000;}
const istDay=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit",day:"2-digit"});
function connectionIcon(device){
 const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");svg.setAttribute("viewBox","0 0 24 24");svg.setAttribute("fill","none");svg.setAttribute("stroke","currentColor");svg.setAttribute("stroke-width","1.6");svg.setAttribute("stroke-linecap","round");svg.setAttribute("stroke-linejoin","round");svg.setAttribute("aria-hidden","true");
 const paths=device==="Mobile"?["M8 3h8a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z","M11 18h2"]:device==="Tablet"?["M5 3h14v18H5z","M11 18h2"]:["M3 4h18v13H3z","M8 21h8","M12 17v4"];
 for(const d of paths){const p=document.createElementNS(svg.namespaceURI,"path");p.setAttribute("d",d);svg.append(p);}return svg;
}
function connectionCard(r,recent){
 const card=node("details",undefined,"admin-panel intel-device intel-session"+(recent?" intel-session-active":""));card.open=expandedSessions.has(r.id);card.dataset.sessionId=r.id;card.addEventListener("toggle",()=>{if(card.open)expandedSessions.add(r.id);else expandedSessions.delete(r.id);});
 const summary=node("summary"),icon=node("span",undefined,"intel-session-icon"),copy=node("span",undefined,"intel-session-copy"),right=node("span",undefined,"intel-session-right");
 icon.append(connectionIcon(r.device));copy.append(node("strong",r.os+" · "+r.browser),node("small",r.device+" · "+duration(r.active_seconds),"muted"));right.append(node("span",recent?"Recently active":"Inactive / unknown",recent?"intel-status intel-live":"intel-status muted"),node("small",fmtDate(r.last_seen),"muted"));
 summary.append(icon,copy,right,node("span","⌄","intel-chevron"));card.append(summary);
 const stats=node("div",undefined,"intel-grid intel-session-stats");metric(stats,"Visible duration",duration(r.active_seconds),"Estimated");const n=Number(r.sync_ok||0)+Number(r.sync_failed||0);metric(stats,"Mean save response",n?Math.round(r.sync_ms/n)+" ms":"—",n+" observed saves");card.append(stats);
 line(card,"Session started",fmtDate(r.started_at));line(card,"Last heartbeat",fmtDate(r.last_seen));line(card,"Successful saves",r.sync_ok);line(card,"Failed saves",r.sync_failed);
 const elapsed=Math.max(0,(Date.parse(r.last_seen)-Date.parse(r.started_at))/1000);line(card,"Observed session span",Number.isFinite(elapsed)?duration(elapsed):"—");
 const narrative=node("section",undefined,"intel-session-report");
 narrative.append(node("h5","Session briefing"),node("p","This "+String(r.device||"browser").toLowerCase()+" session recorded "+duration(Number(r.active_seconds)||0)+" of estimated visible time, with "+Number(r.sync_ok||0)+" successful and "+Number(r.sync_failed||0)+" failed save requests."));
 const timeline=node("div",undefined,"intel-session-timeline");
 for(const [label,date] of [["Website opened",r.started_at],["Last observed heartbeat",r.last_seen]]){const event=node("div",undefined,"intel-timeline-item");event.append(node("strong",label),node("small",fmtDate(date),"muted"));timeline.append(event);}
 narrative.append(timeline,node("p","Section visits and individual actions were not collected by the existing analytics. Closing time is not known.","muted"));card.append(narrative);
 if(n){const track=node("div",undefined,"intel-track intel-sync-track"),fill=node("div",undefined,"intel-fill intel-sync-fill");fill.style.width=(100*r.sync_ok/n)+"%";track.append(fill);line(card,"Save success",(100*r.sync_ok/n).toFixed(1)+"%");card.append(track);}
 return card;
}
function connections(root,rows){
 controls(root,true);const now=Date.now();
 const tools=node("div",undefined,"intel-session-tools");
 const search=node("input");search.type="search";search.placeholder="Search browser, OS, date or session";search.setAttribute("aria-label","Search sessions");search.value=sessionSearch;
 const dur=node("select");dur.setAttribute("aria-label","Visible duration");for(const [value,label] of [["all","Any duration"],["short","Under 5 minutes"],["medium","5–15 minutes"],["long","15 minutes or more"]])dur.append(new Option(label,value));dur.value=sessionDuration;
 search.onchange=()=>{sessionSearch=search.value;render();};dur.onchange=()=>{sessionDuration=dur.value;render();};tools.append(search,dur);root.append(tools);
 const query=sessionSearch.trim().toLowerCase();
 const filtered=rows.filter(r=>{
  const n=Number(r.active_seconds)||0;
  return (filter==="all"||r.device===filter)&&(!query||[r.id,r.device,r.os,r.browser,fmtDate(r.started_at)].join(" ").toLowerCase().includes(query))&&(sessionDuration==="all"||(sessionDuration==="short"&&n<300)||(sessionDuration==="medium"&&n>=300&&n<900)||(sessionDuration==="long"&&n>=900));
 });
 const recent=filtered.filter(r=>isRecent(r,now)).sort((a,b)=>Date.parse(b.last_seen)-Date.parse(a.last_seen));
 const inactive=filtered.filter(r=>!isRecent(r,now)).sort((a,b)=>(historySort==="latest"?1:-1)*(Date.parse(b.last_seen)-Date.parse(a.last_seen)));
 const summary=node("div",undefined,"intel-grid");root.append(summary);metric(summary,"Recently active",recent.length,"Visible heartbeat < 90 seconds");metric(summary,"Inactive sessions",inactive.length,"In selected range");
 const header=node("div",undefined,"intel-connection-heading");header.append(node("h4","Recently active sessions"),node("small","Latest heartbeat first · refreshes every 30s","muted"));root.append(header);
 if(!recent.length)empty(root,"No recently active sessions in this range.");for(const r of recent)root.append(connectionCard(r,true));
 const history=node("details",undefined,"admin-panel intel-history");history.open=inactiveOpen;history.addEventListener("toggle",()=>{inactiveOpen=history.open;});const hs=node("summary");hs.append(node("strong","Recent session history"),node("span",inactive.length+" sessions","muted"),node("span","⌄","intel-chevron"));history.append(hs);
 const sort=node("select");sort.setAttribute("aria-label","Inactive session time order");sort.append(new Option("Latest activity first","latest"),new Option("Oldest activity first","oldest"));sort.value=historySort;sort.onchange=()=>{historySort=sort.value;inactiveOpen=true;render();};history.append(sort);
 if(!inactive.length)empty(history,"No inactive sessions in this range.");
 let previousDay="";const today=istDay.format(new Date(now)),yesterday=istDay.format(new Date(now-86400000));
 for(const r of inactive){const day=istDay.format(new Date(r.last_seen));if(day!==previousDay){history.append(node("h5",day===today?"Today":day===yesterday?"Yesterday":day,"intel-day-heading"));previousDay=day;}history.append(connectionCard(r,false));}root.append(history);
 const overview=section(root,"Session distribution","Selected range · browser sessions, not unique devices");bars(overview,group(filtered,"device"));
 const counts=section(root,"Session summary","Calculated from the filtered, recorded sessions");line(counts,"Observed sessions",filtered.length);line(counts,"Estimated visible time",duration(sum(filtered,"active_seconds")));line(counts,"Successful saves",sum(filtered,"sync_ok"));line(counts,"Failed saves",sum(filtered,"sync_failed"));
 root.append(node("p","Times are shown in IST. Activity is estimated from visible heartbeats; inactivity does not prove that a device disconnected. One card represents a browser session, not a known person or physical device.","muted"));
}
function insights(root,rows){controls(root);const s=section(root,"Calculated insights","Based on recorded, opted-in sessions");const prior=data.previous,total=data.total;if(prior!=null&&total!=null)line(s,"Previous comparable period",prior+" sessions");if(prior>0&&total!=null)line(s,"Change vs previous period",((total-prior)/prior*100).toFixed(1)+"%");if(rows.length){line(s,"Most common device",group(rows,"device")[0][0]);const hours=Array(24).fill(0);for(const r of rows)hours[(new Date(Date.parse(r.started_at)+19800000)).getUTCHours()]++;line(s,"Busiest hour",hours.indexOf(Math.max(...hours))+":00 IST");}else empty(s,"Not enough recorded sessions for useful insights.");const m=data.metrics;if(m){line(s,"Archived records",m.archive_count);line(s,"Database size",bytes(m.database_bytes));}const fail=sum(rows,"sync_failed");line(s,"Save failures observed",fail);if(fail)s.append(node("p","Review the database logs for the observed save failures.","muted"));}
function system(root){controls(root);const s=section(root,"Service checks","Checks reflect the current request; not continuous uptime monitoring.");line(s,"Admin authentication","Verified for this request");line(s,"Wellness database",data.metrics?"Metrics query successful":"Metrics unavailable");line(s,"Analytics database",data.sessions?"Query successful":"Query unavailable");line(s,"Notification registrations",(context()?.devices||[]).length+" registered · delivery not verified");line(s,"Last wellness save",fmtDate(data.metrics?.last_saved));line(s,"Server timestamp",fmtDate(data.serverTime));line(s,"Archive records",data.metrics?.archive_count??"—");const links=section(root,"Diagnostics");for(const [label,url] of [["GitHub deployments","https://github.com/expensivebreath-art/Moncy-reddy-wellness/actions"],["Supabase logs","https://supabase.com/dashboard/project/vteokpkquyqldftepxqs/logs/explorer"],["Notification backend","https://supabase.com/dashboard/project/wyexkukpmkxoyzudawqz/functions"]]){const a=node("a",label,"btn soft small");a.href=url;a.target="_blank";a.rel="noopener noreferrer";links.append(a);}}
function storage(root){controls(root);const m=data.metrics;const s=section(root,"Database footprint","Stored JSON and database size; not total object storage usage.");if(!m){empty(s,"Storage metrics unavailable.");return;}const grid=node("div",undefined,"intel-grid");s.append(grid);metric(grid,"Database size",bytes(m.database_bytes),"PostgreSQL database");metric(grid,"Active state",bytes(m.state_bytes),"Stored JSON size");metric(grid,"Trash payloads",bytes(m.archive_bytes),"Stored JSON size");metric(grid,"Trash records",m.archive_count,"Archived items");bars(s,[["Active state KB",Math.round(m.state_bytes/1024)],["Trash KB",Math.round(m.archive_bytes/1024)]]);const b=node("button","Remove analytics older than 30 days","btn soft small");b.type="button";b.onclick=async()=>{if(!confirm("Remove analytics sessions older than 30 days? Wellness records are not affected."))return;b.disabled=true;try{await request("analytics-clear",{confirm:true});await open(page);}catch(e){empty(s,e.message);}finally{b.disabled=false;}};s.append(b);}
const map={activity:"intelActivity",connections:"intelConnections",insights:"intelInsights",system:"intelSystem",storage:"intelStorage"};
function render(){const root=el(map[page]);if(!root||!data)return;root.replaceChildren();if(data.sessions===null&&["activity","connections","insights"].includes(page)){controls(root);empty(root,"Analytics unavailable.");return;}if(data.truncated)root.append(node("p","Charts summarize the most recent 1,000 sessions; total count may be larger.","muted"));({activity,connections,insights,system,storage})[page](root,data.sessions||[]);}
function pause(){if(refreshTimer!==null){clearInterval(refreshTimer);refreshTimer=null;}seq++;refreshing=false;page="";}
async function open(key,{silent=false}={}){
 if(!map[key]||!request){pause();return;}
 if(page!==key){pause();page=key;data=null;}
 if(key==="connections"&&refreshTimer===null){refreshTimer=setInterval(()=>{const dialog=el("moncyAdmin"),workspace=el("adminWorkspace");if(!dialog?.open||workspace?.hidden||el("intelConnections")?.hidden){pause();return;}if(!document.hidden&&!refreshing)void open("connections",{silent:true});},30000);}
 if(key!=="connections"&&refreshTimer!==null){clearInterval(refreshTimer);refreshTimer=null;}
 const v=++seq,root=el(map[key]);refreshing=true;
 if(!silent||!data)root.replaceChildren(node("p","Loading cloud metrics…","muted"));
 try{const result=await request("intelligence",{days});if(v!==seq)return;data=result;render();}
 catch(e){if(v!==seq)return;if(silent&&data){root.querySelector(".intel-refresh-warning")?.remove();root.prepend(node("p","Refresh failed; showing last retrieved data.","muted intel-refresh-warning"));}else root.replaceChildren(node("p",e.message||"Metrics unavailable","muted"));}
 finally{if(v===seq)refreshing=false;}
}
el("moncyAdmin")?.addEventListener("close",clear);
return {init(fn,ctx){request=fn;context=ctx;},open,clear};
})();