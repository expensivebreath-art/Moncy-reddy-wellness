-- Extend the existing Admin-only routes without updating any journal, Trash,
-- device or previously selected alert. Empty keywords are disabled by default.
alter table public.moncy_admin_alert_config
  add column if not exists journal_keywords text[] not null default '{}';

alter table public.moncy_admin_alert_route drop constraint if exists moncy_admin_alert_route_kind_check;
alter table public.moncy_admin_alert_route add constraint moncy_admin_alert_route_kind_check
  check(kind in ('session_new','session_long','session_end','session_returning','session_new_profile',
    'journal_new','journal_edit','journal_burn','journal_restore','journal_keyword','mood','planner','goal',
    'save_failure','connection_failure','delivery_failure','device_registered','daily_summary'));

create or replace function moncy_private.admin_alert_normalize_keyword(p_text text)
returns text language sql immutable strict set search_path to '' as $fn$
  select btrim(regexp_replace(lower(p_text),'[^[:alnum:]]+',' ','g'));
$fn$;
revoke all on function moncy_private.admin_alert_normalize_keyword(text) from public,anon,authenticated;

-- The existing revision check still protects settings from concurrent edits.
-- An older Admin browser omitting keywords may save its other settings without
-- erasing a keyword list or routing configured by a newer browser.
create or replace function public.moncy_admin_alert_save_rules_with_keywords(
  p_expected bigint,p_routes jsonb,p_session integer,p_long integer,p_idle integer,p_summary time,p_keywords text[]
) returns bigint language plpgsql security definer set search_path to '' as $fn$
declare changed bigint;
begin
  if jsonb_typeof(p_routes) is distinct from 'array' or jsonb_array_length(p_routes)>400
    or p_session not between 1 and 120 or p_long not between p_session and 480
    or p_idle not between 1 and 120 or p_summary is null then
    raise exception 'Invalid Admin alert settings';
  end if;
  if p_keywords is not null then
    if cardinality(p_keywords)>50 or exists(select 1 from unnest(p_keywords) k
      where k is null or char_length(btrim(k)) not between 1 and 80
        or moncy_private.admin_alert_normalize_keyword(k)='')
      or (select count(distinct moncy_private.admin_alert_normalize_keyword(k)) from unnest(p_keywords) k)<>cardinality(p_keywords) then
      raise exception 'Enter up to 50 unique words or phrases, each 1–80 characters';
    end if;
    if cardinality(p_keywords)=0 and exists(select 1 from jsonb_array_elements(p_routes) r where r->>'kind'='journal_keyword') then
      raise exception 'Enter a keyword before enabling keyword alerts';
    end if;
  end if;
  update public.moncy_admin_alert_config set revision=revision+1,session_minutes=p_session,
    long_minutes=p_long,idle_minutes=p_idle,summary_time=p_summary,
    journal_keywords=coalesce(p_keywords,journal_keywords)
    where id=1 and revision=p_expected returning revision into changed;
  if changed is null then raise exception 'Admin alert settings changed; reload and retry' using errcode='40001'; end if;
  delete from public.moncy_admin_alert_route where p_keywords is not null or kind<>'journal_keyword';
  insert into public.moncy_admin_alert_route(kind,device_id,detailed)
    select r.kind,r.device_id,coalesce(r.detailed,true)
    from jsonb_to_recordset(p_routes) as r(kind text,device_id uuid,detailed boolean)
    where p_keywords is not null or r.kind<>'journal_keyword';
  return changed;
end $fn$;
revoke all on function public.moncy_admin_alert_save_rules_with_keywords(bigint,jsonb,integer,integer,integer,time,text[]) from public,anon,authenticated;
grant execute on function public.moncy_admin_alert_save_rules_with_keywords(bigint,jsonb,integer,integer,integer,time,text[]) to service_role;

create or replace function public.moncy_admin_alert_save_rules(p_expected bigint,p_routes jsonb,p_session integer,p_long integer,p_idle integer,p_summary time)
returns bigint language sql security definer set search_path to '' as $fn$
  select public.moncy_admin_alert_save_rules_with_keywords(p_expected,p_routes,p_session,p_long,p_idle,p_summary,null);
$fn$;
revoke all on function public.moncy_admin_alert_save_rules(bigint,jsonb,integer,integer,integer,time) from public,anon,authenticated;
grant execute on function public.moncy_admin_alert_save_rules(bigint,jsonb,integer,integer,integer,time) to service_role;

-- Compare only journal title and body. Punctuation separates words, matching
-- is case-insensitive, and a term that was already present does not alert again.
create or replace function moncy_private.admin_alert_check_keywords(
  p_terms text[],p_record jsonb,p_previous jsonb,p_revision timestamptz
) returns void language plpgsql security definer set search_path to '' as $fn$
declare new_title text; new_body text; old_title text; old_body text; matches text[];
begin
  if p_record is null or nullif(p_record->>'id','') is null then return; end if;
  if p_previous is not null and p_record->>'title' is not distinct from p_previous->>'title'
    and p_record->>'body' is not distinct from p_previous->>'body' then return; end if;
  new_title:=' '||moncy_private.admin_alert_normalize_keyword(coalesce(p_record->>'title',''))||' ';
  new_body:=' '||moncy_private.admin_alert_normalize_keyword(coalesce(p_record->>'body',''))||' ';
  old_title:=' '||moncy_private.admin_alert_normalize_keyword(coalesce(p_previous->>'title',''))||' ';
  old_body:=' '||moncy_private.admin_alert_normalize_keyword(coalesce(p_previous->>'body',''))||' ';
  select array_agg(k.term order by k.ordinal) into matches
    from unnest(p_terms) with ordinality k(term,ordinal)
    cross join lateral (select ' '||moncy_private.admin_alert_normalize_keyword(k.term)||' ' as needle) q
    where (strpos(new_title,q.needle)>0 or strpos(new_body,q.needle)>0)
      and strpos(old_title,q.needle)=0 and strpos(old_body,q.needle)=0;
  if cardinality(matches)>0 then
    perform moncy_private.admin_alert_emit('journal_keyword',(p_record->>'id')||':'||p_revision::text,
      'Journal keyword detected','Title: '||left(coalesce(nullif(p_record->>'title',''),'Untitled journal'),110)
      ||' · Matched: '||left(array_to_string(matches,', '),110));
  end if;
end $fn$;
revoke all on function moncy_private.admin_alert_check_keywords(text[],jsonb,jsonb,timestamptz) from public,anon,authenticated;

-- The journal save and recovery functions retain their current implementation.
-- This opt-in observer takes the existing journal RPC's verified index and
-- never scans attachments. A generic full-state save checks changed text only.
create or replace function moncy_private.admin_alert_capture_keywords()
returns trigger language plpgsql security definer set search_path to '' set work_mem to '16MB' as $fn$
declare terms text[]; journal_action text; journal_index text; a jsonb; b jsonb; item jsonb; previous jsonb;
begin
  journal_action:=current_setting('moncy.admin_journal_action',true);
  if journal_action='burn' then return new; end if;
  select c.journal_keywords into terms from public.moncy_admin_alert_config c where c.id=1
    and cardinality(c.journal_keywords)>0 and exists(select 1 from public.moncy_admin_alert_route r
      join public.moncy_admin_alert_device d on d.id=r.device_id where r.kind='journal_keyword' and d.enabled);
  if not found then return new; end if;

  journal_index:=current_setting('moncy.admin_journal_index',true);
  if journal_action in ('create','edit') and journal_index ~ '^[0-9]{1,9}$' then
    item:=new.state#>array['journal',journal_index];
    previous:=case when journal_action='edit' then old.state#>array['journal',journal_index] else null end;
    perform moncy_private.admin_alert_check_keywords(terms,item,previous,new.updated_at);
    return new;
  end if;

  a:=moncy_private.record_array(old.state->'journal');
  b:=moncy_private.record_array(new.state->'journal');
  if a=b then return new; end if;
  for item,previous in
    select n.value,o.value from jsonb_array_elements(b) n left join jsonb_array_elements(a) o on o.value->>'id'=n.value->>'id'
    where nullif(n.value->>'id','') is not null and (o.value is null
      or n.value->>'title' is distinct from o.value->>'title' or n.value->>'body' is distinct from o.value->>'body')
  loop
    if previous is null and exists(select 1 from public.moncy_wellness_trash t
      where t.record_path=array['journal'] and t.record_id=item->>'id' and t.payload=item) then continue; end if;
    perform moncy_private.admin_alert_check_keywords(terms,item,previous,new.updated_at);
  end loop;
  return new;
exception when others then
  raise warning 'Admin keyword alert capture failed (%).',sqlstate;
  return new;
end $fn$;
revoke all on function moncy_private.admin_alert_capture_keywords() from public,anon,authenticated;
drop trigger if exists moncy_admin_alert_keywords on public.wellness_state;
create trigger moncy_admin_alert_keywords after update of state on public.wellness_state
  for each row execute function moncy_private.admin_alert_capture_keywords();
