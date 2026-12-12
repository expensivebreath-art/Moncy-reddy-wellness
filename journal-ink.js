/* Compact vector ink. No canvas bitmap, network requests, or per-move persistence. */
(()=>{
'use strict';
const NS='http://www.w3.org/2000/svg',MAX_STROKES=80,MAX_POINTS=6000,MAX_PER=240;
const COLORS=['#733b43','#393331','#795438','#344b70','#b96c83','#b68a42','#527964'];
const TYPES=['pen','pencil','highlighter','fountain','quill','watercolor','glitter','calligraphy'],WIDTHS=[1.5,3,5];
const clamp=n=>Math.max(0,Math.min(1000,Math.round(n)));
function normalize(value){
 const out=[];let remaining=MAX_POINTS;
 for(const s of Array.isArray(value)?value.slice(0,MAX_STROKES):[]){
  if(!s||!TYPES.includes(s.tool)||!COLORS.includes(s.color)||!WIDTHS.includes(s.width)||!Array.isArray(s.points))continue;
  const points=[];
  for(let i=0;i+1<s.points.length&&points.length/2<MAX_PER&&points.length/2<remaining;i+=2){
   const x=s.points[i],y=s.points[i+1];if(Number.isFinite(x)&&Number.isFinite(y))points.push(clamp(x),clamp(y));
  }
  if(points.length>=2){out.push({tool:s.tool,color:s.color,width:s.width,points});remaining-=points.length/2;}
  if(remaining<=0)break;
 }
 return out;
}
function count(list){return list.reduce((n,s)=>n+s.points.length/2,0)}
function coords(points){let p='';for(let i=0;i<points.length;i+=2)p+=(i?' ':'')+points[i]+','+points[i+1];if(points.length===2)p+=' '+(Math.min(1000,points[0]+.5))+','+(Math.min(1000,points[1]+.5));return p}
function line(s){const el=document.createElementNS(NS,'polyline');el.setAttribute('fill','none');el.setAttribute('stroke',s.color);el.setAttribute('stroke-width',String(s.tool==='highlighter'?s.width*3.6:s.tool==='watercolor'?s.width*4.5:s.tool==='pencil'?s.width*.8:s.tool==='quill'?s.width*.75:s.tool==='calligraphy'?s.width*1.8:s.tool==='fountain'?s.width*1.15:s.width));el.setAttribute('stroke-opacity',s.tool==='highlighter'?'.28':s.tool==='watercolor'?'.19':s.tool==='pencil'?'.62':s.tool==='glitter'?'.8':'.94');if(s.tool==='glitter'){el.setAttribute('stroke-dasharray','1 2');el.setAttribute('stroke','#b38a43');}el.setAttribute('stroke-linecap',s.tool==='calligraphy'?'square':'round');el.setAttribute('stroke-linejoin','round');el.setAttribute('vector-effect','non-scaling-stroke');el.setAttribute('points',coords(s.points));return el}
function layer(page){
 let svg=Array.from(page.children).find(x=>x.classList.contains('journal-ink-layer'));
 if(!svg){svg=document.createElementNS(NS,'svg');svg.classList.add('journal-ink-layer');svg.setAttribute('viewBox','0 0 1000 1000');svg.setAttribute('preserveAspectRatio','none');svg.setAttribute('aria-hidden','true');page.append(svg)}
 return svg;
}
function paint(page,strokes){if(!page)return;const list=Array.isArray(strokes)?strokes:[];let svg=Array.from(page.children).find(x=>x.classList.contains('journal-ink-layer'));if(!list.length&&!svg)return;svg=svg||layer(page);svg.replaceChildren(...list.map(line))}
function near(s,x,y,r){
 const px=x*r.width/1000,py=y*r.height/1000,pts=s.points;
 for(let i=0;i<pts.length;i+=2){
  const ax=pts[i]*r.width/1000,ay=pts[i+1]*r.height/1000,bx=(pts[i+2]??pts[i])*r.width/1000,by=(pts[i+3]??pts[i+1])*r.height/1000;
  const dx=bx-ax,dy=by-ay,t=Math.max(0,Math.min(1,((px-ax)*dx+(py-ay)*dy)/(dx*dx+dy*dy||1)));
  if(Math.hypot(px-ax-t*dx,py-ay-t*dy)<=Math.max(12,s.tool==='highlighter'?s.width*2:6))return true;
 }
 return false;
}
let session=null,bar=null,stroke=null,raf=0,tool='pen',color=COLORS[0],width=3;
function updateBar(){if(!bar||!session)return;bar.querySelectorAll('[data-draw-tool]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.drawTool===tool)));bar.querySelector('[data-undo]').disabled=!session.undo.length;bar.querySelector('[data-redo]').disabled=!session.redo.length;bar.querySelector('[data-scroll]').textContent=session.paused?'Resume drawing':'Scroll page';bar.querySelector('[data-scroll]').setAttribute('aria-pressed',String(session.paused));bar.querySelector('[data-status]').textContent=session.paused?'Scroll to any part of the paper, then resume.':tool==='eraser'?'Touch a stroke to erase it.':'Draw directly on the paper.';}
function createBar(){
 const el=document.createElement('section');el.className='journal-ink-toolbar';el.hidden=true;el.setAttribute('aria-label','Drawing tools');
 el.innerHTML='<div class="ink-toolbar-heading"><strong>Ink &amp; Sketch</strong><button type="button" data-done>Done ✓</button></div><div class="ink-tool-row"><button type="button" data-draw-tool="pen">Pen</button><button type="button" data-draw-tool="pencil">Pencil</button><button type="button" data-draw-tool="highlighter">Highlight</button><button type="button" data-draw-tool="eraser">Eraser</button></div><div class="ink-tool-row" style="flex-wrap:wrap"><button type="button" data-draw-tool="fountain">Fountain</button><button type="button" data-draw-tool="quill">Quill</button><button type="button" data-draw-tool="watercolor">Watercolour</button><button type="button" data-draw-tool="glitter">Glitter</button><button type="button" data-draw-tool="calligraphy">Calligraphy</button></div><div class="ink-tool-row ink-options"><label>Ink <select data-color aria-label="Drawing ink colour">'+COLORS.map((c,i)=>'<option value="'+c+'">'+['Burgundy','Black','Brown','Blue','Rose','Gold','Sage'][i]+'</option>').join('')+'</select></label><label>Size <select data-width aria-label="Drawing stroke width"><option value="1.5">Fine</option><option value="3">Medium</option><option value="5">Bold</option></select></label></div><div class="ink-tool-row"><button type="button" data-undo aria-label="Undo drawing">↶ Undo</button><button type="button" data-redo aria-label="Redo drawing">↷ Redo</button><button type="button" data-scroll>Scroll page</button></div><small data-status role="status"></small>';
 document.body.append(el);
 el.querySelector('[data-color]').value=color;el.querySelector('[data-width]').value=String(width);
 el.querySelector('[data-color]').onchange=e=>{color=e.target.value};el.querySelector('[data-width]').onchange=e=>{width=Number(e.target.value)};
 el.onclick=e=>{const b=e.target.closest('button');if(!b||!session)return;if(b.dataset.drawTool){tool=b.dataset.drawTool;if(session.paused)pause(false);updateBar()}else if(b.hasAttribute('data-done'))stop();else if(b.hasAttribute('data-scroll'))pause(!session.paused);else if(b.hasAttribute('data-undo'))undo();else if(b.hasAttribute('data-redo'))redo();};
 return el;
}
function saveHistory(before){session.undo.push(before);if(session.undo.length>12)session.undo.shift();session.redo=[]}
function commit(next,before){if(!session)return;saveHistory(before);session.style.drawing=next;paint(session.page,next);session.onChange();updateBar()}
function undo(){if(!session||stroke||!session.undo.length)return;session.redo.push(session.style.drawing);session.style.drawing=session.undo.pop();paint(session.page,session.style.drawing);session.onChange();updateBar()}
function redo(){if(!session||stroke||!session.redo.length)return;session.undo.push(session.style.drawing);session.style.drawing=session.redo.pop();paint(session.page,session.style.drawing);session.onChange();updateBar()}
function point(e,r){return [clamp((e.clientX-r.left)*1000/r.width),clamp((e.clientY-r.top)*1000/r.height)]}
function eraseAt(x,y,r){if(!stroke)return;const next=stroke.working.filter(s=>!near(s,x,y,r));if(next.length!==stroke.working.length){stroke.working=next;paint(session.page,next)}}
function down(e){
 if(!session||session.paused||stroke||e.isPrimary===false||e.button!==0)return;
 const svg=session.svg,r=svg.getBoundingClientRect();if(r.width<1||r.height<1)return;
 const p=point(e,r),before=session.style.drawing;
 if(tool!=='eraser'&&(before.length>=MAX_STROKES||count(before)>=MAX_POINTS)){bar.querySelector('[data-status]').textContent='This page is full of ink. Erase a stroke to make room.';return}
 e.preventDefault();e.stopPropagation();try{svg.setPointerCapture(e.pointerId)}catch{}
 stroke={id:e.pointerId,rect:r,before,working:before,erasing:tool==='eraser',max:Math.min(MAX_PER,MAX_POINTS-count(before))};
 if(stroke.erasing)eraseAt(...p,r);else{stroke.ink={tool,color,width,points:p};stroke.el=line(stroke.ink);svg.append(stroke.el)}
}
function move(e){
 if(!stroke||e.pointerId!==stroke.id||!session)return;
 e.preventDefault();e.stopPropagation();const p=point(e,stroke.rect);
 if(stroke.erasing){eraseAt(...p,stroke.rect);return}
 let a=stroke.ink.points,l=a.length;
 if(Math.hypot((p[0]-a[l-2])*stroke.rect.width/1000,(p[1]-a[l-1])*stroke.rect.height/1000)<2)return;
 if(l/2>=stroke.max){
  if(stroke.max<4){bar.querySelector('[data-status]').textContent='Ink limit reached. Erase a stroke to make room.';return}
  const simplified=[];for(let i=0;i+1<a.length;i+=4)simplified.push(a[i],a[i+1]);
  simplified.push(a[l-2],a[l-1]);stroke.ink.points=a=simplified;
 }
 a.push(...p);if(!raf)raf=requestAnimationFrame(()=>{raf=0;if(stroke?.el)stroke.el.setAttribute('points',coords(stroke.ink.points))})
}
function finish(e,cancel=false){
 if(!stroke||(e&&e.pointerId!==stroke.id)||!session)return;
 if(e){e.stopPropagation();if(e.cancelable)e.preventDefault()}
 const st=stroke;stroke=null;cancelAnimationFrame(raf);raf=0;
 if(cancel){paint(session.page,st.before);return}
 if(st.erasing){if(st.working.length!==st.before.length)commit(st.working,st.before);else paint(session.page,st.before)}
 else commit([...st.before,st.ink],st.before)
}
function pause(value){if(!session)return;finish(null,true);session.paused=value;session.page.classList.toggle('ink-active',!value);updateBar()}
function start(page,style,onChange,onEnd){
 if(!page||!style)return false;if(session)stop();
 style.drawing=normalize(style.drawing);const svg=layer(page);
 session={page,style,onChange,onEnd,svg,paused:false,undo:[],redo:[]};
 paint(page,style.drawing);page.classList.add('ink-active');document.documentElement.classList.add('journal-inking');
 if(!bar)bar=createBar();bar.hidden=false;
 svg.addEventListener('pointerdown',down);svg.addEventListener('pointermove',move);svg.addEventListener('pointerup',finishEvent);svg.addEventListener('pointercancel',cancelEvent);svg.addEventListener('lostpointercapture',cancelEvent);
 updateBar();bar.querySelector('[data-done]').focus({preventScroll:true});return true;
}
function finishEvent(e){finish(e)}function cancelEvent(e){finish(e,true)}
function stop(){
 if(!session)return;finish(null,true);const {page,svg,onEnd}=session;session=null;
 page.classList.remove('ink-active');document.documentElement.classList.remove('journal-inking');if(bar)bar.hidden=true;
 svg.removeEventListener('pointerdown',down);svg.removeEventListener('pointermove',move);svg.removeEventListener('pointerup',finishEvent);svg.removeEventListener('pointercancel',cancelEvent);svg.removeEventListener('lostpointercapture',cancelEvent);onEnd?.();
}
document.addEventListener('keydown',e=>{if(session&&e.key==='Escape'){e.preventDefault();stop()}});
window.addEventListener('blur',()=>finish(null,true));
window.MoncyJournalInk={normalize,paint,start,stop,active:()=>!!session,paused:()=>!!session?.paused,count,near};
})();
