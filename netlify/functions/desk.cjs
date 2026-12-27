// The owner's admin page (app.digitalassetlab.in/admin) works the store through
// this function: it lists the orders, reads the support mailbox, and sends a
// reply or new download links. Only a caller holding STORE_KEY gets an answer.
// Kept apart from api.cjs so checkout never has to load the mailbox libraries.
//
// ponytail: opens the mailbox afresh on every call, which is fine at one check
// every 15 minutes.
const crypto = require("crypto");
const { ImapFlow } = require("imapflow");
const { simpleParser } = require("mailparser");
const MailComposer = require("nodemailer/lib/mail-composer");
const shop = require("../../server.cjs");
const r2 = require("../../r2-delivery.cjs");
const { updateEmail } = require("../../update-email.cjs");

const DAY = 86400000;
const HEADS = 300; // most envelopes looked at in one call
const LETTERS = 12; // most full messages read in one call; the caller asks again
const own = () => String(process.env.FROM_EMAIL || process.env.SMTP_USER || "").toLowerCase();
const lower = (e) => String(e || "").trim().toLowerCase();

// A reason the owner can read, as opposed to a fault.
class Refused extends Error {}

// ── orders ────────────────────────────────────────────────────────────────
// Every captured or refunded payment for a store product since `from` (ms).
// ponytail: capped at 2,000 payments (20 calls), like /api/resend.
async function listOrders(from) {
  const auth = Buffer.from(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`).toString("base64");
  const all = [];
  for (let skip = 0; skip < 2000; skip += 100) {
    const r = await fetch(
      `https://api.razorpay.com/v1/payments?count=100&skip=${skip}` + (from ? `&from=${Math.floor(from / 1000)}` : ""),
      { headers: { Authorization: `Basic ${auth}` } }
    );
    if (!r.ok) throw new Error(`Razorpay answered ${r.status}`);
    const items = (await r.json()).items || [];
    all.push(...items);
    if (items.length < 100) break;
  }
  return all
    .filter((p) => ["captured", "refunded"].includes(p.status))
    .map((p) => ({
      id: p.id,
      email: lower(p.email),
      name: String((p.notes && p.notes.customer) || ""),
      products: shop.productKeys(p.notes),
      code: String((p.notes && p.notes.coupon) || ""),
      paise: p.amount,
      refunded: p.amount_refunded || 0,
      at: p.created_at * 1000,
    }))
    .filter((o) => o.products.length);
}

// What is on sale and the files in each, so the admin page holds no copy of it.
const catalog = () => ({
  products: Object.fromEntries(Object.entries(shop.PRODUCTS).map(([k, p]) => [k, {
    name: p.name,
    paise: p.amount,
    files: (r2.FILES[k] || []).map(({ key, label, gb }) => ({ key, label, gb })),
  }])),
  codes: Object.entries(shop.COUPONS).filter(([, c]) => !c.launchOnly).map(([code, c]) => ({ code, percent: c.percent })),
});

// ── the mailbox ───────────────────────────────────────────────────────────
async function mailbox(work) {
  const { SMTP_HOST, SMTP_USER, SMTP_PASS, IMAP_HOST, IMAP_PORT } = process.env;
  const port = Number(IMAP_PORT || 993);
  const client = new ImapFlow({
    host: IMAP_HOST || String(SMTP_HOST || "").replace(/^smtp\./, "imap."),
    port,
    secure: port === 993,
    auth: { user: SMTP_USER, pass: SMTP_PASS },
    logger: false,
    disableAutoIdle: true,
    connectionTimeout: 6000,
    greetingTimeout: 6000,
    socketTimeout: 15000,
  });
  client.on("error", () => {}); // the call that was waiting also rejects
  await client.connect();
  try {
    const list = await client.list();
    const path = (use) => (list.find((f) => f.specialUse === use) || {}).path;
    return await work(client, { inbox: "INBOX", junk: path("\\Junk"), sent: path("\\Sent") });
  } finally {
    await client.logout().catch(() => client.close());
  }
}

// What the person wrote, without the older messages quoted under it.
function fresh(text) {
  const t = String(text || "").replace(/\r\n/g, "\n");
  const cuts = [
    /\n[^\n]{0,4}On [^\n]{4,120}(?:\n[^\n]{0,120})?wrote:/,
    /\n-{2,} ?(?:Original|Forwarded) message ?-{2,}/i,
    /\n_{8,}\n/,
    /\nFrom: [^\n]+\n(?:Sent|Date|To|Subject): /,
    /\n>/,
  ].map((re) => ("\n" + t).search(re)).filter((i) => i >= 0);
  const theirs = (cuts.length ? ("\n" + t).slice(0, Math.min(...cuts)) : t).trim();
  return (theirs || t.trim()).replace(/\n{3,}/g, "\n\n").slice(0, 6000);
}

// A delivery failure notice: whom it was for, and why, in plain words.
function bounceOf(raw, mail) {
  if (/^Action:\s*(delayed|delivered|relayed|expanded)/im.test(raw) && !/^Action:\s*failed/im.test(raw)) return null;
  const find = (re) => [...raw.matchAll(re)].flatMap((m) => m[1].split(",")).map((e) => lower(e.replace(/[<>]/g, "")));
  let to = find(/^(?:Final|Original)-Recipient:\s*rfc822;\s*([^\s;]+@[^\s;]+)/gim);
  if (!to.length) to = find(/^X-Failed-Recipients:\s*(.+)$/gim);
  if (!to.length) to = (String(mail.text || "").match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) || []).map(lower).slice(0, 1);
  to = [...new Set(to)].filter((e) => e.includes("@") && e !== own() && !/^(mailer-daemon|postmaster)@/.test(e));
  const why = (raw.match(/^(?:Diagnostic-Code|Status):.*(?:\r?\n[ \t].*)*/gim) || []).join(" ") + " " + String(mail.text || "").slice(0, 2000);
  const note = /5\.1\.[0-36]\b|user unknown|unknown user|no such user|does ?n.?t exist|not exist|mailbox unavailable/i.test(why) ? "The address does not exist"
    : /5\.2\.2|quota|mailbox (is )?full/i.test(why) ? "Their mailbox is full"
    : /5\.4\.|5\.1\.10|\bMX\b|host not found|domain|DNS/i.test(why) ? "Their domain can’t receive mail"
    : "Their mail server refused it";
  return { to, note };
}

async function readMail(out, cursor, open) {
  let letters = 0;
  await mailbox(async (client, path) => {
    for (const folder of ["inbox", "junk"]) {
      if (!path[folder]) continue;
      const lock = await client.getMailboxLock(path[folder]);
      try {
        const valid = String(client.mailbox.uidValidity || "");
        const before = cursor[folder] || {};
        // New mail only. The first time, or if the mailbox was rebuilt: the
        // last 90 days, or 30 for the spam folder.
        const last = before.valid === valid ? Number(before.uid) || 0 : 0;
        const since = new Date(Date.now() - (folder === "junk" ? 30 : 90) * DAY);
        const found = (await client.search(last ? { uid: `${last + 1}:*` } : { since }, { uid: true })) || [];
        const uids = found.filter((u) => u > last).sort((a, b) => a - b);
        let done = uids.length ? last : Math.max(last, Number(client.mailbox.uidNext || 1) - 1);
        const some = uids.slice(0, HEADS);
        const heads = some.length
          ? await client.fetchAll(some.join(","), { uid: true, envelope: true, flags: true, internalDate: true }, { uid: true })
          : [];
        heads.sort((a, b) => a.uid - b.uid);
        for (const h of heads) {
          const from = (h.envelope.from || [])[0] || {};
          const at = new Date(h.internalDate || h.envelope.date || Date.now()).getTime();
          if (lower(from.address) === own()) {
            // Our own copy of a link email says when a buyer was sent theirs.
            const to = lower(((h.envelope.to || [])[0] || {}).address);
            if (to && to !== own() && /^✅|is ready/i.test(h.envelope.subject || "")) out.copies.push({ to, at });
          } else {
            if (letters >= LETTERS) break;
            letters++;
            const { source } = await client.fetchOne(String(h.uid), { source: { maxLength: 300000 } }, { uid: true });
            const m = await simpleParser(source, { skipTextToHtml: true, skipImageLinks: true });
            const head = (k) => String((m.headers.get(k) && (m.headers.get(k).value || m.headers.get(k))) || "");
            if (/^(mailer-daemon|postmaster)@/i.test(from.address || "") || head("content-type") === "multipart/report") {
              const b = bounceOf(source.toString("latin1"), m);
              if (b) for (const to of b.to) out.bounces.push({ to, at, note: b.note });
            } else if (from.address) {
              out.mail.push({
                folder,
                uid: h.uid,
                msgid: m.messageId || `${folder}-${valid}-${h.uid}`,
                refs: [].concat(m.references || []).join(" ").slice(-2000),
                name: String(from.name || "").slice(0, 120),
                email: lower(from.address),
                subject: String(m.subject || "").slice(0, 300),
                text: fresh(m.text),
                files: (m.attachments || []).filter((a) => !a.related).map((a) => a.filename || "a file").join(", ").slice(0, 300),
                at,
                answered: h.flags.has("\\Answered"),
                // Newsletters, and answers written by a machine (out of office).
                bulk: m.headers.has("list") || /bulk|list|junk|auto_reply/i.test(head("precedence"))
                  || /^auto-/i.test(head("auto-submitted")) || m.headers.has("x-autoreply") || m.headers.has("x-autorespond"),
              });
            }
          }
          done = h.uid;
        }
        if (uids.length && done < uids[uids.length - 1]) out.more = true;
        out.cursor[folder] = { valid, uid: done };

        // Answered from the mailbox itself since the last check?
        const waiting = open.filter((o) => o.folder === folder).map((o) => Number(o.uid)).filter(Boolean);
        if (waiting.length) {
          const hit = (await client.search({ uid: waiting.join(","), answered: true }, { uid: true })) || [];
          out.answered.push(...hit.map((uid) => ({ folder, uid })));
        }
      } finally {
        lock.release();
      }
    }
  });
}

async function check({ from = 0, cursor = {}, open = [], orders = true }) {
  const out = { mail: [], bounces: [], copies: [], answered: [], cursor: { ...cursor }, more: false, trouble: "" };
  const [mail, list] = await Promise.allSettled([readMail(out, cursor, open), orders ? listOrders(from) : null]);
  if (mail.status === "rejected") {
    console.error("Desk mailbox:", mail.reason);
    out.trouble = mail.reason.authenticationFailed ? "The mailbox did not accept its password" : "The mailbox could not be read";
  }
  if (list.status === "rejected") {
    console.error("Desk orders:", list.reason);
    out.trouble = "Razorpay did not give the orders";
  } else if (orders) Object.assign(out, { orders: list.value, catalog: catalog() });
  return out;
}

// ── sending ───────────────────────────────────────────────────────────────
// `links` are payment ids. Each is read back from Razorpay here, so links can
// only ever go to the address that paid, whatever the caller says.
async function send({ to, name, subject, text, links = [], reply }) {
  to = lower(to);
  text = String(text || "").trim().slice(0, 10000);
  if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(to)) throw new Refused("That email address does not look right.");
  if (!text && !links.length) throw new Refused("There is nothing to send.");
  const re = (s) => (/^re:/i.test(s) ? s : `Re: ${s || "your message"}`);
  subject = reply ? re(String(subject || "")) : String(subject || "");
  const headers = reply && /^<.+>$/.test(reply.msgid || "")
    ? { "In-Reply-To": reply.msgid, References: `${reply.refs || ""} ${reply.msgid}`.trim() }
    : undefined;

  let raw = null;
  if (links.length) {
    const pays = await Promise.all(links.slice(0, 20).map((id) => shop.fetchPayment(id)));
    const keys = new Set();
    for (const p of pays) {
      if (!p || p.status !== "captured") throw new Refused("Razorpay does not show that order as paid.");
      if (lower(p.email) !== to) throw new Refused("New links only go to the address that paid.");
      shop.productKeys(p.notes).forEach((k) => keys.add(k));
    }
    if (!keys.size) throw new Refused("That payment was not for a store product.");
    const ok = await shop.sendDeliveryEmail(to, name || (pays[0].notes && pays[0].notes.customer) || "", pays[0].id,
      [...keys].map((k) => shop.PRODUCTS[k]), pays[0].amount, { note: text, headers, subject: subject || undefined });
    if (!ok) throw new Refused("Email is not set up on the store.");
  } else {
    raw = await post({ to, subject: subject || "From Digital Asset Lab", text, headers });
  }
  await keepInStep(raw, reply);
  return { ok: true };
}

async function post(mail) {
  const smtp = shop.createTransporter();
  if (!smtp) throw new Refused("Email is not set up on the store.");
  const from = `"${process.env.FROM_NAME || "Digital Asset Lab"}" <${own()}>`;
  const raw = await new MailComposer({ from, ...mail }).compile().build();
  await smtp.sendMail({ envelope: { from: own(), to: [mail.to] }, raw });
  return raw;
}

// It has gone. Keep the mailbox in step: the original marked answered, and our
// copy in Sent. A failure here must not look like a failed send.
async function keepInStep(raw, reply) {
  try {
    await mailbox(async (client, path) => {
      if (raw && path.sent) await client.append(path.sent, raw, ["\\Seen"]);
      if (reply && reply.uid && path[reply.folder]) {
        const lock = await client.getMailboxLock(path[reply.folder]);
        try { await client.messageFlagsAdd(String(reply.uid), ["\\Answered", "\\Seen"], { uid: true }); } finally { lock.release(); }
      }
    });
  } catch (err) {
    console.error("Desk: sent, but the mailbox was not updated:", err.message);
  }
}

// The update letter (update-email.cjs) for one order, to the address that paid.
async function sendUpdate({ order }) {
  const p = await shop.fetchPayment(String(order || ""));
  if (!p || p.status !== "captured") throw new Refused("Razorpay does not show that order as paid.");
  const letter = updateEmail(p.id, shop.productKeys(p.notes), process.env.STORE_KEY, (process.env.SITE_URL || "https://digitalassetlab.in").replace(/\/$/, ""));
  if (!letter) throw new Refused("That order does not hold the dynamic blocks.");
  const raw = await post({ ...letter, to: lower(p.email), headers: { "List-Unsubscribe": `<mailto:${own()}?subject=No%20updates>` } });
  await keepInStep(raw);
  return { ok: true, to: lower(p.email) };
}

// ── the door ──────────────────────────────────────────────────────────────
const hash = (s) => crypto.createHash("sha256").update(String(s)).digest();
const answer = (statusCode, body) => ({ statusCode, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }, body: JSON.stringify(body) });

module.exports.handler = async (event) => {
  const key = process.env.STORE_KEY || "";
  if (event.httpMethod !== "POST") return answer(404, { error: "Not found" });
  if (key.length < 24) return answer(503, { error: "STORE_KEY is not set on the store yet." });
  if (!crypto.timingSafeEqual(hash((event.headers || {})["x-store-key"] || ""), hash(key))) return answer(403, { error: "The store and the admin page have different keys." });
  let body = {};
  try {
    body = JSON.parse((event.isBase64Encoded ? Buffer.from(event.body, "base64").toString() : event.body) || "{}");
    if (body.do === "check") return answer(200, await check(body));
    if (body.do === "send") return answer(200, await send(body));
    if (body.do === "update") return answer(200, await sendUpdate(body));
    return answer(400, { error: "Unknown request" });
  } catch (err) {
    if (err instanceof Refused) return answer(400, { error: err.message });
    console.error("Desk:", err);
    return answer(502, { error: body.do !== "check" ? "The email could not be sent. Nothing went out." : "The store could not answer." });
  }
};
module.exports.fresh = fresh;
module.exports.bounceOf = bounceOf;
