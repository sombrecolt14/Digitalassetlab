// Self-check for the admin page's side of the store: netlify/functions/desk.cjs
// and what server.cjs reports to it. Nothing real is touched: Razorpay and the
// admin page are faked, and mail goes to a small SMTP server in this file.
//   node test-desk.cjs
// To check reading the mailbox too, start any IMAP server with one user and set
// TEST_IMAP_PORT, SMTP_USER and SMTP_PASS (used 25 Dec 2026: `pymap dict`).
const assert = require("node:assert/strict");
const net = require("node:net");
const http = require("node:http");

const KEY = "test-key-test-key-test-key-test-key";
const sent = []; // { to: [], raw }
const smtp = net.createServer((c) => {
  let to = [], data = null, buf = "";
  c.write("220 test\r\n");
  c.on("error", () => {});
  c.on("data", (d) => {
    buf += d;
    for (let i; (i = buf.indexOf("\r\n")) >= 0; ) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 2);
      if (data !== null) {
        if (line === ".") { sent.push({ to, raw: data }); to = []; data = null; c.write("250 ok\r\n"); } else data += line + "\n";
      } else if (/^EHLO/i.test(line)) c.write("250-test\r\n250 AUTH PLAIN\r\n");
      else if (/^AUTH/i.test(line)) c.write("235 ok\r\n");
      else if (/^RCPT TO:<(.+)>/i.test(line)) { to.push(line.match(/<(.+?)>/)[1]); c.write("250 ok\r\n"); }
      else if (/^DATA/i.test(line)) { data = ""; c.write("354 go\r\n"); }
      else if (/^QUIT/i.test(line)) c.end("221 bye\r\n");
      else c.write("250 ok\r\n");
    }
  });
});

const now = Math.floor(Date.now() / 1000);
const PAYS = [
  { id: "pay_A", status: "captured", email: "Asha@Buyer.example", amount: 372800, created_at: now - 3600, notes: { products: "architecture,lighting", coupon: "LAB10", customer: "Asha <b>Rao</b>" } },
  { id: "pay_B", status: "refunded", email: "ravi@buyer.example", amount: 89900, amount_refunded: 89900, created_at: now - 7200, notes: { product: "Contracts & Billing" } },
  { id: "pay_C", status: "captured", email: "tool@buyer.example", amount: 489900, created_at: now - 9000, notes: { product: "budget-planner", email: "tool@buyer.example" } },
  { id: "pay_D", status: "failed", email: "no@buyer.example", amount: 89900, created_at: now - 9000, notes: { products: "contracts" } },
];
const told = [];
const realFetch = global.fetch;
global.fetch = async (url, opt = {}) => {
  const u = String(url), ok = (j) => ({ ok: true, status: 200, json: async () => j });
  if (u.startsWith("https://api.razorpay.com/v1/payments?")) return ok({ items: PAYS });
  if (u.startsWith("https://api.razorpay.com/v1/payments/")) { const p = PAYS.find((x) => u.endsWith("/" + x.id)); return p ? ok(p) : { ok: false, status: 400, json: async () => ({}) }; }
  if (u === "https://admin.test/api/store/event") { assert.equal(opt.headers["x-store-key"], KEY); told.push(JSON.parse(opt.body)); return ok({ ok: true }); }
  return realFetch(url, opt);
};

(async () => {
  await new Promise((r) => smtp.listen(0, "127.0.0.1", r));
  Object.assign(process.env, {
    STORE_KEY: KEY, ADMIN_URL: "https://admin.test", SMTP_HOST: "127.0.0.1", SMTP_PORT: String(smtp.address().port),
    SMTP_USER: process.env.SMTP_USER || "support@store.example", SMTP_PASS: process.env.SMTP_PASS || "x", FROM_EMAIL: "support@store.example",
    IMAP_HOST: "127.0.0.1", IMAP_PORT: process.env.TEST_IMAP_PORT || "1", RAZORPAY_KEY_ID: "k", RAZORPAY_KEY_SECRET: "s", RAZORPAY_WEBHOOK_SECRET: "w",
    R2_ACCOUNT_ID: "a", R2_ACCESS_KEY_ID: "a", R2_SECRET_ACCESS_KEY: "a", R2_BUCKET: "b", DOWNLOAD_SECRET: "d", SITE_URL: "https://digitalassetlab.in",
  });
  const app = require("./server.cjs"), r2 = require("./r2-delivery.cjs"), desk = require("./netlify/functions/desk.cjs");
  const call = async (body, key = KEY) => { const r = await desk.handler({ httpMethod: "POST", headers: { "x-store-key": key }, body: JSON.stringify(body) }); return { status: r.statusCode, ...JSON.parse(r.body) }; };

  // The door
  assert.equal((await call({ do: "check" }, "wrong")).status, 403);
  assert.equal((await desk.handler({ httpMethod: "GET", headers: {} })).statusCode, 404);

  // Which products a payment is for
  assert.deepEqual(app.productKeys({ products: "lighting,nonsense" }), ["lighting"]);
  assert.deepEqual(app.productKeys({ product: "Contracts & Billing" }), ["contracts"]);
  assert.deepEqual(app.productKeys({ product: "budget-planner" }), [], "a studio tool is not a store product");
  assert.deepEqual(app.productKeys([]), ["architecture"], "an old payment with no notes is the bundle, as before");

  // Quoted mail is cut off, and a mail that is all quote is kept
  assert.equal(desk.fresh("The links stopped.\r\nPlease resend.\r\n\r\nOn Thu, 25 Dec 2026 at 10:00, Digital Asset Lab\r\n<support@digitalassetlab.in> wrote:\r\n> Your files"), "The links stopped.\nPlease resend.");
  assert.equal(desk.fresh("Hi\n\n-----Original Message-----\nFrom: x"), "Hi");
  assert.equal(desk.fresh("> only a quote"), "> only a quote");
  assert.equal(desk.fresh("On site the floor is wrote off. Help"), "On site the floor is wrote off. Help");

  // Bounces
  const dsn = "Final-Recipient: rfc822; Gone@Buyer.example\nAction: failed\nStatus: 5.1.1\nDiagnostic-Code: smtp; 550 5.1.1 user unknown\n";
  assert.deepEqual(desk.bounceOf(dsn, {}), { to: ["gone@buyer.example"], note: "The address does not exist" });
  assert.equal(desk.bounceOf(dsn.replace("failed", "delayed"), {}), null, "a delay is not a bounce");

  // The orders
  let r = await call({ do: "check" });
  assert.deepEqual(r.orders.map((o) => o.id), ["pay_A", "pay_B"], "paid and refunded store orders only");
  assert.deepEqual([r.orders[0].email, r.orders[0].code, r.orders[1].refunded, r.orders[1].products[0]], ["asha@buyer.example", "LAB10", 89900, "contracts"]);
  assert.equal(r.catalog.products.lighting.files[0].key, "lighting/Interior-Lighting-Guide.pdf");
  assert.deepEqual(r.catalog.codes, [{ code: "LAB10", percent: 10 }]);

  // Links only go to the address that paid, for a paid store order
  for (const [to, id] of [["thief@else.example", "pay_A"], ["ravi@buyer.example", "pay_B"], ["tool@buyer.example", "pay_C"], ["x@buyer.example", "pay_none"]])
    assert.equal((await call({ do: "send", to, text: "x", links: [id] })).status, 400, `no links to ${to} for ${id}`);
  assert.equal(sent.length, 0);
  assert.equal((await call({ do: "send", to: "a@b.example, c@d.example", text: "x" })).status, 400, "one address at a time");

  const reply = { msgid: "<m1@buyer>", refs: "<m0@store>", folder: "inbox", uid: 0 };
  r = await call({ do: "send", to: "asha@buyer.example", text: "Hello Asha,\n\nHere are <new> links.", links: ["pay_A"], subject: "Links expired", reply });
  assert.equal(r.status, 200, r.error);
  let m = sent.pop();
  const body = (raw) => { const b = raw.slice(raw.indexOf("\n\n")); return /base64/i.test(raw) ? Buffer.from(b.replace(/\s/g, ""), "base64").toString() : b.replace(/=\n/g, "").replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))); };
  assert.ok(m.to.includes("asha@buyer.example") && /^Subject: Re: Links expired$/m.test(m.raw) && /^In-Reply-To: <m1@buyer>$/m.test(m.raw) && /^References: <m0@store> <m1@buyer>$/m.test(m.raw), "in their thread");
  let html = body(m.raw);
  assert.ok(html.includes("Here are &lt;new&gt; links.") && !html.includes("Your files are ready"), "the note leads, as text");
  assert.equal((html.match(/\/api\/download\//g) || []).length, 17, "every file in the order, bundle and guide");

  r = await call({ do: "send", to: "new@person.example", text: "Hello,\n\nYes, you can.", subject: "Re: A question", reply });
  assert.equal(r.status, 200, r.error);
  m = sent.pop();
  assert.ok(/^Subject: Re: A question$/m.test(m.raw) && /^From: .*support@store\.example/m.test(m.raw) && m.raw.includes("Yes, you can.") && m.to.length === 1, "a plain reply");

  // The update letter: the blocks' own link, their review code, and the guide unless they have it. Only to the address that paid.
  const { reviewCode } = require("./update-email.cjs");
  for (const id of ["pay_B", "pay_C", "pay_none"]) assert.equal((await call({ do: "update", order: id })).status, 400, `no letter for ${id}`);
  PAYS.push({ ...PAYS[0], id: "pay_E", email: "old@buyer.example", notes: { product: "The Architecture Bundle" } });
  assert.equal((await call({ do: "update", order: "pay_E" })).to, "old@buyer.example");
  m = sent.pop();
  const parts = m.raw.split(/^--.+$/m).filter((x) => /^Content-Type: text/m.test(x)).map((x) => { x = x.trim(); return x.startsWith("Content-Type: multipart") ? "" : body(x); }).filter(Boolean);
  const [plain, letter] = parts.slice(-2);
  assert.deepEqual(m.to, ["old@buyer.example"]);
  for (const x of [plain, letter]) {
    const key = x.match(/\/api\/download\/([\w.-]+)/)[1];
    assert.deepEqual([r2.readToken(key).key, r2.readToken(key).paymentId], ["drafting/10-CAD-Dynamic-Blocks.zip", "pay_E"]);
    assert.ok(x.includes("/review?for=architecture&code=" + reviewCode("pay_E", KEY)) && x.includes("interior-lighting-guide.html"));
    assert.equal((x.match(/\/api\/download\//g) || []).length, 1, "only the blocks");
  }
  assert.ok(!/undefined|null|NaN|—/.test(plain + letter), "no holes in the text");
  assert.deepEqual([...letter.matchAll(/&stars=(\d)"/g)].map((x) => x[1]).join(""), "12345", "five stars to tap");
  for (const [, f] of letter.matchAll(/<img src="https?:\/\/[^/"]+([^"]+)"/g)) assert.ok(require("fs").existsSync(require("path").join(__dirname, "site", f)), `the letter's picture ${f} is on the site`);
  assert.ok(letter.includes("/assets/email/desk.gif") && !/^List-Unsubscribe/m.test(m.raw), "the moving picture, and no bulk-mail header");
  await call({ do: "update", order: "pay_A" });
  assert.ok(!sent.pop().raw.includes("utm_medium"), "a buyer who has the guide is not sold it");

  // What the store reports, over real HTTP
  const web = http.createServer(app);
  await new Promise((done) => web.listen(0, "127.0.0.1", done));
  const at = `http://127.0.0.1:${web.address().port}`;
  const token = r2.makeToken("pay_A", "contracts/Contracts.zip");
  assert.equal((await realFetch(`${at}/api/download/${token}`)).status, 200);
  assert.equal(told.length, 0, "opening the page is not a download");
  assert.equal((await realFetch(`${at}/api/download/${token}`, { method: "POST", redirect: "manual" })).status, 303);
  assert.deepEqual(told.pop(), { kind: "download", order: "pay_A", file: "contracts/Contracts.zip", n: 0 });
  const post = (path, b, headers = {}) => realFetch(at + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof b === "string" ? b : JSON.stringify(b) });
  await post("/api/resend", { email: "asha@buyer.example" });
  assert.deepEqual(told.pop(), { kind: "asked", order: "pay_A", email: "asha@buyer.example" });
  html = body(sent.pop().raw);
  assert.ok(html.includes("Your files are ready") && html.includes("Hi there"), "the usual email is as it was");

  // A used-up link: its page offers new ones, and one click emails them to the address that paid.
  const id = require.resolve("@netlify/blobs"), had = require.cache[id];
  require.cache[id] = { id, filename: id, loaded: true, exports: { getStore: () => ({ get: async () => "5 1", set: async () => assert.fail("a refused download is not counted") }) } };
  for (const method of ["GET", "POST"]) {
    const r = await realFetch(`${at}/api/download/${token}`, { method });
    assert.equal(r.status, 429);
    assert.ok((await r.text()).includes(`action="/api/download/${token}/new"`));
  }
  if (had) require.cache[id] = had; else delete require.cache[id];
  assert.deepEqual(told.splice(0), [{ kind: "limit", order: "pay_A", file: "contracts/Contracts.zip" }]);
  assert.equal(sent.length, 0, "opening the page sends nothing");
  const again = (t) => realFetch(`${at}/api/download/${t}/new`, { method: "POST" });
  assert.equal((await again(token + "x")).status, 410, "a forged link sends nothing");
  assert.equal((await again(r2.makeToken("pay_none", "contracts/Contracts.zip"))).status, 503);
  told.length = 0;
  assert.equal(sent.length, 0);
  assert.equal((await again(token)).status, 200);
  m = sent.pop();
  assert.deepEqual([m.to, sent.length], [["asha@buyer.example", "support@store.example"], 0], "only to the address that paid, with the usual copy to us");
  assert.equal((body(m.raw).match(/\/api\/download\//g) || []).length, 17, "everything they bought");
  assert.deepEqual(told.splice(0), [{ kind: "asked", order: "pay_A", email: "asha@buyer.example" }]);
  assert.equal((await again(r2.makeToken("pay_B", "contracts/Contracts.zip"))).status, 410, "a refunded order gets no new links");
  assert.equal(sent.length, 0);
  told.length = 0;

  await post("/api/resend", { email: "tool@buyer.example" });
  assert.equal(sent.length, 0, "a studio tool buyer is not sent the bundle");
  await post("/api/resend", { email: "nobody@else.example" });
  assert.deepEqual(told.pop(), { kind: "nobody", email: "nobody@else.example" });
  const hook = (p) => { const b = JSON.stringify({ event: "payment.captured", payload: { payment: { entity: p } } }); return post("/api/razorpay-webhook", b, { "x-razorpay-signature": require("crypto").createHmac("sha256", "w").update(b).digest("hex") }); };
  assert.equal((await hook(PAYS[2])).status, 200);
  assert.equal(sent.length, 0, "a studio tool payment delivers nothing from the store");
  assert.equal((await hook(PAYS[0])).status, 200);
  assert.equal(sent.length, 2, "a store payment sends the links and the owner's note");
  assert.deepEqual(told.pop(), { kind: "sent", order: "pay_A", email: "Asha@Buyer.example", note: "" });
  sent.length = 0;
  web.close();
  console.log("ok  the door, orders, links only to the payer, replies, the update letter, what the store reports");

  if (process.env.TEST_IMAP_PORT) await checkMailbox(call);
  else console.log("--  mailbox reading not checked (no TEST_IMAP_PORT)");
  smtp.close();
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

async function checkMailbox(call) {
  const { ImapFlow } = require("imapflow");
  const c = new ImapFlow({ host: "127.0.0.1", port: Number(process.env.TEST_IMAP_PORT), secure: false, auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }, logger: false });
  await c.connect();
  for (const f of ["Junk", "Sent"]) await c.mailboxCreate(f).catch(() => {});
  const mail = (from, subject, text, extra = "") => `From: ${from}\r\nTo: support@store.example\r\nSubject: ${subject}\r\nMessage-ID: <${Math.random()}@x>\r\nDate: ${new Date().toUTCString()}\r\n${extra}\r\n${text}\r\n`;
  const put = (raw, flags = [], box = "INBOX", days = 0) => c.append(box, raw, flags, new Date(Date.now() - days * 86400000));
  const start = await call({ do: "check", orders: false });
  assert.equal(start.trouble, "", start.trouble);
  await put(mail("Asha <asha@buyer.example>", "Links", "The links stopped working.\r\n\r\nOn Thu, 25 Dec 2026, Digital Asset Lab wrote:\r\n> Your files"));
  await put(mail("Shop <news@brand.example>", "Sale", "Buy now", "List-Unsubscribe: <mailto:x@y>\r\n"));
  await put(mail("Digital Asset Lab <support@store.example>", "Your Contracts is Ready!", "copy").replace("To: support@store.example", "To: ravi@buyer.example"));
  await put(mail("Mail Delivery <MAILER-DAEMON@mx.example>", "Undelivered", "Final-Recipient: rfc822; gone@buyer.example\r\nAction: failed\r\nStatus: 5.1.1"));
  await put(mail("Vik <vik@else.example>", "Done already", "Thanks"), ["\\Answered"]);
  await put('From: =?utf-8?B?4KSG4KS24KS+?= <h@x.example>\r\nSubject: html only\r\nMessage-ID: <h@x>\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<p>First line</p><p>Second <b>line</b></p>\r\n');
  await put(mail("Prize <win@spam.example>", "You won", "Click"), [], "Junk");
  for (let i = 0; i < 14; i++) await put(mail(`P${i} <p${i}@x.example>`, `Mail ${i}`, "Hello"));
  let r = await call({ do: "check", orders: false, cursor: start.cursor }), got = r;
  assert.equal(r.more, true, "stops after a dozen letters and says there is more");
  const all = [...r.mail], bounces = [...r.bounces], copies = [...r.copies];
  while (r.more) { r = await call({ do: "check", orders: false, cursor: r.cursor }); all.push(...r.mail); bounces.push(...r.bounces); copies.push(...r.copies); }
  const by = (e) => all.find((m) => m.email === e);
  assert.equal(all.length, 5 + 14, "each one once");
  assert.equal(by("asha@buyer.example").text, "The links stopped working.");
  assert.equal(by("news@brand.example").bulk, true);
  assert.equal(by("vik@else.example").answered, true);
  assert.deepEqual([by("h@x.example").name, by("h@x.example").text], ["आशा", "First line\n\nSecond line"]);
  assert.equal(by("win@spam.example").folder, "junk");
  assert.deepEqual(bounces.map((b) => [b.to, b.note]), [["gone@buyer.example", "The address does not exist"]]);
  assert.deepEqual(copies.map((b) => b.to), ["ravi@buyer.example"]);
  r = await call({ do: "check", orders: false, cursor: r.cursor });
  assert.equal(r.mail.length, 0, "nothing twice");

  // Answering marks the original and puts the reply in Sent; the next check sees it
  const a = by("asha@buyer.example");
  assert.equal((await call({ do: "send", to: a.email, text: "Hello Asha", subject: a.subject, reply: a })).status, 200);
  r = await call({ do: "check", orders: false, cursor: r.cursor, open: all.map(({ folder, uid }) => ({ folder, uid })) });
  assert.ok(r.answered.some((x) => x.uid === a.uid && x.folder === "inbox"), "marked answered in the mailbox");
  const s = await c.getMailboxLock("Sent");
  assert.equal(c.mailbox.exists >= 1, true, "the reply is in Sent");
  s.release();
  await c.logout();
  console.log("ok  the mailbox: new mail, quotes, newsletters, bounces, copies, spam, answered, Sent");
}
