-- Execute inside the migration transaction. Only synthetic activity is written
-- in the subtransaction, and all of it (including queued HTTP work) is rolled back.
create temporary table moncy_keyword_probe_state(state jsonb,updated_at timestamptz) on commit drop;
create trigger moncy_keyword_probe_capture after update of state on moncy_keyword_probe_state
  for each row execute function moncy_private.admin_alert_capture_keywords();
create temporary table moncy_keyword_probe_results(check_name text,passed boolean,elapsed_ms integer) on commit preserve rows;

do $verify$
declare
  original_state jsonb;
  original_version timestamptz;
  original_config public.moncy_admin_alert_config%rowtype;
  original_routes jsonb;
  current_routes jsonb;
  test_routes jsonb;
  legacy_routes jsonb;
  current_version timestamptz;
  current_revision bigint;
  device_a uuid:=gen_random_uuid();
  device_b uuid:=gen_random_uuid();
  journal_id text:=gen_random_uuid()::text;
  second_id text:=gen_random_uuid()::text;
  fallback_id text:=gen_random_uuid()::text;
  entry jsonb;
  edited jsonb;
  fallback_entry jsonb;
  archived uuid;
  started timestamptz;
  save_ms integer;
  burn_ms integer;
  recovery_enabled boolean;
begin
  select state,updated_at into strict original_state,original_version from public.wellness_state where id=1 for update;
  select * into strict original_config from public.moncy_admin_alert_config where id=1 for update;
  select coalesce(jsonb_agg(to_jsonb(r) order by r.kind,r.device_id),'[]'::jsonb) into original_routes from public.moncy_admin_alert_route r;
  recovery_enabled:=public.moncy_get_recovery_policy();

  begin
    insert into public.moncy_admin_alert_device(id,name,endpoint,subscription,timezone)
      values(device_a,'Synthetic keyword Admin','https://example.invalid/keyword-a','{}','Asia/Kolkata'),
        (device_b,'Synthetic other Admin','https://example.invalid/keyword-b','{}','Asia/Kolkata');
    legacy_routes:=original_routes||jsonb_build_array(jsonb_build_object('kind','journal_new','device_id',device_b,'detailed',true));
    test_routes:=legacy_routes||jsonb_build_array(jsonb_build_object('kind','journal_keyword','device_id',device_a,'detailed',true));
    current_revision:=public.moncy_admin_alert_save_rules_with_keywords(original_config.revision,test_routes,
      original_config.session_minutes,original_config.long_minutes,original_config.idle_minutes,original_config.summary_time,
      array['Stress','feeling anxious','headache']);
    current_revision:=public.moncy_admin_alert_save_rules(current_revision,legacy_routes,
      original_config.session_minutes,original_config.long_minutes,original_config.idle_minutes,original_config.summary_time);
    if not exists(select 1 from public.moncy_admin_alert_config where id=1 and journal_keywords=array['Stress','feeling anxious','headache'])
      or not exists(select 1 from public.moncy_admin_alert_route where kind='journal_keyword' and device_id=device_a) then
      raise exception 'Old Admin browser removed keyword settings';
    end if;

    entry:=jsonb_build_object('id',journal_id,'title','Synthetic keyword page','body','distress and stressed',
      'photos',jsonb_build_array('data:image/jpeg;base64,VEVTVA=='),'media',jsonb_build_array(jsonb_build_object('id',gen_random_uuid()::text)),
      'createdAt',clock_timestamp(),'date',current_date::text);
    current_version:=public.moncy_save_journal(journal_id,entry,false,original_version,null);
    if exists(select 1 from public.moncy_admin_alert_event where kind='journal_keyword' and dedupe_key like journal_id||':%') then
      raise exception 'Partial word incorrectly matched';
    end if;
    edited:=entry||jsonb_build_object('body','STRESS! I am feeling ANXIOUS. Synthetic private journal sentence.');
    started:=clock_timestamp();
    current_version:=public.moncy_save_journal(journal_id,edited,true,current_version,null);
    save_ms:=round(extract(epoch from clock_timestamp()-started)*1000);
    if not exists(select 1 from public.moncy_admin_alert_event e join public.moncy_admin_alert_delivery d on e.id=d.event_id
      where e.kind='journal_keyword' and e.dedupe_key like journal_id||':%' and e.body='Title: Synthetic keyword page · Matched: Stress, feeling anxious' and d.device_id=device_a) then
      raise exception 'Edited keyword did not deliver title and matched words to selected device';
    end if;
    if exists(select 1 from public.moncy_admin_alert_event e join public.moncy_admin_alert_delivery d on e.id=d.event_id
      where e.kind='journal_keyword' and e.dedupe_key like journal_id||':%' and d.device_id=device_b) then raise exception 'Unselected destination received alert'; end if;
    if exists(select 1 from public.moncy_admin_alert_event where kind='journal_keyword' and dedupe_key like journal_id||':%' and body like '%private journal sentence%') then raise exception 'Journal body leaked into alert'; end if;
    edited:=edited||jsonb_build_object('body',(edited->>'body')||' An unrelated edit.');
    current_version:=public.moncy_save_journal(journal_id,edited,true,current_version,null);
    if (select count(*) from public.moncy_admin_alert_event where kind='journal_keyword' and dedupe_key like journal_id||':%')<>1 then raise exception 'Existing match generated a duplicate'; end if;
    edited:=edited||jsonb_build_object('body',(edited->>'body')||' A headache.');
    current_version:=public.moncy_save_journal(journal_id,edited,true,current_version,null);
    if not exists(select 1 from public.moncy_admin_alert_event where kind='journal_keyword' and dedupe_key like journal_id||':%' and body='Title: Synthetic keyword page · Matched: headache') then raise exception 'Newly introduced word missing'; end if;

    started:=clock_timestamp();
    current_version:=public.moncy_save_journal(journal_id,null,true,current_version,recovery_enabled);
    burn_ms:=round(extract(epoch from clock_timestamp()-started)*1000);
    if not exists(select 1 from public.wellness_state where id=1 and state=original_state) then raise exception 'Burn changed prior wellness records'; end if;
    if recovery_enabled then
      select trash_id into strict archived from public.moncy_wellness_trash where record_path=array['journal'] and record_id=journal_id and payload=edited;
      perform set_config('moncy.recoverable','no',true);
      if not public.moncy_audited_trash_action(archived,'restore') then raise exception 'Complete page restoration failed'; end if;
      if not exists(select 1 from public.wellness_state where id=1 and state=jsonb_set(original_state,'{journal}',(original_state->'journal')||jsonb_build_array(edited))) then raise exception 'Restored page or attachments changed'; end if;
      select updated_at into current_version from public.wellness_state where id=1;
    end if;
    if (select count(*) from public.moncy_admin_alert_event where kind='journal_keyword' and dedupe_key like journal_id||':%')<>2 then raise exception 'Burn or restore generated a keyword alert'; end if;

    entry:=jsonb_build_object('id',second_id,'title','STRESS: a new synthetic page','body','Unrelated synthetic text','createdAt',clock_timestamp());
    current_version:=public.moncy_save_journal(second_id,entry,false,current_version,null);
    if not exists(select 1 from public.moncy_admin_alert_event where kind='journal_keyword' and dedupe_key like second_id||':%' and body='Title: STRESS: a new synthetic page · Matched: Stress') then raise exception 'New entry did not match in title'; end if;

    fallback_entry:=jsonb_build_object('id',fallback_id,'title','Synthetic generic-save page','body','FEELING, ANXIOUS.');
    insert into pg_temp.moncy_keyword_probe_state values(jsonb_build_object('journal','[]'::jsonb),now());
    update pg_temp.moncy_keyword_probe_state set state=jsonb_build_object('journal',jsonb_build_array(fallback_entry)),updated_at=clock_timestamp();
    if not exists(select 1 from public.moncy_admin_alert_event where kind='journal_keyword' and dedupe_key like fallback_id||':%') then raise exception 'Generic journal save keyword detection missing'; end if;

    raise sqlstate 'M0010' using message='Roll back all synthetic keyword verification data';
  exception when sqlstate 'M0010' then null;
  end;

  select coalesce(jsonb_agg(to_jsonb(r) order by r.kind,r.device_id),'[]'::jsonb) into current_routes from public.moncy_admin_alert_route r;
  if not exists(select 1 from public.wellness_state where id=1 and state=original_state and updated_at=original_version)
    or not exists(select 1 from public.moncy_admin_alert_config c where id=1 and to_jsonb(c)=to_jsonb(original_config))
    or current_routes is distinct from original_routes
    or exists(select 1 from public.moncy_admin_alert_device where id in (device_a,device_b))
    or exists(select 1 from public.moncy_wellness_trash where record_id in (journal_id,second_id,fallback_id))
    or exists(select 1 from public.moncy_admin_alert_event where dedupe_key like journal_id||':%' or dedupe_key like second_id||':%' or dedupe_key like fallback_id||':%') then
    raise exception 'Existing records, routes or keyword settings were not preserved';
  end if;
  insert into pg_temp.moncy_keyword_probe_results values
    ('New journal and edited word/phrase matching',true,save_ms),
    ('Whole words, dedicated device routing, no duplicate or journal body',true,0),
    ('Existing Admin routes and backward-compatible settings',true,0),
    ('Burn and existing Trash recovery',true,burn_ms),
    ('Generic save and complete rollback',true,0);
end $verify$;
