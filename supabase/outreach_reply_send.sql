-- Approve-and-send for creator replies (owner only). The owner's Outreach page writes a draft answer for each reply; "Approve And Send"
-- puts the row in state 'sending' with the approved text, and the outreach cron (every 5 minutes) sends it from the inbox that emailed
-- the creator, in the same thread, then marks it 'answered' (or 'send_failed' with the reason). Safe to run more than once.
alter table public.outreach_replies add column if not exists approved_text text;
alter table public.outreach_replies add column if not exists approved_at timestamptz;
alter table public.outreach_replies add column if not exists sent_at timestamptz;
alter table public.outreach_replies add column if not exists send_error text;

alter table public.outreach_replies drop constraint if exists outreach_replies_state_check;
alter table public.outreach_replies add constraint outreach_replies_state_check
  check (state in ('open', 'sending', 'answered', 'handled', 'not_fit', 'closed', 'send_failed'));

create or replace function public.owner_outreach_replies()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not creator_is_owner() then raise exception 'not_owner'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', r.id, 'contactId', r.contact_id, 'firstName', c.first_name, 'fullName', c.full_name, 'email', c.email,
      'instagram', c.instagram, 'tiktok', c.tiktok, 'website', c.website,
      'receivedAt', r.received_at, 'subject', r.subject, 'excerpt', r.excerpt, 'kind', r.kind,
      'suggested', r.suggested, 'state', r.state, 'answeredAt', r.answered_at,
      'approvedAt', r.approved_at, 'sendError', case when r.send_error = 'sending' then null else r.send_error end
    ) order by r.received_at desc)
    from outreach_replies r join outreach_contacts c on c.id = r.contact_id
  ), '[]'::jsonb);
end $$;

-- Save a written draft so it is not regenerated on every page load.
create or replace function public.owner_outreach_reply_draft(p_id uuid, p_text text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not creator_is_owner() then raise exception 'not_owner'; end if;
  update outreach_replies set suggested = left(p_text, 4000) where id = p_id and state = 'open';
end $$;

-- Approve the text and queue it to send. Only an open (or failed) reply can be approved.
create or replace function public.owner_outreach_reply_approve(p_id uuid, p_text text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not creator_is_owner() then raise exception 'not_owner'; end if;
  if p_text is null or length(btrim(p_text)) < 5 or length(p_text) > 4000 then raise exception 'bad text'; end if;
  update outreach_replies
     set state = 'sending', approved_text = btrim(p_text), approved_at = now(), send_error = null, sent_at = null
   where id = p_id and state in ('open', 'send_failed');
  if not found then raise exception 'not approvable'; end if;
end $$;

-- Putting a reply back to open also clears a stuck or failed send.
create or replace function public.owner_outreach_reply_set(p_id uuid, p_state text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not creator_is_owner() then raise exception 'not_owner'; end if;
  if p_state not in ('open', 'handled', 'not_fit') then raise exception 'bad state'; end if;
  update outreach_replies
     set state = p_state,
         answered_at = case when p_state = 'open' then null else coalesce(answered_at, now()) end,
         send_error = case when p_state = 'open' then null else send_error end,
         approved_text = case when p_state = 'open' then null else approved_text end
   where id = p_id and state <> 'answered';
end $$;

revoke all on function public.owner_outreach_reply_draft(uuid, text) from public, anon;
revoke all on function public.owner_outreach_reply_approve(uuid, text) from public, anon;
grant execute on function public.owner_outreach_reply_draft(uuid, text) to authenticated;
grant execute on function public.owner_outreach_reply_approve(uuid, text) to authenticated;
