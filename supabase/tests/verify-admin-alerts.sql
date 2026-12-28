-- Run after the first two migrations, before the dispatch scheduler is enabled.
-- Synthetic records and route selections are rolled back before the migration commits.
create temporary table moncy_alert_probe_state(state jsonb,updated_at timestamptz) on commit drop;
create trigger moncy_alert_probe_state_capture after update of state on moncy_alert_probe_state for each row execute function moncy_private.admin_alert_capture_wellness();
create temporary table moncy_alert_probe_results(check_name text,passed boolean,elapsed_ms integer) on commit preserve rows;
do $verify$
declare
  original_state jsonb;
  original_version timestamptz;
  original_journal jsonb;
  current_state jsonb;
  current_version timestamptz;
  device_a uuid:=gen_random_uuid();
  device_b uuid:=gen_random_uuid();
  journal_id text:=gen_random_uuid()::text;
  probe_session uuid:=gen_random_uuid();
  entry jsonb;
  edited jsonb;
  archived uuid;
  job jsonb;
  jobs jsonb;
  started timestamptz;
  save_ms integer;
  burn_ms integer;
begin
  select state,updated_at into strict original_state,original_version from public.wellness_state where id=1 for update;
  original_journal:=original_state->'journal';
  if exists(select 1 from public.moncy_admin_alert_route) then raise exception 'Expected all Admin alerts disabled by default'; end if;
  begin
    insert into public.moncy_admin_alert_device(id,name,endpoint,subscription,timezone) values(device_a,'Synthetic Admin phone','https://example.invalid/a','{}','Asia/Kolkata');
    insert into public.moncy_admin_alert_route(kind,device_id) select kind,device_a from unnest(array['session_new','session_long','session_end','session_returning','session_new_profile','journal_new','journal_edit','journal_burn','journal_restore','mood','planner','goal','save_failure','connection_failure','device_registered','daily_summary']) kind;
    insert into public.moncy_admin_alert_device(id,name,endpoint,subscription,timezone) values(device_b,'Synthetic Admin laptop','https://example.invalid/b','{}','Asia/Kolkata');
    if not exists(select 1 from public.moncy_admin_alert_event e join public.moncy_admin_alert_delivery d on d.event_id=e.id where e.kind='device_registered' and d.device_id=device_a) then raise exception 'Device activity alert missing'; end if;
    insert into public.moncy_admin_alert_route(kind,device_id) values('delivery_failure',device_b);

    entry:=jsonb_build_object('id',journal_id,'title','Synthetic journal title','body','Synthetic private body','photos',jsonb_build_array('data:image/jpeg;base64,VEVTVA=='),'media',jsonb_build_array(jsonb_build_object('id',gen_random_uuid()::text)),'createdAt',clock_timestamp(),'date',current_date::text);
    edited:=entry||jsonb_build_object('title','Edited synthetic title','body','Edited private body');
    started:=clock_timestamp();
    current_version:=public.moncy_save_journal(journal_id,entry,false,original_version,null);
    save_ms:=round(extract(epoch from clock_timestamp()-started)*1000);
    if not exists(select 1 from public.moncy_admin_alert_event e join public.moncy_admin_alert_delivery d on e.id=d.event_id where e.kind='journal_new' and e.body='Synthetic journal title' and d.device_id=device_a) then raise exception 'New journal title alert missing'; end if;
    current_version:=public.moncy_save_journal(journal_id,edited,true,current_version,null);
    if not exists(select 1 from public.moncy_admin_alert_event where kind='journal_edit' and body='Edited synthetic title') then raise exception 'Journal edit alert missing'; end if;
    started:=clock_timestamp();
    current_version:=public.moncy_save_journal(journal_id,null,true,current_version,true);
    burn_ms:=round(extract(epoch from clock_timestamp()-started)*1000);
    select trash_id into strict archived from public.moncy_wellness_trash where record_path=array['journal'] and record_id=journal_id and payload=edited;
    if not exists(select 1 from public.moncy_admin_alert_event where kind='journal_burn' and body='Edited synthetic title') then raise exception 'Burn alert missing'; end if;
    if not exists(select 1 from public.wellness_state where id=1 and state=original_state) then raise exception 'Burn changed existing data'; end if;
    perform set_config('moncy.recoverable','no',true);
    if not public.moncy_audited_trash_action(archived,'restore') then raise exception 'Page restoration failed'; end if;
    select state into current_state from public.wellness_state where id=1;
    if current_state is distinct from jsonb_set(original_state,'{journal}',original_journal||jsonb_build_array(edited)) then raise exception 'Restored page or attachments changed'; end if;
    if not exists(select 1 from public.moncy_admin_alert_event where kind='journal_restore' and body='Edited synthetic title') then raise exception 'Restore alert missing'; end if;
    if exists(select 1 from public.moncy_admin_alert_event where body like '%private body%') then raise exception 'Private journal body leaked into an alert'; end if;

    insert into pg_temp.moncy_alert_probe_state values('{"mindEntries":[],"planner":[],"goals":[{"id":"test-goal","done":false}]}',now());
    update pg_temp.moncy_alert_probe_state set updated_at=clock_timestamp(),state='{"mindEntries":[{"id":"test-mood","mood":"Calm"}],"planner":[{"id":"test-task","text":"Synthetic"}],"goals":[{"id":"test-goal","done":true}]}';
    if (select count(distinct kind) from public.moncy_admin_alert_event where kind in ('mood','planner','goal'))<>3 then raise exception 'Wellness activity alerts missing'; end if;

    insert into public.moncy_analytics_sessions(id,device,os,browser,active_seconds,sync_ok,sync_failed,sync_ms,visible,last_seen)
      values(probe_session,'Mobile','Android','Chrome',0,0,0,0,true,now());
    update public.moncy_analytics_sessions set active_seconds=119,last_seen=clock_timestamp() where id=probe_session;
    if exists(select 1 from public.moncy_admin_alert_event where kind='session_new' and dedupe_key like probe_session::text||':%') then raise exception 'Session alert sent before threshold'; end if;
    update public.moncy_analytics_sessions set active_seconds=120,last_seen=clock_timestamp(),sync_failed=1 where id=probe_session;
    if not exists(select 1 from public.moncy_admin_alert_event where kind='session_new' and dedupe_key like probe_session::text||':%') then raise exception 'Two-minute session alert missing'; end if;
    if not exists(select 1 from public.moncy_admin_alert_event where kind='save_failure' and dedupe_key like probe_session::text||':%') then raise exception 'Cloud save failure alert missing'; end if;
    update public.moncy_analytics_sessions set active_seconds=900,last_seen=clock_timestamp() where id=probe_session;
    if not exists(select 1 from public.moncy_admin_alert_event where kind='session_long' and dedupe_key like probe_session::text||':%') then raise exception 'Long session alert missing'; end if;
    update public.moncy_admin_alert_session_watch set last_active_at=now()-interval '3 minutes' where session_id=probe_session;
    update public.moncy_admin_alert_config set summary_time='00:00' where id=1;
    perform public.moncy_admin_alert_prepare();
    if not exists(select 1 from public.moncy_admin_alert_event where kind='session_end' and dedupe_key like probe_session::text||':%') then raise exception 'Session ended alert missing'; end if;
    if not exists(select 1 from public.moncy_admin_alert_event where kind='daily_summary') then raise exception 'Daily summary alert missing'; end if;
    perform public.moncy_admin_alert_report_connection(); perform public.moncy_admin_alert_report_connection();
    if (select count(*) from public.moncy_admin_alert_event where kind='connection_failure')<>1 then raise exception 'Connection alert deduplication failed'; end if;
    if exists(select 1 from public.moncy_admin_alert_delivery d join public.moncy_admin_alert_event e on e.id=d.event_id where d.device_id=device_b and e.kind<>'delivery_failure') then raise exception 'Unselected device received an alert'; end if;
    jobs:=public.moncy_admin_alert_claim(20);
    if jsonb_array_length(jobs)<1 then raise exception 'No Admin deliveries claimed'; end if;
    job:=jobs->0;
    if not public.moncy_admin_alert_finish((job->>'event_id')::uuid,(job->>'device_id')::uuid,(job->>'claim_id')::uuid,true,false,'') then raise exception 'Delivery recording failed'; end if;
    job:=jobs->1;
    if job is not null then
      if not public.moncy_admin_alert_finish((job->>'event_id')::uuid,(job->>'device_id')::uuid,(job->>'claim_id')::uuid,false,true,'Synthetic expiry') then raise exception 'Delivery failure handling failed'; end if;
      if not exists(select 1 from public.moncy_admin_alert_event e join public.moncy_admin_alert_delivery d on d.event_id=e.id where e.kind='delivery_failure' and d.device_id=device_b) then raise exception 'Admin delivery failure alert missing'; end if;
    end if;
    raise sqlstate 'M0010' using message='Roll back Admin alert verification data';
  exception when sqlstate 'M0010' then null;
  end;
  if not exists(select 1 from public.wellness_state where id=1 and updated_at=original_version and state=original_state) then raise exception 'Original wellness data not preserved'; end if;
  if exists(select 1 from public.moncy_wellness_trash where record_id=journal_id) or exists(select 1 from public.moncy_admin_alert_device where id in (device_a,device_b)) or exists(select 1 from public.moncy_admin_alert_event) or exists(select 1 from public.moncy_admin_alert_route) then raise exception 'Synthetic data or routes were not rolled back'; end if;
  insert into pg_temp.moncy_alert_probe_results values('Journal create with alert',true,save_ms),('Burn and Trash recovery with alert',true,burn_ms),('Journal titles and activity categories',true,0),('Two-minute sessions and inactivity',true,0),('Per-device routes, delivery history and rollback',true,0);
end $verify$;
