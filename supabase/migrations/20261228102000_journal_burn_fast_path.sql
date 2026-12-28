create or replace function moncy_private.capture_removals()
returns trigger
language plpgsql
security definer
set search_path to ''
set work_mem to '16MB'
as $function$
declare
  old_state jsonb;
  new_state jsonb;
  p text[];
  o jsonb;
  n jsonb;
  rec jsonb;
  old_journal jsonb;
  new_journal jsonb;
  prev_j jsonb;
  next_j jsonb;
  old_media jsonb;
  new_media jsonb;
  m jsonb;
  skill jsonb;
  sid text;
  burn_index_setting text;
  burn_index integer;
  burned_entry jsonb;
begin
  if current_setting('moncy.recoverable',true) is distinct from 'yes' then
    return new;
  end if;

  -- Materialize the large TOASTed state once for each version.
  old_state := old.state || '{}'::jsonb;
  new_state := new.state || '{}'::jsonb;

  -- The journal RPC identifies a possible single-page burn. Verify the complete
  -- state change before taking the short recovery path; otherwise use the
  -- existing general-purpose recovery scan below.
  burn_index_setting := current_setting('moncy.journal_burn_index',true);
  if burn_index_setting ~ '^[0-9]{1,9}$' then
    burn_index := burn_index_setting::integer;
    old_journal := moncy_private.record_array(old_state->'journal');
    new_journal := moncy_private.record_array(new_state->'journal');
    burned_entry := old_journal->burn_index;
    if jsonb_typeof(burned_entry)='object'
      and nullif(burned_entry->>'id','') is not null
      and (old_state - 'journal') = (new_state - 'journal')
      and (old_journal - burn_index) = new_journal
      and not exists (
        select 1 from jsonb_array_elements_text(
          jsonb_path_query_array(new_journal,'strict $[*] ? (@.type() == "object" && exists(@.id)).id')
        ) j(record_id)
        where j.record_id=burned_entry->>'id'
      )
    then
      insert into public.moncy_wellness_trash(record_path,record_id,payload)
      values(array['journal'],burned_entry->>'id',burned_entry)
      on conflict(record_path,parent_id,record_id)
      do update set payload=excluded.payload,deleted_at=clock_timestamp();
      return new;
    end if;
  end if;

  for p in select string_to_array(x,'.') from unnest(array[
    'journal','mindEntries','water.logs','planner','goals','favourites','letters',
    'quickNotes','garden','comfortNotes','memories','periods','periodLogs',
    'medications','checkins','skills.custom','requests','sanctuary.reflections',
    'sanctuary.goodThings'
  ]) x loop
    o := moncy_private.record_array(old_state#>p);
    n := moncy_private.record_array(new_state#>p);
    if o = n then continue; end if;

    for rec in
      select old_item.value from jsonb_array_elements(o) old_item
      where jsonb_typeof(old_item.value)='object'
        and nullif(old_item.value->>'id','') is not null
        and not exists (
          select 1 from jsonb_array_elements(n) new_item
          where new_item.value->>'id'=old_item.value->>'id'
        )
    loop
      insert into public.moncy_wellness_trash(record_path,record_id,payload)
      values(p,rec->>'id',rec)
      on conflict(record_path,parent_id,record_id)
      do update set payload=excluded.payload,deleted_at=clock_timestamp();
    end loop;
  end loop;

  old_journal := moncy_private.record_array(old_state->'journal');
  new_journal := moncy_private.record_array(new_state->'journal');
  if old_journal is distinct from new_journal then
    -- Resolve new entries once, retaining the first match for legacy duplicate IDs.
    for prev_j,next_j in
      with next_entries as materialized (
        select distinct on (j.value->>'id') j.value->>'id' as id, j.value
        from jsonb_array_elements(new_journal) with ordinality j(value,ordinal)
        where nullif(j.value->>'id','') is not null
        order by j.value->>'id', j.ordinal
      )
      select j.value, next_entries.value
      from jsonb_array_elements(old_journal) j
      join next_entries on next_entries.id=j.value->>'id'
      where nullif(j.value->>'id','') is not null
    loop
      old_media := moncy_private.record_array(prev_j->'media');
      new_media := moncy_private.record_array(next_j->'media');
      if old_media = new_media then continue; end if;

      for m in
        select old_item.value from jsonb_array_elements(old_media) old_item
        where nullif(old_item.value->>'id','') is not null
          and not exists (
            select 1 from jsonb_array_elements(new_media) new_item
            where new_item.value->>'id'=old_item.value->>'id'
          )
      loop
        insert into public.moncy_wellness_trash(record_path,parent_id,record_id,payload)
        values(array['journal','media'],prev_j->>'id',m->>'id',m)
        on conflict(record_path,parent_id,record_id)
        do update set payload=excluded.payload,deleted_at=clock_timestamp();
      end loop;
    end loop;
  end if;

  if coalesce(old_state#>>'{profile,photo}','')<>''
    and coalesce(new_state#>>'{profile,photo}','')='' then
    insert into public.moncy_wellness_trash(record_path,record_id,payload)
    values(array['profile','photo'],'profile-photo',old_state#>'{profile,photo}')
    on conflict(record_path,parent_id,record_id)
    do update set payload=excluded.payload,deleted_at=clock_timestamp();
  end if;

  for skill in
    select value from jsonb_array_elements(moncy_private.record_array(new_state#>'{skills,removed}'))
    where not moncy_private.record_array(old_state#>'{skills,removed}') @> jsonb_build_array(value)
  loop
    sid := skill#>>'{}';
    if sid is not null then
      insert into public.moncy_wellness_trash(record_path,record_id,payload)
      values(array['skills','removed'],sid,skill)
      on conflict(record_path,parent_id,record_id)
      do update set deleted_at=clock_timestamp();
    end if;
  end loop;

  delete from public.moncy_wellness_trash t
  where t.record_path=array['skills','removed']
    and moncy_private.record_array(old_state#>'{skills,removed}') @> jsonb_build_array(t.payload)
    and not moncy_private.record_array(new_state#>'{skills,removed}') @> jsonb_build_array(t.payload);

  return new;
end
$function$;

-- Save one journal record using the existing atomic wellness save and recovery path.
-- The client must supply the last observed wellness revision.
create or replace function public.moncy_save_journal(
  p_entry_id text,
  p_entry jsonb,
  p_existing boolean,
  p_expected timestamptz,
  p_expected_recovery boolean default null
)
returns timestamptz
language plpgsql
security invoker
set search_path to ''
set statement_timeout to '20s'
set work_mem to '16MB'
as $function$
declare
  current_state jsonb;
  current_version timestamptz;
  journal jsonb;
  match_count bigint;
  entry_index integer;
  previous_entry jsonb;
  needs_recovery boolean := false;
  saved_version timestamptz;
  removing boolean := p_entry is null or jsonb_typeof(p_entry) = 'null';
begin
  if p_entry_id is null or p_entry_id = '' or p_existing is null then
    raise exception 'Invalid journal operation' using errcode = '22023';
  end if;
  if removing then
    if not p_existing or p_expected_recovery is null then
      raise exception 'Invalid journal removal' using errcode = '22023';
    end if;
  elsif jsonb_typeof(p_entry) is distinct from 'object' or p_entry->>'id' is distinct from p_entry_id then
    raise exception 'Journal record ID mismatch' using errcode = '22023';
  end if;

  select s.state, s.updated_at into current_state, current_version
  from public.wellness_state s where s.id = 1 for update;
  if not found or current_version is distinct from p_expected then
    raise exception 'Wellness data changed; refresh and retry.' using errcode = '40001';
  end if;
  if jsonb_typeof(current_state) is distinct from 'object' then
    raise exception 'Invalid wellness state' using errcode = '22023';
  end if;
  journal := coalesce(current_state->'journal', '[]'::jsonb);
  if jsonb_typeof(journal) is distinct from 'array' then
    raise exception 'Invalid journal collection' using errcode = '22023';
  end if;

  select count(*), (min(j.ordinal)-1)::integer into match_count, entry_index
  from jsonb_array_elements(journal) with ordinality j(value,ordinal)
  where j.value->>'id' = p_entry_id;
  if match_count <> (case when p_existing then 1 else 0 end) then
    raise exception 'Journal changed; refresh and retry.' using errcode = '40001';
  end if;

  if removing then
    if public.moncy_get_recovery_policy() is distinct from p_expected_recovery then
      raise exception 'Recovery preference changed; refresh and retry.' using errcode = '40001';
    end if;
    needs_recovery := true;
    journal := journal - entry_index;
  elsif p_existing then
    previous_entry := journal->entry_index;
    -- Only text, mood, bookmark and edit-time changes cannot remove recoverable data.
    needs_recovery := (previous_entry - array['title','body','mood','leafStyle','updatedAt'])
      is distinct from (p_entry - array['title','body','mood','leafStyle','updatedAt']);
    journal := jsonb_set(journal, array[entry_index::text], p_entry, false);
  else
    journal := journal || jsonb_build_array(p_entry);
  end if;

  -- Preserve the full recovery path for every deletion and attachment or other record change.
  -- An optional index lets the recovery trigger validate single-page removals.
  perform set_config('moncy.journal_burn_index',case when removing then entry_index::text else '' end,true);
  saved_version := public.moncy_save_wellness(jsonb_set(current_state, '{journal}', journal, true), p_expected, needs_recovery);
  perform set_config('moncy.journal_burn_index','',true);
  return saved_version;
end
$function$;

revoke all on function public.moncy_save_journal(text,jsonb,boolean,timestamptz,boolean) from public;
grant execute on function public.moncy_save_journal(text,jsonb,boolean,timestamptz,boolean) to anon, authenticated;
notify pgrst, 'reload schema';
