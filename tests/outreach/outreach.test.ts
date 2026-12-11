// No network, no Supabase, no real mail. Run: npm run test:outreach
import { test } from "node:test";
import assert from "node:assert/strict";
import nodemailer from "nodemailer";
import { simpleParser } from "mailparser";
import {
  parseOutreachEnv, capFor, planTick, gapMs, classifyMail, mailLike, findWho, tripwireReasons, recordFailure, recordSuccess, noteResume, executeSends,
  readState, emptyState, dueStep, legacyQueue, legacyNext, scrub, DEFAULT_SETTINGS, LEGACY_INBOX, legacyFollowInbox, withLegacyFollow, isGmailHost,
  type SchedContact, type Sent, type MultiConfig,
} from "../../lib/server/outreach_schedule.ts";
import { sendStep } from "../../lib/server/outreach.ts";
import { at, addDays, never, inbox, cfgOf, contact, MON } from "./helpers.ts";
import { oracle } from "./legacy_oracle.ts";
import { simulate, verify, table } from "./sim.ts";

const plan = (people: SchedContact[], cfg: MultiConfig, now: number, o: { dnc?: string[]; state?: ReturnType<typeof emptyState>; rng?: () => number } = {}) =>
  planTick({ people, dnc: new Set(o.dnc || []), cfg, state: o.state || emptyState(), now, rng: o.rng || never });
const sentOn = (date: string, hhmm: string, n: number, name: string, step = 1): Sent[] => Array.from({ length: n }, (_, i) => ({ step, id: `<x${i}@${name}>`, ts: at(date, hhmm) + i * 1000, inbox: name }));

// ---------------- config ----------------
const good = (over: object = {}) => JSON.stringify([{ name: "a1", address: "dillon@wya-a.example", smtp_host: "smtp.gmail.com", imap_host: "imap.gmail.com", user: "dillon@wya-a.example", pass: "pw1", send_start: "2027-01-18", ...over }]);

test("config: absent, empty or blank means legacy mode", () => {
  assert.deepEqual(parseOutreachEnv({}), { mode: "legacy" });
  assert.deepEqual(parseOutreachEnv({ OUTREACH_INBOXES: "" }), { mode: "legacy" });
  assert.deepEqual(parseOutreachEnv({ OUTREACH_INBOXES: "  \n " }), { mode: "legacy" });
});

test("config: defaults for the Lean plan", () => {
  const r = parseOutreachEnv({ OUTREACH_INBOXES: good() });
  assert.equal(r.mode, "multi");
  if (r.mode !== "multi") return;
  const b = r.cfg.inboxes[0];
  assert.deepEqual([b.daily_cap, b.ramp_start, b.ramp_step, b.smtp_port, b.imap_port, b.display_name, b.domain], [35, 3, 1, 587, 993, "WhatYouAte", "wya-a.example"]);
  assert.deepEqual([r.cfg.settings.max_per_tick, r.cfg.settings.domain_cap, r.cfg.settings.inbox_gap_min], [2, 60, [10, 25]]);
});

test("config: strict validation refuses instead of falling back, and never echoes a password", () => {
  const bad: [string, string | undefined][] = [
    ["not json", "{nope"], ["not array", "{}"], ["empty array", "[]"],
    ["missing pass", good({ pass: "" })], ["missing user", good({ user: "" })], ["bad date", good({ send_start: "2027-02-31" })],
    ["domain mismatch", good({ domain: "other.example" })], ["bad address", good({ address: "nope" })], ["unknown field", good({ passwd: "x" })],
    ["cap too high", good({ daily_cap: 999 })], ["port text", good({ smtp_port: "587" })], ["ramp zero", good({ ramp_start: 0 })], ["reserved name", good({ name: "icloud" })],
    ["all disabled", good({ enabled: false })],
  ];
  for (const [label, v] of bad) {
    const r = parseOutreachEnv({ OUTREACH_INBOXES: v });
    assert.equal(r.mode, "invalid", label);
    if (r.mode === "invalid") assert.ok(!JSON.stringify(r.errors).includes("pw1"), label + " leaks the password");
  }
  const two = JSON.stringify([JSON.parse(good())[0], JSON.parse(good())[0]]);
  assert.equal(parseOutreachEnv({ OUTREACH_INBOXES: two }).mode, "invalid"); // same name and address
  for (const s of ["{bad", "[]", '{"max_per_tick":9}', '{"holidays":["2026-13-01"]}', '{"nope":1}', '{"inbox_gap_min":[30,10]}'])
    assert.equal(parseOutreachEnv({ OUTREACH_INBOXES: good(), OUTREACH_SETTINGS: s }).mode, "invalid", s);
  const ok = parseOutreachEnv({ OUTREACH_INBOXES: good(), OUTREACH_SETTINGS: '{"max_per_tick":1,"domain_cap":20,"holidays":["2027-01-04"]}' });
  assert.equal(ok.mode, "multi");
  if (ok.mode === "multi") assert.deepEqual([ok.cfg.settings.max_per_tick, ok.cfg.settings.domain_cap, ok.cfg.settings.holidays], [1, 20, ["2027-01-04"]]);
});

// ---------------- ramp ----------------
test("ramp: 3 a day rising by 1 a day to a cap of 35, nothing before send_start", () => {
  const ib = inbox("ib1", { send_start: "2026-12-14" });
  assert.equal(capFor(ib, "2026-12-13"), 0);
  assert.equal(capFor(ib, "2026-12-14"), 3);
  assert.equal(capFor(ib, "2026-12-17"), 6);
  assert.equal(capFor(ib, addDays("2026-12-14", 31)), 34);
  assert.equal(capFor(ib, addDays("2026-12-14", 32)), 35);
  assert.equal(capFor(ib, addDays("2026-12-14", 90)), 35);
  assert.equal(capFor(inbox("x", { send_start: "2026-12-14", daily_cap: 10 }), addDays("2026-12-14", 9)), 10);
  assert.equal(capFor(inbox("x", { send_start: "2026-12-14", ramp_start: 5, ramp_step: 0 }), addDays("2026-12-14", 9)), 5);
});

// ---------------- window, weekend, holiday ----------------
test("window: Mon to Fri, 9:30 to 3:30 in the creator's zone, holidays skipped", () => {
  const cfg = cfgOf(1), c = [contact(1)];
  const ok = (d: string, t: string, tz?: string, people = c) => plan(people, cfg, at(d, t, tz)).sends.length === 1;
  assert.ok(ok(MON, "11:00"));
  assert.ok(ok(MON, "09:30")); assert.ok(!ok(MON, "09:25")); assert.ok(ok(MON, "15:25")); assert.ok(!ok(MON, "15:30"));
  assert.ok(ok(addDays(MON, 4), "11:00"), "Friday is a send day");
  assert.ok(!ok(addDays(MON, 5), "11:00"), "Saturday"); assert.ok(!ok(addDays(MON, 6), "11:00"), "Sunday");
  assert.ok(!ok("2026-12-24", "11:00"), "holiday"); assert.ok(!ok("2026-12-25", "11:00"), "holiday");
  const la = [contact(2, { tz: "America/Los_Angeles" })];
  assert.ok(!ok(MON, "09:00", "America/Toronto", la), "9:00 Toronto is 6:00 in LA");
  assert.ok(ok(MON, "12:30", "America/Toronto", la), "12:30 Toronto is 9:30 in LA");
  // a creator whose own date is a holiday but the sender's is not
  assert.ok(!plan(la, cfgOf(1), at("2026-12-25", "10:00", "America/Los_Angeles")).sends.length);
});

// ---------------- caps and gap ----------------
function runDay(people: SchedContact[], cfg: MultiConfig, date: string, state = emptyState(), from = "09:30", to = "15:30") {
  const out: { ts: number; inbox: string; email: string; step: number }[] = [];
  for (let t = at(date, from); t < at(date, to); t += 300000) {
    for (const d of plan(people, cfg, t, { state }).sends) {
      d.contact.sent = [...d.contact.sent, { step: d.step, id: `<${out.length}@${d.inbox.domain}>`, ts: t, inbox: d.inbox.name }];
      d.contact.status = d.step < 3 ? "sent" : "done";
      out.push({ ts: t, inbox: d.inbox.name, email: d.contact.email, step: d.step });
    }
  }
  return out;
}

test("caps: an inbox never passes its ramped cap, and unused cap does not carry over", () => {
  const cfg = cfgOf(3, { send_start: MON });
  const ppl = Array.from({ length: 60 }, (_, i) => contact(i));
  const out = runDay(ppl, cfg, MON);
  for (const n of ["ib1", "ib2", "ib3"]) assert.equal(out.filter((s) => s.inbox === n).length, 3, n);
  const out2 = runDay(ppl, cfg, addDays(MON, 1));
  for (const n of ["ib1", "ib2", "ib3"]) assert.equal(out2.filter((s) => s.inbox === n).length, 4, n);
});

test("caps: before send_start an inbox sends nothing", () => {
  const cfg = cfgOf(2, {}); cfg.inboxes[1].send_start = addDays(MON, 3);
  const out = runDay(Array.from({ length: 40 }, (_, i) => contact(i)), cfg, MON);
  assert.ok(out.length > 0 && out.every((s) => s.inbox === "ib1"));
});

test("caps: the domain cap holds across inboxes on one domain", () => {
  const cfg = cfgOf(2, { ramp_start: 10, ramp_step: 0 }, { domain_cap: 3 });
  cfg.inboxes.forEach((i) => { i.domain = "same.example"; });
  assert.equal(runDay(Array.from({ length: 40 }, (_, i) => contact(i)), cfg, MON).length, 3);
});

test("gap: two sends from one inbox are 10 to 25 minutes apart; different inboxes can share a tick", () => {
  const one = cfgOf(1, { ramp_start: 30 });
  const out = runDay(Array.from({ length: 60 }, (_, i) => contact(i)), one, MON);
  const gaps = out.slice(1).map((s, i) => s.ts - out[i].ts);
  assert.ok(gaps.length > 5 && Math.min(...gaps) >= 600000 && Math.max(...gaps) <= 25 * 60000 + 300000, gaps.join());
  for (let i = 0; i < 200; i++) { const g = gapMs(1.7e12 + i * 7919000, [10, 25]); assert.ok(g >= 600000 && g <= 1500000); }
  const three = cfgOf(3, { ramp_start: 30 });
  const first = plan(Array.from({ length: 10 }, (_, i) => contact(i)), three, at(MON, "11:00"));
  assert.equal(first.sends.length, 2);
  assert.notEqual(first.sends[0].inbox.name, first.sends[1].inbox.name);
});

test("max_per_tick can be set to 1", () => {
  const cfg = cfgOf(3, {}, { max_per_tick: 1 });
  assert.equal(plan(Array.from({ length: 10 }, (_, i) => contact(i)), cfg, at(MON, "11:00")).sends.length, 1);
});

// ---------------- rotation ----------------
test("rotation: new threads spread evenly over inboxes", () => {
  const cfg = cfgOf(3, { ramp_start: 20, ramp_step: 0, send_start: "2026-01-01" });
  const out = runDay(Array.from({ length: 100 }, (_, i) => contact(i)), cfg, MON);
  const n = ["ib1", "ib2", "ib3"].map((b) => out.filter((s) => s.inbox === b).length);
  assert.ok(Math.max(...n) - Math.min(...n) <= 1, n.join());
});

test("rotation: a more-used inbox is skipped for a less-used one", () => {
  const cfg = cfgOf(3, { ramp_start: 20, ramp_step: 0 });
  const ppl = [contact(1, { status: "sent", sent: sentOn(MON, "09:35", 1, "ib1") }), contact(2, { status: "sent", sent: sentOn(MON, "09:36", 1, "ib2") }), contact(3), contact(4)];
  const d = plan(ppl, cfg, at(MON, "12:00"), { dnc: [] }).sends;
  assert.equal(d[0].inbox.name, "ib3");
});

// ---------------- follow-ups ----------------
test("follow-up: sticky to the inbox that sent email 1, even when others are emptier", () => {
  const cfg = cfgOf(3, { ramp_start: 20, ramp_step: 0 });
  const p = contact(1, { status: "sent", sent: sentOn(MON, "10:00", 1, "ib2") });
  assert.equal(plan([p], cfg, at(addDays(MON, 3), "11:00")).sends.length, 0, "not due on day 3");
  const d = plan([p, contact(2)], cfg, at(addDays(MON, 7), "11:00")).sends;
  assert.equal(d[0].step, 2); assert.equal(d[0].inbox.name, "ib2"); assert.equal(d[0].contact.email, "c1@example.test");
  // day 10 follow-up (email 3) after email 2
  const p3 = contact(5, { status: "sent", sent: [...sentOn("2026-12-01", "10:00", 1, "ib3"), ...sentOn("2026-12-08", "10:00", 1, "ib3", 2)] });
  const d3 = plan([p3], cfg, at(MON, "11:00")).sends;
  assert.equal(d3[0].step, 3); assert.equal(d3[0].inbox.name, "ib3");
});

test("follow-up: waits (never switches inbox) when its own inbox is capped, resting or disabled", () => {
  const cfg = cfgOf(3, { ramp_start: 20, ramp_step: 0 });
  const day = addDays(MON, 7);
  const p = contact(1, { status: "sent", sent: sentOn(MON, "10:00", 1, "ib2") });
  const st = emptyState(); st.inboxes.ib2 = { fails: 3, disabled: true };
  const d = plan([p], cfg, at(day, "11:00"), { state: st }).sends;
  assert.equal(d.length, 0, "disabled inbox: wait");
  const st2 = emptyState(); st2.inboxes.ib2 = { fails: 1, disabled: false, next_ok: at(day, "11:30") };
  assert.equal(plan([p], cfg, at(day, "11:00"), { state: st2 }).sends.length, 0, "resting: wait");
  const capped = cfgOf(3, { ramp_start: 20, ramp_step: 0 }); capped.inboxes[1].daily_cap = 1; capped.inboxes[1].ramp_start = 1;
  const filler = contact(2, { status: "sent", sent: sentOn(day, "09:40", 1, "ib2") });
  assert.equal(plan([p, filler], capped, at(day, "11:00")).sends.length, 0, "capped: wait");
  const gone = cfgOf(2); // ib3 not configured any more
  const q = contact(9, { status: "sent", sent: sentOn(MON, "10:00", 1, "ib3") });
  const r = plan([q], gone, at(day, "11:00"));
  assert.equal(r.sends.length, 0); assert.ok(r.notes.some((n) => n.includes("not configured")));
});

test("follow-ups go before new emails, and old iCloud threads finish from the iCloud mailbox", () => {
  const cfg = withLegacyFollow(cfgOf(2, { ramp_start: 20, ramp_step: 0 }), legacyFollowInbox("contact@whatyouate.app"));
  const old: Sent[] = [{ step: 1, id: "<old@whatyouate.app>", ts: at(MON, "10:00") }]; // no inbox recorded
  const people = [contact(1), contact(2, { status: "sent", sent: old })];
  const d = plan(people, cfg, at(addDays(MON, 7), "11:00")).sends;
  assert.equal(d[0].step, 2); assert.equal(d[0].inbox.name, LEGACY_INBOX);
  assert.ok(d.every((x) => x.step === 2 || x.inbox.name !== LEGACY_INBOX), "never a new first email from the old mailbox");
});

test("owed follow-ups: new first emails are held back when owed follow-ups would not fit in the next 10 days", () => {
  const cfg = cfgOf(3, { ramp_start: 3, ramp_step: 0, send_start: MON }, { day_ceiling: 60 }); // 9 a day
  const date = MON, now = at(date, "11:00");
  const owed = (n: number) => Array.from({ length: n }, (_, i) => contact(100 + i, { status: "sent", sent: sentOn(addDays(date, -1), "09:35", 1, "ib1") })); // sent yesterday: 2 follow-ups owed each, not due yet
  const fresh = [contact(1)];
  assert.equal(plan([...fresh, ...owed(5)], cfg, now).sends.length, 1, "room left");
  // 8 weekdays * 9 = 72 room in the next 10 days, 80% = 57.6; 28 owed threads = 56 owed, plus 2 for a new thread = 58 > 57.6
  assert.equal(plan([...fresh, ...owed(28)], cfg, now).sends.length, 0, "no room: hold back");
  assert.equal(plan([...fresh, ...owed(27)], cfg, now).sends.length, 1, "just fits");
  // follow-ups themselves are never held back
  const due = contact(7, { status: "sent", sent: sentOn(addDays(date, -7), "10:00", 1, "ib1") });
  assert.equal(plan([due, ...owed(40)], cfg, now).sends[0]?.step, 2);
});

test("first-email limit scales with the day's total, and does not hold back new emails when no follow-up needs room", () => {
  // 3 inboxes at cap 35: total 105, first limit ceil(105*12/35) = 36 when plenty of follow-ups are due
  const cfg = cfgOf(3, { ramp_start: 35, ramp_step: 0 }, { max_per_tick: 4, domain_cap: 500 });
  const firsts = (n: number) => Array.from({ length: n }, (_, i) => contact(i));
  const dueFollow = Array.from({ length: 100 }, (_, i) => contact(500 + i, { status: "sent", sent: sentOn(addDays(MON, -5), "10:00", 1, ["ib1", "ib2", "ib3"][i % 3]) }));
  const withFollows = runDay([...firsts(300), ...dueFollow], cfg, MON);
  assert.equal(withFollows.filter((s) => s.step === 1).length <= 36, true, `${withFollows.filter((s) => s.step === 1).length} firsts`);
  assert.ok(withFollows.filter((s) => s.step === 2).length > 0);
  const alone = runDay(firsts(300), cfgOf(3, { ramp_start: 8, ramp_step: 0 }), addDays(MON, 7));
  assert.equal(alone.length, 24, "all of the ramped capacity goes to new emails when nothing else is due");
});

test("new creators: 10 a day by default however much room there is, and follow-ups go on top", () => {
  assert.equal(DEFAULT_SETTINGS.new_per_day, 10);
  const cfg = cfgOf(3, { ramp_start: 35, ramp_step: 0 }, { max_per_tick: 4, domain_cap: 500, new_per_day: DEFAULT_SETTINGS.new_per_day });
  const firsts = Array.from({ length: 100 }, (_, i) => contact(i));
  const due = Array.from({ length: 20 }, (_, i) => contact(500 + i, { status: "sent", sent: sentOn(addDays(MON, -5), "10:00", 1, ["ib1", "ib2", "ib3"][i % 3]) }));
  const out = runDay([...firsts, ...due], cfg, MON);
  assert.equal(out.filter((s) => s.step === 1).length, 10);
  assert.equal(out.filter((s) => s.step === 2).length, 20);
  const set = parseOutreachEnv({ OUTREACH_INBOXES: good(), OUTREACH_SETTINGS: '{"new_per_day":15}' });
  assert.ok(set.mode === "multi" && set.cfg.settings.new_per_day === 15);
  assert.equal(parseOutreachEnv({ OUTREACH_INBOXES: good(), OUTREACH_SETTINGS: '{"new_per_day":0}' }).mode, "invalid");
});

test("warm-first: creators the owner commented on go first, and uncommented ones wait while a warm one still has time today", () => {
  const cfg = cfgOf(1);
  const ppl = [contact(1), contact(2, { commented_at: "2026-12-01T00:00:00Z" }), contact(3)];
  assert.equal(plan(ppl, cfg, at(MON, "11:00")).sends[0].contact.email, "c2@example.test");
  // warm creator in Pacific still has time today, so the uncommented Eastern one waits
  const late = [contact(1), contact(2, { commented_at: "x", tz: "America/Los_Angeles" })];
  assert.equal(plan(late, cfg, at(MON, "11:00")).sends.length, 0, "11:00 Toronto is 8:00 in LA: the warm creator is not open yet");
  const open = plan(late, cfgOf(3), at(MON, "14:00")).sends;
  assert.deepEqual(open.map((d) => d.contact.email), ["c2@example.test"], "once the warm creator is sent, the uncommented one still waits this tick");
});

test("never emails dnc, bounced, replied, joined or not-approved people", () => {
  const cfg = cfgOf(3);
  const ppl = [contact(1), contact(2, { status: "bounced" }), contact(3, { status: "replied" }), contact(4, { status: "joined" }), contact(5, { decision: "skip" }), contact(6, { status: "opted_out" })];
  const d = plan(ppl, cfg, at(MON, "11:00"), { dnc: ["c1@example.test"] }).sends;
  assert.equal(d.length, 0);
});

// ---------------- legacy equivalence ----------------
test("legacy mode: the decision logic equals the original route logic (random states)", () => {
  let seed = 7; const r = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  const tzs = ["America/Toronto", "America/Chicago", "America/Los_Angeles", "America/Denver"];
  let decisions = 0, caps = 0, n = 0;
  for (let trial = 0; trial < 250; trial++) {
    const day = addDays(MON, Math.floor(r() * 21));
    const now = at(day, `${9 + Math.floor(r() * 8)}:${["00", "20", "40"][Math.floor(r() * 3)]}`);
    const people: SchedContact[] = Array.from({ length: 30 }, (_, i) => {
      const k = Math.floor(r() * 4); // 0 none, 1..3 sent
      const first = now - Math.floor(r() * 14) * 86400000 - Math.floor(r() * 3e7);
      const sent = Array.from({ length: k }, (_, j) => ({ step: j + 1, id: `<${i}-${j}@x>`, ts: first + j * 4 * 86400000 }));
      if (r() < 0.3 && k) sent.push({ step: 1, id: "<t@x>", ts: now - 3600000 });
      return contact(i, { tz: tzs[Math.floor(r() * 4)], status: k ? ["sent", "sent", "sent", "replied", "bounced", "done"][Math.floor(r() * 6)] : "queued",
        sent: sent.slice(0, 3), decision: r() < 0.9 ? "approve" : "skip", commented_at: r() < 0.3 ? "2026-12-01" : null });
    });
    if (r() < 0.4) for (let i = 0; i < 25; i++) people[i].sent = [...people[i].sent, ...sentOn(day, "09:00", 1, "x")].slice(-3).map((s) => ({ ...s, inbox: undefined })) as Sent[];
    const dnc = new Set(people.filter(() => r() < 0.1).map((p) => p.email));
    const old = oracle(people, dnc, now);
    const q = legacyQueue(people, dnc, now);
    const next = q.cap ? undefined : legacyNext(q.queue, dnc, now);
    const mine = q.cap ? "cap" : next ? { email: next.p.email, step: next.step } : null;
    n++; if (old !== null && old !== "cap") decisions++; if (old === "cap") caps++;
    assert.deepEqual(mine, old, `trial ${trial}`);
  }
  assert.ok(decisions > 40 && caps > 3, `exercised ${decisions} sends and ${caps} cap hits of ${n}`);
});

test("legacy mode: empty OUTREACH_INBOXES gives the old 12 new and 35 total, one per call", () => {
  const people = Array.from({ length: 60 }, (_, i) => contact(i));
  const now = at(MON, "11:00");
  assert.equal(legacyQueue(people, new Set(), now).queue.length, 60);
  people.slice(0, 12).forEach((p) => (p.sent = sentOn(MON, "09:40", 1, "x").map((s) => ({ ...s, inbox: undefined })) as Sent[], p.status = "sent"));
  assert.ok(legacyQueue(people, new Set(), now).queue.every((x) => x.step > 1));
  assert.equal(dueStep(people[13], new Set(), now), 1);
});

// ---------------- classification ----------------
const parse = (raw: string) => simpleParser(raw.replace(/\n/g, "\r\n"));
const known = new Set(["c0@example.test"]);
const kindOf = async (raw: string, k = known) => classifyMail(mailLike(await parse(raw)), k);
const ME: Sent[] = [{ step: 1, id: "<abc123@wya-a.example>", ts: 1 }];
const people = [{ email: "c0@example.test", sent: ME }, { email: "c1@example.test", sent: [{ step: 1, id: "<zzz@wya-a.example>", ts: 1 }] }];

test("classify: bounces", async () => {
  assert.equal(await kindOf("From: Mail Delivery Subsystem <mailer-daemon@googlemail.com>\nSubject: Delivery Status Notification (Failure)\n\nMessage abc123@wya-a.example to c0@example.test failed"), "bounce");
  assert.equal(await kindOf("From: postmaster@outlook.com\nSubject: Undeliverable: Alex - WhatYouAte\n\n550 5.7.1 blocked by policy, spam. Recipient c0@example.test"), "bounce");
  assert.equal(await kindOf("From: noreply@mail.example\nSubject: Message blocked\n\nYour message to c0@example.test was rejected as spam"), "bounce");
  const dsn = "From: MAILER-DAEMON@x.example\nSubject: Returned mail\nMIME-Version: 1.0\nContent-Type: multipart/report; report-type=delivery-status; boundary=B\n\n--B\nContent-Type: text/plain\n\nfailed\n--B\nContent-Type: message/delivery-status\n\nFinal-Recipient: rfc822; c0@example.test\nAction: failed\nStatus: 5.1.1\n--B--\n";
  assert.equal(await kindOf(dsn), "bounce");
  const m = mailLike(await parse(dsn));
  assert.equal(findWho(m, "", people)?.email, "c0@example.test", "recipient found inside the delivery-status part");
});

test("classify: delay notices are not bounces", async () => {
  assert.equal(await kindOf("From: mailer-daemon@googlemail.com\nSubject: Delivery Status Notification (Delay)\n\nStill trying c0@example.test"), "delay");
});

test("classify: spam complaints", async () => {
  assert.equal(await kindOf("From: abuse@isp.example\nSubject: Spam complaint\n\nA user marked this message as spam. Message-ID: abc123@wya-a.example"), "complaint");
  const arf = "From: fbl@isp.example\nSubject: FW: report\nMIME-Version: 1.0\nContent-Type: multipart/report; report-type=feedback-report; boundary=B\n\n--B\nContent-Type: text/plain\n\nc0@example.test abc123@wya-a.example\n--B--\n";
  assert.equal(await kindOf(arf), "complaint");
  assert.equal(findWho(mailLike(await parse(arf)), "", people)?.email, "c0@example.test");
});

test("classify: a creator's own reply is never a bounce or a complaint, even when it says spam or blocked", async () => {
  assert.equal(await kindOf("From: c0@example.test\nSubject: Re: Alex - WhatYouAte\nIn-Reply-To: <abc123@wya-a.example>\n\nIt went to my spam folder but sure, tell me more."), null);
  assert.equal(await kindOf("From: c0@example.test\nSubject: Re: blocked policy\n\nhi"), null);
  assert.equal(await kindOf("From: someone@else.example\nSubject: Re: Alex - WhatYouAte\n\nSounds good"), null);
});

test("classify: findWho matches by References first", async () => {
  const m = mailLike(await parse("From: mailer-daemon@x.example\nSubject: Undeliverable\n\nnothing useful here"));
  assert.equal(findWho(m, "<zzz@wya-a.example>", people)?.email, "c1@example.test");
  assert.equal(findWho(m, "", people), undefined);
});

// ---------------- trip-wire ----------------
function sends(n: number, bounced: number, cfg = cfgOf(3), complaints = 0) {
  const ppl: SchedContact[] = [];
  for (let i = 0; i < n; i++) {
    const p = contact(i, { status: i < bounced ? "bounced" : "sent", sent: [{ step: 1, id: `<${i}@x>`, ts: 1_000_000 + i * 1000, inbox: "ib1" }] });
    if (i >= n - complaints) p.sent[0].complaint = true;
    ppl.push(p);
  }
  return { ppl, cfg };
}

test("trip-wire: bounce rate over 4% of the last 60 sends, minimum 25 sends", () => {
  const st = emptyState();
  let s = sends(60, 3); assert.equal(tripwireReasons(s.ppl, s.cfg, st).length, 1, "5% fires");
  s = sends(60, 2); assert.equal(tripwireReasons(s.ppl, s.cfg, st).length, 0, "3.3% quiet");
  s = sends(24, 5); assert.equal(tripwireReasons(s.ppl, s.cfg, st).length, 0, "sample too small");
  s = sends(25, 2); assert.equal(tripwireReasons(s.ppl, s.cfg, st).length, 1, "2 of 25 is 8%");
  s = sends(25, 1); assert.equal(tripwireReasons(s.ppl, s.cfg, st).length, 0, "1 of 25 is exactly 4%, not over");
});

test("trip-wire: only the last 60 sends count", () => {
  const { ppl, cfg } = sends(200, 0);
  ppl.slice(0, 20).forEach((p) => (p.status = "bounced")); // old bounces, outside the last 60
  assert.equal(tripwireReasons(ppl, cfg, emptyState()).length, 0);
  ppl.slice(150, 156).forEach((p) => (p.status = "bounced"));
  assert.equal(tripwireReasons(ppl, cfg, emptyState()).length, 1);
});

test("trip-wire: 2 spam complaints", () => {
  const one = sends(40, 0, cfgOf(3), 1); assert.equal(tripwireReasons(one.ppl, one.cfg, emptyState()).length, 0);
  const two = sends(40, 0, cfgOf(3), 2); assert.match(tripwireReasons(two.ppl, two.cfg, emptyState())[0], /2 spam complaints/);
});

test("trip-wire: 3 failures in a row disable only that inbox; success resets the streak", () => {
  const cfg = cfgOf(3), st = emptyState();
  assert.equal(recordFailure(st, cfg, "ib2", 1000), null);
  assert.equal(recordFailure(st, cfg, "ib2", 2000), null);
  recordSuccess(st, "ib2"); assert.equal(st.inboxes.ib2.fails, 0);
  recordFailure(st, cfg, "ib2", 3000); recordFailure(st, cfg, "ib2", 4000);
  assert.match(recordFailure(st, cfg, "ib2", 5000)!, /ib2 failed to send 3 times in a row and is now disabled/);
  assert.equal(st.inboxes.ib2.disabled, true); assert.equal(st.inboxes.ib1, undefined);
  assert.equal(tripwireReasons([], cfg, st).length, 1);
});

test("trip-wire: executeSends counts failures, disables the inbox, pauses, and never leaks the password", async () => {
  const cfg = cfgOf(3), st = emptyState(), logs: string[] = []; let paused = false; const trips: string[][] = [];
  const mk = () => ({ step: 1, contact: contact(Math.floor(Math.random() * 1e6)), inbox: cfg.inboxes[1] });
  const deps = {
    send: async () => { throw new Error("Invalid login for secret-pass-2"); }, save: async () => null, persist: async () => {},
    trip: async (r: string[]) => { paused = true; trips.push(r); }, paused: () => paused, log: (l: string) => logs.push(l), now: () => 5000, secrets: ["secret-pass-2"],
  };
  await executeSends([mk()], cfg, st, deps); await executeSends([mk()], cfg, st, deps); assert.equal(paused, false);
  await executeSends([mk()], cfg, st, deps);
  assert.equal(paused, true); assert.equal(st.inboxes.ib2.disabled, true); assert.match(trips[0][0], /ib2/);
  assert.ok(!logs.join("\n").includes("secret-pass-2"), logs.join("\n"));
  // a send that cannot be saved pauses at once
  paused = false; const st2 = emptyState(); const t2: string[][] = [];
  await executeSends([mk()], cfg, st2, { ...deps, send: async () => "<id@x>", save: async () => "db down", trip: async (r) => { paused = true; t2.push(r); } });
  assert.equal(paused, true); assert.match(t2[0][0], /paused so nothing goes out twice/);
});

test("trip-wire: never resumes by itself; a manual resume resets the baseline once", () => {
  const cfg = cfgOf(3), st = emptyState();
  const { ppl } = sends(60, 6);
  assert.equal(tripwireReasons(ppl, cfg, st).length, 1);
  st.meta.tripped_at = 5_000_000;
  assert.equal(noteResume(st, true, 6_000_000), false, "still paused: nothing changes");
  assert.equal(noteResume(st, false, 6_000_000), true, "owner resumed");
  assert.equal(tripwireReasons(ppl, cfg, st).length, 0, "old sends are not judged again");
  assert.equal(noteResume(st, false, 7_000_000), false, "only once");
});

test("inbox_state reads leniently: missing, null or junk is empty", () => {
  for (const v of [undefined, null, "x", 5, [], {}, { inboxes: "bad" }]) assert.deepEqual(readState(v), emptyState());
  assert.equal(readState({ inboxes: { a: { fails: 2, disabled: true } }, meta: { tripped_at: 9 } }).inboxes.a.disabled, true);
});

test("scrub removes secrets", () => { assert.equal(scrub("bad login hunter22 for x", ["hunter22"]), "bad login *** for x"); assert.ok(isGmailHost("smtp.gmail.com") && !isGmailHost("smtp.mail.me.com")); });

// ---------------- sendStep (transport faked, nothing is sent) ----------------
test("sendStep: lookalike inbox headers; legacy call unchanged", async () => {
  const sent: Record<string, unknown>[] = [];
  const real = nodemailer.createTransport;
  const cfgs: Record<string, unknown>[] = [];
  let stopAfterSend = false; // legacy path would go on to save to Sent over IMAP (network): stop it right after the send
  (nodemailer as { createTransport: unknown }).createTransport = (c: Record<string, unknown>) => { cfgs.push(c); return { sendMail: async (o: Record<string, unknown>) => { sent.push(o); if (stopAfterSend) throw new Error("stop"); return { message: Buffer.from("x") }; } }; };
  try {
    const c = { first_name: "Alex", email: "alex@example.test", currency: "USD" as const, hook: "Your reels caught my eye." };
    const ib = inbox("ib1", { address: "dillon@wya-1.example", domain: "wya-1.example" });
    const id1 = await sendStep(c, 1, [], ib);
    const o1 = sent[0] as { from: string; replyTo: string; messageId: string; headers: Record<string, string>; text: string; subject: string };
    assert.equal(o1.from, "WhatYouAte <dillon@wya-1.example>"); assert.equal(o1.replyTo, "dillon@wya-1.example");
    assert.ok(o1.messageId.endsWith("@wya-1.example>") && o1.messageId === id1);
    assert.equal(o1.headers["List-Unsubscribe"], "<mailto:dillon@wya-1.example?subject=unsubscribe>");
    assert.equal(cfgs.length, 1, "Gmail host: no second transport, no IMAP copy to Sent");
    assert.equal((cfgs[0] as { host: string }).host, "smtp.gmail.com");
    assert.ok(o1.text.includes("Dillon\nFounder, WhatYouAte") && o1.text.includes('Not interested? Reply "no thanks"'), "signature and footer unchanged");
    assert.ok(!/\u2014/.test(o1.text + o1.subject), "no em dashes");
    await sendStep(c, 2, [{ step: 1, id: id1, ts: Date.now(), inbox: "ib1" }], ib);
    const o2 = sent[1] as typeof o1 & { text: string };
    assert.equal(o2.headers["In-Reply-To"], id1); assert.equal(o2.subject, "Re: Alex - WhatYouAte");
    assert.ok(o2.text.includes("WhatYouAte <dillon@wya-1.example> wrote:"));
    // legacy: no inbox given
    stopAfterSend = true;
    await assert.rejects(sendStep(c, 1, []), /stop/);
    const o3 = sent[2] as typeof o1;
    assert.equal(o3.from, "WhatYouAte <contact@whatyouate.app>"); assert.equal(o3.replyTo, "contact@whatyouate.app");
    assert.ok(o3.messageId.endsWith("@whatyouate.app>")); assert.equal(o3.headers["List-Unsubscribe"], undefined);
    assert.equal((cfgs[2] as { host: string }).host, "smtp.mail.me.com");
  } finally { (nodemailer as { createTransport: unknown }).createTransport = real; }
});

// ---------------- simulation ----------------
test("simulation: 21 days, 3 inboxes, 400 contacts", async () => {
  const w = await simulate();
  console.log("\nSimulation: 21 days from Mon 2026-12-14, 3 fake inboxes on 3 fake domains, 400 fake contacts, fake transport\n" + table(w));
  for (const c of verify(w)) { console.log(`  [${c.ok ? "PASS" : "FAIL"}] ${c.claim}${c.detail ? " | " + c.detail : ""}`); assert.ok(c.ok, c.claim + " " + c.detail); }
  assert.equal(w.paused, false, "trip-wire stays quiet at 1% bounces");
  assert.ok(w.sent.length > 150);
});

test("simulation: trip-wire fires in seeded bad scenarios and stops all sending", async () => {
  const bad = await simulate({ days: 10, seed: 3, rates: { bounce: 0.15, reply: 0, nothanks: 0, auto: 0 } });
  assert.ok(bad.paused && bad.trippedAt, "15% bounces pauses");
  assert.ok(bad.sent.every((s) => s.ts <= bad.trippedAt!), "nothing sent after the pause");
  console.log(`  bounce scenario: paused after ${bad.sent.length} sends, alert: ${bad.alerts[0]}`);
  const fail = await simulate({ days: 10, seed: 4, failInboxes: ["ib2"], rates: { bounce: 0, reply: 0, nothanks: 0, auto: 0 } });
  assert.ok(fail.paused && fail.state.inboxes.ib2.disabled && !fail.state.inboxes.ib1?.disabled && !fail.state.inboxes.ib3?.disabled);
  assert.ok(fail.sent.every((s) => s.inbox !== "ib2"));
  console.log(`  failure scenario: ${fail.alerts[0]}`);
  const comp = await simulate({ days: 6, seed: 5, complaintsDay: 2, rates: { bounce: 0, reply: 0, nothanks: 0, auto: 0 } });
  assert.ok(comp.paused && /spam complaints/.test(comp.alerts[0]));
  console.log(`  complaint scenario: ${comp.alerts[0]}`);
});
