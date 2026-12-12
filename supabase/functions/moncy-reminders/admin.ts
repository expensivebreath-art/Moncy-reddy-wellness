const cards = ["quote","health","mind"];
const reminderKinds = ["journal","hydration","checkin","sleep","medication"];
const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const enc = new TextEncoder();
const hex = (bytes: Uint8Array) => Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
const random = (n: number) => hex(crypto.getRandomValues(new Uint8Array(n)));
const hash = async (value: string) => hex(new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(value))));
function equal(a: string, b: string) {
  if (!a || !b || a.length!==b.length) return false;
  let delta=0;
  for(let i=0;i<a.length;i++) delta|=a.charCodeAt(i)^b.charCodeAt(i);
  return delta===0;
}
async function derive(password: string,salt: string) {
  const key=await crypto.subtle.importKey("raw",enc.encode(password),"PBKDF2",false,["deriveBits"]);
  return hex(new Uint8Array(await crypto.subtle.deriveBits({name:"PBKDF2",salt:enc.encode(salt),iterations:600000,hash:"SHA-256"},key,256)));
}
const passwordValid=(password: unknown) => typeof password==="string"&&password.length>=12&&password.length<=128;
function configFrom(input: any) {
  if(!input || typeof input!=="object")return null;
  const clean=(value: unknown,max:number)=>typeof value==="string"?value.trim().slice(0,max):"";
  const order=Array.isArray(input.order)?[...new Set(input.order.filter((item: string)=>cards.includes(item))),...cards]:cards;
  const homeOrder=[...new Set(order)];
  const hidden=Array.isArray(input.hidden)?[...new Set(input.hidden.filter((item:string)=>cards.includes(item)||item==="insights"))]:[];
  const paused=Array.isArray(input.paused)?[...new Set(input.paused.filter((item:string)=>reminderKinds.includes(item)))]:[];
  const times: Record<string,string[]>={};
  for(const kind of reminderKinds.filter(kind=>kind!=="medication")){
    const values=input.times?.[kind];
    if(Array.isArray(values)&&values.length>0&&values.length<=6&&values.every(value=>typeof value==="string"&&clock.test(value))){
      times[kind]=[...new Set(values)] as string[];
    }
  }
  const quietStart=clock.test(input.quietStart||"")?input.quietStart:"";
  const quietEnd=clock.test(input.quietEnd||"")?input.quietEnd:"";
  return {welcome:clean(input.welcome,120),quote:clean(input.quote,240),accent:clean(input.accent,7).match(/^#[0-9a-f]{6}$/i)?.[0]||"",
    motion:["slow","subtle","still"].includes(input.motion)?input.motion:"slow",
    order:homeOrder,hidden,paused,times,quietStart,quietEnd,
    hugTitle:clean(input.hugTitle,160),hugBody:clean(input.hugBody,1200),letterBody:clean(input.letterBody,8000),
    letterMax:Number.isSafeInteger(input.letterMax)&&input.letterMax>=-1&&input.letterMax<=1000?input.letterMax:1,
    letterDays:Number.isSafeInteger(input.letterDays)&&input.letterDays>=0&&input.letterDays<=365?input.letterDays:0,
    letterEpoch:clean(input.letterEpoch,64)||"1",burnMessage:clean(input.burnMessage,600),
    maintenance:input.maintenance===true,maintenanceMessage:clean(input.maintenanceMessage,500)};
}

export async function adminAction(body:any,api:any,reply:(body:unknown,status?:number)=>Response,
  sendTest:(subscription:any)=>Promise<number>) {
  const action=body.action;
  if(action==="site-config"){
    const {data,error}=await api.from("moncy_site_settings").select("published,revision").eq("id",1).single();
    return error?reply({error:"Settings unavailable."},503):reply(data);
  }

  const accountResult=await api.from("moncy_admin_account").select("username,generation").eq("id",1).single();
  if(accountResult.error)return reply({error:"Admin service unavailable."},503);
  if(action==="admin-status")return reply({setupNeeded:!accountResult.data.username});
  const log=async(action:string)=>{await api.from("moncy_admin_activity").insert({action});};
  if(action==="admin-login"||action==="admin-setup"){
    const username=typeof body.username==="string"?body.username.trim().toLowerCase():"";
    if(!/^[a-z0-9][a-z0-9_.-]{2,31}$/.test(username)||!passwordValid(body.password))
      return reply({error:"Use a username of 3–32 characters and a password of 12–128 characters."},400);
    const limit=await api.rpc("moncy_admin_claim_login");
    if(limit.error)return reply({error:"Sign-in unavailable."},503);
    if(!limit.data)return reply({error:"Too many attempts. Try again in five minutes."},429);
    const {data:account,error}=await api.from("moncy_admin_account").select("username,generation,salt,password_hash,setup_hash").eq("id",1).single();
    if(error)return reply({error:"Sign-in unavailable."},503);
    if(action==="admin-setup"){
      if(account.username||!account.setup_hash||!/^[a-f0-9]{32}$/.test(body.setup||"")||
         !equal(await hash(body.setup),account.setup_hash))return reply({error:"Setup code is invalid or already used."},403);
      const salt=random(24);
      const {data,error}=await api.from("moncy_admin_account")
       .update({username,salt,password_hash:await derive(body.password,salt),setup_hash:null})
       .eq("id",1).is("username",null).select("id").maybeSingle();
      if(error||!data)return reply({error:"Admin account could not be created."},409);
      await log("Admin account created");
    }else{
      const candidate=await derive(body.password,account.salt||"moncy-unused-account");
      if(username!==account.username||!equal(candidate,account.password_hash))
        return reply({error:"Username or password is incorrect."},401);
    }
    await api.from("moncy_admin_session").delete().lt("expires_at",new Date().toISOString());
    const token=random(32);
    const {error:sessionError}=await api.from("moncy_admin_session").insert({
      token_hash:await hash(token),generation:account.generation,
      expires_at:new Date(Date.now()+8*3600000).toISOString()
    });
    if(sessionError)return reply({error:"Session could not be created. Sign in again."},503);
    return reply({token,username});
  }

  if(!/^[a-f0-9]{64}$/.test(body.session||""))return reply({error:"Sign in to Admin."},401);
  const tokenHash=await hash(body.session);
  const {data:session,error:sessionError}=await api.from("moncy_admin_session").select("generation,expires_at")
    .eq("token_hash",tokenHash).maybeSingle();
  if(sessionError)return reply({error:"Unable to verify the admin session."},503);
  if(!session||session.generation!==accountResult.data.generation||Date.parse(session.expires_at)<=Date.now())
    return reply({error:"Admin session expired. Sign in again."},401);
  // Trash endpoints must remain below the verified admin session check.
  if(action==="admin-trash-list"){
    const page=Number.isSafeInteger(body.page)&&body.page>=0?Math.min(body.page,10000):0;
    const size=25;
    const {data,error,count}=await api.from("moncy_admin_trash")
      .select("trash_id,record_path,deleted_at,source_project",{count:"exact"})
      .order("deleted_at",{ascending:false}).order("trash_id",{ascending:false}).range(page*size,(page+1)*size-1);
    if(error)return reply({error:"Trash Bin unavailable."},503);
    return reply({items:data||[],count:count||0,page,size,restoreAvailable:false,automaticCapture:false});
  }
  if(action==="admin-trash-purge"){
    if(body.confirm!==true||typeof body.id!=="string"||! /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.id))
      return reply({error:"Confirm permanent deletion of this record."},400);
    const {data,error}=await api.from("moncy_admin_trash").delete().eq("trash_id",body.id).select("trash_id").maybeSingle();
    if(error)return reply({error:"Could not permanently remove record."},503);
    if(!data)return reply({error:"Record not found."},404);
    await log("Trash record permanently removed");
    return reply({ok:true});
  }
  if(action==="admin-logout"){
    const {error}=await api.from("moncy_admin_session").delete().eq("token_hash",tokenHash);
    return error?reply({error:"Could not sign out."},503):reply({ok:true});
  }

  if(action==="admin-password"||action==="admin-signout-all"){
    const {data:account,error}=await api.from("moncy_admin_account").select("salt,password_hash,generation").eq("id",1).single();
    if(error)return reply({error:"Account settings unavailable."},503);
    if(!passwordValid(body.password)||!equal(await derive(body.password,account.salt),account.password_hash))
      return reply({error:"Current password is incorrect."},403);
    if(action==="admin-password"&&!passwordValid(body.newPassword))
      return reply({error:"Choose a new password of 12–128 characters."},400);
    const changes:any={generation:account.generation+1};
    if(action==="admin-password"){
      changes.salt=random(24);
      changes.password_hash=await derive(body.newPassword,changes.salt);
    }
    const result=await api.from("moncy_admin_account").update(changes).eq("id",1)
      .eq("generation",session.generation).select("id").maybeSingle();
    if(result.error||!result.data)return reply({error:"Account changed. Sign in again and retry."},409);
    await log(action==="admin-password"?"Admin password changed":"Admin sessions revoked");
    return reply({ok:true});
  }

  if(action==="admin-load"){
    const [settings,devices,revisions,activity,websiteOpens]=await Promise.all([
      api.from("moncy_site_settings").select("draft,published,revision").eq("id",1).single(),
      api.from("moncy_push_device").select("id,display_name,enabled,timezone,slots,last_test_at").order("id"),
      api.from("moncy_site_revision").select("revision,created_at").order("revision",{ascending:false}).limit(12),
      api.from("moncy_admin_activity").select("action,created_at").order("id",{ascending:false}).limit(16),
      api.rpc("moncy_open_week")
    ]);
    if([settings,devices,revisions,activity].some(result=>result.error))return reply({error:"Admin data unavailable."},503);
    return reply({...settings.data,username:accountResult.data.username,devices:devices.data,revisions:revisions.data,activity:activity.data,websiteOpens:websiteOpens.error?null:websiteOpens.data});
  }

  if(["admin-draft","admin-publish","admin-restore"].includes(action)){
    if(!Number.isSafeInteger(body.revision)||body.revision<0)return reply({error:"Invalid settings revision."},400);
    const {data:current,error:currentError}=await api.from("moncy_site_settings").select("draft,published").eq("id",1).eq("revision",body.revision).maybeSingle();
    if(currentError||!current)return reply({error:"The settings changed. Reload Admin and try again."},409);
    const extensions=["hugTitle","hugBody","letterBody","letterMax","letterDays","letterEpoch","burnMessage","maintenance","maintenanceMessage"];
    const raw=body.config&&typeof body.config==="object"?{...body.config}:null;
    if(raw)for(const key of extensions)if(!Object.hasOwn(raw,key))raw[key]=(action==="admin-draft"?current.draft:current.published)?.[key];
    let cleaned=configFrom(raw);
    if(action==="admin-restore"){
      const result=await api.from("moncy_site_revision").select("config").eq("revision",body.restore).maybeSingle();
      if(result.error||!result.data)return reply({error:"Revision unavailable."},404);
      cleaned=configFrom({...result.data.config,maintenance:current.published?.maintenance,maintenanceMessage:current.published?.maintenanceMessage});
    }
    if(!cleaned)return reply({error:"Invalid site settings."},400);
    const update=action==="admin-draft"?{draft:cleaned}:{draft:cleaned,published:cleaned,revision:body.revision+1};
    const {data,error}=await api.from("moncy_site_settings").update(update).eq("id",1)
      .eq("revision",body.revision).select("revision,published").maybeSingle();
    if(error||!data)return reply({error:"The settings changed. Reload Admin and try again."},409);
    await log(action==="admin-draft"?"Draft saved":action==="admin-publish"?"Published revision "+data.revision:"Restored revision "+body.restore);
    return reply(data);
  }

  if(action==="admin-device"){
    if(!Number.isSafeInteger(body.id))return reply({error:"Invalid device."},400);
    const name=typeof body.name==="string"?body.name.trim().slice(0,60):null;
    const update:any={};
    if(name!==null)update.display_name=name;
    if(typeof body.enabled==="boolean")update.enabled=body.enabled;
    if(!Object.keys(update).length)return reply({error:"No device change requested."},400);
    const {data,error}=await api.from("moncy_push_device").update(update).eq("id",body.id).select("id").maybeSingle();
    if(error||!data)return reply({error:"Device update failed."},409);
    await log("Updated notification device "+body.id);
    return reply({ok:true});
  }

  if(action==="admin-test"){
    if(body.id!==null&&!Number.isSafeInteger(body.id))return reply({error:"Invalid device."},400);
    const now=new Date();
    const cooldown=await api.from("moncy_push_config").update({last_broadcast_test_at:now.toISOString()})
      .eq("id",1).lt("last_broadcast_test_at",new Date(now.getTime()-30000).toISOString()).select("id").maybeSingle();
    if(cooldown.error)return reply({error:"Could not start notification test."},503);
    if(!cooldown.data)return reply({error:"Wait 30 seconds before sending another admin test."},429);
    let query=api.from("moncy_push_device").select("id,subscription").eq("enabled",true);
    if(body.id!==null)query=query.eq("id",body.id);
    const {data,error}=await query;
    if(error)return reply({error:"Devices unavailable."},503);
    const outcomes=await Promise.allSettled(data.map(async(device:any)=>{
      const status=await sendTest(device.subscription);
      if(status===404||status===410)await api.from("moncy_push_device").update({enabled:false}).eq("id",device.id);
      return {id:device.id,accepted:status>=200&&status<300};
    }));
    const results=outcomes.map((outcome,index)=>outcome.status==="fulfilled"?outcome.value:{id:data[index].id,accepted:false});
    await log("Admin test accepted by "+results.filter(item=>item.accepted).length+" of "+results.length+" devices");
    return reply({results});
  }

  return reply({error:"Unknown admin action."},400);
}
