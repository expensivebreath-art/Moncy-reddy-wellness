(() => {
"use strict";
const url="https://vteokpkquyqldftepxqs.supabase.co/functions/v1/moncy-wellness-trash",key="moncy-optional-analytics-v1";
let id=null,active=0,ok=0,failed=0,ms=0,last=performance.now(),timer=null,chain=Promise.resolve(),ready=!!window.MoncyCloudReady;
const read=()=>{try{return localStorage.getItem(key)==="yes"}catch{return false}};
const ua=navigator.userAgent, os=/iPad|iPhone|iPod/.test(ua)||navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1?"iOS":/Android/.test(ua)?"Android":/Windows/.test(ua)?"Windows":/Macintosh/.test(ua)?"macOS":/Linux/.test(ua)?"Linux":"Other";
const device=/iPad|Tablet/.test(ua)||os==="iOS"&&!/iPhone|iPod/.test(ua)||os==="Android"&&!/Mobile/.test(ua)?"Tablet":/Mobile|iPhone|Android/.test(ua)?"Mobile":"Desktop";
const browser=/Edg|EdgiOS|EdgA/.test(ua)?"Edge":/Chrome|CriOS/.test(ua)?"Chrome":/Firefox|FxiOS/.test(ua)?"Firefox":/Safari/.test(ua)?"Safari":"Other";
let wasVisible=!document.hidden;
function tick(){const now=performance.now();if(wasVisible)active+=Math.min(40,Math.max(0,(now-last)/1000));last=now;wasVisible=!document.hidden;}
function send(body){chain=chain.catch(()=>{}).then(()=>fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),keepalive:true}).then(r=>{if(!r.ok)throw Error("Analytics request failed")}));return chain.catch(()=>{});}
function beat(visible=!document.hidden){if(!id)return;tick();return send({action:"analytics-heartbeat",id,device,os,browser,active_seconds:Math.round(active),sync_ok:ok,sync_failed:failed,sync_ms:ms,visible});}
function start(){if(!ready||!read()||id)return;id=crypto.randomUUID();active=ok=failed=ms=0;last=performance.now();wasVisible=!document.hidden;beat();timer=setInterval(()=>beat(),30000);}
function stop(){clearInterval(timer);if(id){const old=id;id=null;send({action:"analytics-withdraw",id:old});}}
function update(){const c=document.getElementById("moncyAnalyticsConsent");if(c)c.checked=read();if(read())start();else stop();}
window.MoncyAnalytics={sync(success,duration){if(!id)return;if(success)ok++;else failed++;ms+=Math.max(0,Math.round(duration||0));}};
document.getElementById("moncyAnalyticsConsent")?.addEventListener("change",e=>{try{localStorage.setItem(key,e.target.checked?"yes":"no")}catch{e.target.checked=false;}update();});
window.addEventListener("storage",e=>{if(e.key===key)update();});
window.addEventListener("moncy-cloud-ready",()=>{ready=true;update();});
document.addEventListener("visibilitychange",()=>beat());
window.addEventListener("pagehide",()=>beat(false));
window.addEventListener("pageshow",()=>{if(id)beat();else start();});
update();
})();