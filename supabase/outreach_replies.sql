-- Replies from creators we emailed, kept so the owner's Outreach page can show "Needs your reply" (owner only).
-- The outreach cron (app/api/cron/outreach) writes one row per human message a creator sends back (auto-replies are
-- skipped) and marks a row 'answered' when it finds a message from us to that creator in Sent Messages afterwards.
-- Run this once in the Supabase SQL editor. Nothing here is readable by creators or the public: RLS is on with no
-- policies, and the owner functions check creator_is_owner().

create table if not exists public.outreach_replies (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid not null references public.outreach_contacts (id) on delete cascade,
  message_id text not null unique,
  received_at timestamptz not null,
  subject text not null default '',
  excerpt text not null default '',
  kind text not null default 'other' check (kind in ('interested', 'pay', 'question', 'decline', 'other')),
  suggested text,
  state text not null default 'open' check (state in ('open', 'answered', 'handled', 'not_fit', 'closed')),
  answered_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.outreach_replies enable row level security;
create index if not exists outreach_replies_contact on public.outreach_replies (contact_id, received_at);
create index if not exists outreach_replies_state on public.outreach_replies (state, received_at desc);

create or replace function public.owner_outreach_replies()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not creator_is_owner() then raise exception 'not_owner'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', r.id, 'contactId', r.contact_id, 'firstName', c.first_name, 'fullName', c.full_name, 'email', c.email,
      'instagram', c.instagram, 'tiktok', c.tiktok, 'website', c.website,
      'receivedAt', r.received_at, 'subject', r.subject, 'excerpt', r.excerpt, 'kind', r.kind,
      'suggested', r.suggested, 'state', r.state, 'answeredAt', r.answered_at
    ) order by r.received_at desc)
    from outreach_replies r join outreach_contacts c on c.id = r.contact_id
  ), '[]'::jsonb);
end $$;

-- The owner can mark a reply handled (answered some other way), not a fit, or put it back to open.
create or replace function public.owner_outreach_reply_set(p_id uuid, p_state text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not creator_is_owner() then raise exception 'not_owner'; end if;
  if p_state not in ('open', 'handled', 'not_fit') then raise exception 'bad state'; end if;
  update outreach_replies set state = p_state, answered_at = case when p_state = 'open' then null else coalesce(answered_at, now()) end
  where id = p_id;
end $$;

revoke all on function public.owner_outreach_replies() from public, anon;
revoke all on function public.owner_outreach_reply_set(uuid, text) from public, anon;
grant execute on function public.owner_outreach_replies() to authenticated;
grant execute on function public.owner_outreach_reply_set(uuid, text) to authenticated;
