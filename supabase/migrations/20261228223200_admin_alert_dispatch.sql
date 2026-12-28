-- Independent background scheduler. Requests are queued with pg_net and are
-- transmitted after the database transaction commits.
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;

create or replace function moncy_private.admin_alert_wake() returns trigger
language plpgsql security definer set search_path to '' as $fn$
begin
  if current_setting('moncy.admin_alert_wake',true) is distinct from 'yes' then
    perform set_config('moncy.admin_alert_wake','yes',true);
    perform net.http_post(
      url:='https://vteokpkquyqldftepxqs.supabase.co/functions/v1/moncy-admin-alerts',
      headers:=jsonb_build_object('Content-Type','application/json','x-moncy-admin-cron',c.cron_secret),
      body:='{}'::jsonb,timeout_milliseconds:=30000
    ) from public.moncy_admin_alert_config c where c.id=1;
  end if;
  return new;
exception when others then
  raise warning 'Admin alert wake-up unavailable (%).',sqlstate;
  return new;
end $fn$;
revoke all on function moncy_private.admin_alert_wake() from public,anon,authenticated;
drop trigger if exists moncy_admin_alert_event_wake on public.moncy_admin_alert_event;
create trigger moncy_admin_alert_event_wake after insert on public.moncy_admin_alert_event for each row execute function moncy_private.admin_alert_wake();

select cron.schedule('moncy-admin-alert-dispatch','* * * * *',$schedule$
  select net.http_post(
    url:='https://vteokpkquyqldftepxqs.supabase.co/functions/v1/moncy-admin-alerts',
    headers:=jsonb_build_object('Content-Type','application/json','x-moncy-admin-cron',c.cron_secret),
    body:='{}'::jsonb,timeout_milliseconds:=30000
  ) from public.moncy_admin_alert_config c where c.id=1 and (
    exists(select 1 from public.moncy_admin_alert_route r join public.moncy_admin_alert_device d on d.id=r.device_id where d.enabled)
    or exists(select 1 from public.moncy_admin_alert_delivery where status in ('pending','processing'))
  );
$schedule$);
