-- Multi-inbox creator outreach (see supabase/OUTREACH_MULTI_INBOX.md). Safe to run more than once.
-- Holds per-inbox failure counts, "disabled" flags and the trip-wire baseline. The cron works without it (it just cannot
-- remember failures between runs), so apply it before turning OUTREACH_INBOXES on.
alter table public.outreach_settings add column if not exists inbox_state jsonb not null default '{}'::jsonb;
