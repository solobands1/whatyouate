import nodemailer from "nodemailer";
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import type { SupabaseClient } from "@supabase/supabase-js";
import { classifyMail, findWho, isGmailHost, LEGACY_INBOX, mailLike, scrub, type InboxCfg } from "./outreach_schedule";

// Creator outreach email: the three messages, the signature, and sending/reading through iCloud (contact@whatyouate.app
// is an iCloud+ custom-domain address on the owner's Apple ID). The schedule lives in app/api/cron/outreach.

export const FROM_ADDR = "contact@whatyouate.app";
const FROM = `WhatYouAte <${FROM_ADDR}>`;
export const OWNER_EMAIL = "s4fe.dev@icloud.com"; // daily preview + Friday summary (Dillon, 2026-11-16: not the gmail)
const ICLOUD_USER = () => process.env.ICLOUD_MAIL_USER || "";
const ICLOUD_PASS = () => process.env.ICLOUD_APP_PASSWORD || "";
const FONT = "-apple-system, BlinkMacSystemFont, 'Helvetica Neue', Helvetica, Arial, sans-serif";
const APP_STORE = "https://apps.apple.com/app/id6762287393";

export type Sent = { step: number; id: string; ts: number; inbox?: string; complaint?: boolean }; // inbox: which mailbox sent it (multi-inbox mode)
export type Contact = {
  id: string; first_name: string; email: string; instagram: string; tiktok: string;
  currency: "USD" | "CAD"; tz: string; hook: string; decision: string; status: string; sent: Sent[]; auto_reply: boolean;
  commented_at?: string | null; // when the owner commented on the creator's latest post (first emails go to these first)
};

const PER_SUB = { USD: "$3.30 USD", CAD: "$4.50 CAD" } as const;
const FOOTER = ['Not interested? Reply "no thanks" and I won\'t email again.', "Integrity Stack Inc., 18 King St E, Suite 1400, Toronto, ON M5C 1C4"];
const TEXT_SIG = "Dillon\nFounder, WhatYouAte\nwhatyouate.app\ncontact@whatyouate.app";

export function subject(c: Pick<Contact, "first_name">) {
  return `${c.first_name} - WhatYouAte`;
}

export function paragraphs(step: number, c: Pick<Contact, "first_name" | "currency" | "hook">): string[] {
  if (step === 1)
    return [
      `Hi ${c.first_name},`,
      "I'm Dillon, founder of WhatYouAte, a food and mood journal. You log what you eat and how your day went, and it shows " +
        "what lines up over time. I made it because I struggle with my own gut health and energy.",
      c.hook,
      "I'd love to have you in our creator program. It's free to join with no set number of posts. You get the full app free " +
        `plus 30% of every subscription you bring in (about ${PER_SUB[c.currency]} a month each), and your followers get their ` +
        "first month free with your code.",
      "Would you be open to giving it a try? Everything's at whatyouate.app/creators.",
      "Thanks,",
    ];
  if (step === 2)
    return [`Hi ${c.first_name}, just bumping this in case it got buried. Want me to send you a free code for the full app so you can try it first?`, "Thanks,"];
  return [
    `Hi ${c.first_name}, last one from me so I don't crowd your inbox. If the creator program is ever a fit, everything's at ` +
      "whatyouate.app/creators. Either way, keep doing what you're doing.",
    "Take care,",
  ];
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const SIGNATURE_HTML = `
<table cellpadding="0" cellspacing="0" border="0" style="margin-top:22px;border-collapse:collapse;font-family:${FONT};">
  <tr>
    <td style="padding:0 14px 0 0;vertical-align:middle;">
      <img src="https://whatyouate.app/icon-512.png" width="52" height="52" alt="WhatYouAte" style="display:block;width:52px;height:52px;border-radius:12px;border:0;">
    </td>
    <td style="padding:2px 0 2px 14px;vertical-align:middle;border-left:2px solid #DCE8FB;">
      <div style="font-size:15px;line-height:20px;font-weight:600;color:#1F2937;">Dillon</div>
      <div style="font-size:13px;line-height:18px;color:#5A6B85;">Founder, WhatYouAte</div>
      <div style="font-size:13px;line-height:19px;margin-top:3px;">
        <a href="https://whatyouate.app" style="color:#3F7FD6;text-decoration:none;">whatyouate.app</a>
        <span style="color:#B8C4D6;">&nbsp;|&nbsp;</span>
        <a href="mailto:contact@whatyouate.app" style="color:#3F7FD6;text-decoration:none;">contact@whatyouate.app</a>
      </div>
      <div style="font-size:12px;line-height:18px;margin-top:2px;">
        <a href="${APP_STORE}" style="color:#5A6B85;text-decoration:none;">Free on the App Store &rsaquo;</a>
      </div>
    </td>
  </tr>
</table>`.trim();

export function bodyText(step: number, c: Pick<Contact, "first_name" | "currency" | "hook">) {
  return paragraphs(step, c).join("\n\n") + "\n" + TEXT_SIG + "\n\n\n" + FOOTER.join("\n");
}

// No font, size or colour on the message itself, so it shows in the reader's default font like a hand-typed email.
// Only the signature and the small footer are styled.
export function bodyHtml(step: number, c: Pick<Contact, "first_name" | "currency" | "hook">, quoted = "") {
  const ps = paragraphs(step, c)
    .map((p) => esc(p).replace("whatyouate.app/creators", '<a href="https://whatyouate.app/creators">whatyouate.app/creators</a>'))
    .map((p, i, a) => `<p style="margin:0 0 ${i === a.length - 1 ? 0 : 14}px 0;">${p}</p>`)
    .join("");
  return (
    `<div dir="auto">${ps}${SIGNATURE_HTML}` +
    `<p style="margin:26px 0 0 0;font-size:11px;line-height:16px;color:#9AA5B5;">${FOOTER.map(esc).join("<br>")}</p>${quoted}</div>`
  );
}

// A mailbox other than the legacy iCloud one (multi-inbox mode). The legacy iCloud inbox has `legacy: true` or no value at all.
export type Mailbox = Pick<InboxCfg, "name" | "address" | "domain" | "display_name" | "smtp_host" | "smtp_port" | "imap_host" | "imap_port" | "user" | "pass">;
const isCustom = (b?: Partial<InboxCfg> | null): b is Mailbox => !!b && !b.legacy && b.name !== LEGACY_INBOX && !!b.smtp_host;

function transport(box?: Mailbox | null) {
  if (box) {
    return nodemailer.createTransport({
      host: box.smtp_host, port: box.smtp_port, secure: box.smtp_port === 465, requireTLS: box.smtp_port !== 465,
      auth: { user: box.user, pass: box.pass },
    });
  }
  return nodemailer.createTransport({
    host: "smtp.mail.me.com", port: 587, secure: false, requireTLS: true,
    auth: { user: ICLOUD_USER(), pass: ICLOUD_PASS() },
  });
}

async function imap(box?: Mailbox | null) {
  const client = box
    ? new ImapFlow({ host: box.imap_host, port: box.imap_port, secure: box.imap_port !== 143, auth: { user: box.user, pass: box.pass }, logger: false })
    : new ImapFlow({ host: "imap.mail.me.com", port: 993, secure: true, auth: { user: ICLOUD_USER(), pass: ICLOUD_PASS() }, logger: false });
  if (box) client.on("error", () => {}); // a dropped connection must not crash the cron; the awaited call reports it
  await client.connect();
  return client;
}

function msgId(domain = "whatyouate.app") {
  return `<${Date.now().toString(36)}.${Math.random().toString(36).slice(2, 12)}@${domain}>`;
}

/** Send one email of the sequence (step 1, 2 or 3) and keep a copy in Sent. Returns the Message-ID.
 *  With no `inbox` this is the legacy iCloud sender, byte for byte as before. With an inbox (multi-inbox mode) it sends
 *  through that inbox: From, Reply-To, Message-ID domain, SMTP and List-Unsubscribe all use it. */
export async function sendStep(c: Pick<Contact, "first_name" | "email" | "currency" | "hook">, step: number, thread: Sent[], inbox?: Partial<InboxCfg> | null) {
  const box = isCustom(inbox) ? inbox : null;
  const fromAddr = box ? box.address : FROM_ADDR;
  const fromHeader = box ? `${box.display_name} <${box.address}>` : FROM;
  const id = msgId(box?.domain);
  let text = bodyText(step, c);
  let quoted = "";
  const headers: Record<string, string> = {};
  if (step > 1 && thread.length) {
    headers["In-Reply-To"] = thread[thread.length - 1].id;
    headers["References"] = thread.map((t) => t.id).join(" ");
    const when = new Intl.DateTimeFormat("en-US", { timeZone: "America/Toronto", weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(thread[0].ts));
    text += `\n\nOn ${when}, WhatYouAte <${fromAddr}> wrote:\n` + bodyText(1, c).split("\n").map((l) => (l ? "> " + l : ">")).join("\n");
    // a plain grey block, not a cite blockquote (iPhone Mail colours those purple)
    quoted = `<div style="margin-top:24px;color:#666666;font-size:13px;line-height:19px;">On ${esc(when)}, WhatYouAte &lt;${fromAddr}&gt; wrote:</div>` +
      `<div style="margin:8px 0 0 0;padding-left:12px;border-left:2px solid #DDDDDD;">${bodyHtml(1, c)}</div>`;
  }
  if (box) headers["List-Unsubscribe"] = `<mailto:${box.address}?subject=unsubscribe>`;
  const t = transport(box);
  const opts = {
    from: fromHeader, to: c.email, replyTo: fromAddr, messageId: id, headers,
    subject: step === 1 ? subject(c) : "Re: " + subject(c), text, html: bodyHtml(step, c, quoted),
  };
  await t.sendMail(opts);
  if (box && isGmailHost(box.smtp_host)) return id; // Google keeps its own copy of what it sends
  try {
    // build the same message as raw bytes and save it to Sent so it shows in Mail like a normal email
    const raw = await new Promise<Buffer>((res, rej) =>
      nodemailer.createTransport({ streamTransport: true, buffer: true }).sendMail(opts, (e, info) => (e ? rej(e) : res(info.message as Buffer))));
    const mb = await imap(box);
    await mb.append(sentFolder(box), raw, ["\\Seen"]);
    await mb.logout();
  } catch (e) {
    console.log("[outreach] could not save to Sent", (e as Error).message);
  }
  return id;
}

/** An approved reply with the same signature as the outreach emails. The signature already carries the name, so a
 *  "Dillon" typed at the end of the reply is dropped and the name appears once. */
export function replyBodies(text: string, fromAddr: string) {
  let body = text.replace(/\r\n/g, "\n").trimEnd().replace(/\n+[ \t]*[-–]?[ \t]*Dillon[ \t]*$/i, "").trimEnd();
  // Every reply closes with "Thanks," (owner, 2026-12-10) unless it already ends with its own sign-off.
  if (!/\n[ \t]*(thanks|thanks so much|thank you|many thanks|best|best regards|regards|kind regards|warm regards|cheers|take care|talk soon)[ \t]*[,!.]?$/i.test(body)) body += "\n\nThanks,";
  const html = body.split(/\n{2,}/)
    .map((p) => esc(p).replace(/(?:https:\/\/[^\s<]+[^\s<.,)!?]|(?<![\/@.\w])whatyouate\.app\/creators)/g,
      (u) => `<a href="${u.startsWith("https://") ? u : "https://" + u}">${u}</a>`))
    .map((p) => `<p style="margin:0 0 14px 0;">${p.replace(/\n/g, "<br>")}</p>`)
    .join("");
  return {
    text: body + "\n\n" + TEXT_SIG.split(FROM_ADDR).join(fromAddr),
    html: `<div dir="auto">${html}${SIGNATURE_HTML.split(FROM_ADDR).join(fromAddr)}</div>`,
  };
}

/** Send the owner's approved answer to a creator's reply, in the same thread, from the inbox that emailed them.
 *  With no `inbox` it goes through the legacy iCloud mailbox (threads started before multi-inbox mode). Returns the Message-ID. */
export async function sendReply(c: Pick<Contact, "email">, text: string, re: { subject: string; messageId: string }, thread: Sent[], inbox?: Partial<InboxCfg> | null) {
  const box = isCustom(inbox) ? inbox : null;
  const fromAddr = box ? box.address : FROM_ADDR;
  const fromHeader = box ? `${box.display_name} <${box.address}>` : FROM;
  const id = msgId(box?.domain);
  const theirs = re.messageId.startsWith("<") ? re.messageId : `<${re.messageId}>`;
  const headers: Record<string, string> = { "In-Reply-To": theirs, References: [...thread.map((t) => t.id), theirs].join(" ") };
  if (box) headers["List-Unsubscribe"] = `<mailto:${box.address}?subject=unsubscribe>`;
  const opts = { from: fromHeader, to: c.email, replyTo: fromAddr, messageId: id, headers, subject: /^re:/i.test(re.subject) ? re.subject : "Re: " + (re.subject || "Hello"), ...replyBodies(text, fromAddr) };
  await transport(box).sendMail(opts);
  if (box && isGmailHost(box.smtp_host)) return id;
  try {
    const raw = await new Promise<Buffer>((res, rej) =>
      nodemailer.createTransport({ streamTransport: true, buffer: true }).sendMail(opts, (e, info) => (e ? rej(e) : res(info.message as Buffer))));
    const mb = await imap(box);
    await mb.append(sentFolder(box), raw, ["\\Seen"]);
    await mb.logout();
  } catch (e) {
    console.log("[outreach] could not save reply to Sent", (e as Error).message);
  }
  return id;
}

/** Replies the owner approved on the Outreach page (state 'sending'). Claims each row first so two runs can never send the
 *  same one twice, sends it, then marks it answered. A failure is saved as 'send_failed' with the reason, never retried by itself. */
export async function sendApprovedReplies(db: SupabaseClient, people: Contact[], boxes: Mailbox[] | undefined, log: string[]) {
  const { data: rows, error } = await db.from("outreach_replies").select("*").eq("state", "sending").is("send_error", null).order("approved_at").limit(3);
  if (error || !rows?.length) return;
  for (const r of rows) {
    const claim = await db.from("outreach_replies").update({ send_error: "sending" }).eq("id", r.id).eq("state", "sending").is("send_error", null).select("id");
    if (claim.error || !claim.data?.length) continue;
    const p = people.find((x) => x.id === r.contact_id);
    const fail = async (why: string) => {
      await db.from("outreach_replies").update({ state: "send_failed", send_error: why.slice(0, 300) }).eq("id", r.id);
      log.push(`reply to ${p?.first_name || "a creator"} failed: ${why.slice(0, 160)}`);
    };
    if (!p) { await fail("creator not found"); continue; }
    if (p.status === "opted_out" || p.status === "bounced") { await fail("they opted out or bounced, so nothing was sent"); continue; }
    const text = String(r.approved_text || "").trim();
    if (!text) { await fail("no reply text"); continue; }
    const inboxName = p.sent.length ? p.sent[0].inbox || LEGACY_INBOX : null;
    const box = boxes ? boxes.find((b) => b.name === inboxName) : undefined;
    if (boxes && inboxName && inboxName !== LEGACY_INBOX && !box) { await fail(`the inbox that emailed them (${inboxName}) is not set up`); continue; }
    try {
      await sendReply(p, text, { subject: String(r.subject || ""), messageId: String(r.message_id || "") }, p.sent, box && box.name !== LEGACY_INBOX ? box : null);
      const now = new Date().toISOString();
      await db.from("outreach_replies").update({ state: "answered", answered_at: now, sent_at: now, send_error: null }).eq("id", r.id);
      log.push(`sent your reply to ${p.first_name}`);
    } catch (e) {
      await fail(scrub((e as Error).message || "send failed", box ? [box.pass, box.user] : []));
    }
  }
}

export async function sendOwner(subjectLine: string, text: string) {
  await transport().sendMail({ from: FROM, to: OWNER_EMAIL, subject: subjectLine, text });
}

const AUTO_SUBJ = /^(automatic reply|auto(matic)?[- ]?reply|out of (the )?office|ooo\b|away from|on vacation|autoreply)/i;
// Some inboxes send a "thank you for reaching out" note with no auto-reply headers and a plain "Re:" subject. It counts
// as automatic only if it also lands within 2 minutes of one of our sends, which a person's reply would not.
const CANNED_ACK = /^\W*(?:(?:hi|hello|hey)\b[^\n]{0,40}?[!,.]\s*)?thank(?:s| you) (?:so much )?for (?:reaching out|contacting|getting in touch|your (?:message|e-?mail|inquiry))/i;
const INSTANT_MS = 2 * 60000;

export function isInstantAck(body: string, arrived: Date | undefined, sent: Sent[]) {
  if (!arrived || !CANNED_ACK.test(body.trim()) || /\bdillon\b/i.test(body.trim().slice(0, 80))) return false; // a canned note never knows the name
  return sent.some((s) => arrived.getTime() - s.ts > -30000 && arrived.getTime() - s.ts < INSTANT_MS);
}

const NO_THANKS = /\b(no thanks|no thank you|not interested|unsubscribe|remove me|stop emailing|please stop|take me off)\b/i;

// ---- Replies for the owner's "Needs your reply" list (outreach_replies.sql) ----------------------------------------
export type ReplyKind = "interested" | "pay" | "question" | "decline" | "other";
const PAY_STRICT = /(\$\s?\d|\b(my rates?|rates? (are|is)|per (post|video|reel)|rate card|media kit)\b)/i;
const PAY_WEAK = /\b(paid|pay you|sponsor(ed|ship)?|budget|compensat\w*|fee|fees)\b/i;
const DECLINE = /\b(not interested|no thanks|no thank you|not something (that )?i (need|want|use)|not a (good |right )?fit|not right now|not at the moment|pass on this|unsubscribe|remove me|stop emailing|please stop|take me off)\b|thank you for the offer,? but|\b(i|we) (will|have to|must|am going to|are going to) (pass|decline)\b/i;
const INTERESTED = /\b(interested|sounds (good|great|interesting)|love to|tell me more|sign me up|count me in|how does (it|this) work|send (me )?(the|a) (code|link))\b/i;

export function classifyReply(text: string): ReplyKind {
  if (PAY_STRICT.test(text)) return "pay";
  if (DECLINE.test(text)) return "decline";
  if (PAY_WEAK.test(text)) return "pay";
  if (INTERESTED.test(text)) return "interested";
  if (text.includes("?")) return "question";
  return "other";
}

/** A starting point in Dillon's voice for the common cases. Null means "write your own". */
export function suggestedReply(kind: ReplyKind, first: string): string | null {
  if (kind === "pay") {
    return `Hi ${first},\n\nThanks for sharing your rates. Paid posts aren't something we're doing right now, but the affiliate option is open any time, with no cost or commitment. You'd get the full app free plus 30% of every subscription that comes in through your code.\n\nDillon`;
  }
  if (kind === "interested") {
    return `Hi ${first},\n\nThanks for getting back to me! You can join at whatyouate.app/creators. It takes about a minute and gives you your own code. The full app is free for you, and here's the link if you'd like to try it first: ${APP_STORE}\n\nDillon`;
  }
  return null;
}

/** What the person wrote, without the quoted thread underneath. */
export function ownText(body: string) {
  const lines = body.split(/\r?\n/);
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^>/.test(l) || /^-{2,}\s*(original message|forwarded)/i.test(l)) break;
    if (/^On .{3,}/.test(l) && (/wrote:\s*$/i.test(l) || /wrote:\s*$/i.test(lines[i + 1] || ""))) break;
    out.push(l);
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, 700);
}

const GMAIL_SPAM = "[Gmail]/Spam";
const GMAIL_SENT = "[Gmail]/Sent Mail";
const isPrivateEmail = (h?: string) => /(^|\.)privateemail\.com$/i.test(h || "");
/** Folder names differ by provider: iCloud "Junk" and "Sent Messages", Gmail "[Gmail]/...", Namecheap Private Email "Spam" and "Sent". */
const sentFolder = (box?: { imap_host: string } | null) => (box && isGmailHost(box.imap_host) ? GMAIL_SENT : box && isPrivateEmail(box.imap_host) ? "Sent" : "Sent Messages");
const spamFolder = (box?: { imap_host: string } | null) => (box && isGmailHost(box.imap_host) ? GMAIL_SPAM : box && isPrivateEmail(box.imap_host) ? "Spam" : "Junk");

/** Read new mail in Inbox and Junk and update statuses: replies, no thanks, bounces. Auto-replies are ignored.
 *  With no `boxes` this reads the one legacy iCloud mailbox exactly as before. With boxes (multi-inbox mode) it reads every
 *  one of them (Inbox and Junk/Spam, plus Sent for the answered check), also detects bounces and spam complaints, and
 *  an unreadable inbox is logged and skipped so the others still sync. */
export async function syncReplies(db: SupabaseClient, people: Contact[], boxes?: Mailbox[]) {
  const sent = people.filter((p) => p.sent.length);
  if (!sent.length) return [];
  const changes: string[] = [];
  if (!boxes) {
    await syncBox(db, people, null, changes);
    return changes;
  }
  for (const box of boxes) {
    try {
      await syncBox(db, people, box, changes);
    } catch (e) {
      changes.push(`sync error (${box.name}): ${scrub((e as Error).message || "failed", [box.pass])}`);
    }
  }
  return changes;
}

async function syncBox(db: SupabaseClient, people: Contact[], mb: Mailbox | null, changes: string[]) {
  const multi = !!mb;
  const sent = people.filter((p) => p.sent.length);
  const byId = new Map<string, Contact>();
  for (const p of sent) for (const s of p.sent) byId.set(s.id.replace(/[<>]/g, ""), p);
  const byEmail = new Map(sent.map((p) => [p.email, p]));
  // legacy: everything sent so far. multi: this inbox's own sends (replies come back to the inbox that sent), plus a day.
  const mine = mb ? sent.filter((p) => p.sent.some((s) => (s.inbox || LEGACY_INBOX) === mb.name)) : sent;
  if (!mine.length) return;
  const firstTs = mb ? Math.min(...mine.flatMap((p) => p.sent.filter((s) => (s.inbox || LEGACY_INBOX) === mb.name).map((s) => s.ts))) : Math.min(...sent.map((p) => p.sent[0].ts));
  const since = new Date(firstTs - 86400000);
  const gmail = !!mb && isGmailHost(mb.imap_host);
  const folders = ["INBOX", spamFolder(mb)];
  const client = await imap(mb);
  try {
    for (const box of folders) {
      const lock = await client.getMailboxLock(box).catch(() => null);
      if (!lock) continue;
      try {
        const uids = (await client.search({ since }, { uid: true })) || [];
        if (!uids.length) continue;
        for await (const m of client.fetch(uids, { source: true }, { uid: true })) {
          if (!m.source) continue;
          const mail = await simpleParser(m.source);
          const from = (mail.from?.value?.[0]?.address || "").toLowerCase();
          const refs = [mail.inReplyTo || "", ...(Array.isArray(mail.references) ? mail.references : [mail.references || ""])].join(" ");
          const textBody = mail.text || "";
          let who: Contact | undefined;
          for (const [mid, p] of byId) if (refs.includes(mid)) { who = p; break; }
          const subj = (mail.subject || "").replace(/^(re|fwd?):\s*/i, "");
          if (multi) {
            // multi-inbox mode: complaints, bounces (incl. delivery-status reports, blocked, rejected, policy), delay notices
            const like = mailLike(mail);
            const kind = classifyMail(like, new Set(byEmail.keys()));
            if (kind === "delay") continue;
            if (kind === "complaint" || kind === "bounce") {
              const target = findWho(like, refs, sent);
              if (!target) { changes.push(`unmatched ${kind} in ${mb!.name}`); continue; }
              const now = new Date().toISOString();
              if (kind === "complaint") {
                if (target.status === "opted_out" && target.sent[target.sent.length - 1]?.complaint) continue;
                const marked = target.sent.map((t, i) => (i === target.sent.length - 1 ? { ...t, complaint: true } : t));
                const r1 = await db.from("outreach_contacts").update({ status: "opted_out", status_at: now, sent: marked }).eq("id", target.id);
                const r2 = await db.from("outreach_dnc").upsert({ email: target.email });
                if (r1.error || r2.error) changes.push(`ALERT: could not record complaint for ${target.email}: ${(r1.error || r2.error)!.message}`);
                target.status = "opted_out"; target.sent = marked;
                changes.push(`ALERT: spam complaint: ${target.email}`);
              } else if (target.status !== "bounced") {
                const r = await db.from("outreach_contacts").update({ status: "bounced", status_at: now }).eq("id", target.id);
                if (r.error) changes.push(`ALERT: could not record bounce for ${target.email}: ${r.error.message}`);
                target.status = "bounced"; changes.push(`bounced: ${target.email}`);
              }
              continue;
            }
          } else if (/^(mailer-daemon|postmaster)/.test(from) || /delivery status notification|undeliverable|returned mail/i.test(mail.subject || "")) {
            who = who || [...byId.entries()].find(([mid]) => textBody.includes(mid))?.[1] || sent.find((p) => textBody.toLowerCase().includes(p.email));
            if (who && who.status !== "bounced") {
              await db.from("outreach_contacts").update({ status: "bounced", status_at: new Date().toISOString() }).eq("id", who.id);
              who.status = "bounced"; changes.push(`bounced: ${who.email}`);
            }
            continue;
          }
          who = who || byEmail.get(from);
          if (!who) continue;
          const h = mail.headers;
          const auto = (String(h.get("auto-submitted") || "no").toLowerCase() !== "no") || h.has("x-autoreply") || h.has("x-autorespond") ||
            ["auto_reply", "bulk", "junk"].includes(String(h.get("precedence") || "").toLowerCase()) || AUTO_SUBJ.test(subj) ||
            isInstantAck(textBody, mail.date, who.sent);
          if (auto) {
            if (!who.auto_reply) { await db.from("outreach_contacts").update({ auto_reply: true }).eq("id", who.id); who.auto_reply = true; }
            continue;
          }
          // Keep every human message from a creator for the owner's reply list, whatever their status is.
          {
            const msgId = (mail.messageId || "").replace(/[<>]/g, "");
            const own = ownText(textBody);
            if (msgId && own) {
              const kind = classifyReply(own);
              await db.from("outreach_replies").upsert(
                { contact_id: who.id, message_id: msgId, received_at: (mail.date || new Date()).toISOString(), subject: subj.slice(0, 200),
                  excerpt: own, kind, suggested: suggestedReply(kind, who.first_name), state: kind === "decline" ? "closed" : "open" },
                { onConflict: "message_id", ignoreDuplicates: true },
              );
            }
          }
          if (["replied", "opted_out", "joined"].includes(who.status)) continue;
          const own = textBody.split("\n").filter((l) => !l.startsWith(">")).join("\n").slice(0, 600);
          const now = new Date().toISOString();
          if (NO_THANKS.test(own)) {
            await db.from("outreach_contacts").update({ status: "opted_out", status_at: now }).eq("id", who.id);
            await db.from("outreach_dnc").upsert({ email: who.email });
            who.status = "opted_out"; changes.push(`no thanks: ${who.email}`);
          } else {
            await db.from("outreach_contacts").update({ status: "replied", replied_at: now, status_at: now }).eq("id", who.id);
            who.status = "replied"; changes.push(`replied: ${who.email}`);
          }
        }
      } finally {
        lock.release();
      }
    }
    // A message from us to a creator after their reply means it has been answered. Only looked at while something is open.
    const { data: open } = await db.from("outreach_replies").select("contact_id, received_at").eq("state", "open");
    const oldest = new Map<string, number>();
    for (const r of open || []) {
      const t = Date.parse(String(r.received_at));
      oldest.set(r.contact_id as string, Math.min(oldest.get(r.contact_id as string) ?? Infinity, t));
    }
    if (oldest.size) {
      const lock = await client.getMailboxLock(sentFolder(mb)).catch(() => null);
      if (lock) {
        try {
          const uids = (await client.search({ since: new Date(Date.now() - 45 * 86400000) }, { uid: true })) || [];
          if (uids.length) {
            for await (const m of client.fetch(uids, { envelope: true }, { uid: true })) {
              const when = m.envelope?.date ? new Date(m.envelope.date) : null;
              if (!when || Number.isNaN(when.getTime())) continue;
              for (const a of m.envelope?.to || []) {
                const p = byEmail.get((a.address || "").toLowerCase());
                const since = p ? oldest.get(p.id) : undefined;
                if (!p || since === undefined || when.getTime() <= since) continue;
                await db.from("outreach_replies").update({ state: "answered", answered_at: when.toISOString() })
                  .eq("contact_id", p.id).eq("state", "open").lt("received_at", when.toISOString());
                changes.push(`answered: ${p.email}`);
              }
            }
          }
        } finally {
          lock.release();
        }
      }
    }
  } finally {
    await client.logout().catch(() => {});
  }
}

/** Anyone who joined the creator program (by email or Instagram/TikTok handle) gets nothing more. */
export async function syncJoins(db: SupabaseClient, people: Contact[]) {
  const { data } = await db.from("creators").select("email, instagram, tiktok");
  const emails = new Set((data || []).map((r) => String(r.email || "").toLowerCase()));
  const handles = new Set((data || []).flatMap((r) => [r.instagram, r.tiktok]).filter(Boolean).map((h) => String(h).toLowerCase().replace(/^@/, "")));
  const changes: string[] = [];
  for (const p of people) {
    if (p.status === "joined") continue;
    const hit = emails.has(p.email) || (p.instagram && handles.has(p.instagram)) || (p.tiktok && handles.has(p.tiktok));
    if (hit) {
      await db.from("outreach_contacts").update({ status: "joined", status_at: new Date().toISOString() }).eq("id", p.id);
      p.status = "joined"; changes.push(`joined: ${p.email}`);
    }
  }
  return changes;
}
