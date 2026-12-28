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
  perform set_config('moncy.admin_journal_action',case when removing then 'burn' when p_existing then 'edit' else 'create' end,true);
  perform set_config('moncy.admin_journal_index',case when p_existing then entry_index::text else (jsonb_array_length(journal)-1)::text end,true);
  saved_version := public.moncy_save_wellness(jsonb_set(current_state, '{journal}', journal, true), p_expected, needs_recovery);
  perform set_config('moncy.admin_journal_action','',true);
  perform set_config('moncy.admin_journal_index','',true);
  perform set_config('moncy.journal_burn_index','',true);
  return saved_version;
end
$function$;

revoke all on function public.moncy_save_journal(text,jsonb,boolean,timestamptz,boolean) from public;
grant execute on function public.moncy_save_journal(text,jsonb,boolean,timestamptz,boolean) to anon, authenticated;
notify pgrst, 'reload schema';
