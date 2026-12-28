-- Independent administrator activity notifications. Wellness reminder tables,
-- service workers, subscriptions and preferences are not used by these routes.
create table if not exists public.moncy_admin_alert_config (
  id integer primary key check (id = 1),
  revision bigint not null default 0,
  cron_secret text not null,
  vapid_public text,
  vapid_private text,
  session_minutes integer not null default 2 check (session_minutes between 1 and 120),
  long_minutes integer not null default 15 check (long_minutes between 1 and 480),
  idle_minutes integer not null default 2 check (idle_minutes between 1 and 120),
  summary_time time not null default '21:00'
);
insert into public.moncy_admin_alert_config(id,cron_secret)
values(1,replace(gen_random_uuid()::text||gen_random_uuid()::text,'-',''))
on conflict(id) do nothing;

create table if not exists public.moncy_admin_alert_device (
  id uuid primary key,
  name text not null check (length(name) between 1 and 80),
  endpoint text not null unique,
  subscription jsonb not null,
  timezone text not null,
  enabled boolean not null default true,
  quiet_start time,
  quiet_end time,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_test_at timestamptz
);
create table if not exists public.moncy_admin_alert_route (
  kind text not null check (kind in ('session_new','session_long','session_end','session_returning','session_new_profile',
    'journal_new','journal_edit','journal_burn','journal_restore','mood','planner','goal',
    'save_failure','connection_failure','delivery_failure','device_registered','daily_summary')),
  device_id uuid not null references public.moncy_admin_alert_device(id) on delete cascade,
  detailed boolean not null default true,
  primary key (kind,device_id)
);
create table if not exists public.moncy_admin_alert_event (
  id uuid primary key default gen_random_uuid(),
  kind text not null,
  dedupe_key text not null,
  title text not null,
  body text not null,
  created_at timestamptz not null default now(),
  unique(kind,dedupe_key)
);
create table if not exists public.moncy_admin_alert_delivery (
  event_id uuid not null references public.moncy_admin_alert_event(id) on delete cascade,
  device_id uuid not null references public.moncy_admin_alert_device(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending','processing','accepted','failed','skipped')),
  attempts integer not null default 0,
  queued_at timestamptz not null default now(),
  available_at timestamptz not null default now(),
  lease_until timestamptz,
  claim_id uuid,
  last_error text,
  finished_at timestamptz,
  primary key(event_id,device_id)
);
create index if not exists moncy_admin_alert_delivery_pending_idx on public.moncy_admin_alert_delivery(status,available_at);
create index if not exists moncy_admin_alert_event_created_idx on public.moncy_admin_alert_event(created_at desc);
create table if not exists public.moncy_admin_alert_session_watch (
  session_id uuid primary key,
  profile text not null,
  span_no integer not null default 1,
  base_seconds integer not null,
  active_seconds integer not null,
  last_active_at timestamptz not null,
  ended boolean not null default false
);

alter table public.moncy_admin_alert_config enable row level security;
alter table public.moncy_admin_alert_device enable row level security;
alter table public.moncy_admin_alert_route enable row level security;
alter table public.moncy_admin_alert_event enable row level security;
alter table public.moncy_admin_alert_delivery enable row level security;
alter table public.moncy_admin_alert_session_watch enable row level security;
revoke all on public.moncy_admin_alert_config, public.moncy_admin_alert_device, public.moncy_admin_alert_route,
  public.moncy_admin_alert_event, public.moncy_admin_alert_delivery, public.moncy_admin_alert_session_watch from public,anon,authenticated;
grant select,insert,update,delete on public.moncy_admin_alert_config,public.moncy_admin_alert_device,public.moncy_admin_alert_route,
  public.moncy_admin_alert_event,public.moncy_admin_alert_delivery,public.moncy_admin_alert_session_watch to service_role;

-- Only configured, enabled Admin devices receive events. A duplicate event is
-- never queued twice. The event payload is deliberately limited to short text.
create or replace function moncy_private.admin_alert_emit(
  p_kind text,p_key text,p_title text,p_body text,p_only uuid default null,p_except uuid default null
) returns uuid language plpgsql security definer set search_path to '' as $fn$
declare event_id uuid;
begin
  if not exists(select 1 from public.moncy_admin_alert_route r join public.moncy_admin_alert_device d on d.id=r.device_id
    where r.kind=p_kind and d.enabled and (p_only is null or d.id=p_only) and (p_except is null or d.id<>p_except)) then return null; end if;
  insert into public.moncy_admin_alert_event(kind,dedupe_key,title,body)
  values(p_kind,left(p_key,200),left(p_title,100),left(p_body,240))
  on conflict(kind,dedupe_key) do nothing returning id into event_id;
  if event_id is not null then
    insert into public.moncy_admin_alert_delivery(event_id,device_id)
    select event_id,d.id from public.moncy_admin_alert_route r join public.moncy_admin_alert_device d on d.id=r.device_id
    where r.kind=p_kind and d.enabled and (p_only is null or d.id=p_only) and (p_except is null or d.id<>p_except);
  end if;
  return event_id;
end $fn$;
revoke all on function moncy_private.admin_alert_emit(text,text,text,text,uuid,uuid) from public,anon,authenticated;

create or replace function moncy_private.admin_alert_journal(p_kind text,p_record jsonb,p_revision timestamptz)
returns void language plpgsql security definer set search_path to '' as $fn$
declare heading text;
begin
  if p_record is null or nullif(p_record->>'id','') is null then return; end if;
  heading:=case p_kind when 'journal_new' then 'New journal' when 'journal_edit' then 'Journal updated'
    when 'journal_burn' then 'Journal page burned' when 'journal_restore' then 'Journal restored' else 'Journal activity' end;
  perform moncy_private.admin_alert_emit(p_kind,(p_record->>'id')||':'||p_revision::text,heading,
    left(coalesce(nullif(p_record->>'title',''),'Untitled journal'),120));
end $fn$;
revoke all on function moncy_private.admin_alert_journal(text,jsonb,timestamptz) from public,anon,authenticated;

-- Commit-time data activity, with a short path for the verified single-record
-- journal RPC. All work is local SQL; no push request is made inside a save.
create or replace function moncy_private.admin_alert_capture_wellness()
returns trigger language plpgsql security definer set search_path to '' set work_mem to '16MB' as $fn$
declare wanted text[]; journal_action text; journal_index text; a jsonb; b jsonb; item jsonb; previous jsonb;
  path text; category text; kind text;
begin
  select coalesce(array_agg(distinct r.kind),'{}'::text[]) into wanted from public.moncy_admin_alert_route r
    join public.moncy_admin_alert_device d on d.id=r.device_id where d.enabled and r.kind=any(array['journal_new','journal_edit','journal_burn','journal_restore','mood','planner','goal']);
  if cardinality(wanted)=0 then return new; end if;

  journal_action:=current_setting('moncy.admin_journal_action',true);
  journal_index:=current_setting('moncy.admin_journal_index',true);
  if journal_action in ('create','edit','burn') and journal_index ~ '^[0-9]{1,9}$' then
    if journal_action='create' and 'journal_new'=any(wanted) then
      perform moncy_private.admin_alert_journal('journal_new',new.state#>array['journal',journal_index],new.updated_at);
    elsif journal_action='burn' and 'journal_burn'=any(wanted) then
      perform moncy_private.admin_alert_journal('journal_burn',old.state#>array['journal',journal_index],new.updated_at);
    elsif journal_action='edit' and 'journal_edit'=any(wanted) then
      a:=old.state#>array['journal',journal_index]; b:=new.state#>array['journal',journal_index];
      if (a-array['updatedAt','leafStyle']) is distinct from (b-array['updatedAt','leafStyle']) then
        perform moncy_private.admin_alert_journal('journal_edit',b,new.updated_at);
      end if;
    end if;
    return new;
  end if;

  if wanted && array['journal_new','journal_edit','journal_burn','journal_restore'] then
    a:=moncy_private.record_array(old.state->'journal'); b:=moncy_private.record_array(new.state->'journal');
    if a is distinct from b then
      for item,previous in
        select n.value,o.value from jsonb_array_elements(b) n left join jsonb_array_elements(a) o on o.value->>'id'=n.value->>'id'
        where nullif(n.value->>'id','') is not null and (n.value-array['updatedAt','leafStyle']) is distinct from (o.value-array['updatedAt','leafStyle'])
      loop
        if previous is null then
          kind:=case when exists(select 1 from public.moncy_wellness_trash t where t.record_path=array['journal'] and t.record_id=item->>'id' and t.payload=item)
            then 'journal_restore' else 'journal_new' end;
        else kind:='journal_edit'; end if;
        if kind=any(wanted) then perform moncy_private.admin_alert_journal(kind,item,new.updated_at); end if;
      end loop;
      if 'journal_burn'=any(wanted) then
        for item in select o.value from jsonb_array_elements(a) o where nullif(o.value->>'id','') is not null and not exists(
          select 1 from jsonb_array_elements(b) n where n.value->>'id'=o.value->>'id')
        loop perform moncy_private.admin_alert_journal('journal_burn',item,new.updated_at); end loop;
      end if;
    end if;
  end if;

  for path,category in select * from (values('mindEntries','mood'),('checkins','mood'),('planner','planner'),('goals','goal')) v(path,category)
  loop
    if not (category=any(wanted)) then continue; end if;
    a:=moncy_private.record_array(old.state->path); b:=moncy_private.record_array(new.state->path);
    if a=b then continue; end if;
    for item,previous in select n.value,o.value from jsonb_array_elements(b)n left join jsonb_array_elements(a)o on o.value->>'id'=n.value->>'id'
      where nullif(n.value->>'id','') is not null
    loop
      if category='goal' then
        if item->'done'='true'::jsonb and (previous is null or previous->'done' is distinct from 'true'::jsonb) then
          perform moncy_private.admin_alert_emit('goal',path||':'||(item->>'id')||':'||new.updated_at::text,'Goal completed','A wellness goal was completed.');
        end if;
      elsif previous is null then
        perform moncy_private.admin_alert_emit(category,path||':'||(item->>'id'),'Wellness activity',
          case when category='mood' then 'A state-of-mind entry was saved.' else 'A planner task was added.' end);
      end if;
    end loop;
  end loop;
  return new;
exception when others then
  raise warning 'Admin activity capture failed (%).',sqlstate;
  return new;
end $fn$;
revoke all on function moncy_private.admin_alert_capture_wellness() from public,anon,authenticated;
drop trigger if exists moncy_admin_alert_activity on public.wellness_state;
create trigger moncy_admin_alert_activity after update of state on public.wellness_state for each row execute function moncy_private.admin_alert_capture_wellness();

-- Session alerts use existing analytics records, not new tracking identifiers.
create or replace function moncy_private.admin_alert_capture_session()
returns trigger language plpgsql security definer set search_path to '' as $fn$
declare wanted text[]; w public.moncy_admin_alert_session_watch%rowtype; config public.moncy_admin_alert_config%rowtype;
  previous_active integer; span_active integer; session_profile text; base_key text; seen_before boolean; active_now boolean;
begin
  if tg_op='DELETE' then delete from public.moncy_admin_alert_session_watch where session_id=old.id; return old; end if;
  select coalesce(array_agg(distinct r.kind),'{}'::text[]) into wanted from public.moncy_admin_alert_route r
    join public.moncy_admin_alert_device d on d.id=r.device_id where d.enabled and r.kind=any(array['session_new','session_long','session_end','session_returning','session_new_profile','save_failure']);
  if cardinality(wanted)=0 then return new; end if;
  previous_active:=case when tg_op='INSERT' then 0 else coalesce(old.active_seconds,0) end;
  session_profile:=concat_ws(' · ',new.device,new.os,new.browser);
  if 'save_failure'=any(wanted) and coalesce(new.sync_failed,0)>(case when tg_op='INSERT' then 0 else coalesce(old.sync_failed,0) end) then
    perform moncy_private.admin_alert_emit('save_failure',new.id::text||':'||new.sync_failed,'Cloud save failed',session_profile);
  end if;
  if not (wanted && array['session_new','session_long','session_end','session_returning','session_new_profile']) then return new; end if;
  select * into config from public.moncy_admin_alert_config where id=1;
  select * into w from public.moncy_admin_alert_session_watch where session_id=new.id for update;
  active_now:=coalesce(new.visible,false) or coalesce(new.active_seconds,0)>previous_active;
  if not found then
    insert into public.moncy_admin_alert_session_watch(session_id,profile,base_seconds,active_seconds,last_active_at)
    values(new.id,session_profile,previous_active,coalesce(new.active_seconds,0),new.last_seen) returning * into w;
  elsif active_now then
    update public.moncy_admin_alert_session_watch set profile=session_profile,active_seconds=coalesce(new.active_seconds,0),last_active_at=new.last_seen,
      span_no=case when w.ended then w.span_no+1 else w.span_no end,
      base_seconds=case when w.ended then previous_active else w.base_seconds end,ended=false where session_id=new.id returning * into w;
  end if;
  if w.ended then return new; end if;
  span_active:=greatest(0,w.active_seconds-w.base_seconds);base_key:=new.id::text||':'||w.span_no;
  if span_active>=config.session_minutes*60 then
    perform moncy_private.admin_alert_emit('session_new',base_key,'New session · Active for '||floor(span_active/60.0)::integer||'m',w.profile);
    seen_before:=w.span_no>1 or exists(select 1 from public.moncy_analytics_sessions s where s.id<>new.id and s.started_at<new.started_at and s.device=new.device and s.os=new.os and s.browser=new.browser);
    if seen_before then perform moncy_private.admin_alert_emit('session_returning',base_key,'Returning session',w.profile);
    else perform moncy_private.admin_alert_emit('session_new_profile',base_key,'New browser/device profile',w.profile); end if;
  end if;
  if span_active>=config.long_minutes*60 then perform moncy_private.admin_alert_emit('session_long',base_key,'Session active for '||floor(span_active/60.0)::integer||'m',w.profile); end if;
  return new;
exception when others then
  raise warning 'Admin session capture failed (%).',sqlstate;
  if tg_op='DELETE' then return old; end if;
  return new;
end $fn$;
revoke all on function moncy_private.admin_alert_capture_session() from public,anon,authenticated;
drop trigger if exists moncy_admin_alert_session_activity on public.moncy_analytics_sessions;
create trigger moncy_admin_alert_session_activity after insert or update or delete on public.moncy_analytics_sessions for each row execute function moncy_private.admin_alert_capture_session();

-- Only the fixed connection-failure event may be reported by a visitor. Global
-- ten-minute deduplication prevents a broken client from flooding Admin alerts.
create or replace function public.moncy_admin_alert_report_connection() returns boolean
language plpgsql security definer set search_path to '' as $fn$
begin
  perform moncy_private.admin_alert_emit('connection_failure',floor(extract(epoch from now())/600)::text,'Connection problem','A wellness browser reported a connection failure.');
  return true;
end $fn$;
revoke all on function public.moncy_admin_alert_report_connection() from public;
grant execute on function public.moncy_admin_alert_report_connection() to anon,authenticated,service_role;

-- The Admin UI publishes a complete route matrix atomically.
create or replace function public.moncy_admin_alert_save_rules(p_expected bigint,p_routes jsonb,p_session integer,p_long integer,p_idle integer,p_summary time)
returns bigint language plpgsql security definer set search_path to '' as $fn$
declare changed bigint;
begin
  if jsonb_typeof(p_routes) is distinct from 'array' or jsonb_array_length(p_routes)>400 or p_session not between 1 and 120 or p_long not between p_session and 480 or p_idle not between 1 and 120 or p_summary is null then raise exception 'Invalid Admin alert settings'; end if;
  update public.moncy_admin_alert_config set revision=revision+1,session_minutes=p_session,long_minutes=p_long,idle_minutes=p_idle,summary_time=p_summary where id=1 and revision=p_expected returning revision into changed;
  if changed is null then raise exception 'Admin alert settings changed; reload and retry' using errcode='40001'; end if;
  delete from public.moncy_admin_alert_route where true;
  insert into public.moncy_admin_alert_route(kind,device_id,detailed)
  select r.kind,r.device_id,coalesce(r.detailed,true) from jsonb_to_recordset(p_routes) as r(kind text,device_id uuid,detailed boolean);
  return changed;
end $fn$;
revoke all on function public.moncy_admin_alert_save_rules(bigint,jsonb,integer,integer,integer,time) from public,anon,authenticated;
grant execute on function public.moncy_admin_alert_save_rules(bigint,jsonb,integer,integer,integer,time) to service_role;

-- Registering an Admin alert device can itself create a notification, routed
-- only to already-selected Admin devices. Existing wellness devices are separate.
create or replace function moncy_private.admin_alert_new_device() returns trigger language plpgsql security definer set search_path to '' as $fn$
begin perform moncy_private.admin_alert_emit('device_registered',new.id::text,'Admin alert device registered',new.name,null,new.id); return new; end $fn$;
revoke all on function moncy_private.admin_alert_new_device() from public,anon,authenticated;
drop trigger if exists moncy_admin_alert_device_added on public.moncy_admin_alert_device;
create trigger moncy_admin_alert_device_added after insert on public.moncy_admin_alert_device for each row execute function moncy_private.admin_alert_new_device();

-- Recurring work: close inactive spans and create one local-time daily summary
-- for each opted-in device. Retain only a month of Admin delivery history.
create or replace function public.moncy_admin_alert_prepare() returns void language plpgsql security definer set search_path to '' as $fn$
declare c public.moncy_admin_alert_config%rowtype; w public.moncy_admin_alert_session_watch%rowtype; d record; local_day date; local_clock time;
  sessions bigint; active_time bigint; journal_count bigint; summary_key text;
begin
  select * into c from public.moncy_admin_alert_config where id=1;
  for w in select * from public.moncy_admin_alert_session_watch where not ended and last_active_at<now()-make_interval(mins=>c.idle_minutes) for update skip locked
  loop
    update public.moncy_admin_alert_session_watch set ended=true where session_id=w.session_id;
    if w.active_seconds-w.base_seconds>=c.session_minutes*60 then
      perform moncy_private.admin_alert_emit('session_end',w.session_id::text||':'||w.span_no,'Session ended · Active '||floor((w.active_seconds-w.base_seconds)/60.0)::integer||'m',w.profile);
    end if;
  end loop;
  for d in select dv.id,dv.timezone from public.moncy_admin_alert_route r join public.moncy_admin_alert_device dv on dv.id=r.device_id where r.kind='daily_summary' and dv.enabled
  loop
    local_day:=(now() at time zone d.timezone)::date;local_clock:=(now() at time zone d.timezone)::time;
    summary_key:=local_day::text||':'||d.id;
    if local_clock>=c.summary_time and not exists(select 1 from public.moncy_admin_alert_event where kind='daily_summary' and dedupe_key=summary_key) then
      select count(*),coalesce(sum(active_seconds),0) into sessions,active_time from public.moncy_analytics_sessions where (started_at at time zone d.timezone)::date=local_day;
      select count(*) into journal_count from public.wellness_state s cross join lateral jsonb_array_elements(moncy_private.record_array(s.state->'journal')) j where s.id=1 and coalesce(j.value->>'date',left(j.value->>'createdAt',10))=local_day::text;
      perform moncy_private.admin_alert_emit('daily_summary',summary_key,'Daily Admin activity',sessions||' sessions · '||floor(active_time/60.0)::integer||' active min · '||journal_count||' journal pages dated today',d.id);
    end if;
  end loop;
  delete from public.moncy_admin_alert_event where created_at<now()-interval '30 days';
  delete from public.moncy_admin_alert_session_watch where last_active_at<now()-interval '7 days';
end $fn$;
revoke all on function public.moncy_admin_alert_prepare() from public,anon,authenticated;
grant execute on function public.moncy_admin_alert_prepare() to service_role;

-- Claim approved, due deliveries atomically. A worker crash permits a later
-- retry after the lease; disabled routes and devices are never delivered.
create or replace function public.moncy_admin_alert_claim(p_limit integer default 20) returns jsonb
language plpgsql security definer set search_path to '' as $fn$
declare jobs jsonb;
begin
  update public.moncy_admin_alert_delivery x set status='skipped',finished_at=now(),last_error='Route disabled or alert expired'
  where x.status in ('pending','processing') and (x.lease_until is null or x.lease_until<now()) and (not exists(
    select 1 from public.moncy_admin_alert_event e join public.moncy_admin_alert_route r on r.kind=e.kind and r.device_id=x.device_id join public.moncy_admin_alert_device d on d.id=x.device_id
    where e.id=x.event_id and d.enabled and e.created_at>=now()-interval '24 hours') or x.attempts>=3);
  with due as (
    select x.event_id,x.device_id from public.moncy_admin_alert_delivery x
    join public.moncy_admin_alert_event e on e.id=x.event_id join public.moncy_admin_alert_device d on d.id=x.device_id
    join public.moncy_admin_alert_route r on r.kind=e.kind and r.device_id=x.device_id
    where d.enabled and x.attempts<3 and x.available_at<=now() and (x.status='pending' or (x.status='processing' and x.lease_until<now()))
    and (d.quiet_start is null or d.quiet_end is null or d.quiet_start=d.quiet_end or
      not(case when d.quiet_start<d.quiet_end then (now() at time zone d.timezone)::time>=d.quiet_start and (now() at time zone d.timezone)::time<d.quiet_end
      else (now() at time zone d.timezone)::time>=d.quiet_start or (now() at time zone d.timezone)::time<d.quiet_end end))
    order by e.created_at limit greatest(1,least(coalesce(p_limit,20),50)) for update of x skip locked
  ), claimed as (
    update public.moncy_admin_alert_delivery x set status='processing',attempts=x.attempts+1,claim_id=gen_random_uuid(),lease_until=now()+interval '2 minutes'
      from due where x.event_id=due.event_id and x.device_id=due.device_id returning x.*
  ) select coalesce(jsonb_agg(jsonb_build_object('event_id',x.event_id,'device_id',x.device_id,'claim_id',x.claim_id,'subscription',d.subscription,
      'kind',e.kind,'title',case when r.detailed then e.title else 'Moncy Admin Alert' end,'body',case when r.detailed then e.body else 'An Admin activity alert is available.' end)), '[]'::jsonb)
      into jobs from claimed x join public.moncy_admin_alert_event e on e.id=x.event_id join public.moncy_admin_alert_device d on d.id=x.device_id join public.moncy_admin_alert_route r on r.kind=e.kind and r.device_id=x.device_id;
  return jobs;
end $fn$;
revoke all on function public.moncy_admin_alert_claim(integer) from public,anon,authenticated;
grant execute on function public.moncy_admin_alert_claim(integer) to service_role;

create or replace function public.moncy_admin_alert_finish(p_event uuid,p_device uuid,p_claim uuid,p_accepted boolean,p_expired boolean,p_error text)
returns boolean language plpgsql security definer set search_path to '' as $fn$
declare x public.moncy_admin_alert_delivery%rowtype; event_kind text; device_name text;
begin
  select * into x from public.moncy_admin_alert_delivery where event_id=p_event and device_id=p_device and claim_id=p_claim and status='processing' for update;
  if not found then return false; end if;
  if p_accepted then update public.moncy_admin_alert_delivery set status='accepted',finished_at=now(),last_error=null where event_id=p_event and device_id=p_device;
  elsif p_expired or x.attempts>=3 then
    update public.moncy_admin_alert_delivery set status='failed',finished_at=now(),last_error=left(coalesce(p_error,'Push failed'),160) where event_id=p_event and device_id=p_device;
    if p_expired then update public.moncy_admin_alert_device set enabled=false,updated_at=now() where id=p_device; end if;
    select kind into event_kind from public.moncy_admin_alert_event where id=p_event;
    select name into device_name from public.moncy_admin_alert_device where id=p_device;
    if event_kind<>'delivery_failure' then perform moncy_private.admin_alert_emit('delivery_failure',p_event::text||':'||p_device,'Admin alert delivery failed',device_name,null,p_device); end if;
  else update public.moncy_admin_alert_delivery set status='pending',available_at=now()+make_interval(mins=>x.attempts),lease_until=null,last_error=left(coalesce(p_error,'Push failed'),160) where event_id=p_event and device_id=p_device;
  end if;
  return true;
end $fn$;
revoke all on function public.moncy_admin_alert_finish(uuid,uuid,uuid,boolean,boolean,text) from public,anon,authenticated;
grant execute on function public.moncy_admin_alert_finish(uuid,uuid,uuid,boolean,boolean,text) to service_role;
