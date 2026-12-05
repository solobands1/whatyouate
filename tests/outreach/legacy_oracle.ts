// A verbatim copy of the decision logic in app/api/cron/outreach/route.ts at commit 5f37fe7 (before multi-inbox), with only
// "now" made a parameter. The equivalence test compares the new legacy path with this.
type P = { email: string; tz: string; decision: string; status: string; sent: { step: number; id: string; ts: number }[]; commented_at?: string | null };
let NOW = Date.now();

const SEND_DAYS = new Set([1, 2, 3, 4, 5]);
const WINDOW: [number, number] = [9.5, 15.5];
const FIRST_PER_DAY = 12;
const TOTAL_PER_DAY = 35;
const FOLLOW_DAYS = [4, 10];

function localParts(tz: string, d = new Date(NOW)) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", hour: "numeric", minute: "numeric", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit" })
      .formatToParts(d).map((x) => [x.type, x.value]),
  );
  const wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday);
  return { wd, hour: Number(p.hour) + Number(p.minute) / 60, date: `${p.year}-${p.month}-${p.day}` };
}
function inWindow(tz: string) {
  const l = localParts(tz);
  return SEND_DAYS.has(l.wd) && l.hour >= WINDOW[0] && l.hour < WINDOW[1];
}
function warmFirst(a: P, b: P) {
  return Number(!a.commented_at) - Number(!b.commented_at);
}
function sendTimeLeftToday(tz: string) {
  const l = localParts(tz);
  return SEND_DAYS.has(l.wd) && l.hour < WINDOW[1];
}
function due(p: P, dnc: Set<string>): number | null {
  if (p.decision !== "approve" || dnc.has(p.email)) return null;
  if (!p.sent.length) return p.status === "queued" ? 1 : null;
  if (p.status !== "sent" || p.sent.length >= 3) return null;
  const days = (NOW - p.sent[0].ts) / 86400000;
  return days >= FOLLOW_DAYS[p.sent.length - 1] ? p.sent.length + 1 : null;
}

/** Returns what the old route would send now: {email, step}, "cap", or null. */
export function oracle(people: P[], dnc: Set<string>, now: number): { email: string; step: number } | "cap" | null {
  NOW = now;
  const today = localParts("America/Toronto").date;
  const sentToday = people.flatMap((p) => p.sent).filter((s) => localParts("America/Toronto", new Date(s.ts)).date === today);
  if (sentToday.length >= TOTAL_PER_DAY) return "cap";
  const firstCap = sentToday.filter((s) => s.step === 1).length >= FIRST_PER_DAY;

  const warmWaiting = people.some((p) => due(p, dnc) === 1 && p.commented_at && sendTimeLeftToday(p.tz));
  let queue = people.map((p) => ({ p, step: due(p, dnc) }))
    .filter((x) => x.step && inWindow(x.p.tz) && !(x.step === 1 && warmWaiting && !x.p.commented_at)) as { p: P; step: number }[];
  queue.sort((a, b) => b.step - a.step || warmFirst(a.p, b.p));
  if (firstCap) queue = queue.filter((x) => x.step > 1);
  if (!queue.length) return null;
  const next = queue.find((x) => due(x.p, dnc) === x.step);
  return next ? { email: next.p.email, step: next.step } : null;
}
