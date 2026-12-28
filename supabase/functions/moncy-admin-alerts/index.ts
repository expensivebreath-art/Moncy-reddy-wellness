import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const origin = "https://expensivebreath-art.github.io";
const adminUrl = "https://wyexkukpmkxoyzudawqz.supabase.co/functions/v1/moncy-reminders";
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const cors = { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Headers": "content-type", "Access-Control-Allow-Methods": "POST, OPTIONS", "Cache-Control": "no-store" };
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: cors });
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const eventKinds = new Set(["session_new", "session_long", "session_end", "session_returning", "session_new_profile", "journal_new", "journal_edit", "journal_burn", "journal_restore", "journal_keyword", "mood", "planner", "goal", "save_failure", "connection_failure", "delivery_failure", "device_registered", "daily_summary"]);

function equal(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}

async function verifyAdmin(session: unknown) {
  if (typeof session !== "string" || !/^[a-f0-9]{64}$/.test(session)) return 401;
  try {
    const response = await fetch(adminUrl, { method: "POST", headers: { "Content-Type": "application/json", "Origin": origin }, body: JSON.stringify({ action: "admin-load", session }), signal: AbortSignal.timeout(9000) });
    if (!response.ok) return response.status === 401 ? 401 : 503;
    const result = await response.json();
    return typeof result?.username === "string" && result.username ? 200 : 401;
  } catch { return 503; }
}

function subscriptionFrom(input: any) {
  if (typeof input?.endpoint !== "string" || input.endpoint.length > 4096 || !/^[\w-]{87}$/.test(input.keys?.p256dh || "") || !/^[\w-]{22}$/.test(input.keys?.auth || "")) return null;
  try {
    const url = new URL(input.endpoint);
    const allowed = ["fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com"].includes(url.hostname) || /(^|\.)notify\.windows\.com$/.test(url.hostname);
    if (!allowed || url.protocol !== "https:" || url.port || url.username || url.password || url.hash) return null;
    return { endpoint: url.href, keys: { p256dh: input.keys.p256dh, auth: input.keys.auth } };
  } catch { return null; }
}

async function config(ensureKeys = false) {
  const result = await db.from("moncy_admin_alert_config").select("*").eq("id", 1).single();
  if (result.error || !result.data) throw new Error("Admin alert configuration unavailable");
  if (!ensureKeys || (result.data.vapid_public && result.data.vapid_private)) return result.data;
  const keys = webpush.generateVAPIDKeys();
  const updated = await db.from("moncy_admin_alert_config").update({ vapid_public: keys.publicKey, vapid_private: keys.privateKey }).eq("id", 1).is("vapid_public", null);
  if (updated.error) throw new Error("Admin push keys unavailable");
  const current = await db.from("moncy_admin_alert_config").select("*").eq("id", 1).single();
  if (current.error || !current.data?.vapid_public || !current.data?.vapid_private) throw new Error("Admin push keys unavailable");
  return current.data;
}

async function push(c: any, subscription: any, title: string, body: string, tag: string) {
  const clean = subscriptionFrom(subscription);
  if (!clean) return { accepted: false, expired: true, error: "Invalid subscription" };
  try {
    const payload = JSON.stringify({ title, body, tag });
    const request = webpush.generateRequestDetails(clean, payload, { TTL: 180, vapidDetails: { subject: origin + "/Moncy-reddy-wellness/", publicKey: c.vapid_public, privateKey: c.vapid_private } });
    const response = await fetch(request.endpoint, { method: "POST", headers: request.headers, body: request.body, redirect: "error", signal: AbortSignal.timeout(8000) });
    return { accepted: response.ok, expired: response.status === 404 || response.status === 410, error: response.ok ? "" : `Push service returned ${response.status}` };
  } catch { return { accepted: false, expired: false, error: "Push service did not respond" }; }
}

async function dispatch(c: any) {
  const prepared = await db.rpc("moncy_admin_alert_prepare");
  if (prepared.error) return reply({ error: "Could not prepare Admin alerts" }, 503);
  const claim = await db.rpc("moncy_admin_alert_claim", { p_limit: 15 });
  if (claim.error) return reply({ error: "Could not claim Admin alerts" }, 503);
  const jobs = Array.isArray(claim.data) ? claim.data : [];
  if (!jobs.length) return reply({ claimed: 0, accepted: 0, failed: 0 });
  const keyed = c.vapid_public && c.vapid_private ? c : await config(true);
  let accepted = 0, failed = 0;
  for (let offset = 0; offset < jobs.length; offset += 5) {
    await Promise.all(jobs.slice(offset, offset + 5).map(async (job: any) => {
      const result = await push(keyed, job.subscription, job.title, job.body, job.event_id);
      const finish = await db.rpc("moncy_admin_alert_finish", { p_event: job.event_id, p_device: job.device_id, p_claim: job.claim_id, p_accepted: result.accepted, p_expired: result.expired, p_error: result.error });
      if (!finish.error && finish.data && result.accepted) accepted++; else failed++;
    }));
  }
  return reply({ claimed: jobs.length, accepted, failed });
}

async function adminLoad() {
  const c = await config(true);
  const [devices, routes, history] = await Promise.all([
    db.from("moncy_admin_alert_device").select("id,name,timezone,enabled,quiet_start,quiet_end,created_at,updated_at").order("created_at"),
    db.from("moncy_admin_alert_route").select("kind,device_id,detailed"),
    db.from("moncy_admin_alert_delivery").select("status,attempts,last_error,finished_at,event:moncy_admin_alert_event!inner(kind,title,body,created_at),device:moncy_admin_alert_device(name)").order("queued_at", { ascending: false }).limit(50)
  ]);
  if ([devices, routes, history].some(result => result.error)) return reply({ error: "Admin Alerts data unavailable" }, 503);
  return reply({ devices: devices.data, routes: routes.data, history: history.data, vapidPublic: c.vapid_public, revision: c.revision, journalKeywords: c.journal_keywords || [], sessionMinutes: c.session_minutes, longMinutes: c.long_minutes, idleMinutes: c.idle_minutes, summaryTime: String(c.summary_time).slice(0, 5) });
}

function cleanTime(value: unknown) { return value === null || value === "" ? null : typeof value === "string" && clock.test(value) ? value : undefined; }
function cleanName(value: unknown) { return typeof value === "string" ? value.trim().slice(0, 80) : ""; }

async function register(body: any) {
  const subscription = subscriptionFrom(body.subscription), name = cleanName(body.name);
  if (!subscription || !name || typeof body.id !== "string" || !uuid.test(body.id) || typeof body.timezone !== "string" || body.timezone.length > 80) return reply({ error: "Invalid admin device registration" }, 400);
  try { new Intl.DateTimeFormat("en", { timeZone: body.timezone }); } catch { return reply({ error: "Invalid device time zone" }, 400); }
  const existing = await db.from("moncy_admin_alert_device").select("id").eq("endpoint", subscription.endpoint).maybeSingle();
  if (existing.error) return reply({ error: "Device lookup failed" }, 503);
  const id = existing.data?.id || body.id;
  const result = await db.from("moncy_admin_alert_device").upsert({ id, name, timezone: body.timezone, endpoint: subscription.endpoint, subscription, enabled: true, updated_at: new Date().toISOString() }, { onConflict: "id" }).select("id").single();
  return result.error ? reply({ error: "Could not register this Admin device" }, 503) : reply({ id: result.data.id });
}

async function updateDevice(body: any) {
  if (!uuid.test(body.id || "")) return reply({ error: "Invalid admin device" }, 400);
  const changes: Record<string, unknown> = {};
  if (body.name !== undefined) { const name = cleanName(body.name); if (!name) return reply({ error: "Enter a device name" }, 400); changes.name = name; }
  if (typeof body.enabled === "boolean") changes.enabled = body.enabled;
  if (body.quietStart !== undefined || body.quietEnd !== undefined) {
    const start = cleanTime(body.quietStart), end = cleanTime(body.quietEnd);
    if (start === undefined || end === undefined || Boolean(start) !== Boolean(end)) return reply({ error: "Enter both quiet-hour times or leave both blank" }, 400);
    changes.quiet_start = start; changes.quiet_end = end;
  }
  if (!Object.keys(changes).length) return reply({ error: "No device changes supplied" }, 400);
  changes.updated_at = new Date().toISOString();
  const result = await db.from("moncy_admin_alert_device").update(changes).eq("id", body.id).select("id").maybeSingle();
  return result.error || !result.data ? reply({ error: "Admin device update failed" }, 503) : reply({ ok: true });
}

async function saveRules(body: any) {
  if (!Number.isSafeInteger(body.revision) || body.revision < 0 || !Number.isSafeInteger(body.sessionMinutes) || body.sessionMinutes < 1 || body.sessionMinutes > 120 || !Number.isSafeInteger(body.longMinutes) || body.longMinutes < body.sessionMinutes || body.longMinutes > 480 || !Number.isSafeInteger(body.idleMinutes) || body.idleMinutes < 1 || body.idleMinutes > 120 || !clock.test(body.summaryTime || "") || !Array.isArray(body.routes) || body.routes.length > 400) return reply({ error: "Invalid alert settings" }, 400);
  const keys = new Set<string>();
  for (const r of body.routes) {
    if (!r || !eventKinds.has(r.kind) || !uuid.test(r.device_id || "") || typeof r.detailed !== "boolean") return reply({ error: "Invalid alert route" }, 400);
    const key = r.kind + ":" + r.device_id;
    if (keys.has(key)) return reply({ error: "Duplicate alert route" }, 400);
    keys.add(key);
  }
  let keywords: string[] | null = null;
  if (body.journalKeywords !== undefined) {
    if (!Array.isArray(body.journalKeywords) || body.journalKeywords.length > 50 || body.journalKeywords.some((word: unknown) => typeof word !== "string" || !word.trim() || [...word.trim()].length > 80)) return reply({ error: "Enter up to 50 custom words or phrases, each 1–80 characters." }, 400);
    const entered: string[] = body.journalKeywords.map((word: string) => word.trim());
    const normalized = entered.map(word => word.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim());
    if (normalized.some(word => !word) || new Set(normalized).size !== entered.length) return reply({ error: "Enter unique words or phrases." }, 400);
    if (!entered.length && body.routes.some((route: any) => route.kind === "journal_keyword")) return reply({ error: "Enter a keyword before enabling keyword alerts." }, 400);
    keywords = entered;
  }
  const result = await db.rpc("moncy_admin_alert_save_rules_with_keywords", { p_expected: body.revision, p_routes: body.routes, p_session: body.sessionMinutes, p_long: body.longMinutes, p_idle: body.idleMinutes, p_summary: body.summaryTime, p_keywords: keywords });
  return result.error ? reply({ error: result.error.code === "40001" ? "Alert settings changed. Reload and retry." : "Could not save alert settings" }, result.error.code === "40001" ? 409 : 503) : reply({ revision: result.data });
}

async function testDevice(body: any) {
  if (!uuid.test(body.id || "")) return reply({ error: "Invalid Admin device" }, 400);
  const lookup = await db.from("moncy_admin_alert_device").select("subscription,enabled,last_test_at").eq("id", body.id).maybeSingle();
  if (lookup.error || !lookup.data?.enabled) return reply({ error: "This Admin device is unavailable" }, 409);
  if (lookup.data.last_test_at && Date.now() - Date.parse(lookup.data.last_test_at) < 30000) return reply({ error: "Wait 30 seconds before testing again" }, 429);
  const updated = await db.from("moncy_admin_alert_device").update({ last_test_at: new Date().toISOString() }).eq("id", body.id).eq("enabled", true).select("id").maybeSingle();
  if (updated.error || !updated.data) return reply({ error: "Could not start device test" }, 503);
  const result = await push(await config(true), lookup.data.subscription, "Moncy Admin Alerts", "This device is ready for selected Admin activity alerts.", "test-" + Date.now());
  if (result.expired) await db.from("moncy_admin_alert_device").update({ enabled: false }).eq("id", body.id);
  return result.accepted ? reply({ accepted: true }) : reply({ error: result.error }, 502);
}

Deno.serve(async request => {
  if (request.method === "OPTIONS" && request.headers.get("origin") === origin) return new Response(null, { status: 204, headers: cors });
  if (request.method !== "POST") return reply({ error: "Method not allowed" }, 405);
  try {
    const secret = request.headers.get("x-moncy-admin-cron");
    if (secret) { const c = await config(); return equal(secret, c.cron_secret) ? await dispatch(c) : reply({ error: "Forbidden" }, 403); }
    if (request.headers.get("origin") !== origin) return reply({ error: "Forbidden" }, 403);
    if (Number(request.headers.get("content-length") || 0) > 65536) return reply({ error: "Request too large" }, 413);
    const content = await request.text();
    if (content.length > 65536) return reply({ error: "Request too large" }, 413);
    let body; try { body = JSON.parse(content); } catch { return reply({ error: "Invalid request" }, 400); }
    if (body?.action === "connection-report") {
      const result = await db.rpc("moncy_admin_alert_report_connection");
      return result.error ? reply({ error: "Unable to record connection report" }, 503) : reply({ ok: true });
    }
    const authorization = await verifyAdmin(body?.session);
    if (authorization !== 200) return reply({ error: authorization === 401 ? "Admin session expired. Sign in again." : "Admin authorization unavailable." }, authorization);
    if (body.action === "load") return await adminLoad();
    if (body.action === "register") return await register(body);
    if (body.action === "device-update") return await updateDevice(body);
    if (body.action === "save-rules") return await saveRules(body);
    if (body.action === "test") return await testDevice(body);
    return reply({ error: "Unknown Admin Alerts action" }, 400);
  } catch { return reply({ error: "Admin Alerts service unavailable" }, 503); }
});
