// Creator outreach: pure scheduling, config, mail classification and trip-wire logic. No network, no database, no
// environment reads except in parseOutreachEnv (which takes the env object as an argument). The cron and the tests
// both drive this file, so what the tests prove is the code that decides what sends.
//
// This file has no relative imports on purpose, so node can run it directly in tests (node --experimental-strip-types).
//
// With OUTREACH_INBOXES absent or empty the cron stays on the legacy path: decideLegacy below is the original
// single-mailbox logic moved out of the route unchanged (its tests compare it with a copy of the original).
import type { ParsedMail } from "mailparser";

// ---------------------------------------------------------------------------------------------------------------
// Shared types and rules
// ---------------------------------------------------------------------------------------------------------------
export type Sent = { step: number; id: string; ts: number; inbox?: string; complaint?: boolean };
export type SchedContact = {
  id: string; first_name: string; email: string; tz: string; decision: string; status: string; sent: Sent[];
  commented_at?: string | null;
};

export const SENDER_TZ = "America/Toronto";
export const SEND_DAYS = new Set([1, 2, 3, 4, 5]); // Mon to Fri
export const WINDOW: [number, number] = [9.5, 15.5]; // 9:30 to 3:30 in the creator's time zone
export const FIRST_PER_DAY = 12;
export const TOTAL_PER_DAY = 35;
export const FOLLOW_DAYS = [4, 10];
export const LEGACY_INBOX = "icloud"; // name used for sends that were made before inboxes were recorded (the iCloud mailbox)
export const HARD_CAP = 50; // no config can push one inbox past this per day

const FORMATTERS = new Map<string, Intl.DateTimeFormat>();
export function localParts(tz: string, d: Date | number = new Date()) {
  let f = FORMATTERS.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", hour: "numeric", minute: "numeric", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit" });
    FORMATTERS.set(tz, f);
  }
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]));
  const wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday);
  return { wd, hour: Number(p.hour) + Number(p.minute) / 60, date: `${p.year}-${p.month}-${p.day}` };
}

export function inWindow(tz: string, now: number, holidays: ReadonlySet<string> = new Set()) {
  const l = localParts(tz, now);
  return SEND_DAYS.has(l.wd) && !holidays.has(l.date) && l.hour >= WINDOW[0] && l.hour < WINDOW[1];
}

export function sendTimeLeftToday(tz: string, now: number, holidays: ReadonlySet<string> = new Set()) {
  const l = localParts(tz, now);
  return SEND_DAYS.has(l.wd) && !holidays.has(l.date) && l.hour < WINDOW[1];
}

// Dillon, 2026-11-22: a creator he has commented on gets their first email before one he hasn't.
export function warmFirst(a: Pick<SchedContact, "commented_at">, b: Pick<SchedContact, "commented_at">) {
  return Number(!a.commented_at) - Number(!b.commented_at); // stable sort keeps block and position order within each
}

/** Which step (1, 2, 3) this person is due for now, or null. Same rule in legacy and multi-inbox mode. */
export function dueStep(p: SchedContact, dnc: ReadonlySet<string>, now: number): number | null {
  if (p.decision !== "approve" || dnc.has(p.email)) return null;
  if (!p.sent.length) return p.status === "queued" ? 1 : null;
  if (p.status !== "sent" || p.sent.length >= 3) return null;
  const days = (now - p.sent[0].ts) / 86400000;
  return days >= FOLLOW_DAYS[p.sent.length - 1] ? p.sent.length + 1 : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Legacy single-mailbox decision (moved out of app/api/cron/outreach/route.ts, same behaviour)
// ---------------------------------------------------------------------------------------------------------------
export type QueueItem<C extends SchedContact = SchedContact> = { p: C; step: number };

/** Today's cap check and the ordered queue. `cap` is set when the daily total is used up. */
export function legacyQueue<C extends SchedContact>(people: C[], dnc: ReadonlySet<string>, now: number): { cap?: "total"; queue: QueueItem<C>[] } {
  const today = localParts(SENDER_TZ, now).date;
  const sentToday = people.flatMap((p) => p.sent).filter((s) => localParts(SENDER_TZ, s.ts).date === today);
  if (sentToday.length >= TOTAL_PER_DAY) return { cap: "total", queue: [] };
  const firstCap = sentToday.filter((s) => s.step === 1).length >= FIRST_PER_DAY;

  const warmWaiting = people.some((p) => dueStep(p, dnc, now) === 1 && p.commented_at && sendTimeLeftToday(p.tz, now));
  let queue = people.map((p) => ({ p, step: dueStep(p, dnc, now) }))
    .filter((x) => x.step && inWindow(x.p.tz, now) && !(x.step === 1 && warmWaiting && !x.p.commented_at)) as QueueItem<C>[];
  queue.sort((a, b) => b.step - a.step || warmFirst(a.p, b.p)); // follow-ups first so threads stay on schedule, then commented
  if (firstCap) queue = queue.filter((x) => x.step > 1);
  return { queue };
}

/** After the pre-send sync: the first queue entry that is still due for the same step. */
export function legacyNext<C extends SchedContact>(queue: QueueItem<C>[], dnc: ReadonlySet<string>, now: number) {
  return queue.find((x) => dueStep(x.p, dnc, now) === x.step);
}

// ---------------------------------------------------------------------------------------------------------------
// Multi-inbox config
// ---------------------------------------------------------------------------------------------------------------
export type InboxCfg = {
  name: string; address: string; domain: string; display_name: string;
  smtp_host: string; smtp_port: number; imap_host: string; imap_port: number; user: string; pass: string;
  send_start: string; daily_cap: number; ramp_start: number; ramp_step: number;
  enabled: boolean;
  /** Only sends follow-ups for threads it already started (the old iCloud mailbox). Never takes a new first email. */
  followOnly?: boolean;
  /** The old iCloud mailbox: sent through the legacy transport, read through the legacy reader. */
  legacy?: boolean;
};
export type MultiSettings = {
  max_per_tick: number; domain_cap: number; holidays: string[]; inbox_gap_min: [number, number]; day_ceiling: number;
  /** Most first emails (new creators) in one day across the new inboxes. Follow-ups are on top. */
  new_per_day: number;
  bounce_rate: number; min_sample: number; complaints: number; fail_streak: number;
};
export type MultiConfig = { inboxes: InboxCfg[]; settings: MultiSettings };

export const DEFAULT_HOLIDAYS = [
  "2026-12-24", "2026-12-25", "2026-12-28", "2026-12-31", "2027-01-01", "2027-02-15", "2027-05-24",
  "2027-05-31", "2027-07-01", "2027-07-05", "2027-09-06", "2027-10-11", "2027-11-11", "2027-11-25"];
export const DEFAULT_SETTINGS: MultiSettings = {
  max_per_tick: 2, domain_cap: 60, holidays: DEFAULT_HOLIDAYS, inbox_gap_min: [10, 25], day_ceiling: 60, new_per_day: 10,
  bounce_rate: 0.04, min_sample: 25, complaints: 2, fail_streak: 3,
};

export type EnvParse =
  | { mode: "legacy" }
  | { mode: "multi"; cfg: MultiConfig }
  | { mode: "invalid"; errors: string[] };

const INBOX_KEYS = new Set(["name", "address", "domain", "display_name", "smtp_host", "smtp_port", "imap_host", "imap_port", "user", "pass",
  "send_start", "daily_cap", "ramp_start", "ramp_step", "enabled"]);
const SETTINGS_KEYS = new Set(["max_per_tick", "domain_cap", "holidays", "inbox_gap_min", "day_ceiling", "new_per_day"]);

export function parseDate(s: unknown): string | null {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(s + "T00:00:00Z");
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s ? null : s;
}

function int(v: unknown, lo: number, hi: number): number | null {
  return typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi ? v : null;
}

/** Strict parse. Absent or blank OUTREACH_INBOXES means legacy mode. Anything else that is wrong is "invalid",
 *  never a silent fallback. Error text never contains a password. */
export function parseOutreachEnv(env: { OUTREACH_INBOXES?: string; OUTREACH_SETTINGS?: string }): EnvParse {
  const rawBoxes = (env.OUTREACH_INBOXES || "").trim();
  if (!rawBoxes) return { mode: "legacy" };
  const errors: string[] = [];
  let boxes: unknown;
  try { boxes = JSON.parse(rawBoxes); } catch { return { mode: "invalid", errors: ["OUTREACH_INBOXES is not valid JSON"] }; }
  if (!Array.isArray(boxes) || !boxes.length) return { mode: "invalid", errors: ["OUTREACH_INBOXES must be a JSON array with at least one inbox"] };

  const inboxes: InboxCfg[] = [];
  boxes.forEach((x, i) => {
    const tag = `inbox ${i + 1}${x && typeof x === "object" && typeof (x as { name?: unknown }).name === "string" ? ` (${(x as { name: string }).name})` : ""}`;
    if (!x || typeof x !== "object" || Array.isArray(x)) { errors.push(`${tag}: must be an object`); return; }
    const o = x as Record<string, unknown>;
    for (const k of Object.keys(o)) if (!INBOX_KEYS.has(k)) errors.push(`${tag}: unknown field "${k}"`);
    const str = (k: string, required = true) => {
      const v = o[k];
      if (v === undefined || v === null || v === "") { if (required) errors.push(`${tag}: missing ${k}`); return ""; }
      if (typeof v !== "string") { errors.push(`${tag}: ${k} must be text`); return ""; }
      return v.trim();
    };
    const num = (k: string, def: number, lo: number, hi: number) => {
      if (o[k] === undefined) return def;
      const v = int(o[k], lo, hi);
      if (v === null) { errors.push(`${tag}: ${k} must be a whole number from ${lo} to ${hi}`); return def; }
      return v;
    };
    const name = str("name");
    if (name && !/^[a-z0-9][a-z0-9_-]{0,30}$/i.test(name)) errors.push(`${tag}: name may only use letters, numbers, - and _`);
    if (name.toLowerCase() === LEGACY_INBOX) errors.push(`${tag}: the name "${LEGACY_INBOX}" is reserved`);
    const address = str("address").toLowerCase();
    if (address && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(address)) errors.push(`${tag}: address is not an email address`);
    const addrDomain = address.split("@")[1] || "";
    const domain = (str("domain", false).toLowerCase() || addrDomain);
    if (address && domain !== addrDomain) errors.push(`${tag}: domain ${domain} does not match address ${address}`);
    const sendStart = str("send_start");
    if (sendStart && !parseDate(sendStart)) errors.push(`${tag}: send_start must be a real date like 2027-01-18`);
    const display = str("display_name", false) || "WhatYouAte";
    if (/[<>\r\n"]/.test(display)) errors.push(`${tag}: display_name has characters that are not allowed`);
    if (o.enabled !== undefined && typeof o.enabled !== "boolean") errors.push(`${tag}: enabled must be true or false`);
    const smtp_host = str("smtp_host"), imap_host = str("imap_host"), user = str("user");
    const pass = typeof o.pass === "string" ? o.pass : "";
    if (!pass) errors.push(`${tag}: missing pass`);
    const cap = num("daily_cap", 35, 1, HARD_CAP);
    inboxes.push({
      name, address, domain, display_name: display, smtp_host, smtp_port: num("smtp_port", 587, 1, 65535), imap_host,
      imap_port: num("imap_port", 993, 1, 65535), user, pass, send_start: sendStart, daily_cap: cap,
      ramp_start: Math.min(num("ramp_start", 3, 1, HARD_CAP), cap), ramp_step: num("ramp_step", 1, 0, HARD_CAP),
      enabled: o.enabled !== false,
    });
  });
  const lower = inboxes.map((b) => b.name.toLowerCase());
  if (new Set(lower).size !== lower.length) errors.push("two inboxes share a name");
  if (new Set(inboxes.map((b) => b.address)).size !== inboxes.length) errors.push("two inboxes share an address");

  const settings: MultiSettings = { ...DEFAULT_SETTINGS, inbox_gap_min: [...DEFAULT_SETTINGS.inbox_gap_min] };
  const rawSettings = (env.OUTREACH_SETTINGS || "").trim();
  if (rawSettings) {
    let s: unknown;
    try { s = JSON.parse(rawSettings); } catch { s = undefined; errors.push("OUTREACH_SETTINGS is not valid JSON"); }
    if (s !== undefined) {
      if (!s || typeof s !== "object" || Array.isArray(s)) errors.push("OUTREACH_SETTINGS must be a JSON object");
      else {
        const o = s as Record<string, unknown>;
        for (const k of Object.keys(o)) if (!SETTINGS_KEYS.has(k)) errors.push(`OUTREACH_SETTINGS: unknown field "${k}"`);
        if (o.max_per_tick !== undefined) { const v = int(o.max_per_tick, 1, 4); if (v === null) errors.push("OUTREACH_SETTINGS: max_per_tick must be 1 to 4"); else settings.max_per_tick = v; }
        if (o.domain_cap !== undefined) { const v = int(o.domain_cap, 1, 500); if (v === null) errors.push("OUTREACH_SETTINGS: domain_cap must be 1 to 500"); else settings.domain_cap = v; }
        if (o.day_ceiling !== undefined) { const v = int(o.day_ceiling, 1, 500); if (v === null) errors.push("OUTREACH_SETTINGS: day_ceiling must be 1 to 500"); else settings.day_ceiling = v; }
        if (o.new_per_day !== undefined) { const v = int(o.new_per_day, 1, 100); if (v === null) errors.push("OUTREACH_SETTINGS: new_per_day must be 1 to 100"); else settings.new_per_day = v; }
        if (o.holidays !== undefined) {
          if (!Array.isArray(o.holidays) || o.holidays.some((h) => !parseDate(h))) errors.push("OUTREACH_SETTINGS: holidays must be a list of dates like 2026-12-25");
          else settings.holidays = o.holidays as string[];
        }
        if (o.inbox_gap_min !== undefined) {
          const g = o.inbox_gap_min;
          if (!Array.isArray(g) || g.length !== 2 || int(g[0], 1, 600) === null || int(g[1], 1, 600) === null || (g[0] as number) > (g[1] as number)) errors.push("OUTREACH_SETTINGS: inbox_gap_min must be [low, high] minutes");
          else settings.inbox_gap_min = [g[0] as number, g[1] as number];
        }
      }
    }
  }
  if (errors.length) return { mode: "invalid", errors };
  if (!inboxes.some((b) => b.enabled)) return { mode: "invalid", errors: ["every inbox has enabled: false"] };
  return { mode: "multi", cfg: { inboxes, settings } };
}

/** The old iCloud mailbox as a follow-up-only inbox, so threads already started there are finished from it. */
export function legacyFollowInbox(address: string, user = ""): InboxCfg {
  return {
    name: LEGACY_INBOX, address, domain: address.split("@")[1], display_name: "WhatYouAte", smtp_host: "smtp.mail.me.com", smtp_port: 587,
    imap_host: "imap.mail.me.com", imap_port: 993, user, pass: "", send_start: "2000-01-01", daily_cap: TOTAL_PER_DAY,
    ramp_start: TOTAL_PER_DAY, ramp_step: 0, enabled: true, followOnly: true, legacy: true,
  };
}

export function withLegacyFollow(cfg: MultiConfig, inbox: InboxCfg): MultiConfig {
  return { ...cfg, inboxes: [...cfg.inboxes, inbox] };
}

export function isGmailHost(host: string) {
  return /(^|\.)(gmail|googlemail|google)\.com$/i.test(host);
}

// ---------------------------------------------------------------------------------------------------------------
// Ramp, usage, eligibility
// ---------------------------------------------------------------------------------------------------------------
function dayNumber(date: string) {
  const [y, m, d] = date.split("-").map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86400000);
}

/** Ramped cap for a sender-local date: min(daily_cap, ramp_start + ramp_step * days since send_start); 0 before send_start. */
export function capFor(ib: InboxCfg, date: string) {
  const days = dayNumber(date) - dayNumber(ib.send_start);
  if (days < 0) return 0;
  return Math.min(ib.daily_cap, ib.ramp_start + ib.ramp_step * days);
}

export const inboxOf = (t: Sent) => t.inbox || LEGACY_INBOX;
export const threadInbox = (p: Pick<SchedContact, "sent">) => (p.sent.length ? inboxOf(p.sent[0]) : null);

export type InboxStateEntry = { fails: number; disabled: boolean; next_ok?: number };
export type InboxStateDoc = { inboxes: Record<string, InboxStateEntry>; meta: { tripped_at?: number; baseline?: number } };
export const emptyState = (): InboxStateDoc => ({ inboxes: {}, meta: {} });

/** Reads the inbox_state jsonb column leniently: missing, null or malformed all give an empty state. */
export function readState(raw: unknown): InboxStateDoc {
  const out = emptyState();
  if (!raw || typeof raw !== "object") return out;
  const r = raw as { inboxes?: Record<string, Partial<InboxStateEntry>>; meta?: InboxStateDoc["meta"] };
  for (const [k, v] of Object.entries(r.inboxes || {})) {
    if (v && typeof v === "object") out.inboxes[k] = { fails: Number(v.fails) || 0, disabled: v.disabled === true, ...(Number(v.next_ok) ? { next_ok: Number(v.next_ok) } : {}) };
  }
  if (r.meta && typeof r.meta === "object") {
    if (Number(r.meta.tripped_at)) out.meta.tripped_at = Number(r.meta.tripped_at);
    if (Number(r.meta.baseline)) out.meta.baseline = Number(r.meta.baseline);
  }
  return out;
}

export const stateOf = (st: InboxStateDoc, name: string): InboxStateEntry => (st.inboxes[name] ||= { fails: 0, disabled: false });

/** Same-inbox gap after a send at lastTs: a stable pseudo-random value in [low, high] minutes, so no stored state is needed. */
export function gapMs(lastTs: number, gap: [number, number]) {
  const lo = gap[0] * 60, span = (gap[1] - gap[0]) * 60 + 1;
  return (lo + (Math.floor(lastTs / 1000) % span)) * 1000;
}

type Usage = { byInbox: Map<string, number>; byDomain: Map<string, number>; first: number; last: Map<string, number> };

function usageFor(people: SchedContact[], cfg: MultiConfig, date: string): Usage {
  const dom = new Map(cfg.inboxes.map((i) => [i.name, i.domain]));
  const u: Usage = { byInbox: new Map(), byDomain: new Map(), first: 0, last: new Map() };
  for (const p of people) for (const t of p.sent) {
    const n = inboxOf(t);
    u.last.set(n, Math.max(u.last.get(n) || 0, t.ts));
    if (localParts(SENDER_TZ, t.ts).date !== date) continue;
    u.byInbox.set(n, (u.byInbox.get(n) || 0) + 1);
    const d = dom.get(n);
    if (d) u.byDomain.set(d, (u.byDomain.get(d) || 0) + 1);
    if (t.step === 1 && !(cfg.inboxes.find((i) => i.name === n)?.followOnly)) u.first++;
  }
  return u;
}

const active = (ib: InboxCfg, st: InboxStateDoc) => ib.enabled && !st.inboxes[ib.name]?.disabled;

/** Room to keep for owed follow-ups: each new thread owes two more emails (day 4 and day 10). */
export function followUpRoomOk(people: SchedContact[], cfg: MultiConfig, st: InboxStateDoc, dnc: ReadonlySet<string>, now: number, newThreads: number) {
  const holidays = new Set(cfg.settings.holidays);
  const start = dayNumber(localParts(SENDER_TZ, now).date);
  const real = cfg.inboxes.filter((i) => !i.followOnly && active(i, st));
  let room = 0;
  for (let k = 0; k <= 10; k++) {
    const day = new Date((start + k) * 86400000);
    const date = day.toISOString().slice(0, 10);
    const wd = day.getUTCDay();
    if (SEND_DAYS.has(wd) && !holidays.has(date)) room += Math.min(real.reduce((a, i) => a + capFor(i, date), 0), cfg.settings.day_ceiling);
  }
  const follow = new Set(cfg.inboxes.filter((i) => i.followOnly).map((i) => i.name));
  const owed = people.filter((p) => p.status === "sent" && p.sent.length && p.decision === "approve" && !dnc.has(p.email) && !follow.has(inboxOf(p.sent[0])))
    .reduce((a, p) => a + (3 - p.sent.length), 0);
  return owed + 2 * newThreads <= 0.8 * room;
}

export type Decision<C extends SchedContact = SchedContact> = { step: number; contact: C; inbox: InboxCfg };
export type Plan<C extends SchedContact = SchedContact> = { sends: Decision<C>[]; notes: string[] };

/** Which sends to make this tick (at most max_per_tick, each from a different inbox). Pure: no clock, database or randomness
 *  except the injected `now` and `rng`. */
export function planTick<C extends SchedContact>(a: {
  people: C[]; dnc: ReadonlySet<string>; cfg: MultiConfig; state: InboxStateDoc; now: number; rng?: () => number;
}): Plan<C> {
  const { people, dnc, cfg, state, now } = a;
  const rng = a.rng || Math.random;
  const notes: string[] = [];
  const holidays = new Set(cfg.settings.holidays);
  const date = localParts(SENDER_TZ, now).date;
  const use = usageFor(people, cfg, date);

  const raw = people.map((p) => ({ p, step: dueStep(p, dnc, now) })).filter((x): x is QueueItem<C> => !!x.step);
  const warmWaiting = raw.some((x) => x.step === 1 && x.p.commented_at && sendTimeLeftToday(x.p.tz, now, holidays));
  let queue = raw.filter((x) => inWindow(x.p.tz, now, holidays) && !(x.step === 1 && warmWaiting && !x.p.commented_at));
  queue.sort((x, y) => y.step - x.step || warmFirst(x.p, y.p));
  if (!queue.length) return { sends: [], notes };

  const real = cfg.inboxes.filter((i) => !i.followOnly && active(i, state));
  const totalCap = real.reduce((s, i) => s + capFor(i, date), 0);
  const followsDue = queue.filter((x) => x.step > 1).length;
  // The old 12-new-of-35 rule scaled to today's total, but never holding back new emails while no follow-up needs the room.
  const firstCap = Math.min(cfg.settings.new_per_day, Math.max(Math.ceil((totalCap * FIRST_PER_DAY) / TOTAL_PER_DAY), totalCap - followsDue));

  const eligible = () => cfg.inboxes.filter((ib) => {
    if (!active(ib, state)) return false;
    if ((use.byInbox.get(ib.name) || 0) >= capFor(ib, date)) return false;
    if ((use.byDomain.get(ib.domain) || 0) >= cfg.settings.domain_cap) return false;
    const last = use.last.get(ib.name) || 0;
    if (last && now < last + gapMs(last, cfg.settings.inbox_gap_min)) return false;
    if (now < (state.inboxes[ib.name]?.next_ok || 0)) return false;
    return true;
  });

  const sends: Decision<C>[] = [];
  let plannedFirsts = 0;
  for (let n = 0; n < cfg.settings.max_per_tick; n++) {
    const avail = new Map(eligible().map((i) => [i.name, i]));
    if (!avail.size || !queue.length) break;
    // spread today's remaining room across the rest of the window instead of bursting
    const need = [...avail.values()].reduce((s, i) => s + capFor(i, date) - (use.byInbox.get(i.name) || 0), 0);
    const ticksLeft = Math.max(1, (WINDOW[1] - localParts(queue[0].p.tz, now).hour) * 12);
    const pSend = Math.min(1, (1.2 * Math.min(need, queue.length)) / (ticksLeft * cfg.settings.max_per_tick));
    if (rng() > pSend) continue;

    let chosen: Decision<C> | null = null;
    let idx = -1;
    for (let i = 0; i < queue.length; i++) {
      const { p, step } = queue[i];
      if (step > 1) {
        const home = threadInbox(p)!;
        const ib = avail.get(home);
        if (!ib) {
          if (!cfg.inboxes.some((x) => x.name === home)) notes.push(`stuck: ${p.email} started on inbox "${home}", which is not configured`);
          continue; // its own inbox is capped, resting or disabled: wait, never switch inbox mid-thread
        }
        chosen = { step, contact: p, inbox: ib }; idx = i; break;
      }
      if (use.first >= firstCap) continue;
      if (!followUpRoomOk(people, cfg, state, dnc, now, plannedFirsts + 1)) continue; // keep the room for follow-ups already owed
      const names = [...avail.values()].filter((i) => !i.followOnly)
        .sort((x, y) => (use.byInbox.get(x.name) || 0) / Math.max(1, capFor(x, date)) - (use.byInbox.get(y.name) || 0) / Math.max(1, capFor(y, date)) || rng() - 0.5);
      if (!names.length) continue;
      chosen = { step, contact: p, inbox: names[0] }; idx = i; plannedFirsts++; break;
    }
    if (!chosen) break;
    sends.push(chosen);
    queue.splice(idx, 1);
    const nm = chosen.inbox.name;
    use.byInbox.set(nm, (use.byInbox.get(nm) || 0) + 1);
    use.byDomain.set(chosen.inbox.domain, (use.byDomain.get(chosen.inbox.domain) || 0) + 1);
    use.last.set(nm, now);
    if (chosen.step === 1) use.first++;
  }
  return { sends, notes: [...new Set(notes)] };
}

// ---------------------------------------------------------------------------------------------------------------
// Reply, bounce and complaint classification
// ---------------------------------------------------------------------------------------------------------------
const BOUNCE_SUBJ = /(delivery status notification|undeliver|returned mail|mail delivery (failed|subsystem)|delivery (has )?failed|failure notice|not delivered|could not be delivered|message blocked|\bblocked\b|\brejected\b|\bspam\b|\bpolicy\b)/i;
const DELAY_SUBJ = /(\(delay\)|\bdelayed\b|delay notification|will (keep )?try|still trying)/i;
const COMPLAINT_SUBJ = /(spam complaint|abuse report|marked as spam|reported as spam|feedback.loop|complaint)/i;
const COMPLAINT_BODY = /(spam complaint|abuse report|feedback loop|user complaint|(marked|reported) (this|the|your) (message|email|mail) as spam)/i;
const DAEMONS = /^(mailer-daemon|mailerdaemon|mail-daemon|postmaster)/;
const COMPLAINT_SENDERS = /^(abuse|complaints|fbl|feedback|arf)/;

export type MailLike = { from: string; subject: string; text: string; fullText: string; reportType: string };
export type MailKind = "complaint" | "bounce" | "delay" | null;

/** Flattens a parsed message: body text plus any delivery-status or attached original, which is where a bounce names its recipient. */
export function mailLike(m: ParsedMail): MailLike {
  const ct = m.headers.get("content-type") as { params?: Record<string, string> } | undefined;
  const parts = [m.text || ""];
  for (const att of m.attachments || []) {
    if (/^(message\/(delivery-status|rfc822|feedback-report)|text\/)/i.test(att.contentType || "")) parts.push(att.content.toString("utf8").slice(0, 20000));
  }
  return {
    from: (m.from?.value?.[0]?.address || "").toLowerCase(), subject: m.subject || "", text: m.text || "",
    fullText: parts.join("\n"), reportType: String(ct?.params?.["report-type"] || "").toLowerCase(),
  };
}

/** 'complaint', 'bounce', 'delay' or null. A known creator's own mail is never any of these. */
export function classifyMail(m: MailLike, knownSenders: ReadonlySet<string>): MailKind {
  if (knownSenders.has(m.from)) return null;
  const local = m.from.split("@")[0];
  const daemon = DAEMONS.test(local);
  if (m.reportType === "feedback-report" || COMPLAINT_SENDERS.test(local) || COMPLAINT_SUBJ.test(m.subject) ||
      ((daemon || m.reportType) && COMPLAINT_BODY.test(m.fullText.slice(0, 4000)))) return "complaint";
  if (DELAY_SUBJ.test(m.subject) && (daemon || m.reportType === "delivery-status")) return "delay";
  if (daemon || m.reportType === "delivery-status" || BOUNCE_SUBJ.test(m.subject)) return "bounce";
  return null;
}

/** Which contact a bounce or complaint is about: by our Message-ID in References, then in the body, then by address. */
export function findWho<C extends Pick<SchedContact, "email" | "sent">>(m: MailLike, refs: string, people: C[]): C | undefined {
  const ids = new Map<string, C>();
  for (const p of people) for (const s of p.sent) ids.set(s.id.replace(/[<>]/g, ""), p);
  for (const [mid, p] of ids) if (refs.includes(mid)) return p;
  for (const [mid, p] of ids) if (m.fullText.includes(mid)) return p;
  const body = m.fullText.toLowerCase();
  return people.find((p) => p.sent.length && body.includes(p.email));
}

// ---------------------------------------------------------------------------------------------------------------
// Trip-wire
// ---------------------------------------------------------------------------------------------------------------
/** Reasons to pause, judged on the last 60 sends made after the baseline (the last manual resume). */
export function tripwireReasons(people: SchedContact[], cfg: MultiConfig, st: InboxStateDoc): string[] {
  const base = st.meta.baseline || 0;
  const rows: { ts: number; last: boolean; p: SchedContact; t: Sent }[] = [];
  for (const p of people) p.sent.forEach((t, i) => { if (t.ts >= base) rows.push({ ts: t.ts, last: i === p.sent.length - 1, p, t }); });
  rows.sort((a, b) => a.ts - b.ts);
  const recent = rows.slice(-60);
  const n = recent.length;
  const bounced = recent.filter((r) => r.last && r.p.status === "bounced").length;
  const complaints = recent.filter((r) => r.t.complaint).length;
  const s = cfg.settings;
  const out: string[] = [];
  if (n >= s.min_sample && bounced / n > s.bounce_rate) out.push(`${bounced} bounces in the last ${n} sends (${((bounced / n) * 100).toFixed(1)}%, limit ${(s.bounce_rate * 100).toFixed(0)}%)`);
  if (complaints >= s.complaints) out.push(`${complaints} spam complaints in the last ${n} sends (limit ${s.complaints})`);
  for (const [name, v] of Object.entries(st.inboxes)) if (v.fails >= s.fail_streak) out.push(`inbox ${name} failed to send ${v.fails} times in a row`);
  return out;
}

/** The pause is set by hand in the owner page. The first tick after that, forget the sends so far when judging the trip-wire. */
export function noteResume(st: InboxStateDoc, paused: boolean, now: number): boolean {
  if (paused || !st.meta.tripped_at || (st.meta.baseline || 0) >= st.meta.tripped_at) return false;
  st.meta.baseline = now;
  for (const v of Object.values(st.inboxes)) v.fails = 0;
  return true;
}

/** Records a failed send. Returns the reason to trip when the streak limit is reached (and disables that inbox). */
export function recordFailure(st: InboxStateDoc, cfg: MultiConfig, name: string, now: number): string | null {
  const s = stateOf(st, name);
  s.fails += 1;
  s.next_ok = now + 10 * 60000;
  if (s.fails >= cfg.settings.fail_streak) {
    s.disabled = true;
    return `inbox ${name} failed to send ${s.fails} times in a row and is now disabled`;
  }
  return null;
}

export function recordSuccess(st: InboxStateDoc, name: string) {
  const s = st.inboxes[name];
  if (s) { s.fails = 0; delete s.next_ok; }
}

export function scrub(text: string, secrets: string[]) {
  let out = text;
  for (const s of secrets) if (s && s.length >= 4) out = out.split(s).join("***");
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Running a plan (shared by the cron and the simulation, which supply the side effects)
// ---------------------------------------------------------------------------------------------------------------
export type SendDeps<C extends SchedContact> = {
  send(d: Decision<C>): Promise<string>; // sends one email, returns the Message-ID, throws on failure
  save(p: C, sent: Sent[], status: string): Promise<string | null>; // stores the new state, returns an error message or null
  trip(reasons: string[]): Promise<void>; // pauses sending
  persist(): Promise<void>; // saves the inbox state
  paused(): boolean;
  log(line: string): void;
  now(): number;
  secrets: string[];
};

/** Sends each decision in order. A failed send is counted against its inbox (3 in a row disables it and pauses); a send
 *  that cannot be recorded pauses sending so nothing can go out twice. Returns how many emails went out. */
export async function executeSends<C extends SchedContact>(sends: Decision<C>[], cfg: MultiConfig, st: InboxStateDoc, deps: SendDeps<C>) {
  let ok = 0;
  for (const d of sends) {
    if (deps.paused()) break;
    const { contact: p, step, inbox } = d;
    let id: string;
    try {
      id = await deps.send(d);
    } catch (e) {
      deps.log(`send failed from ${inbox.name}: ${scrub((e as Error).message || "error", deps.secrets).slice(0, 200)}`);
      const reason = recordFailure(st, cfg, inbox.name, deps.now());
      await deps.persist();
      if (reason) await deps.trip([reason]);
      continue;
    }
    recordSuccess(st, inbox.name);
    const sent = [...p.sent, { step, id, ts: deps.now(), inbox: inbox.name }];
    const status = step < 3 ? "sent" : "done";
    const err = await deps.save(p, sent, status);
    if (err) {
      deps.log(`ALERT: sent email ${step} to ${p.email} but could not record it: ${err}`);
      await deps.trip([`could not save a sent email for ${p.email} (${err}), paused so nothing goes out twice`]);
      break;
    }
    p.sent = sent; p.status = status;
    deps.log(`sent email ${step} to ${p.email} from ${inbox.name}`);
    ok++;
  }
  return ok;
}
