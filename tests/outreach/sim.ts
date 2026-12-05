// 21-day simulation of the multi-inbox scheduler with a fake transport. No network, no database, no real passwords.
import { planTick, executeSends, tripwireReasons, noteResume, capFor, localParts, emptyState, SEND_DAYS, WINDOW, FOLLOW_DAYS, DEFAULT_SETTINGS, SENDER_TZ,
  type MultiConfig, type SchedContact, type InboxStateDoc } from "../../lib/server/outreach_schedule.ts";
import { at, addDays, inbox } from "./helpers.ts";

export const START = "2026-12-14"; // a Monday; the run spans Dec 24 and 25 (holidays) and two weekends
const TZS = ["America/Toronto", "America/Toronto", "America/Chicago", "America/Denver", "America/Los_Angeles", "America/Vancouver"];

function mulberry(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export type Rec = { ts: number; inbox: string; to: string; step: number; id: string };
export type Rates = { bounce: number; reply: number; nothanks: number; auto: number };
export type World = {
  cfg: MultiConfig; people: SchedContact[]; dnc: Set<string>; state: InboxStateDoc; paused: boolean; trippedAt: number | null; sent: Rec[];
  alerts: string[]; preblocked: { dnc: string[]; bounced: string[]; joined: string[] }; statusChange: Map<string, number>; days: number;
};

export async function simulate(o: { days?: number; seed?: number; rates?: Rates; failInboxes?: string[]; complaintsDay?: number; contacts?: number; cfg?: MultiConfig } = {}): Promise<World> {
  const days = o.days ?? 21, seed = o.seed ?? 1;
  const rates = o.rates ?? { bounce: 0.01, reply: 0.05, nothanks: 0.03, auto: 0.04 };
  const rng = mulberry(seed), ev = mulberry(seed + 1000);
  const cfg: MultiConfig = o.cfg ?? {
    inboxes: [1, 2, 3].map((n) => inbox(`ib${n}`, { send_start: START })), // Lean plan: three inboxes, one per domain
    settings: { ...DEFAULT_SETTINGS },
  };
  const people: SchedContact[] = Array.from({ length: o.contacts ?? 400 }, (_, i) => ({
    id: `id${i}`, first_name: "Alex", email: `creator${i}@example.test`, tz: TZS[Math.floor(rng() * TZS.length)], decision: "approve", status: "queued", sent: [],
    commented_at: rng() < 0.3 ? "2026-12-01T00:00:00Z" : null,
  }));
  const dnc = new Set(people.slice(0, 8).map((p) => p.email));
  people.slice(8, 16).forEach((p) => (p.status = "bounced"));
  people.slice(16, 20).forEach((p) => (p.status = "joined"));
  const w: World = { cfg, people, dnc, state: emptyState(), paused: false, trippedAt: null, sent: [], alerts: [],
    preblocked: { dnc: people.slice(0, 8).map((p) => p.email), bounced: people.slice(8, 16).map((p) => p.email), joined: people.slice(16, 20).map((p) => p.email) },
    statusChange: new Map(), days };
  let n = 0;
  let now = 0;
  const trip = async (reasons: string[]) => { if (w.paused) return; w.paused = true; w.trippedAt = now; w.state.meta.tripped_at = now; for (const r of reasons) w.alerts.push(r); };
  const checkTrip = async () => { const r = tripwireReasons(people, cfg, w.state); if (r.length) await trip(r); };
  const byEmail = new Map(people.map((p) => [p.email, p]));

  for (let d = 0; d < days; d++) {
    const day = addDays(START, d);
    for (let t = 9 * 12; t < 19 * 12; t++) { // 09:00 to 19:00 Toronto covers every creator's window
      now = at(day, "00:00") + t * 300000 + Math.floor(rng() * 20000);
      if (w.paused) continue;
      const plan = planTick({ people, dnc, cfg, state: w.state, now, rng });
      await executeSends(plan.sends, cfg, w.state, {
        send: async (dd) => {
          if (o.failInboxes?.includes(dd.inbox.name)) throw new Error("fake SMTP failure for pass secret-pass-1");
          const id = `<${++n}@${dd.inbox.domain}>`;
          w.sent.push({ ts: now, inbox: dd.inbox.name, to: dd.contact.email, step: dd.step, id });
          return id;
        },
        save: async () => null, trip, persist: async () => {}, paused: () => w.paused, log: () => {}, now: () => now, secrets: ["secret-pass-1"],
      });
      await checkTrip();
    }
    // end of day: replies, bounces and so on for the day's sends
    const evNow = at(day, "23:50");
    for (const r of w.sent.filter((s) => localParts(SENDER_TZ, s.ts).date === day)) {
      const p = byEmail.get(r.to)!;
      if (p.status !== "sent") continue;
      const x = ev(), before = p.status;
      if (x < rates.bounce) p.status = "bounced";
      else if (x < rates.bounce + rates.reply) p.status = "replied";
      else if (x < rates.bounce + rates.reply + rates.nothanks) { p.status = "opted_out"; dnc.add(p.email); }
      if (p.status !== before) w.statusChange.set(p.email, evNow);
    }
    if (o.complaintsDay === d) {
      for (const r of w.sent.slice(-2)) { const p = byEmail.get(r.to)!; p.status = "opted_out"; dnc.add(p.email); p.sent[p.sent.length - 1].complaint = true; w.statusChange.set(p.email, evNow); }
    }
    now = evNow;
    await checkTrip();
  }
  return w;
}

export type Check = { claim: string; ok: boolean; detail: string };

export function verify(w: World): Check[] {
  const { cfg, sent } = w;
  const out: Check[] = [];
  const by = (n: string) => cfg.inboxes.find((i) => i.name === n)!;
  const date = (ts: number) => localParts(SENDER_TZ, ts).date;
  const per = new Map<string, number>();
  for (const s of sent) per.set(`${s.inbox}|${date(s.ts)}`, (per.get(`${s.inbox}|${date(s.ts)}`) || 0) + 1);
  const over = [...per].filter(([k, v]) => { const [n, d] = k.split("|"); return v > capFor(by(n), d); });
  out.push({ claim: "no inbox exceeds its ramped daily cap (and none sends before send_start)", ok: !over.length, detail: `${per.size} inbox-days checked, ${over.length} over` });
  const dom = new Map<string, number>();
  for (const s of sent) dom.set(`${by(s.inbox).domain}|${date(s.ts)}`, (dom.get(`${by(s.inbox).domain}|${date(s.ts)}`) || 0) + 1);
  out.push({ claim: "no domain exceeds the per-domain cap", ok: Math.max(0, ...dom.values()) <= cfg.settings.domain_cap, detail: `max ${Math.max(0, ...dom.values())} / ${cfg.settings.domain_cap}` });
  const last = new Map<string, number>(); const gaps: number[] = [];
  for (const s of sent) { if (last.has(s.inbox)) gaps.push(s.ts - last.get(s.inbox)!); last.set(s.inbox, s.ts); }
  out.push({ claim: "same-inbox sends are at least 10 minutes apart", ok: Math.min(Infinity, ...gaps) >= cfg.settings.inbox_gap_min[0] * 60000, detail: `smallest gap ${(Math.min(...gaps) / 60000).toFixed(1)} min` });
  const perTick = new Map<number, Rec[]>();
  for (const s of sent) perTick.set(s.ts, [...(perTick.get(s.ts) || []), s]);
  const worstTick = Math.max(0, ...[...perTick.values()].map((v) => v.length));
  const sameBox = [...perTick.values()].some((v) => new Set(v.map((x) => x.inbox)).size !== v.length);
  out.push({ claim: `at most ${cfg.settings.max_per_tick} sends per tick, from different inboxes`, ok: worstTick <= cfg.settings.max_per_tick && !sameBox, detail: `most in one tick: ${worstTick}` });

  const tz = new Map(w.people.map((p) => [p.email, p.tz]));
  const hol = new Set(cfg.settings.holidays);
  const viol = sent.filter((s) => { const l = localParts(tz.get(s.to)!, s.ts); return !SEND_DAYS.has(l.wd) || hol.has(l.date) || l.hour < WINDOW[0] || l.hour >= WINDOW[1]; });
  const wk = sent.filter((s) => [0, 6].includes(localParts(SENDER_TZ, s.ts).wd)).length;
  out.push({ claim: "nothing sends on weekends, on a holiday, or outside 9:30 to 3:30 creator time", ok: !viol.length && !wk, detail: `${sent.length} sends checked, ${viol.length} violations, ${wk} on Sat/Sun` });
  const holSends = sent.filter((s) => hol.has(date(s.ts))).length;
  out.push({ claim: "no sends on the holidays inside the run (Dec 24, 25, 28, 31, Jan 1)", ok: holSends === 0, detail: `${holSends} sends` });

  const threads = new Map<string, Rec[]>();
  for (const s of sent) threads.set(s.to, [...(threads.get(s.to) || []), s]);
  out.push({ claim: "every follow-up goes from the same inbox as email 1", ok: [...threads.values()].every((v) => new Set(v.map((x) => x.inbox)).size === 1), detail: `${[...threads.values()].filter((v) => v.length > 1).length} threads with follow-ups` });
  const stored = w.people.every((p) => p.sent.every((t) => t.inbox && p.sent[0].inbox === t.inbox));
  out.push({ claim: "every stored sent entry records its inbox", ok: stored, detail: "" });

  // follow-up timing: due 4 and 10 days after email 1; judged by allowed sending days skipped after the due day
  const allowed = (d: string) => { const wd = new Date(d + "T00:00:00Z").getUTCDay(); return SEND_DAYS.has(wd) && !hol.has(d); };
  const slip = (dueTs: number, sentTs: number) => { let d = date(dueTs), n = 0; while (d < date(sentTs)) { if (allowed(d)) n++; d = addDays(d, 1); } return n; };
  const endTs = at(addDays(START, w.days), "00:00");
  let early = 0, missed = 0; const slips: number[] = [];
  for (const v of threads.values()) {
    for (let i = 1; i < v.length; i++) {
      const dueTs = v[0].ts + FOLLOW_DAYS[i - 1] * 86400000;
      if (v[i].ts < dueTs) early++;
      slips.push(slip(dueTs, v[i].ts));
    }
  }
  for (const p of w.people) if (p.status === "sent" && p.sent.length > 0 && p.sent.length < 3) {
    if (slip(p.sent[0].ts + FOLLOW_DAYS[p.sent.length - 1] * 86400000, endTs) >= 2) missed++;
  }
  const dist: Record<number, number> = {}; for (const s of slips) dist[s] = (dist[s] || 0) + 1;
  out.push({ claim: "follow-ups are never early and go out within 1 allowed sending day of day 4 / day 10", ok: early === 0 && Math.max(0, ...slips) <= 1 && missed === 0,
    detail: `${slips.length} follow-ups, early ${early}, allowed-days of slip ${JSON.stringify(dist)}, overdue 2+ days at the end ${missed}` });

  const pre = [...w.preblocked.dnc, ...w.preblocked.bounced, ...w.preblocked.joined].filter((e) => threads.has(e));
  const after = [...w.statusChange].filter(([e, t]) => (threads.get(e) || []).some((s) => s.ts > t));
  out.push({ claim: "do-not-contact, bounced, joined and opted-out people are never emailed again", ok: !pre.length && !after.length,
    detail: `${w.preblocked.dnc.length} dnc + ${w.preblocked.bounced.length} bounced + ${w.preblocked.joined.length} joined seeded, ${w.statusChange.size} changed status mid-run; emailed afterwards: ${pre.length + after.length}` });
  return out;
}

export function table(w: World): string {
  const names = w.cfg.inboxes.map((i) => i.name);
  const L = [`${"date".padEnd(11)}${names.map((n) => n.padStart(8)).join("")}${"total".padStart(7)}  new/follow-up`];
  for (let d = 0; d < w.days; d++) {
    const day = addDays(START, d);
    const rows = w.sent.filter((s) => localParts(SENDER_TZ, s.ts).date === day);
    const cells = w.cfg.inboxes.map((i) => { const c = capFor(i, day); const k = rows.filter((s) => s.inbox === i.name).length; return (c ? `${k}/${c}` : "-").padStart(8); });
    const first = rows.filter((s) => s.step === 1).length;
    const wd = new Date(day + "T00:00:00Z").getUTCDay();
    const note = w.cfg.settings.holidays.includes(day) ? "holiday" : [0, 6].includes(wd) ? "weekend" : "";
    L.push(`${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][wd]} ${day.slice(5)}  ${cells.join("")}${String(rows.length).padStart(7)}  ${first}/${rows.length - first} ${note}`);
  }
  const tot = names.map((n) => w.sent.filter((s) => s.inbox === n).length);
  L.push(`${"total".padEnd(11)}${tot.map((t) => String(t).padStart(8)).join("")}${String(w.sent.length).padStart(7)}`);
  L.push("(each cell is sent/ramped cap for that inbox that day)");
  return L.join("\n");
}

const isMain = process.argv[1]?.endsWith("sim.ts");
if (isMain) {
  const w = await simulate();
  console.log("Simulation: 21 days from Mon 2026-12-14, 3 fake inboxes on 3 fake domains, 400 fake contacts, fake transport, no network\n");
  console.log(table(w));
  for (const c of verify(w)) console.log(`  [${c.ok ? "PASS" : "FAIL"}] ${c.claim}${c.detail ? "\n         " + c.detail : ""}`);
}
