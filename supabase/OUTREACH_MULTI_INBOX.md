# Sending creator outreach from several inboxes

Nothing in this guide is switched on until you add the `OUTREACH_INBOXES` setting in Vercel. With that setting missing
or empty, the sender works exactly as it does today: one iCloud mailbox, 12 new and 35 total a day, Monday to Friday,
9:30 to 3:30 in each creator's time zone, one send per 5-minute run.

## What changes when it is on

- Outreach goes out from your lookalike-domain inboxes (the "Lean" plan is 3 Google inboxes, one per domain) instead of iCloud.
- Each inbox starts at 3 emails a day and goes up by 1 each day until it reaches 35 (about 5 weeks). Mail providers see a slow, normal pattern.
- Up to 2 emails can go out in one 5-minute run, always from different inboxes. The same inbox waits 10 to 25 minutes between sends.
- Mon to Fri, 9:30 to 3:30 in the creator's time zone, and no sends on the holiday list.
- A follow-up always comes from the inbox that sent email 1, in the same thread. If that inbox is at its limit, resting or switched off, the follow-up waits. It never changes inbox.
- New first emails are held back when the follow-ups already owed would not fit into the next 10 days of sending room.
- Threads that were started from the iCloud mailbox before you switched on finish from the iCloud mailbox (follow-ups only). New first emails never go from iCloud in this mode.
- Replies, bounces and spam complaints are read in every inbox (inbox and spam folder). If one inbox cannot be read, the others still sync.
- Copy rules are unchanged: sender name "WhatYouAte", signed "Dillon", plain wording, no em dashes. Each email has a List-Unsubscribe header pointing at the inbox it came from.

## Before you switch it on

1. Apply `supabase/outreach_inboxes.sql` once in the Supabase SQL editor. It adds one column, `inbox_state`, where the sender
   remembers failures and switched-off inboxes. It is safe to run twice. The sender still works without it, but it cannot
   remember failures between runs, so apply it first.
2. For each inbox, make a Google app password (Google account, Security, 2-Step Verification, App passwords). Gmail needs
   IMAP turned on (Gmail settings, Forwarding and POP/IMAP).
3. Set up SPF, DKIM and DMARC on each domain, and warm the inboxes up for a few weeks. Set `send_start` to the first day
   real sending is allowed. Nothing sends from an inbox before its `send_start` date.

## Adding the settings in Vercel

Vercel, the project, Settings, Environment Variables. Add `OUTREACH_INBOXES` for Production. The value is one line of JSON.
Mark it Sensitive because it contains the app passwords. Then redeploy (an env change only applies to new deployments).
Because it is JSON, avoid line breaks or paste it as a single line.

```
[
  {"name": "a1", "address": "dillon@YOUR-DOMAIN-ONE.com", "domain": "YOUR-DOMAIN-ONE.com", "display_name": "WhatYouAte",
   "smtp_host": "smtp.gmail.com", "smtp_port": 587, "imap_host": "imap.gmail.com", "imap_port": 993,
   "user": "dillon@YOUR-DOMAIN-ONE.com", "pass": "GOOGLE-APP-PASSWORD-1", "send_start": "2027-01-18"},
  {"name": "b1", "address": "dillon@YOUR-DOMAIN-TWO.com", "domain": "YOUR-DOMAIN-TWO.com", "display_name": "WhatYouAte",
   "smtp_host": "smtp.gmail.com", "smtp_port": 587, "imap_host": "imap.gmail.com", "imap_port": 993,
   "user": "dillon@YOUR-DOMAIN-TWO.com", "pass": "GOOGLE-APP-PASSWORD-2", "send_start": "2027-01-18"},
  {"name": "c1", "address": "dillon@YOUR-DOMAIN-THREE.com", "domain": "YOUR-DOMAIN-THREE.com", "display_name": "WhatYouAte",
   "smtp_host": "smtp.gmail.com", "smtp_port": 587, "imap_host": "imap.gmail.com", "imap_port": 993,
   "user": "dillon@YOUR-DOMAIN-THREE.com", "pass": "GOOGLE-APP-PASSWORD-3", "send_start": "2027-01-18"}
]
```

Optional per inbox: `daily_cap` (default 35, highest allowed 50), `ramp_start` (default 3), `ramp_step` (default 1 more per day),
`enabled` (true or false). Names may use letters, numbers, dash and underscore. "icloud" is reserved.

Optional second setting, `OUTREACH_SETTINGS` (all fields optional):

```
{"new_per_day": 10, "max_per_tick": 2, "domain_cap": 60, "inbox_gap_min": [10, 25], "holidays": ["2026-12-24", "2026-12-25"]}
```

`new_per_day` is the most new creators emailed in one day (default 10). Follow-ups are sent on top of it.

If you set `holidays`, it replaces the built-in list (Dec 24, 25, 28, 31, Jan 1, then the 2027 holidays), so list them all.

The settings are checked strictly. A typo, a missing field, an unknown field or a bad date means the sender refuses to send,
logs the problem (never the passwords), and returns an error from `/api/cron/outreach`. It does not fall back to iCloud.
Fix the value and redeploy.

## How the ramp works

An inbox's limit for a day is the smaller of `daily_cap` and `ramp_start + ramp_step x days since send_start`. With the
defaults that is 3, 4, 5 and so on up to 35. Days count on the calendar, including weekends and holidays, so the limit
keeps rising even on days nothing sends. Unused room does not carry over. Three inboxes on day one send at most 9 in total.

## Switching one inbox off

- In Vercel, set `"enabled": false` on that inbox in `OUTREACH_INBOXES` and redeploy. It keeps being read for replies but sends nothing.
- Or in the Supabase SQL editor, without a redeploy:
  `update outreach_settings set inbox_state = jsonb_set(inbox_state, '{inboxes}', coalesce(inbox_state->'inboxes', '{}'::jsonb) || '{"a1":{"fails":0,"disabled":true}}'::jsonb) where id = 1;`
  To switch it back on, run the same with `"disabled":false`.
- Follow-ups for threads that started on a switched-off inbox wait for it to come back.

## The trip-wire (automatic pause)

Sending pauses itself, and writes an `ALERT: outreach paused` line to the Vercel log and the Discord Outreach card, when any of these happens:

- More than 4 percent of the last 60 sends bounced (only judged once there are at least 25 sends).
- 2 or more spam complaints within the last 60 sends. The person is also marked as opted out and added to the do-not-contact list.
- One inbox fails to send 3 times in a row. That inbox is also switched off, and the others stay on.

It sets "paused" (the same switch as the pause control on whatyouate.app/creators/owner/outreach). It never resumes by itself.
To resume, fix the cause, switch a disabled inbox back on if needed, then turn pause off on the owner page (or run
`update outreach_settings set paused = false where id = 1;`). The next run starts the 60-send
count fresh from that moment, so the old bounces do not pause it again.

Bounces are found from mailer-daemon or postmaster mail, delivery-status reports, and subjects like blocked, rejected, policy or
undeliverable. Delay notices ("still trying") are not counted as bounces.

## Rolling back

Delete the `OUTREACH_INBOXES` variable (and `OUTREACH_SETTINGS` if you added it) in Vercel and redeploy. The sender goes back
to the single iCloud mailbox with the old limits, immediately. Contacts keep their history. The `inbox_state` column can stay.
Threads started from the lookalike inboxes will then get their follow-ups from iCloud instead.

## Testing without sending

From the project folder: `npm run test:outreach` runs the checks (no network, no database). `npm run sim:outreach` prints the
21-day pretend run, inbox by inbox, with fake mail and no real inboxes.
