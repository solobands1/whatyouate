import { localParts, type InboxCfg, type MultiConfig, type SchedContact, DEFAULT_SETTINGS, emptyState } from "../../lib/server/outreach_schedule.ts";

/** Epoch ms for a wall-clock time in a time zone. */
export function at(date: string, hhmm: string, tz = "America/Toronto") {
  const [y, mo, d] = date.split("-").map(Number);
  const [h, mi] = hhmm.split(":").map(Number);
  const target = Date.UTC(y, mo - 1, d, h, mi);
  let ts = target;
  for (let i = 0; i < 3; i++) {
    const lp = localParts(tz, ts);
    const [ly, lm, ld] = lp.date.split("-").map(Number);
    const local = Date.UTC(ly, lm - 1, ld) + Math.round(lp.hour * 60) * 60000;
    ts -= local - target;
  }
  return ts;
}

export function addDays(date: string, n: number) {
  return new Date(Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10) + n)).toISOString().slice(0, 10);
}

/** Never skips the spread gate, so decisions can be asserted exactly. */
export const never = () => 0;

export function inbox(name: string, over: Partial<InboxCfg> = {}): InboxCfg {
  const n = Number(name.replace(/\D/g, "")) || 1;
  return {
    name, address: `dillon@wya-${n}.example`, domain: `wya-${n}.example`, display_name: "WhatYouAte",
    smtp_host: "smtp.gmail.com", smtp_port: 587, imap_host: "imap.gmail.com", imap_port: 993, user: `dillon@wya-${n}.example`, pass: "secret-pass-" + n,
    send_start: "2026-01-01", daily_cap: 35, ramp_start: 3, ramp_step: 1, enabled: true, ...over,
  };
}

export function cfgOf(n = 3, over: Partial<InboxCfg> = {}, settings: Partial<typeof DEFAULT_SETTINGS> = {}): MultiConfig {
  return { inboxes: Array.from({ length: n }, (_, i) => inbox(`ib${i + 1}`, over)), settings: { ...DEFAULT_SETTINGS, new_per_day: 100, ...settings } };
}

export function contact(i: number, over: Partial<SchedContact> = {}): SchedContact {
  return { id: `id${i}`, first_name: "Alex", email: `c${i}@example.test`, tz: "America/Toronto", decision: "approve", status: "queued", sent: [], commented_at: null, ...over };
}

export const MON = "2026-12-14"; // a Monday
export { emptyState };
