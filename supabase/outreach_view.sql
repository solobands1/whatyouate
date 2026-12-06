-- Status snapshot for the owner's Outreach page: per-inbox sent today / today's limit, switched-off flags, and the reason
-- sending paused. Written by the outreach cron (no passwords in it). Safe to run more than once.
alter table public.outreach_settings add column if not exists inbox_view jsonb;

create or replace function public.owner_outreach_inboxes()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not creator_is_owner() then raise exception 'not_owner'; end if;
  return coalesce((select inbox_view from outreach_settings where id = 1), 'null'::jsonb);
end $$;
revoke all on function public.owner_outreach_inboxes() from public, anon;
grant execute on function public.owner_outreach_inboxes() to authenticated;
