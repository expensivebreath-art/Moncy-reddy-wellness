import { adminAction } from "./admin.ts";
import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const origin = "https://expensivebreath-art.github.io";
const api = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const kinds = {
  journal: "journal", hydration: "health", checkin: "home",
  sleep: "home", medication: "health", planner: "planner"
} as const;
type Kind = keyof typeof kinds;
type Slot = {time: string; kind: Kind; date?: string};
const cors = {"Access-Control-Allow-Origin": origin, "Access-Control-Allow-Headers": "content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS", "Cache-Control": "no-store"};
const reply = (body: unknown, status = 200) => Response.json(body, {status, headers: cors});

async function digest(input: string) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
}

function cleanSubscription(input: any) {
  if (typeof input?.endpoint !== "string" || input.endpoint.length > 4096 ||
      !/^[\w-]{87}$/.test(input.keys?.p256dh || "") || !/^[\w-]{22}$/.test(input.keys?.auth || "")) return null;
  let url: URL;
  try { url = new URL(input.endpoint); } catch { return null; }
  const host = url.hostname;
  if (url.protocol !== "https:" || url.port || url.username || url.password || url.hash ||
     !["fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com"].includes(host)) return null;
  return {endpoint: url.href, keys: {p256dh:input.keys.p256dh, auth:input.keys.auth}};
}

function schedule(input: any) {
  if (!Array.isArray(input.slots) || input.slots.length > 128 || typeof input.timezone !== "string" ||
      input.timezone.length > 80) return null;
  try { new Intl.DateTimeFormat("en", {timeZone: input.timezone}); }
  catch { return null; }
  const slots: Slot[] = [];
  for (const slot of input.slots) {
    if (!slot || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(slot.time) || !Object.hasOwn(kinds, slot.kind)) return null;
    const date=slot.kind==="planner"?slot.date:undefined;
    if(slot.kind==="planner"&&(typeof date!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(date)))return null;
    if (!slots.some(entry => entry.time === slot.time && entry.kind === slot.kind && entry.date === date))
      slots.push({time:slot.time,kind:slot.kind,date});
  }
  return {slots, timezone: input.timezone};
}

async function push(config: any, subscription: any, view: string, tag: string, test = false) {
  const payload = JSON.stringify({
    title: "Moncy Reddy Wellness",
    body: test ? "Background notifications are ready on this device." : view==="planner" ? "A planned task is due." : "A reminder is waiting for you.",
    view, tag
  });
  const request = webpush.generateRequestDetails(subscription, payload, {
    TTL: test ? 60 : 180,
    vapidDetails: {subject: "https://expensivebreath-art.github.io/Moncy-reddy-wellness/",
      publicKey: config.vapid_public, privateKey: config.vapid_private}
  });
  const response = await fetch(request.endpoint, {
    method: "POST", headers: request.headers, body: request.body, redirect: "error",
    signal: AbortSignal.timeout(8000)
  });
  return response.status;
}

async function dispatchDevice(config: any, device: any, current: Date, settings: any) {
  const format = new Intl.DateTimeFormat("en-CA", {
    timeZone: device.timezone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  });
  let sent = 0;

  for (let offset = 0; offset <= 2; offset++) {
    const parts = Object.fromEntries(format.formatToParts(new Date(current.getTime()-offset*60000)).map(part=>[part.type,part.value]));
    const day = parts.year+"-"+parts.month+"-"+parts.day;
    const time = parts.hour+":"+parts.minute;
    const quietStart=settings.quietStart||"",quietEnd=settings.quietEnd||"";
    const quiet=quietStart&&quietEnd&&quietStart!==quietEnd&&
      (quietStart<quietEnd?(time>=quietStart&&time<quietEnd):(time>=quietStart||time<quietEnd));
    if(quiet)continue;
    const enabledSlots=device.slots as Slot[];
    const activeKinds=[...new Set(enabledSlots.map(slot=>slot.kind))];
    const slots: Slot[]=activeKinds.flatMap(kind=>kind!=="planner"&&Array.isArray(settings.times?.[kind])
      ? settings.times[kind].map((time:string)=>({kind,time}))
      : enabledSlots.filter(slot=>slot.kind===kind));
    for (const slot of slots.filter(entry => entry.time === time && (entry.kind!=="planner"||entry.date===day) && !settings.paused?.includes(entry.kind))) {
      const key = {day,time_slot:time,reminder_kind:slot.kind,device_id:device.id};
      const claim = await api.from("moncy_push_delivery").insert(key);
      if (claim.error) continue;
      let status = 0;
      try { status = await push(config, device.subscription, kinds[slot.kind], day+":"+time+":"+slot.kind); }
      catch { /* A subsequent cron run can retry within the short delivery window. */ }
      if (status >= 200 && status < 300) sent++;
      else if (status === 404 || status === 410) {
        await api.from("moncy_push_device").update({enabled:false}).eq("token_hash",device.token_hash);
        return {sent,expired:true};
      } else await api.from("moncy_push_delivery").delete().match(key);
    }
  }
  return {sent,expired:false};
}

async function dispatch(config: any) {
  const {data: devices, error} = await api.from("moncy_push_device").select("*").eq("enabled",true);
  if (error) return reply({error:"Device lookup failed."},503);
  const current = new Date();
  await api.from("moncy_push_delivery").delete().lt("day",new Date(current.getTime()-7*86400000).toISOString().slice(0,10));
  const result=await api.from("moncy_site_settings").select("published").eq("id",1).single();
  if(result.error)return reply({error:"Published reminder settings unavailable."},503);
  const outcomes = await Promise.allSettled(devices.map(device => dispatchDevice(config,device,current,result.data.published)));
  let sent = 0, expired = 0, failed = 0;
  for (const outcome of outcomes) {
    if (outcome.status === "rejected") failed++;
    else {
      sent += outcome.value.sent;
      expired += Number(outcome.value.expired);
    }
  }
  return reply({sent,expired,failed,devices:devices.length});
}

Deno.serve(async request => {
  if (request.method === "OPTIONS" && request.headers.get("origin") === origin) return new Response(null,{headers:cors});
  if (request.method !== "POST") return reply({error:"Method not allowed."},405);
  const cron = request.headers.get("x-moncy-cron");
  if (!cron && request.headers.get("origin") !== origin) return reply({error:"Forbidden."},403);
  if (new URL(request.url).pathname.endsWith("/open")) {
    if (request.headers.get("origin") !== origin) return reply({error:"Forbidden."},403);
    const {error}=await api.rpc("moncy_record_open");
    return error?reply({error:"Activity counter unavailable."},503):new Response(null,{status:204,headers:cors});
  }
  try {
    const {data: config, error} = await api.from("moncy_push_config").select("vapid_public,vapid_private,cron_secret").eq("id",1).single();
    if (error || !config) return reply({error:"Push configuration unavailable."},503);
    if (cron) return cron === config.cron_secret ? await dispatch(config) : reply({error:"Forbidden."},403);
    const bytes = new Uint8Array(8193);
    let length = 0;
    const stream = request.body?.getReader();
    if (!stream) return reply({error:"Invalid request."},400);
    for (;;) {
      const {done,value} = await stream.read();
      if (done) break;
      if (length + value.length > 8192) { await stream.cancel(); return reply({error:"Request too large."},413); }
      bytes.set(value,length); length += value.length;
    }
    let body;
    try { body=JSON.parse(new TextDecoder().decode(bytes.subarray(0,length))); }
    catch { return reply({error:"Invalid request."},400); }
    if(body?.action==="site-config"||typeof body?.action==="string"&&body.action.startsWith("admin-"))
      return await adminAction(body,api,reply,subscription=>push(config,subscription,"settings","push-test",true));
    if (!/^[a-f0-9]{64}$/.test(body?.token || "")) return reply({error:"Invalid device key."},400);
    const token_hash = await digest(body.token);
    if (body.action === "enable") {
      const subscription = cleanSubscription(body.subscription), settings = schedule(body);
      if (!subscription || !settings) return reply({error:"This browser’s push subscription could not be registered."},400);
      const {data: existing, error: lookupError} = await api.from("moncy_push_device").select("id").eq("token_hash",token_hash).maybeSingle();
      if (lookupError) return reply({error:"Device lookup failed."},503);
      if (existing) {
        const {error} = await api.from("moncy_push_device").update({...settings,subscription,enabled:true}).eq("token_hash",token_hash);
        return error ? reply({error:"Could not update device."},503) : reply({enabled:true});
      }
      const {error} = await api.from("moncy_push_device").insert({token_hash,subscription,...settings});
      if (!error) return reply({enabled:true});
      if (error.code === "23505") return reply({error:"This browser’s subscription is already registered.",code:"subscription_in_use"},409);
      if (error.code === "P0001") return reply({error:"Device registration is temporarily busy. Try again later."},429);
      return reply({error:"Could not enable background reminders."},503);
    }
    const {data:device,error:lookupError} = await api.from("moncy_push_device").select("subscription,enabled")
      .eq("token_hash",token_hash).maybeSingle();
    if (lookupError) return reply({error:"Device lookup failed."},503);
    if (!device) return reply({error:"Device is not paired."},403);
    if (body.action === "disable") {
      const {error} = await api.from("moncy_push_device").update({enabled:false}).eq("token_hash",token_hash);
      return error ? reply({error:"Could not turn off background reminders."},503) : reply({enabled:false});
    }
    if (body.action === "sync" && device.enabled) {
      const settings = schedule(body);
      if (!settings) return reply({error:"Invalid reminder schedule."},400);
      const {error} = await api.from("moncy_push_device").update(settings).eq("token_hash",token_hash).eq("enabled",true);
      return error ? reply({error:"Could not update reminder times."},503) : reply({enabled:true});
    }
    if (body.action === "test" && device.enabled) {
      const now=new Date();
      const claimed=await api.from("moncy_push_device").update({last_test_at:now.toISOString()})
        .eq("token_hash",token_hash).eq("enabled",true).lt("last_test_at",new Date(now.getTime()-30000).toISOString())
        .select("id").maybeSingle();
      if(claimed.error)return reply({error:"Could not start background test."},503);
      if(!claimed.data)return reply({error:"Wait 30 seconds before sending another test."},429);
      const status=await push(config,device.subscription,"settings","push-test",true);
      return status>=200&&status<300?reply({sent:true}):reply({error:"The device push service did not accept the test."},502);
    }
    return reply({error:"Background reminders are disabled."},409);
  } catch {
    return reply({error:"Notification service unavailable."},503);
  }
});
