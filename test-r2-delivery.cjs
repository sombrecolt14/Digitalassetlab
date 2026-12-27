// Self-check for r2-delivery.cjs. Reads credentials from the local rclone
// config so nothing secret has to live in the repo, presigns a real object and
// fetches it. Run: node test-r2-delivery.cjs
const assert = require("assert");
const fs = require("fs");

const CONF = process.env.RCLONE_CONF || "C:/Claude Code/r2/rclone.conf";
if (fs.existsSync(CONF)) {
  const conf = fs.readFileSync(CONF, "utf8");
  const get = (k) => (conf.match(new RegExp(`^\\s*${k}\\s*=\\s*(.+)$`, "m")) || [])[1]?.trim();
  process.env.R2_ACCESS_KEY_ID ||= get("access_key_id");
  process.env.R2_SECRET_ACCESS_KEY ||= get("secret_access_key");
  process.env.R2_ACCOUNT_ID ||= (get("endpoint") || "").match(/https:\/\/([^.]+)\./)?.[1];
  process.env.R2_BUCKET ||= "digitalassetlab";
}
process.env.DOWNLOAD_SECRET ||= "test-secret-not-the-real-one";

const r2 = require("./r2-delivery.cjs");

(async () => {
  // ── tokens ──────────────────────────────────────────────────────────────
  const t = r2.makeToken("pay_TEST123", "drafting/01-CAD-Blocks.zip");
  const ok = r2.readToken(t);
  assert.equal(ok.ok, true, "valid token should verify");
  assert.equal(ok.paymentId, "pay_TEST123");
  assert.equal(ok.key, "drafting/01-CAD-Blocks.zip");

  // a buyer must not be able to swap the key for a product they did not buy
  const [payload] = t.split(".");
  const forgedPayload = Buffer.from("pay_TEST123|drafting/02-SketchUp-Interior-Scenes.zip|9999999999").toString("base64url");
  assert.equal(r2.readToken(`${forgedPayload}.${t.split(".")[1]}`).ok, false, "forged key must be rejected");
  assert.equal(r2.readToken(`${payload}.badsignature`).ok, false, "bad signature must be rejected");
  assert.equal(r2.readToken("garbage").ok, false, "malformed must be rejected");

  // a link from an old email, whose end date has passed, opens again
  const old = Buffer.from("pay_X|contracts/Contracts.zip|1760000000").toString("base64url");
  const sig = require("crypto").createHmac("sha256", process.env.DOWNLOAD_SECRET).update(old).digest("base64url").slice(0, 32);
  assert.equal(r2.readToken(`${old}.${sig}`).ok, true, "links have no end date");
  assert.ok(r2.isFile("contracts/Contracts.zip") && !r2.isFile("contracts/Old-Name.zip"), "a file that has moved is told apart");
  console.log("ok  token: sign, verify, tamper, no end date");

  // ── counting ────────────────────────────────────────────────────────────
  // Five downloads, where a double click or a restart soon after is the same one.
  const MIN = 60000, T = Date.UTC(2026, 11, 28);
  assert.deepEqual(r2.tally(null, T), { used: 0, again: false, left: 5 });
  assert.deepEqual(r2.tally("2", T), { used: 2, again: false, left: 3 }, "links counted the old way still count");
  assert.deepEqual(r2.tally(`5 ${T - 14 * MIN}`, T), { used: 5, again: true, left: 1 }, "the last one can be started again");
  assert.deepEqual(r2.tally(`5 ${T - 16 * MIN}`, T), { used: 5, again: false, left: 0 });
  const kept = new Map(), id = require.resolve("@netlify/blobs"), realNow = Date.now, had = require.cache[id];
  require.cache[id] = { id, filename: id, loaded: true, exports: { getStore: () => ({ get: async (k) => kept.get(k), set: async (k, v) => void kept.set(k, v) }) } };
  let now = realNow(); Date.now = () => now;
  const tries = [];
  for (const wait of [0, 1, 5, 20, 1, 20, 20, 20, 1, 20, 1]) { now += wait * MIN; const g = await r2.spendRedemption("t"); tries.push(g.allowed ? `${g.used}${g.again ? " again" : ""}` : "no"); }
  Date.now = realNow; if (had) require.cache[id] = had; else delete require.cache[id];
  assert.deepEqual(tries, ["1", "1 again", "1 again", "2", "2 again", "3", "4", "5", "5 again", "no", "no"]);
  console.log("ok  counting: five downloads, repeats within 15 minutes are free");

  // ── catalog ─────────────────────────────────────────────────────────────
  // Every product opens with exactly one START HERE, and the bundle carries
  // its own rather than the three separate ones.
  const isStart = (f) => f.key.endsWith("00-START-HERE.pdf");
  for (const k of ["architecture", "presentation", "drafting", "contracts"]) {
    const list = r2.FILES[k];
    assert.equal(list.filter(isStart).length, 1, `${k} should have exactly one START HERE`);
    assert.ok(isStart(list[0]), `${k} should open with its START HERE`);
  }

  // nothing a buyer paid for may be missing from the bundle
  const parts = ["presentation", "drafting", "contracts"]
    .flatMap((k) => r2.FILES[k].filter((f) => !isStart(f)).map((f) => f.key));
  const bundle = new Set(r2.FILES.architecture.map((f) => f.key));
  for (const key of parts) assert.ok(bundle.has(key), `bundle is missing ${key}`);
  assert.equal(r2.FILES.architecture.length, parts.length + 1, "bundle should be every archive plus one guide");

  // every catalogued key must resolve to a real label, including the bundle guide
  for (const key of [...bundle]) {
    assert.ok(r2.fileByKey(key).label, `no label for ${key}`);
    assert.notEqual(r2.fileByKey(key).label, key.split("/").pop(), `fileByKey fell through for ${key}`);
  }
  console.log(`ok  catalog: ${r2.FILES.architecture.length} files in the bundle, all labelled`);

  // The guide is sold alone: one stamped PDF, labelled, and not in the bundle.
  assert.equal(r2.FILES.lighting.length, 1, "the guide is one file");
  const guide = r2.FILES.lighting[0];
  assert.ok(guide.stamp, "the guide must be stamped, never sent as the master");
  assert.equal(r2.fileByKey(guide.key).label, guide.label, "guide key must resolve to its label");
  assert.ok(!bundle.has(guide.key), "the guide is not part of the bundle");
  console.log("ok  catalog: guide is one stamped PDF, outside the bundle");

  // ── licence stamp ───────────────────────────────────────────────────────
  // A name Helvetica cannot draw must not break the download; the email and
  // order still name the buyer.
  assert.equal(
    r2.licenceLine({ name: "प्रिया", email: "p@x.in", paymentId: "pay_1" }),
    "Licensed to p@x.in, order 1. Single-user licence. Not to be copied or redistributed."
  );
  assert.ok(r2.licenceLine({ name: "Priya Shārma", email: "p@x.in", paymentId: "pay_1" }).startsWith("Licensed to Priya Sharma (p@x.in), order 1."));
  const { PDFDocument } = require("pdf-lib");
  const blank = await PDFDocument.create();
  blank.addPage([595, 842]); blank.addPage([595, 842]);
  const line = r2.licenceLine({ name: "A Buyer", email: "a@b.in", paymentId: "pay_STAMP" });
  const stamped = await PDFDocument.load(await r2.stampPdf(await blank.save(), line));
  assert.equal(stamped.getPageCount(), 2, "stamping must keep every page");
  assert.equal(stamped.getSubject(), line, "the licence line is also in the PDF's properties");
  console.log("ok  stamp: ASCII-safe line, every page kept, licensee in the properties");

  // ── presign against the real bucket ─────────────────────────────────────
  if (!r2.configured()) {
    console.log("SKIP presign: R2 credentials not available");
    return;
  }
  const url = r2.presign("drafting/01-CAD-Blocks.zip", 300);
  assert.ok(url.startsWith("https://"), "presigned url should be https");
  assert.ok(url.includes("X-Amz-Signature="), "presigned url should carry a signature");

  // range-request one byte: proves auth without pulling 400 MB
  const res = await fetch(url, { headers: { Range: "bytes=0-0" } });
  assert.ok(res.status === 206 || res.status === 200, `expected 200/206, got ${res.status}`);
  console.log(`ok  presign: HTTP ${res.status} from R2`);

  // a tampered signature must be refused by R2, not just by us
  const bad = url.replace(/X-Amz-Signature=.{8}/, "X-Amz-Signature=00000000");
  const badRes = await fetch(bad, { headers: { Range: "bytes=0-0" } });
  assert.ok(badRes.status === 403, `tampered signature should 403, got ${badRes.status}`);
  console.log("ok  presign: tampered signature rejected by R2");

  // Every catalogued key must actually exist in the bucket. A typo here ships
  // a dead link to someone who has paid, and nothing else would catch it.
  const missing = [];
  for (const f of [...r2.FILES.architecture, ...r2.FILES.lighting]) {
    const r = await fetch(r2.presign(f.key, 120), { headers: { Range: "bytes=0-0" } });
    if (r.status !== 206 && r.status !== 200) missing.push(`${f.key} (HTTP ${r.status})`);
  }
  assert.equal(missing.length, 0, `objects not found in bucket:\n  ${missing.join("\n  ")}`);
  console.log(`ok  bucket: all ${r2.FILES.architecture.length + r2.FILES.lighting.length} catalogued objects exist`);

  // ── routes ──────────────────────────────────────────────────────────────
  // The scanner-safety property is the point of the two verbs, so exercise
  // both against the real app rather than trusting the code reads right.
  const app = require("./server.cjs");
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const port = server.address().port;
  const at = (p, opts) => fetch(`http://127.0.0.1:${port}${p}`, { redirect: "manual", ...opts });

  const good = r2.makeToken("pay_TEST123", "drafting/01-CAD-Blocks.zip");

  const page = await at(`/api/download/${good}`);
  const body = await page.text();
  assert.equal(page.status, 200, "GET should render the confirm page");
  assert.ok(body.includes("Start download"), "confirm page should offer a button");
  assert.ok(body.includes("CAD Blocks"), "confirm page should name the file");
  assert.ok(!body.includes("r2.cloudflarestorage.com"), "confirm page must not leak the R2 url");
  console.log("ok  route: GET renders confirm page, no R2 url exposed");

  const go = await at(`/api/download/${good}`, { method: "POST" });
  assert.equal(go.status, 303, `POST should 303, got ${go.status}`);
  const loc = go.headers.get("location") || "";
  assert.ok(loc.includes("r2.cloudflarestorage.com") && loc.includes("X-Amz-Signature="),
    "POST should redirect to a presigned R2 url");
  console.log("ok  route: POST grants and redirects to R2");

  // The guide: the confirm page says PDF, and POST hands over a stamped copy
  // under licensed/, never the master. Writes one small test object, then
  // deletes it.
  const book = r2.makeToken("pay_TEST123", guide.key);
  const bookPage = await (await at(`/api/download/${book}`)).text();
  assert.ok(bookPage.includes("Interior Lighting Guide") && bookPage.includes("PDF"), "confirm page should name the guide as a PDF");
  const t0 = Date.now();
  const bookGo = await at(`/api/download/${book}`, { method: "POST" });
  assert.equal(bookGo.status, 303, `guide POST should 303, got ${bookGo.status}`);
  const bookLoc = bookGo.headers.get("location") || "";
  assert.ok(bookLoc.includes("/licensed/pay_TEST123/Interior-Lighting-Guide.pdf"), "guide must redirect to the stamped copy");
  assert.ok(!bookLoc.includes("/lighting/Interior-Lighting-Guide.pdf"), "guide must never redirect to the master");
  const copy = await PDFDocument.load(new Uint8Array(await (await fetch(bookLoc)).arrayBuffer()));
  assert.equal(copy.getPageCount(), 116, "stamped copy should keep all 116 pages");
  assert.match(copy.getSubject() || "", /^Licensed to .*order TEST123\./, "stamped copy should name the order");
  console.log(`ok  route: guide stamped and handed over in ${Date.now() - t0} ms`);
  await fetch(r2.presign("licensed/pay_TEST123/Interior-Lighting-Guide.pdf", 60, "DELETE"), { method: "DELETE" });

  const moved = await at(`/api/download/${r2.makeToken("pay_X", "contracts/Old-Name.zip")}`);
  assert.equal(moved.status, 410, "a file that has moved should 410");
  assert.ok((await moved.text()).includes("/new\""), "and offer new links in one click");
  const forged = await at(`/api/download/abc.def`);
  assert.equal(forged.status, 410, "garbage token should 410");
  console.log("ok  route: moved files and forged tokens refused");

  server.close();
  console.log("\nall checks passed");
})().catch((err) => {
  console.error("FAILED:", err.message);
  process.exit(1);
});
