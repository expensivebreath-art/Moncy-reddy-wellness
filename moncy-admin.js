(() => {
  const endpoint="https://wyexkukpmkxoyzudawqz.supabase.co/functions/v1/moncy-reminders";
  const sessionKey="moncy-admin-session";
  const defaults={
    welcome:"Moncy darling, welcome to your inner universe.",
    quote:"You only need one honest line to remember how today felt.",
    motion:"slow",accent:"",hugTitle:"",hugBody:"",letterBody:"",letterMax:1,letterDays:0,letterEpoch:"1",burnMessage:"",maintenance:false,maintenanceMessage:"",
    announcement:{enabled:false,id:"1",title:"",body:"",style:"bloom",mode:"once",steps:[],destination:"home"},
    order:["quote","health","mind"],hidden:[],paused:[],quietStart:"",quietEnd:"",
    times:{journal:["21:00"],hydration:["11:00","15:00","19:00"],checkin:["08:00","14:00","21:00"],sleep:["22:00"]}
  };
  const labels={quote:"Quote of the day",health:"Health at a glance",mind:"State of mind",insights:"Journal insights",
    journal:"Journal",hydration:"Hydration",checkin:"State of mind",sleep:"Bedtime",medication:"Medication"};
  const cardSelectors={quote:"#dailyQuoteCard",health:'[aria-labelledby="homeHealthTitle"]',mind:"#stateOfMind",insights:"#journalStreakBar"};
  const reminderKinds=["journal","hydration","checkin","sleep","medication"];
  const nodes=Object.fromEntries(Object.entries(cardSelectors).map(([key,selector])=>[key,document.querySelector(selector)]));
  const originalQuote=[...document.querySelector('.universe-quote').childNodes].map(node=>node.cloneNode(true));
  const anchors={};
  for(const key of defaults.order){
    if(!nodes[key])continue;
    anchors[key]=document.createComment("Home card position");
    nodes[key].before(anchors[key]);
  }
  const persistentKey=sessionKey+"-remembered";
  const storage={
    read(){let temporary="",remembered="";try{temporary=sessionStorage.getItem(sessionKey)||"";}catch{}try{remembered=localStorage.getItem(persistentKey)||"";}catch{}return temporary||remembered;},
    write(value,remember=false){
      let persisted=false;
      try{if(value)sessionStorage.setItem(sessionKey,value);else sessionStorage.removeItem(sessionKey);}catch{}
      try{if(value&&remember){localStorage.setItem(persistentKey,value);persisted=true;}else localStorage.removeItem(persistentKey);}catch{}
      return persisted;
    }
  };
  let token=storage.read(),snapshot=null,busy=false,setupNeeded=false;
  const el=id=>document.getElementById(id);
  const dialog=el("moncyAdmin");
  const status=el("adminStatus");

  const request=async(action,data={})=>{
    const response=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({action,session:token,...data}),signal:AbortSignal.timeout(12000)});
    const result=await response.json();
    if(!response.ok){
      const error=new Error(result.error||"Admin service unavailable.");
      error.status=response.status;
      throw error;
    }
    return result;
  };
  function config(input={}){
    return {...defaults,...input,times:{...defaults.times,...input.times},announcement:{...defaults.announcement,...input.announcement}};
  }
  function apply(input,verified=true){
    const value=config(input);window.MoncyPublishedConfig=value;window.MoncyPublishedConfigVerified=verified;window.MoncyApplyJournalSettings?.(value,verified);const launch=el("authView"),message=launch.querySelector(".universe-loading p"),quote=launch.querySelector(".universe-quote");
    message.textContent=value.welcome||defaults.welcome;
    if(value.quote)quote.textContent=value.quote;
    else quote.replaceChildren(...originalQuote.map(node=>node.cloneNode(true)));
    launch.dataset.adminMotion=value.motion;
    if(value.accent)launch.style.setProperty("--admin-launch-accent",value.accent);
    else launch.style.removeProperty("--admin-launch-accent");
    const ordered=defaults.order.map(key=>anchors[key]);
    value.order.forEach((key,index)=>{
      if(nodes[key]&&ordered[index])ordered[index].after(nodes[key]);
    });
    for(const [key,node] of Object.entries(nodes))if(node)node.classList.toggle("admin-card-hidden",value.hidden.includes(key));
  }
  let publicRevision=null,polling=false;
  async function pollPublished(){if(polling)return;polling=true;try{const result=await request("site-config");if(publicRevision!==result.revision||!window.MoncyPublishedConfig||window.MoncyPublishedConfigVerified===false){publicRevision=result.revision;apply(result.published);}}catch{if(!window.MoncyPublishedConfig)apply(defaults,false);}finally{polling=false;}}
  void pollPublished();setInterval(pollPublished,15000);window.addEventListener("focus",pollPublished);document.addEventListener("visibilitychange",()=>{if(!document.hidden)void pollPublished();});

  function row(tag,text,className){
    const element=document.createElement(tag);
    if(text)element.textContent=text;
    if(className)element.className=className;
    return element;
  }
  function button(text,task){
    const element=row("button",text,"btn soft small");
    element.type="button";
    element.addEventListener("click",()=>void run(task,element));
    return element;
  }
  // Dashboard navigation keeps the original forms and their unsaved values mounted.
  const pageInfo={
    overview:["Overview","Your wellness space at a glance."],
    appearance:["Appearance","Personalize the journal, welcome, opening animation and maintenance mode."],
    announcement:["Decorative screens","Create a welcome message or an update guide to show on Home."],
    layout:["Home layout","Arrange the cards that appear on the home screen."],
    notifications:["Notifications","Manage connected devices and test notification delivery."],
    adminAlerts:["Admin Alerts","Choose activity notifications and their dedicated Admin devices."],
    schedule:["Reminder schedule","Set reminder times, quiet hours and paused categories."],
    activity:["Activity analytics","Graphical traffic and database save measurements."],
    connections:["Connection activity","Expandable opted-in browser session cards."],
    insights:["Smart insights","Calculated trends from real activity."],
    system:["System health","Live service checks and diagnostics."],
    storage:["Cloud storage","Database footprint and analytics retention."],
    revisions:["Revision history","Review published settings and restore an earlier revision."],
    trash:["Trash Bin","View, restore or permanently remove recoverable records."],
    studios:["Management studios","Quick access to existing publishing, notifications, recovery and diagnostic tools."],
    privacy:["Privacy centre","Manage the published privacy notice and analytics retention."],
    account:["Account security","Manage your administrator password and active sessions."]
  };
  let adminPage=new URLSearchParams(location.search).get("adminAlerts")==="1"?"adminAlerts":"overview";
  const configPages=new Set(["appearance","layout","schedule","announcement"]);
  function navigateAdmin(key){
    if(!pageInfo[key]||!el("adminPageTitle"))return;
    adminPage=key;
    el("adminPageTitle").textContent=pageInfo[key][0];
    el("adminPageSubtitle").textContent=pageInfo[key][1];
    dialog.querySelectorAll("[data-admin-page]").forEach(node=>{node.hidden=node.dataset.adminPage!==key;});
    dialog.querySelectorAll("[data-admin-nav]").forEach(node=>{
      if(node.dataset.adminNav===key)node.setAttribute("aria-current","page");else node.removeAttribute("aria-current");
    });
    if(el("adminConfigActions"))el("adminConfigActions").hidden=!configPages.has(key);
    el("adminConfiguration").hidden=!configPages.has(key);
    const main=el("adminMain");if(main)main.scrollTop=0;
    if(key==="trash")showTrashReadiness();
    if(key==="privacy")void loadPrivacyStudio();
    window.MoncyAdminIntelligence?.open(key);
    if(key==="adminAlerts")window.MoncyAdminAlerts?.open(()=>token);
  }
  // Published decorative screens are public site copy, never private records.
  const shownAnnouncements=new Set();
  let announcementDialog=null;
  function showAnnouncement(a,preview=false){
    if(!a||(!a.title&&!a.body&&!(a.steps||[]).length))return;
    if(announcementDialog?.open)return;
    const d=row("dialog",null,"moncy-announcement");announcementDialog=d;
    d.dataset.style=["bloom","space","burgundy","ivory"].includes(a.style)?a.style:"bloom";
    d.setAttribute("aria-label",a.title||"A little something new");
    const card=row("article",null,"announcement-card");
    const art=row("div",a.style==="space"?"☾":a.style==="burgundy"?"♡":a.style==="ivory"?"✦":"❀","announcement-art");art.setAttribute("aria-hidden","true");
    const label=row("small",preview?"ADMIN PREVIEW":"A LITTLE SOMETHING FOR YOU","announcement-kicker");
    const title=row("h2",a.title||"Something new");
    const body=row("p",a.body||"","announcement-copy");
    card.append(art,label,title,body);
    if(Array.isArray(a.steps)&&a.steps.length){const list=row("ol",null,"announcement-steps");for(const step of a.steps.slice(0,6))list.append(row("li",step));card.append(list);}
    const actions=row("div",null,"announcement-actions");
    const close=row("button",preview?"Close preview":"Continue to home","announcement-close");close.type="button";close.onclick=()=>d.close();actions.append(close);
    const target=["journal","health","planner","selfcare"].includes(a.destination)?a.destination:null;
    if(!preview&&target&&document.querySelector('[data-view="'+target+'"]')){const go=row("button","Explore "+(target==="selfcare"?"self care":target),"announcement-go");go.type="button";go.onclick=()=>{d.close();document.querySelector('[data-view="'+target+'"]')?.click();};actions.append(go);}
    card.append(actions);d.append(card);document.body.append(d);
    d.addEventListener("close",()=>{d.remove();announcementDialog=null;},{once:true});
    try{d.showModal();}catch{d.remove();announcementDialog=null;return;}
    if(!preview){shownAnnouncements.add(a.id);if(a.mode==="once")try{localStorage.setItem("moncy-announcement-seen:"+a.id,"1");}catch{}}
  }
  function checkAnnouncement(){
    const a=window.MoncyPublishedConfig?.announcement;
    if(!window.MoncyPublishedConfigVerified||!a?.enabled||!a.id||shownAnnouncements.has(a.id)||document.hidden||window.MoncyPublishedConfig?.maintenance)return;
    const app=el("appView"),home=el("home");if(!app||app.classList.contains("hidden")||app.inert||app.hasAttribute("data-welcome-pending")||!home?.classList.contains("active-view")||document.querySelector("dialog[open]"))return;
    if(a.mode==="once")try{if(localStorage.getItem("moncy-announcement-seen:"+a.id))return;}catch{}
    showAnnouncement(a);
  }
  setInterval(checkAnnouncement,1000);
  const trashEndpoint="https://vteokpkquyqldftepxqs.supabase.co/functions/v1/moncy-wellness-trash";
  let trashPage=0,trashCategory="",trashSequence=0,trashCount=null,trashItems=[],trashSelected=new Set(),recoveryActions=[];
  const trashDate=v=>v&&Number.isFinite(Date.parse(v))?new Date(v).toLocaleString("en-IN",{timeZone:"Asia/Kolkata"}):"Not recorded";
  const prettyKey=k=>({ml:"Water (ml)",createdAt:"Created",updatedAt:"Updated",body:"Entry",at:"Recorded",leafStyle:"Paper and stationery"}[k]||String(k).replace(/([a-z])([A-Z])/g,"$1 $2").replace(/[_-]/g," ").replace(/^./,x=>x.toUpperCase()));
  function safeMedia(value,kind){
    if(typeof value!=="string"||value.length>16000000)return "";
    if(/^data:(?:image\/(?:png|jpeg|jpg|webp|gif|avif|heic|heif)|audio\/[a-z0-9.+-]+|video\/(?:webm|mp4|quicktime|ogg|3gpp));base64,[A-Za-z0-9+/=]+$/i.test(value)){
      if(kind==="audio"&&/^data:video\/(webm|mp4|ogg);/i.test(value))return value.replace(/^data:video\//i,"data:audio/");
      if(value.toLowerCase().startsWith("data:"+kind+"/"))return value;
    }
    try{const u=new URL(value);if(u.protocol==="https:"&&["vteokpkquyqldftepxqs.supabase.co","wyexkukpmkxoyzudawqz.supabase.co"].includes(u.hostname)&&u.pathname.startsWith("/storage/v1/object/"))return u.href;}catch{}
    return "";
  }
  function renderArchivedRecord(root,record,path){
    let r=record;if(typeof r==="string"&&/^[\[{]/.test(r.trim()))try{r=JSON.parse(r)}catch{}
    const gallery=row("div",null,"admin-recovery-media"),seen=new Set(),blocked=[];
    function addMedia(kind,value,label){
      if(value&&typeof value==="object"){label=value.name||label;value=value.src||value.url||value.dataUrl||value.dataURL;}
      if(typeof value!=="string"||!value||seen.has(value))return;seen.add(value);
      const src=safeMedia(value,kind);if(!src){blocked.push(label||kind);return;}
      const item=row("figure",null,"admin-recovery-attachment");
      const m=row(kind==="image"?"img":kind);m.referrerPolicy="no-referrer";
      if(kind==="image"){m.alt=label||"Archived photograph";m.loading="lazy";const zoom=row("button",null,"admin-recovery-zoom");zoom.type="button";zoom.setAttribute("aria-label","Enlarge archived photograph");zoom.append(m);zoom.onclick=()=>{const d=row("dialog",null,"admin-recovery-lightbox"),big=row("img");big.alt=m.alt;big.referrerPolicy="no-referrer";big.src=src;const close=row("button","Close photo","btn soft");close.type="button";close.onclick=()=>d.close();d.append(big,close);dialog.append(d);d.addEventListener("close",()=>d.remove(),{once:true});d.showModal();};item.append(zoom);}
      else{m.controls=true;m.preload="none";if(kind==="video")m.playsInline=true;item.append(m);}
      m.addEventListener("error",()=>{if(!item.querySelector(".admin-media-error"))item.append(row("p","Media unavailable or unsupported by this browser.","muted admin-media-error"));});
      m.src=src;item.append(row("figcaption",label||({image:"Photograph",video:"Video",audio:"Voice recording"}[kind]),"muted"));gallery.append(item);
    }
    function mediaObject(v,label){if(typeof v==="string"){const k=/^data:(image|audio|video)\//i.exec(v)?.[1];if(k)addMedia(k,v,label);return;}if(!v||typeof v!=="object")return;const source=v.src||v.url||v.dataUrl||v.dataURL;const k=String(v.kind||v.type||v.mime||"").split("/")[0]||(/^data:(image|audio|video)\//i.exec(source||"")?.[1]);if(["image","audio","video"].includes(k))addMedia(k,v,label);}
    if(typeof r==="string"){if(path==="profile.photo")addMedia("image",r,"Profile photograph");else if(/^data:/.test(r))mediaObject(r);else root.append(row("p",r,"admin-recovery-copy"));}
    else if(r&&typeof r==="object"){
      const isJournal=path==="journal",paper=row("article",null,isJournal?"admin-recovery-paper":"admin-recovery-record");
      if(r.title||r.name)paper.append(row("h3",String(r.title||r.name)));
      const mainKeys=["body","text","content","message","note","notes","description","reflection","answer"];
      const rendered=new Set();
      for(const k of mainKeys){if(typeof r[k]==="string"&&r[k].trim()&&!/^data:/.test(r[k])){paper.append(row("p",r[k],"admin-recovery-copy"));rendered.add(k);}}
      const leaf=r.leafStyle;if(leaf&&typeof leaf==="object"){
        if(["lined","dotted","blank"].includes(leaf.paper))paper.dataset.paper=leaf.paper;
        const marks={heart:"♡",moon:"☾",flower:"❀",star:"✦",butterfly:"🦋",rose:"🌹",daisy:"🌼",lavender:"🪻",sunflower:"🌻"};
        const decor=[...(Array.isArray(leaf.stamps)?leaf.stamps:[]),...(Array.isArray(leaf.flowers)?leaf.flowers:[])].map(k=>marks[k]).filter(Boolean);
        if(decor.length)paper.append(row("div",decor.join("  "),"admin-recovery-decor"));
        for(const note of (Array.isArray(leaf.notes)?leaf.notes:[]).slice(0,12))if(typeof note==="string")paper.append(row("aside",note,"admin-recovery-note"));
        if(Array.isArray(leaf.drawing)&&leaf.drawing.length)paper.append(row("small","Drawing data retained; see technical view if not visually available.","muted"));
      }
      if(paper.childNodes.length)root.append(paper);
      for(const [key,kind] of [["photos","image"],["photo","image"],["voices","audio"],["audio","audio"],["videos","video"],["video","video"]]){const value=r[key];for(const v of (Array.isArray(value)?value:[value]).slice(0,30))if(v)addMedia(kind,v,prettyKey(key));}
      for(const k of ["media","attachments","legacy"])for(const v of (Array.isArray(r[k])?r[k]:[]).slice(0,40))mediaObject(v);
      mediaObject(r);
      const skip=new Set(["id","title","name","leafStyle","photos","photo","voices","audio","videos","video","media","attachments","legacy","src","url","dataUrl","dataURL",...rendered]);
      let count=0;
      function readable(parent,obj,depth=0){for(const [key,v] of Object.entries(obj||{})){if(count>=120||depth>3||skip.has(key)||v==null||v==="")continue;if(typeof v==="string"&&(/^data:|^blob:|^https?:/i.test(v)||v.length>4000))continue;count++;if(typeof v==="object"){const details=row("details",null,"admin-recovery-field-group");details.append(row("summary",prettyKey(key)));readable(details,v,depth+1);if(details.childNodes.length>1)parent.append(details);}else{const line=row("div",null,"admin-recovery-field");line.append(row("span",prettyKey(key)),row("strong",typeof v==="boolean"?(v?"Yes":"No"):/^(createdAt|updatedAt|uploadedAt|at|deletedAt)$/.test(key)?trashDate(v):String(v)));parent.append(line);}}}
      const meta=row("div",null,"admin-recovery-fields");readable(meta,r);if(meta.childNodes.length){root.append(row("h4","Record details"),meta);}
    }
    if(gallery.childNodes.length){root.append(row("h4","Retained media"),gallery);}
    if(blocked.length)root.append(row("p",blocked.length+" attachment(s) could not be safely previewed. External links are not loaded automatically.","muted"));
    if(!root.childNodes.length)root.append(row("p","No readable preview is available for this record.","muted"));
    const technical=row("details",null,"admin-recovery-technical");technical.append(row("summary","Technical view · raw JSON"));
    technical.addEventListener("toggle",()=>{if(technical.open&&technical.childNodes.length===1){const raw=typeof record==="string"?record:JSON.stringify(record,null,2);technical.append(row("pre",raw.length>150000?raw.slice(0,150000)+"\n… large payload truncated for mobile display":raw,"admin-trash-payload"));}});
    root.append(technical);
  }
  function updateTrashSelection(){const b=el("adminTrashBulkRestore");if(b){b.disabled=trashSelected.size===0;b.textContent="Restore selected ("+trashSelected.size+")";}}
  function applyTrashSearch(){const q=(el("adminTrashSearch")?.value||"").trim().toLowerCase(),sort=el("adminTrashSort")?.value||"newest",list=el("adminTrashList");if(!list)return;const cards=[...list.querySelectorAll(".admin-trash-card")];for(const card of cards)card.hidden=!!q&&!card.dataset.search.includes(q);cards.sort((x,y)=>sort==="oldest"?Number(x.dataset.time)-Number(y.dataset.time):sort==="title"?x.dataset.search.localeCompare(y.dataset.search):Number(y.dataset.time)-Number(x.dataset.time));for(const card of cards)list.append(card);const result=el("adminTrashSearchCount");if(result)result.textContent=cards.filter(x=>!x.hidden).length+" shown on this page";}
  let auditPage=0,auditSeq=0,policyVersion=null,policySeq=0;
  async function loadAudit(page=0){
    const list=el("adminTrashHistory"),note=el("adminAuditStatus");if(!token||!list||!note)return;
    const requestToken=token,seq=++auditSeq;note.textContent="Loading recovery audit…";
    try{
      const result=await trashRequest("recovery-audit",{page,filter:el("adminAuditFilter")?.value||""});
      if(seq!==auditSeq||requestToken!==token||adminPage!=="trash")return;
      auditPage=result.page;list.replaceChildren(...result.items.map(x=>{const li=row("li",null,"admin-recovery-field");li.append(row("span",x.action==="restore"?"Restored record":"Permanently removed"),row("strong",trashDate(x.occurred_at)));return li;}));
      note.textContent=result.count?result.count+" recorded actions · page "+(auditPage+1):"No recovery actions recorded since audit logging was enabled.";
      el("adminAuditPrev").disabled=auditPage===0;el("adminAuditNext").disabled=(auditPage+1)*result.size>=result.count;
    }catch(error){if(seq===auditSeq&&requestToken===token)note.textContent=error.message||"Recovery audit unavailable.";}
  }
  function logRecovery(){void loadAudit(0);}
  async function loadPrivacyStudio(){
    const field=el("adminPrivacyText"),note=el("adminPrivacyStatus");if(!field||!token)return;
    const seq=++policySeq,requestToken=token;policyVersion=null;field.disabled=true;el("adminPrivacySave").disabled=true;note.textContent="Loading published notice…";
    try{const result=await trashRequest("policy-read");if(seq!==policySeq||requestToken!==token||adminPage!=="privacy")return;
      field.value=result.policy_text||"";policyVersion=result.updated_at;field.disabled=false;el("adminPrivacySave").disabled=!policyVersion;note.textContent="Last updated: "+trashDate(policyVersion);
    }catch(error){if(seq===policySeq&&requestToken===token)note.textContent=error.message;}
  }
  el("adminAuditRefresh")?.addEventListener("click",()=>void loadAudit(0));
  el("adminAuditFilter")?.addEventListener("change",()=>void loadAudit(0));
  el("adminAuditPrev")?.addEventListener("click",()=>void loadAudit(Math.max(0,auditPage-1)));
  el("adminAuditNext")?.addEventListener("click",()=>void loadAudit(auditPage+1));
  el("adminPrivacyReload")?.addEventListener("click",()=>void loadPrivacyStudio());
  el("adminPrivacySave")?.addEventListener("click",()=>void run(async()=>{if(!policyVersion||!confirm("Publish this privacy notice? This does not itself change visitor consent or analytics collection."))return;await trashRequest("policy-save",{text:el("adminPrivacyText").value,expected:policyVersion});await loadPrivacyStudio();status.textContent="Privacy notice published.";},el("adminPrivacySave")));
  el("adminPrivacyClear")?.addEventListener("click",()=>void run(async()=>{if(!confirm("Remove analytics sessions older than 30 days? Wellness records and recovery audit are not affected."))return;await trashRequest("analytics-clear",{confirm:true});status.textContent="Old analytics cleared.";},el("adminPrivacyClear")));

  async function trashRequest(action,data={}){
    const response=await fetch(trashEndpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action,session:token,...data}),signal:AbortSignal.timeout(20000)});
    const result=await response.json();
    if(!response.ok){const err=new Error(result.error||"Trash service unavailable.");err.status=response.status;throw err;}
    return result;
  }
  window.MoncyAdminIntelligence?.init(trashRequest,()=>snapshot);
  function clearTrashDetails(){const detail=el("adminTrashDetail");if(detail){detail.hidden=true;detail.replaceChildren();}}
  function setTrashCount(count){trashCount=count;const kpi=el("adminKpiTrash");if(kpi)kpi.textContent=count===null?"—":String(count);}
  function trashButton(label,fn,destructive=false){
    const b=row("button",label,"btn soft small"+(destructive?" admin-trash-danger":""));b.type="button";
    b.addEventListener("click",()=>void run(fn,b));return b;
  }
  async function loadTrash(page=0,{countOnly=false}={}){
    if(!token||!el("adminTrashStatus"))return;
    const requestToken=token,seq=++trashSequence;
    const message=el("adminTrashStatus"),list=el("adminTrashList"),prev=el("adminTrashPrev"),next=el("adminTrashNext");
    if(!countOnly){trashItems=[];trashSelected.clear();updateTrashSelection();clearTrashDetails();message.textContent="Loading deleted records…";list.replaceChildren();prev.disabled=next.disabled=true;}
    try{
      const result=await trashRequest("list",{page,category:countOnly?"":trashCategory});
      if(token!==requestToken||seq!==trashSequence)return;
      if(!trashCategory||countOnly)setTrashCount(result.count);
      if(countOnly)return;
      if(page>0&&!result.items.length){return loadTrash(page-1);}
      trashPage=result.page;
      const filter=el("adminTrashCategory");
      if(filter&&result.categories){filter.replaceChildren(new Option("All categories",""),...Object.entries(result.categories).map(([key,label])=>new Option(label,key)));filter.value=trashCategory;}
      el("adminTrashCount").textContent=" · "+result.count;
      message.textContent=result.count?("Showing "+(result.page*result.size+1)+"–"+Math.min(result.count,(result.page+1)*result.size)+" of "+result.count+" records"):"No archived records in this category.";
      prev.disabled=result.page===0;next.disabled=(result.page+1)*result.size>=result.count;
      trashItems=result.items;
      for(const item of result.items){
        const li=row("li",null,"admin-trash-card"),heading=row("div",null,"admin-trash-heading"),info=row("div",null,"admin-trash-info");
        li.dataset.search=(item.title+" "+item.category+" "+trashDate(item.deletedAt)).toLowerCase();li.dataset.time=String(Date.parse(item.deletedAt)||0);
        const select=row("input");select.type="checkbox";select.setAttribute("aria-label","Select archived record");select.onchange=()=>{if(select.checked)trashSelected.add(item.id);else trashSelected.delete(item.id);updateTrashSelection();};
        heading.append(select);info.append(row("small",item.category,"admin-eyebrow"),row("strong",item.title),row("p","Removed "+trashDate(item.deletedAt),"muted"));
        heading.append(info);li.append(heading);
        const actions=row("div",null,"admin-actions");
        actions.append(trashButton("View",async()=>{
          const value=await trashRequest("view",{id:item.id});
          if(token!==requestToken||adminPage!=="trash")return;
          const detail=el("adminTrashDetail");if(!detail)return;
          detail.replaceChildren(row("h4",item.category+" · "+item.title),row("p","Removed "+new Date(item.deletedAt).toLocaleString(),"muted"));
          const visual=row("div",null,"admin-recovery-visual");renderArchivedRecord(visual,value.record,value.path||item.path);
          const close=row("button","Close details","btn soft small");close.type="button";close.onclick=clearTrashDetails;
          detail.append(visual,close);detail.hidden=false;detail.scrollIntoView({block:"nearest"});
        }),trashButton("Restore",async()=>{
          if(!confirm("Restore this archived record to its original section?"))return;
          await trashRequest("restore",{id:item.id});logRecovery("Record restored");
          await loadTrash(trashPage);status.textContent="Record restored.";
        }),trashButton("Delete forever",async()=>{
          if(!confirm("Permanently delete this archived record? It cannot be restored from the Trash Bin. Separate media files or backups may still exist."))return;
          await trashRequest("purge",{id:item.id,confirm:true});logRecovery("Archived record permanently removed");
          await loadTrash(trashPage);status.textContent="Archived record permanently removed.";
        },true));
        li.append(actions);list.append(li);
      }applyTrashSearch();
    }catch(error){
      if(token!==requestToken||seq!==trashSequence)return;
      if(error.status===401){signOut();status.textContent=error.message;return;}
      if(!countOnly)message.textContent=error.message||"Trash service unavailable.";
      setTrashCount(null);
    }
  }
  function showTrashReadiness(){void loadTrash(0);void loadAudit(0);}
  dialog.querySelectorAll("[data-admin-nav],[data-admin-jump]").forEach(node=>node.addEventListener("click",()=>{clearTrashDetails();navigateAdmin(node.dataset.adminNav||node.dataset.adminJump);}));
  el("adminTrashSearch")?.addEventListener("input",applyTrashSearch);
  el("adminTrashSort")?.addEventListener("change",applyTrashSearch);
  el("adminTrashSelectAll")?.addEventListener("click",()=>{for(const card of el("adminTrashList").querySelectorAll(".admin-trash-card:not([hidden])")){const checkbox=card.querySelector('input[type="checkbox"]');checkbox.checked=true;checkbox.onchange();}});
  el("adminTrashBulkRestore")?.addEventListener("click",()=>void run(async()=>{const ids=[...trashSelected];if(!ids.length||!confirm("Restore "+ids.length+" selected records?"))return;let restored=0,failed=0;for(const id of ids){try{await trashRequest("restore",{id});restored++;}catch(error){failed++;if(error.status===401)break;}}logRecovery(restored+" records restored; "+failed+" failed");await loadTrash(trashPage);status.textContent=restored+" restored; "+failed+" failed. Conflicts or missing parent records may need individual attention.";},el("adminTrashBulkRestore")));
  el("adminTrashRefresh")?.addEventListener("click",()=>void loadTrash(trashPage));
  el("adminTrashPrev")?.addEventListener("click",()=>void loadTrash(Math.max(0,trashPage-1)));
  el("adminTrashNext")?.addEventListener("click",()=>void loadTrash(trashPage+1));
  el("adminTrashCategory")?.addEventListener("change",e=>{trashCategory=e.target.value;void loadTrash(0);});
  dialog.addEventListener("close",()=>{clearTrashDetails();el("adminTrashList")?.replaceChildren();trashSequence++;});
  function paintDashboard(data){
    if(!el("adminKpiOpens"))return;
    const days=Array.isArray(data.websiteOpens)?data.websiteOpens:null;
    const set=(id,value)=>{const node=el(id);if(node)node.textContent=String(value);};
    set("adminKpiOpens",days?days.reduce((sum,item)=>sum+Number(item.opens||0),0):"—");
    set("adminKpiDevices",(data.devices||[]).filter(device=>device.enabled).length);
    set("adminKpiRevision",data.revision??"—");
    set("adminKpiTrash",trashCount===null?"—":trashCount);
    set("adminDashboardUser",data.username||"Administrator");
    set("adminDeviceTotal",(data.devices||[]).length+" registered devices");
    const graph=el("adminOpenChart");
    if(graph){
      graph.replaceChildren();
      if(!days||!days.length){graph.append(row("p",days?"No opens recorded in this period.":"Activity unavailable.","muted"));}
      else{
        const max=Math.max(1,...days.map(day=>Number(day.opens)||0));
        const format=new Intl.DateTimeFormat(undefined,{weekday:"short",timeZone:"Asia/Kolkata"});
        for(const day of days){
          const column=row("div",null,"admin-chart-column"),track=row("div",null,"admin-chart-track"),bar=row("div",null,"admin-chart-bar");
          const count=Number(day.opens)||0;bar.style.height=(count/max*100)+"%";track.append(bar);
          column.append(row("strong",String(count)),track,row("small",format.format(new Date(day.day+"T12:00:00Z"))));graph.append(column);
        }
      }
    }
    const recent=el("adminDashboardRecent");
    if(recent){
      const items=(data.activity||[]).slice(0,4);
      recent.replaceChildren(...items.map(item=>{const li=row("li",null,"admin-dashboard-event");li.append(row("span",item.action),row("small",new Date(item.created_at).toLocaleString()));return li;}));
      if(!items.length)recent.append(row("li","No admin activity recorded.","muted"));
    }
  }
  function signOut(){
    window.MoncyAdminIntelligence?.clear();
    window.MoncyAdminAlerts?.clear();
    token="";snapshot=null;auditSeq++;policySeq++;policyVersion=null;if(el("adminPrivacyText"))el("adminPrivacyText").value="";recoveryActions=[];trashItems=[];trashSelected.clear();el("adminTrashHistory")?.replaceChildren();storage.write("");trashSequence++;trashPage=0;trashCategory="";setTrashCount(null);clearTrashDetails();el("adminTrashList")?.replaceChildren();dialog.classList.remove("admin-authenticated");adminPage="overview";
    el("adminWorkspace").hidden=true;el("adminLogin").hidden=false;
  }
  window.addEventListener("storage",event=>{
    if(event.key===persistentKey&&event.oldValue===token&&event.newValue!==token&&token){
      signOut();
      status.textContent="This remembered session was cleared in another tab.";
    }
  });
  async function run(task,control){
    if(busy)return;
    busy=true;
    if(control)control.disabled=true;
    status.textContent="";
    try{await task();}
    catch(error){
      if(error.status===401&&token)signOut();
      status.textContent=error.message;
    }finally{
      if(control)control.disabled=false;
      busy=false;
    }
  }

  function renderOrder(order){
    const target=el("adminOrder");
    target.replaceChildren(...order.map((key,index)=>{
      const item=row("li",null,"admin-list-row");
      item.dataset.key=key;
      item.append(row("span",labels[key]));
      for(const [label,offset] of [["Up",-1],["Down",1]]){
        const move=button(label,()=>{
          const next=[...target.children].map(child=>child.dataset.key);
          const position=next.indexOf(key),swap=position+offset;
          if(swap<0||swap>=next.length)return;
          [next[position],next[swap]]=[next[swap],next[position]];
          renderOrder(next);paintPreview();
        });
        move.disabled=index+offset<0||index+offset>=order.length;
        move.setAttribute("aria-label","Move "+labels[key]+" "+label.toLowerCase());
        item.append(move);
      }
      return item;
    }));
  }
  const form=el("adminConfiguration");
  const choice=(group,key)=>form.querySelector('[name="'+group+'"][value="'+key+'"]');
  for(const key of Object.keys(cardSelectors)){
    const label=row("label",null,"admin-check");
    const check=row("input");check.type="checkbox";check.name="hidden";check.value=key;
    label.append(check,document.createTextNode(labels[key]));el("adminHidden").append(label);
  }
  for(const key of reminderKinds){
    const label=row("label",null,"admin-check");
    const check=row("input");check.type="checkbox";check.name="paused";check.value=key;
    label.append(check,document.createTextNode(labels[key]));el("adminPaused").append(label);
    if(key==="medication")continue;
    const times=row("label",labels[key]);const field=row("input");
    field.name="times-"+key;field.placeholder="HH:MM, HH:MM";field.maxLength=40;times.append(field);el("adminTimes").append(times);
  }
  const field=name=>form.elements.namedItem(name);
  function writeForm(input){
    const draft=config(input);
    field("maintenance").checked=draft.maintenance===true;
    if(field("announceEnabled")){const announcement=draft.announcement;field("announceEnabled").checked=announcement.enabled===true;
    for(const k of ["id","title","body","style","mode","destination"])field("announce-"+k).value=announcement[k];
    field("announce-steps").value=Array.isArray(announcement.steps)?announcement.steps.join("\n"):"";}
    for(const key of ["welcome","quote","accent","motion","quietStart","quietEnd","hugTitle","hugBody","letterBody","letterMax","letterDays","letterEpoch","burnMessage","maintenanceMessage"])field(key).value=draft[key];
    Object.keys(cardSelectors).forEach(key=>choice("hidden",key).checked=draft.hidden.includes(key));
    reminderKinds.forEach(key=>choice("paused",key).checked=draft.paused.includes(key));
    Object.keys(defaults.times).forEach(key=>field("times-"+key).value=draft.times[key].join(", "));
    renderOrder(draft.order);paintPreview();
  }
  function readForm(){
    const input={times:{},hidden:Object.keys(cardSelectors).filter(key=>choice("hidden",key).checked),
      paused:reminderKinds.filter(key=>choice("paused",key).checked),order:[...el("adminOrder").children].map(item=>item.dataset.key)};
    for(const key of ["welcome","quote","accent","motion","quietStart","quietEnd","hugTitle","hugBody","letterBody","letterEpoch","burnMessage","maintenanceMessage"])input[key]=field(key).value.trim();
    if(field("announceEnabled")){input.announcement={enabled:field("announceEnabled").checked};
    for(const k of ["id","title","body","style","mode","destination"])input.announcement[k]=field("announce-"+k).value.trim();
    input.announcement.id=input.announcement.id||"1";
    input.announcement.steps=field("announce-steps").value.split("\n").map(s=>s.trim()).filter(Boolean).slice(0,6).map(s=>s.slice(0,220));
    }else{input.announcement=window.MoncyPublishedConfig?.announcement||defaults.announcement;}
    input.maintenance=field("maintenance").checked;input.letterMax=Number(field("letterMax").value);input.letterDays=Number(field("letterDays").value);
    if(!Number.isInteger(input.letterMax)||input.letterMax< -1||input.letterMax>1000||!Number.isInteger(input.letterDays)||input.letterDays<0||input.letterDays>365)throw new Error("Enter valid whole-number letter limits.");
    for(const key of Object.keys(defaults.times)){
      input.times[key]=field("times-"+key).value.split(",").map(value=>value.trim()).filter(Boolean);
      if(input.times[key].length>6||input.times[key].some(value=>!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)))
        throw new Error("Enter "+labels[key]+" times as HH:MM, separated by commas (up to six).");
    }
    if(Boolean(input.quietStart)!==Boolean(input.quietEnd))throw new Error("Set both quiet hours fields or clear both.");
    if(input.accent&&!/^#[0-9a-f]{6}$/i.test(input.accent))throw new Error("Enter a color like #51142d, or leave it empty.");
    return input;
  }
  function paintPreview(){
    let draft;
    try{draft=config(readForm());}catch{return;}
    const preview=el("adminPreview");
    preview.dataset.theme=el("adminPreviewTheme").value;
    preview.dataset.motion=draft.motion;
    preview.style.setProperty("--preview-accent",draft.accent||(preview.dataset.theme==="space"?"#283366":"#51142d"));
    preview.querySelector("[data-preview-welcome]").textContent=draft.welcome||defaults.welcome;
    preview.querySelector("[data-preview-quote]").textContent=draft.quote||defaults.quote;
    preview.querySelector("[data-preview-layout]").replaceChildren(...["insights",...draft.order].filter(key=>!draft.hidden.includes(key)).map(key=>row("li",labels[key])));
  }
  form.addEventListener("input",paintPreview);
  el("adminAnnouncementPreview")?.addEventListener("click",()=>{
    try{showAnnouncement(readForm().announcement,true);}catch(error){status.textContent=error.message;}
  });
  el("adminPreviewTheme").addEventListener("change",paintPreview);
  el("adminReplay").addEventListener("click",()=>{
    const moon=el("adminPreview").querySelector(".admin-preview-moon");
    moon.getAnimations().forEach(animation=>{animation.cancel();animation.play();});
  });

  function devices(list){
    const target=el("adminDevices");
    if(!list.length){target.replaceChildren(row("p","No enabled or registered devices yet.","muted"));return;}
    target.replaceChildren(...list.map(device=>{
      const item=row("div",null,"admin-device");
      const name=row("input");name.value=device.display_name||"";name.placeholder="Device "+device.id;name.maxLength=60;
      name.setAttribute("aria-label","Name for device "+device.id);
      const title=row("strong",device.display_name||"Device "+device.id);
      item.append(title,row("p",(device.enabled?"Enabled":"Paused")+" · "+device.timezone+" · "+device.slots.length+" reminder times","muted"),name);
      item.append(button("Save name",async()=>{await request("admin-device",{id:device.id,name:name.value});await load(false);status.textContent="Device name saved.";}),
        button(device.enabled?"Pause device":"Resume device",async()=>{
          await request("admin-device",{id:device.id,enabled:!device.enabled});await load(false);status.textContent="Device updated.";
        }));
      if(device.enabled)item.append(button("Send test",()=>sendTest(device.id)));
      return item;
    }));
  }
  async function sendTest(id){
    const result=await request("admin-test",{id});
    const names=new Map(snapshot.devices.map(device=>[device.id,device.display_name||"Device "+device.id]));
    el("adminTestResults").replaceChildren(...result.results.map(item=>row("li",names.get(item.id)+": "+(item.accepted?"Accepted by push service":"Push service did not accept"))));
    status.textContent=result.results.length?"Check the target device’s notification tray to confirm delivery.":"No enabled devices matched.";
  }
  async function load(fill=true){
    snapshot=await request("admin-load");
    el("adminLogin").hidden=true;el("adminWorkspace").hidden=false;dialog.classList.add("admin-authenticated");paintDashboard(snapshot);navigateAdmin(adminPage);if(adminPage!=="trash")void loadTrash(0,{countOnly:true});
    el("adminIdentity").textContent="Signed in as "+snapshot.username+" · Live revision "+snapshot.revision;
    if(fill)writeForm(snapshot.draft);
    devices(snapshot.devices);
    const openDays=snapshot.websiteOpens;
    if(Array.isArray(openDays)){
      const total=openDays.reduce((sum,item)=>sum+Number(item.opens),0);
      const dateLabel=new Intl.DateTimeFormat(undefined,{weekday:"short",day:"numeric",month:"short",timeZone:"Asia/Kolkata"});
      el("adminOpenTotal").textContent=total+" recorded "+(total===1?"open":"opens")+" · India time · Reloads count";
      el("adminOpenDays").replaceChildren(...openDays.map(item=>{
        const itemRow=row("li",null,"admin-list-row");
        itemRow.append(row("span",dateLabel.format(new Date(item.day+"T12:00:00Z"))),row("strong",String(item.opens)));
        return itemRow;
      }));
    }else{
      el("adminOpenTotal").textContent="Website opening counts are temporarily unavailable.";
      el("adminOpenDays").replaceChildren();
    }
    el("adminHistory").replaceChildren(...snapshot.revisions.map(revision=>{
      const item=row("li",null,"admin-list-row");
      item.append(row("span","Revision "+revision.revision+" · "+new Date(revision.created_at).toLocaleString()));
      if(revision.revision!==snapshot.revision)item.append(button("Restore",async()=>{
        if(!window.confirm("Publish revision "+revision.revision+" again?"))return;
        const result=await request("admin-restore",{revision:snapshot.revision,restore:revision.revision});
        apply(result.published);await load();status.textContent="Revision restored and published.";
      }));
      return item;
    }));
    el("adminActivity").replaceChildren(...snapshot.activity.map(item=>row("li",item.action+" · "+new Date(item.created_at).toLocaleString())));
  }
  async function showLogin(){
    dialog.classList.remove("admin-authenticated");
    el("adminWorkspace").hidden=true;el("adminLogin").hidden=false;
    const result=await request("admin-status");
    setupNeeded=result.setupNeeded;
    el("adminSetupField").hidden=!setupNeeded;el("adminSetupCode").required=setupNeeded;
    el("adminLoginPassword").autocomplete=setupNeeded?"new-password":"current-password";
    el("adminSignIn").textContent=setupNeeded?"Create admin account":"Sign in";
  }
  el("openMoncyAdmin").addEventListener("click",()=>{
    dialog.showModal();
    void run(async()=>{
      if(token){
        try{await load();return;}catch(error){if(error.status!==401)throw error;signOut();}
      }
      await showLogin();
    });
  });
  el("adminLogin").addEventListener("submit",event=>{
    event.preventDefault();void run(async()=>{
      const password=el("adminLoginPassword");
      const setup=el("adminSetupCode");
      const credentials={username:el("adminUsername").value,password:password.value,setup:setup.value.trim().toLowerCase()};
      password.value="";setup.value="";
      const result=await request(setupNeeded?"admin-setup":"admin-login",credentials);
      token=result.token;
      const remember=Boolean(el("adminRememberMe")?.checked);
      const persisted=storage.write(token,remember);
      await load();
      if(remember&&!persisted)status.textContent="Signed in, but this browser blocked remembering your session.";
    },el("adminSignIn"));
  });
  if(new URLSearchParams(location.search).get("adminAlerts")==="1"){
    const openFromAlert=()=>{if(!dialog.open)el("openMoncyAdmin")?.click();};
    if(window.MoncyCloudReady)queueMicrotask(openFromAlert);else window.addEventListener("moncy-cloud-ready",openFromAlert,{once:true});
  }
  el("adminSignOut").addEventListener("click",()=>void run(async()=>{await request("admin-logout");signOut();await showLogin();}));
  el("adminTestAll").addEventListener("click",()=>void run(()=>sendTest(null),el("adminTestAll")));
  el("adminSaveDraft").addEventListener("click",()=>void run(async()=>{
    await request("admin-draft",{revision:snapshot.revision,config:readForm()});
    await load(false);status.textContent="Draft saved.";
  },el("adminSaveDraft")));
  form.addEventListener("submit",event=>{
    event.preventDefault();void run(async()=>{
      const draft=readForm();
      if(!window.confirm("Publish these settings to the live site?"))return;
      const result=await request("admin-publish",{revision:snapshot.revision,config:draft});
      apply(result.published);await load();status.textContent="Published revision "+snapshot.revision+".";
    },el("adminPublish"));
  });
  el("adminAccount").addEventListener("submit",event=>{
    event.preventDefault();void run(async()=>{
      const password=el("adminCurrentPassword"),next=el("adminNewPassword"),action=event.submitter?.value;
      const payload={password:password.value,newPassword:next.value};
      password.value="";next.value="";
      await request(action==="revoke"?"admin-signout-all":"admin-password",payload);
      signOut();await showLogin();status.textContent="Admin sessions signed out. Sign in again.";
    },event.submitter);
  });
})();

