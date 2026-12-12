/* Lightweight tactile feedback; never implies a write completed. */
(()=>{
'use strict';
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
const style=document.createElement('style');
style.textContent=`
:where(button,[role=button]):not(:disabled):not([aria-disabled=true]):active{scale:.96}
.moncy-action-notice{position:fixed;z-index:9999;left:50%;bottom:max(20px,env(safe-area-inset-bottom));transform:translateX(-50%);display:flex;align-items:center;gap:9px;max-width:calc(100% - 28px);width:max-content;box-sizing:border-box;padding:11px 17px;border:1px solid #bf8999;border-radius:999px;background:#3d2232;color:#fff0e3;box-shadow:0 6px 22px #0005;font:600 13px/1.35 system-ui,sans-serif;text-align:center;pointer-events:none}
body[data-skin="space"] .moncy-action-notice{background:#14223c;border-color:#839bce;color:#edf3ff}
.moncy-action-notice[hidden]{display:none!important}
.moncy-action-notice[data-kind="pending"] .moncy-action-symbol{width:15px;height:15px;flex:none;border:1.8px solid currentColor;border-right-color:transparent;border-radius:50%;animation:moncyTapSpin .85s linear infinite}
.moncy-action-notice[data-kind="error"]{border-color:#eab3a2}
@keyframes moncyTapSpin{to{transform:rotate(360deg)}}
@media(prefers-reduced-motion:reduce){:where(button,[role=button]):not(:disabled):active{scale:1}.moncy-action-symbol{animation:none!important}}
`;
document.head.append(style);
const running=new WeakMap();
function kindOf(b){
 const key=(b.id+' '+(b.getAttribute('aria-label')||'')+' '+(b.dataset.view||'')).toLowerCase();
 if(/(?:burn|delete|discard|purge)/.test(key))return 'caution';
 if(/(?:save|publish|set the ink|submit)/.test(key)||b.type==='submit')return 'write';
 if(/(?:bookmark|memory|hug|heart)/.test(key))return 'warm';
 return 'tap';
}
function pulse(b,kind=kindOf(b)){
 if(reduced.matches||!b.animate||b.disabled||b.getAttribute('aria-disabled')==='true')return;
 const space=document.body.dataset.skin==='space';
 const glow=kind==='caution'?'#dc9a8066':space?'#b2caff88':'#e8b0c288';
 const dip=kind==='write'?'.94':kind==='warm'?'.95':'.97';
 const old=running.get(b);if(old)old.cancel();
 try{const a=b.animate([{scale:'1',filter:'brightness(1)'},{scale:dip,filter:'brightness(1.14)',outlineColor:glow},{scale:'1',filter:'brightness(1)'}],{duration:kind==='write'?290:220,easing:'cubic-bezier(.2,.75,.3,1)'});running.set(b,a);a.onfinish=()=>{if(running.get(b)===a)running.delete(b)};}catch{}
}
document.addEventListener('click',e=>{const b=e.target.closest?.('button,[role=button]');if(b)pulse(b);},{capture:true});
let timer=0,notice=null;
function show(message,kind='pending'){
 if(!notice){notice=document.createElement('div');notice.className='moncy-action-notice';notice.setAttribute('role','status');notice.setAttribute('aria-live','polite');const symbol=document.createElement('span');symbol.className='moncy-action-symbol';symbol.setAttribute('aria-hidden','true');const label=document.createElement('span');notice.append(symbol,label);document.body.append(notice);}
 clearTimeout(timer);notice.dataset.kind=kind;notice.firstElementChild.textContent=kind==='pending'?'':kind==='success'?'✓':'!';notice.lastElementChild.textContent=message;notice.hidden=false;
 if(!reduced.matches&&notice.animate)try{notice.animate([{opacity:0,translate:'0 8px'},{opacity:1,translate:'0 0'}],{duration:180,easing:'ease-out'})}catch{}
 if(kind!=='pending')timer=setTimeout(()=>{notice.hidden=true},kind==='error'?4200:2400);
}
window.MoncyTapFeedback={pulse,show};
})();
