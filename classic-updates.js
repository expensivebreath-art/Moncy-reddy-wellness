/* Small functional additions for the original design. */
document.addEventListener('DOMContentLoaded',()=>{
 const $=id=>document.getElementById(id),stamp=x=>window.MoncyRecords.timestamp(x);
 const types={journal:['journal',['title','body','mood','prompt']],task:['planner',['text','when']],goal:['goals',['text','step']],fav:['favourites',['title','type','note']],letter:['letters',['title','body','unlockDate']],garden:['garden',['text']],comfort:['comfortNotes',['text']],memory:['memories',['title','note','link']],check:['checkins',['mood','energy','sleep','stress','notes']],period:['periods',['start','end','flow','symptoms']], 'period-log':['periodLogs',['flow','symptoms','notes']],med:['medications',['name','dose','clock','instructions']],mind:['mindEntries',['mood','influence']]};
 const editor=document.createElement('dialog');editor.className='classic-editor';document.body.append(editor);
 async function upload(file){if(!client)throw Error('Cloud unavailable. Your edit has not been saved.');if(!/^(image|video)\//.test(file.type)||file.size>25*1024*1024)throw Error('Choose an image or video under 25 MB.');const path=new Date().toISOString().slice(0,10)+'/'+crypto.randomUUID()+'.'+(file.name.split('.').pop()||'bin');const {error}=await client.storage.from('moncy-media').upload(path,file,{contentType:file.type,upsert:false});if(error)throw Error(error.message);const {data}=client.storage.from('moncy-media').getPublicUrl(path);return{id:crypto.randomUUID(),name:file.name,type:file.type,path,size:file.size,url:data.publicUrl,uploadedAt:new Date().toISOString()};}
 function openEdit(type,id){const [key,fields]=types[type],item=state[key].find(x=>String(x.id)===String(id));if(!item)return;editor.replaceChildren();const form=document.createElement('form');form.innerHTML='<h2>Edit entry</h2>';for(const field of fields){const label=document.createElement('label');label.textContent=field.replace(/([A-Z])/g,' $1');const input=document.createElement(['body','note','notes','text','instructions'].includes(field)?'textarea':'input');input.name=field;
 if(type==='task'&&field==='when'){
  label.textContent='Reminder time (optional)';
  input.type='time';
  input.step='60';
  input.value=plannerTimePattern.test(item.when||'')?item.when:'';
  label.append(input);
  if(item.when&&item.when!=='Anytime'&&!input.value){
   const note=document.createElement('small');
   note.className='muted';
   note.textContent='Saved as '+item.when+'. Choose a time to replace it.';
   label.append(note);
   const anytime=document.createElement('label'),clear=document.createElement('input');
   clear.type='checkbox';clear.name='plannerAnytime';
   anytime.append(clear,document.createTextNode(' Set to anytime'));
   form.append(label,anytime);
   continue;
  }
 }else input.value=item[field]||'';
 if(!input.parentNode)label.append(input);
 form.append(label);}let files;if(type==='journal'){const label=document.createElement('label');label.textContent='Add photos or videos from gallery';files=document.createElement('input');files.type='file';files.accept='image/*,video/*';files.multiple=true;label.append(files);form.append(label);const current=document.createElement('div');current.className='classic-edit-media';for(const media of item.media||[]){const b=document.createElement('button');b.type='button';b.textContent='Remove '+(media.name||'attachment');b.onclick=()=>{b.dataset.remove='true';b.classList.toggle('selected');};b.dataset.mediaId=media.id;current.append(b);}form.append(current);}
 const save=document.createElement('button');save.className='btn primary';save.textContent='Save changes';const cancel=document.createElement('button');cancel.type='button';cancel.className='btn soft';cancel.textContent='Cancel';cancel.onclick=()=>editor.close();form.append(save,cancel);form.onsubmit=async e=>{e.preventDefault();save.disabled=true;const before=structuredClone(item);try{const added=[];for(const file of files?.files||[])added.push(await upload(file));for(const field of fields){
  const value=form.elements[field].value;
  if(type==='task'&&field==='when'){
   const legacy=item.when&&!plannerTimePattern.test(item.when)&&item.when!=='Anytime';
   if(form.elements.plannerAnytime?.checked)item.when='Anytime';
   else if(value||!legacy)item.when=value||'Anytime';
   item.reminder=plannerTimePattern.test(item.when);
  }else item[field]=value;
 }if(type==='journal')item.media=[...(item.media||[]).filter(m=>!form.querySelector(`[data-media-id="${m.id}"][data-remove="true"]`)),...added];item.updatedAt=new Date().toISOString();if(await saveState()===false){Object.keys(item).forEach(k=>delete item[k]);Object.assign(item,before);renderAll();return;}editor.close();toast('Changes saved.');}catch(error){Object.keys(item).forEach(k=>delete item[k]);Object.assign(item,before);toast('Could not save: '+error.message);}finally{save.disabled=false;}};editor.append(form);editor.showModal();}
 document.addEventListener('click',async e=>{const b=e.target.closest('button');if(!b)return;const attr=[...b.attributes].find(a=>a.name.startsWith('data-delete-'));if(!attr)return;const type=attr.name.slice(12),path=type==='water'?'water.logs':types[type]?.[0];if(!path)return;e.preventDefault();e.stopImmediatePropagation();if(!confirm('Delete this entry? This cannot be undone.'))return;const [key,child]=path.split('.'),owner=child?state[key]:state,field=child||key,list=owner[field],index=list.findIndex(x=>String(x.id)===attr.value);if(index<0)return;const record=list[index];b.disabled=true;owner[field]=list.filter(x=>x!==record);if(await saveState()===false){owner[field].splice(index,0,record);renderAll();}else toast('Entry deleted.');},true);
 const mindList=$('mindTodayEntries');if(mindList)new MutationObserver(()=>{mindList.querySelectorAll('[data-delete-mind]').forEach(b=>{if(b.parentElement.querySelector('[data-edit-type=mind]'))return;const edit=document.createElement('button');edit.className='mini-btn';edit.textContent='Edit';edit.dataset.editType='mind';edit.onclick=()=>openEdit('mind',b.dataset.deleteMind);b.before(edit);});}).observe(mindList,{childList:true});
 const render=window.renderAll;window.renderAll=function(){render.apply(this,arguments);for(const [type,[key]]of Object.entries(types)){document.querySelectorAll(`[data-delete-${type}]`).forEach(b=>{const actions=b.parentElement;if(actions.querySelector(`[data-edit-type="${type}"]`))return;const edit=document.createElement('button');edit.className='mini-btn';edit.textContent='Edit';edit.dataset.editType=type;edit.onclick=()=>openEdit(type,b.getAttribute('data-delete-'+type));actions.insertBefore(edit,b);});}for(const [id,key]of [['journalList','journal'],['plannerList','planner'],['goalList','goals'],['favouriteList','favourites'],['letterList','letters'],['gardenList','garden'],['comfortList','comfortNotes'],['memoryList','memories'],['periodHistory','periods'],['periodDayHistory','periodLogs'],['checkHistory','checkins']]){const rows=[...($(id)?.querySelectorAll('.entry-item')||[])],items=(state[key]||[]).slice().reverse();rows.forEach((row,i)=>{if(row.querySelector('.classic-stamp')||!items[i])return;const n=document.createElement('small');n.className='classic-stamp';n.textContent=stamp(items[i]);row.querySelector('div')?.append(n);});}};if($('appView')&&!$('appView').classList.contains('hidden'))renderAll();
});

