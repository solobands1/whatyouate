import { NextResponse } from "next/server";
import { creatorsAdmin, postCards } from "../../../../lib/server/creators";
import { COLORS } from "../../../../lib/server/discord";
import { sendStep, sendOwner, syncReplies, syncJoins, sendApprovedReplies, FROM_ADDR, type Contact, type Mailbox } from "../../../../lib/server/outreach";
import {
  SEND_DAYS, FIRST_PER_DAY, SENDER_TZ, localParts, warmFirst, dueStep, legacyQueue, legacyNext, parseOutreachEnv, legacyFollowInbox, withLegacyFollow,
  planTick, executeSends, readState, noteResume, tripwireReasons, capFor, LEGACY_INBOX, scrub,
  type MultiConfig, type InboxStateDoc,
} from "../../../../lib/server/outreach_schedule";

// Creator outreach, every 5 minutes. Syncs replies, bounces and creator sign-ups, then sends at most one email:
// a due follow-up first, otherwise the next approved creator's first email. Sends Mon to Fri, 9:30 to 3:30 in each
// creator's own time zone, at most 12 new and 35 total a day, 4 to 9 minutes apart. First emails go to creators the
// owner has commented on (commented_at) before anyone approved without a comment. Nothing sends unless the owner has
// turned sending on (and not paused) on whatyouate.app/creators/owner/outreach.
// GET ?test=EMAIL (with the cron secret) sends all three emails to EMAIL as one thread, as a preview.
export const maxDuration = 60;
export const dynamic = "force-dynamic";
// Next 14 keeps GET fetches in the Vercel Data Cache in a GET-only route even with force-dynamic, so supabase reads
// came back stale (the Oct 30 settings row with sending off). Every read here must hit the database.
export const fetchCache = "force-no-store";

const due = (p: Contact, dnc: Set<string>) => dueStep(p, dnc, Date.now());

export async function GET(req: Request) {
  if (req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!process.env.ICLOUD_APP_PASSWORD || !process.env.ICLOUD_MAIL_USER) {
    return NextResponse.json({ error: "ICLOUD_MAIL_USER / ICLOUD_APP_PASSWORD not set" }, { status: 500 });
  }
  // Multi-inbox mode is on only when OUTREACH_INBOXES is set. Absent or blank: the legacy single-mailbox path below,
  // unchanged. A bad value refuses to send (and says why, never with a password) instead of falling back.
  const parsed = parseOutreachEnv({ OUTREACH_INBOXES: process.env.OUTREACH_INBOXES, OUTREACH_SETTINGS: process.env.OUTREACH_SETTINGS });
  if (parsed.mode === "invalid") {
    console.error("[outreach] OUTREACH_INBOXES / OUTREACH_SETTINGS invalid, not sending:", parsed.errors.join("; "));
    return NextResponse.json({ ok: false, error: "OUTREACH_INBOXES config is invalid, nothing was sent", problems: parsed.errors }, { status: 500 });
  }
  const url = new URL(req.url);
  const test = url.searchParams.get("test");
  if (test) {
    const c = { first_name: "Alex", email: test.toLowerCase(), currency: "USD" as const,
      hook: "Your morning gut-health reels caught my attention because we align on a lot, especially paying attention to how food makes you feel." };
    const thread: { step: number; id: string; ts: number; inbox?: string }[] = [];
    const pick = parsed.mode === "multi"
      ? parsed.cfg.inboxes.find((i) => i.name === url.searchParams.get("inbox")) || parsed.cfg.inboxes.find((i) => i.enabled)
      : undefined;
    for (const step of [1, 2, 3]) {
      const id = await sendStep(c, step, thread, pick);
      thread.push({ step, id, ts: Date.now(), ...(pick ? { inbox: pick.name } : {}) });
    }
    return NextResponse.json({ ok: true, test: test, sent: 3, ...(pick ? { inbox: pick.name } : {}) });
  }

  const db = creatorsAdmin();
  const { data: settings } = await db.from("outreach_settings").select("*").eq("id", 1).single();
  const { data: rows, error } = await db.from("outreach_contacts").select("*").order("block").order("position");
  if (error || !settings) return NextResponse.json({ error: error?.message || "no settings" }, { status: 500 });
  const people = (rows || []) as Contact[];
  const { data: dncRows } = await db.from("outreach_dnc").select("email");
  const dnc = new Set((dncRows || []).map((r) => r.email as string));
  const log: string[] = [];

  // ---- multi-inbox setup (nothing below runs in legacy mode) ----
  let cfg: MultiConfig | null = null;
  let boxes: Mailbox[] | undefined;
  const hasState = Object.prototype.hasOwnProperty.call(settings, "inbox_state"); // the column from supabase/outreach_inboxes.sql
  const state: InboxStateDoc = readState(settings.inbox_state);
  const persist = async () => {
    if (!hasState) return; // column not applied yet: keep working, just without saved counters
    const r = await db.from("outreach_settings").update({ inbox_state: state }).eq("id", 1);
    if (r.error) log.push("could not save inbox_state: " + r.error.message);
  };
  if (parsed.mode === "multi") {
    cfg = parsed.cfg;
    const icloud: Mailbox = { name: LEGACY_INBOX, address: FROM_ADDR, domain: "whatyouate.app", display_name: "WhatYouAte", smtp_host: "smtp.mail.me.com", smtp_port: 587,
      imap_host: "imap.mail.me.com", imap_port: 993, user: process.env.ICLOUD_MAIL_USER || "", pass: process.env.ICLOUD_APP_PASSWORD || "" };
    // Threads started from the iCloud mailbox before multi-inbox mode finish from it (follow-ups only, never new first emails).
    const hasOld = people.some((p) => p.sent.some((t) => !t.inbox));
    if (hasOld) cfg = withLegacyFollow(cfg, legacyFollowInbox(FROM_ADDR, icloud.user));
    boxes = [...cfg.inboxes.filter((i) => !i.legacy), ...(hasOld ? [icloud] : [])];
    if (noteResume(state, !!settings.paused, Date.now())) { log.push("resume noticed: trip-wire now counts from this moment"); await persist(); }
  }
  const secrets = parsed.mode === "multi" ? parsed.cfg.inboxes.flatMap((i) => [i.pass, i.user]) : [];

  // Snapshot for the owner's Outreach page (column inbox_view, supabase/outreach_view.sql): per-inbox sent today, today's limit,
  // switched-off flags, and why sending paused. Never contains passwords. Skipped if the column is not applied yet.
  const hasView = Object.prototype.hasOwnProperty.call(settings, "inbox_view");
  const writeView = async (reason?: string | null) => {
    if (!cfg || !hasView) return;
    const date = localParts(SENDER_TZ).date;
    const today = (name: string) => people.reduce((n, p) => n + p.sent.filter((t) => (t.inbox || LEGACY_INBOX) === name && localParts(SENDER_TZ, t.ts).date === date).length, 0);
    const prev = (settings.inbox_view || {}) as { reason?: string | null };
    const view = {
      at: new Date().toISOString(),
      reason: settings.paused ? (reason !== undefined ? reason : prev.reason || null) : null,
      inboxes: cfg.inboxes.filter((i) => !i.legacy).map((i) => ({
        name: i.name, address: i.address, sendStart: i.send_start, cap: capFor(i, date), sentToday: today(i.name),
        disabled: state.inboxes[i.name]?.disabled === true || i.enabled === false, fails: state.inboxes[i.name]?.fails || 0,
      })),
      oldInboxSentToday: today(LEGACY_INBOX),
    };
    const r = await db.from("outreach_settings").update({ inbox_view: view }).eq("id", 1);
    if (r.error) log.push("could not save inbox_view: " + r.error.message);
  };
  await writeView();

  const trip = async (reasons: string[]) => {
    if (settings.paused) return;
    settings.paused = true;
    state.meta.tripped_at = Date.now();
    for (const r of reasons) { console.error("[outreach] ALERT: outreach paused:", r); log.push("ALERT: outreach paused: " + r); }
    const r = await db.from("outreach_settings").update({ paused: true }).eq("id", 1);
    if (r.error) log.push("ALERT: could not save the pause: " + r.error.message);
    await persist();
    await writeView(reasons.join("; "));
    await postCards([{ title: "Outreach paused automatically", color: COLORS.blue, description: reasons.map((x) => "• " + x).join("\n") + "\nIt stays paused until you resume it on the owner page." }]).catch(() => {});
  };
  const checkTrip = async () => {
    if (!cfg) return;
    const reasons = tripwireReasons(people, cfg, state);
    if (reasons.length) await trip(reasons);
  };

  // Sync every 15 minutes, and always right before a send.
  const syncDue = !settings.last_sync || Date.now() - new Date(settings.last_sync).getTime() > 14 * 60000;
  const sync = async () => {
    try {
      log.push(...(await syncReplies(db, people, boxes)), ...(await syncJoins(db, people)));
      await db.from("outreach_settings").update({ last_sync: new Date().toISOString() }).eq("id", 1);
      await checkTrip();
      return true;
    } catch (e) {
      log.push("sync error: " + scrub((e as Error).message, secrets));
      return false;
    }
  };
  if (syncDue) await sync();
  const news = log.filter((l) => /^(replied|joined|no thanks|ALERT)/.test(l));
  if (news.length && !(cfg && news.every((l) => l.startsWith("ALERT: outreach paused")))) {
    await postCards([{ title: "✉️ Outreach Update", color: COLORS.blue, description: news.map((n) => "• " + n).join("\n") }]).catch(() => {});
  }

  // Answers the owner approved on the Outreach page go out now, whether or not new outreach is paused.
  try { await sendApprovedReplies(db, people, boxes, log); } catch (e) { log.push("reply send error: " + scrub((e as Error).message, secrets)); }

  // Optional: no per-creator review. With OUTREACH_AUTO_APPROVE=1 every creator the owner has not skipped counts as approved.
  const autoApprove = process.env.OUTREACH_AUTO_APPROVE === "1";
  if (autoApprove && people.some((p) => p.decision === "pending")) {
    const r = await db.from("outreach_contacts").update({ decision: "approve" }).eq("decision", "pending");
    if (r.error) log.push("could not auto-approve: " + r.error.message);
    else for (const p of people) if (p.decision === "pending") p.decision = "approve";
  }

  // Morning preview (8am Toronto, send days) and Friday summary (3pm Toronto) to the owner.
  const tor = localParts("America/Toronto");
  if (!autoApprove && settings.live && !settings.paused && SEND_DAYS.has(tor.wd) && tor.hour >= 8 && settings.preview_on !== tor.date) {
    const rampTotal = cfg ? cfg.inboxes.filter((i) => !i.followOnly && i.enabled && !state.inboxes[i.name]?.disabled).reduce((a, i) => a + capFor(i, tor.date), 0) : FIRST_PER_DAY;
    const first = people.filter((p) => due(p, dnc) === 1).sort(warmFirst).slice(0, Math.max(1, rampTotal));
    const follow = people.filter((p) => (due(p, dnc) || 0) > 1);
    await sendOwner(`Outreach today: ${first.length} new, ${follow.length} follow-ups`,
      ["Going out from about 10:30 in each creator's time zone. Pause anytime on whatyouate.app/creators/owner/outreach.", "",
        "New:", ...(first.length ? first.map((p) => `  ${p.first_name} (${p.email})`) : ["  none"]), "",
        "Follow-ups:", ...(follow.length ? follow.map((p) => `  email ${due(p, dnc)}: ${p.first_name} (${p.email})`) : ["  none"])].join("\n")).catch((e) => log.push("preview error " + e.message));
    await db.from("outreach_settings").update({ preview_on: tor.date }).eq("id", 1);
  }
  if (settings.live && tor.wd === 5 && tor.hour >= 15 && settings.summary_on !== tor.date) {
    const week = Date.now() - 7 * 86400000;
    const sentW = people.flatMap((p) => p.sent).filter((s) => s.ts > week);
    const n = (s: string) => people.filter((p) => p.status === s).length;
    await sendOwner("Creator outreach: weekly summary",
      `This week: ${sentW.filter((s) => s.step === 1).length} new creators emailed, ${sentW.length} emails in total.\n\n` +
      `All time: ${n("replied")} replied, ${n("joined")} signed up, ${n("opted_out")} said no thanks, ${n("bounced")} bounced, ` +
      `${n("sent")} still in the sequence, ${n("done")} finished with no reply.\n\nwhatyouate.app/creators/owner/outreach`).catch((e) => log.push("summary error " + e.message));
    await db.from("outreach_settings").update({ summary_on: tor.date }).eq("id", 1);
  }

  if (!settings.live || settings.paused) return NextResponse.json({ ok: true, live: settings.live, paused: settings.paused, log });

  // ---- multi-inbox send: up to max_per_tick sends from different inboxes ----
  if (cfg) {
    const plan0 = planTick({ people, dnc, cfg, state, now: Date.now() });
    log.push(...plan0.notes);
    if (!plan0.sends.length) { await persist(); return NextResponse.json({ ok: true, nothingDue: true, log }); }
    let plan = plan0;
    if (!syncDue) {
      if (!(await sync())) return NextResponse.json({ ok: false, skipped: "pre-send sync failed", log });
      if (settings.paused) return NextResponse.json({ ok: true, paused: true, log });
      plan = planTick({ people, dnc, cfg, state, now: Date.now() }); // statuses may have changed in the sync
    }
    await executeSends(plan.sends, cfg, state, {
      send: (d) => sendStep(d.contact, d.step, d.contact.sent, d.inbox),
      save: async (p, sent, status) => {
        const r = await db.from("outreach_contacts").update({ sent, status, status_at: new Date().toISOString() }).eq("id", p.id);
        if (!r.error) await db.from("outreach_settings").update({ last_send: new Date().toISOString() }).eq("id", 1);
        return r.error ? r.error.message : null;
      },
      trip, persist, paused: () => !!settings.paused, log: (l) => log.push(l), now: () => Date.now(), secrets,
    });
    await persist();
    await checkTrip();
    return NextResponse.json({ ok: true, log });
  }

  // ---- legacy single-mailbox send (unchanged behaviour) ----
  if (settings.last_send && Date.now() - new Date(settings.last_send).getTime() < settings.next_gap_s * 1000) return NextResponse.json({ ok: true, waiting: true, log });

  const lq = legacyQueue(people, dnc, Date.now());
  if (lq.cap) return NextResponse.json({ ok: true, cap: "total", log });
  const queue = lq.queue;
  if (!queue.length) return NextResponse.json({ ok: true, nothingDue: true, log });

  if (!syncDue && !(await sync())) return NextResponse.json({ ok: false, skipped: "pre-send sync failed", log });
  const next = legacyNext(queue, dnc, Date.now());
  if (!next) return NextResponse.json({ ok: true, nothingDue: true, log });

  const { p, step } = next;
  const id = await sendStep(p, step, p.sent);
  const sent = [...p.sent, { step, id, ts: Date.now() }];
  await db.from("outreach_contacts").update({ sent, status: step < 3 ? "sent" : "done", status_at: new Date().toISOString() }).eq("id", p.id);
  await db.from("outreach_settings").update({ last_send: new Date().toISOString(), next_gap_s: (4 + Math.floor(Math.random() * 6)) * 60 }).eq("id", 1);
  log.push(`sent email ${step} to ${p.email}`);
  return NextResponse.json({ ok: true, log });
}
