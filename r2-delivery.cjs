// Download delivery from Cloudflare R2.
//
// Buyers never receive an R2 URL. They get a link to /api/download/<token> on
// our own domain; that route checks the token and a per-link download counter,
// then redirects to a short-lived presigned R2 URL.
//
// ponytail: SigV4 presigning is ~40 lines of crypto, so no AWS SDK. If we ever
// need multipart uploads or bucket admin from the app, pull in @aws-sdk then.
const crypto = require("crypto");

const {
  R2_ACCOUNT_ID,
  R2_ACCESS_KEY_ID,
  R2_SECRET_ACCESS_KEY,
  R2_BUCKET,
  DOWNLOAD_SECRET,
  RAZORPAY_KEY_SECRET,
} = process.env;

// How many times a delivery link may be redeemed, and how long each redemption's
// R2 URL lives. Links have no end date: the count alone stops one that was passed
// around, and the page it then shows emails the buyer new ones. The window
// matters: a big download that stalls and resumes must not burn a second
// redemption, so one click buys a day, not a single byte-stream.
const MAX_REDEMPTIONS = 5;
const PRESIGN_TTL_SECONDS = 24 * 60 * 60;

// Every product opens with its own START HERE guide: what is in the download,
// how to use it, the licence in one line. Small, so it is the one a buyer can
// read before committing to a 12 GB archive.
const START = {
  architecture: { key: "bundle/00-START-HERE.pdf", label: "Start here", gb: 0 },
  presentation: { key: "presentation/00-START-HERE.pdf", label: "Start here", gb: 0 },
  drafting: { key: "drafting/00-START-HERE.pdf", label: "Start here", gb: 0 },
  contracts: { key: "contracts/00-START-HERE.pdf", label: "Start here", gb: 0 },
};

// Object keys in the bucket, grouped by product. `gb` is the archive size, shown
// to the buyer so they can pick what they need. `group` is the sub-heading the
// bundle email files an archive under; a single-product email drops them,
// because the product name is already the heading.
//
// No em dashes in any label. They render inconsistently across mail clients and
// read as filler; a colon or a comma says the same thing.
const FILES = {
  drafting: [
    { key: "drafting/01-CAD-Blocks.zip", label: "CAD Blocks", gb: 0.43, group: "The Drafting Library" },
    { key: "drafting/02-SketchUp-Interior-Scenes.zip", label: "SketchUp: Interior Scenes", gb: 6.52, group: "The Drafting Library" },
    { key: "drafting/03-SketchUp-Exterior-and-Architecture.zip", label: "SketchUp: Exterior & Architecture", gb: 2.69, group: "The Drafting Library" },
    { key: "drafting/04-SketchUp-Furniture.zip", label: "SketchUp: Furniture", gb: 3.02, group: "The Drafting Library" },
    { key: "drafting/05-SketchUp-Joinery-and-Interior-Details.zip", label: "SketchUp: Joinery & Interior Details", gb: 1.38, group: "The Drafting Library" },
    { key: "drafting/06-SketchUp-Lighting-and-Electrical.zip", label: "SketchUp: Lighting & Electrical", gb: 0.54, group: "The Drafting Library" },
    { key: "drafting/07-SketchUp-Decor-Props-and-People.zip", label: "SketchUp: Decor, Props & People", gb: 1.56, group: "The Drafting Library" },
    { key: "drafting/08-SketchUp-Materials-and-Textures.zip", label: "SketchUp: Materials & Textures", gb: 5.18, group: "The Drafting Library" },
    { key: "drafting/09-Floor-Plans-and-Drawings.zip", label: "Floor Plans, Structural & Construction Details", gb: 1.59, group: "The Drafting Library" },
    { key: "drafting/10-CAD-Dynamic-Blocks.zip", label: "CAD: Dynamic Blocks", gb: 1.05, group: "The Drafting Library" },
  ],
  presentation: [
    { key: "presentation/01-Commercial-Design-Guides.zip", label: "13 Commercial Design Guides", gb: 0.54, group: "The Presentation Library" },
    { key: "presentation/02-Residential-Design-Guides.zip", label: "3 Residential Design Guides", gb: 0.29, group: "The Presentation Library" },
    { key: "presentation/03-Mood-Boards-and-Colour-Palettes.zip", label: "Mood Boards & Colour Palettes", gb: 0.16, group: "The Presentation Library" },
    { key: "presentation/Questionnaires.zip", label: "32 Client Questionnaires", gb: 0.01, group: "The Presentation Library" },
  ],
  contracts: [
    { key: "contracts/Contracts.zip", label: "11 Contract Templates", gb: 0.0, group: "Contracts" },
  ],
  // One PDF, no START HERE: the book is its own guide. Not in the bundle.
  // `stamp`: never handed over as is; see licensedCopy() below.
  lighting: [
    { key: "lighting/Interior-Lighting-Guide.pdf", label: "Interior Lighting Guide (PDF)", gb: 0.01, group: "Interior Lighting Guide", stamp: true },
  ],
};
// The bundle gets its own guide rather than the three separate ones, then
// every archive from all three libraries.
FILES.architecture = [START.architecture, ...FILES.presentation, ...FILES.drafting, ...FILES.contracts];
for (const k of ["presentation", "drafting", "contracts"]) FILES[k] = [START[k], ...FILES[k]];

const configured = () =>
  Boolean(R2_ACCOUNT_ID && R2_ACCESS_KEY_ID && R2_SECRET_ACCESS_KEY && R2_BUCKET);

// ── token ────────────────────────────────────────────────────────────────
// Stateless and self-describing: payment id, object key and expiry, signed.
// Nothing to look up to validate one, and a buyer cannot edit the key to
// reach a product they did not pay for.
const secret = () => DOWNLOAD_SECRET || RAZORPAY_KEY_SECRET || "";
const b64url = (buf) => Buffer.from(buf).toString("base64url");
const sign = (payload) =>
  crypto.createHmac("sha256", secret()).update(payload).digest("base64url").slice(0, 32);

// The time makes each new link its own, so its count starts at none. In links
// sent before 28 Dec 2026 that number was an end date; it no longer ends them.
function makeToken(paymentId, key) {
  const payload = b64url(`${paymentId}|${key}|${Date.now()}`);
  return `${payload}.${sign(payload)}`;
}

function readToken(token) {
  const [payload, sig] = String(token || "").split(".");
  if (!payload || !sig) return { ok: false, reason: "malformed" };
  const expected = sign(payload);
  // timingSafeEqual throws on length mismatch, so check that first
  if (sig.length !== expected.length) return { ok: false, reason: "bad-signature" };
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected)))
    return { ok: false, reason: "bad-signature" };
  const [paymentId, key] = Buffer.from(payload, "base64url").toString("utf8").split("|");
  return { ok: true, paymentId, key };
}

// ── presigned R2 URL (AWS SigV4) ─────────────────────────────────────────
const rfc3986 = (s) =>
  encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
const encodePath = (p) => p.split("/").map(rfc3986).join("/");
const hmac = (key, data) => crypto.createHmac("sha256", key).update(data).digest();
const sha256hex = (data) => crypto.createHash("sha256").update(data).digest("hex");

function presign(key, expiresSeconds = PRESIGN_TTL_SECONDS, method = "GET") {
  const host = `${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`;
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const scope = `${dateStamp}/auto/s3/aws4_request`;
  const canonicalUri = `/${encodePath(R2_BUCKET)}/${encodePath(key)}`;

  const query = [
    ["X-Amz-Algorithm", "AWS4-HMAC-SHA256"],
    ["X-Amz-Credential", `${R2_ACCESS_KEY_ID}/${scope}`],
    ["X-Amz-Date", amzDate],
    ["X-Amz-Expires", String(expiresSeconds)],
    ["X-Amz-SignedHeaders", "host"],
  ]
    .map(([k, v]) => [rfc3986(k), rfc3986(v)])
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`)
    .join("&");

  const canonicalRequest = [
    method,
    canonicalUri,
    query,
    `host:${host}\n`,
    "host",
    "UNSIGNED-PAYLOAD",
  ].join("\n");

  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    scope,
    sha256hex(canonicalRequest),
  ].join("\n");

  const signingKey = ["auto", "s3", "aws4_request"].reduce(
    (k, part) => hmac(k, part),
    hmac(`AWS4${R2_SECRET_ACCESS_KEY}`, dateStamp)
  );
  const signature = crypto.createHmac("sha256", signingKey).update(stringToSign).digest("hex");

  return `https://${host}${canonicalUri}?${query}&X-Amz-Signature=${signature}`;
}

// ── redemption counter ───────────────────────────────────────────────────
// Netlify Blobs is only present when running as a Netlify Function. Anywhere
// else (local, Hostinger) counting is skipped rather than failing the
// download — a buyer never gets blocked because storage is unavailable.
//
// peek() and spend() are separate on purpose. Mail scanners (Outlook Safe
// Links and friends) fetch every URL in an email to check it is safe; if a GET
// spent a redemption, a scanner could burn a buyer's entire allowance before
// they clicked anything. So GET only ever peeks, and spending needs a POST.
// Never swallow this quietly. A silent null here means the cap stops being
// enforced while every download still succeeds, which looks fine from outside
// and is only visible in the logs — so say so, once per cold start.
let blobWarned = false;
function blobStore() {
  try {
    const { getStore } = require("@netlify/blobs");
    return getStore("downloads");
  } catch (err) {
    if (!blobWarned) {
      blobWarned = true;
      console.error(
        "Netlify Blobs unavailable, download cap NOT enforced:",
        err.message
      );
    }
    return null;
  }
}

const counterId = (token) =>
  crypto.createHash("sha256").update(token).digest("hex").slice(0, 32);

// Reads here are eventually consistent, and cannot be otherwise: asking for
// strong consistency on this runtime fails with "the environment has not been
// configured with a 'uncachedEdgeURL' property", because Express runs through
// serverless-http in Lambda-compat mode rather than as a native Netlify
// function.
//
// That is acceptable for what this counts. Redemptions are minutes or hours
// apart in real use, which is far longer than propagation takes; back-to-back
// clicks within a second or two may read a stale value and cost the buyer
// nothing. The failure mode is a buyer getting an extra download, never being
// wrongly refused one.
//
// ponytail: if this ever needs to be exact, the counter belongs in a
// Cloudflare Durable Object next to the bucket, not here.

// A double click, or a big file that stops and is started again, is one download
// and not two. The counter holds "<used> <when last counted>";
// links used before 28 Dec 2026 hold the number alone.
const SAME_DOWNLOAD_MS = 15 * 60 * 1000;
function tally(value, now = Date.now()) {
  const [used = 0, at = 0] = String(value || 0).split(" ").map(Number);
  const again = used > 0 && now - at < SAME_DOWNLOAD_MS;
  return { used, again, left: Math.max(again ? 1 : 0, MAX_REDEMPTIONS - used) };
}

async function peekRedemption(token) {
  const store = blobStore();
  if (!store) return { used: 0, left: MAX_REDEMPTIONS, counted: false };
  try {
    return { ...tally(await store.get(counterId(token))), counted: true };
  } catch (err) {
    console.error("Redemption peek error:", err.message);
    return { used: 0, left: MAX_REDEMPTIONS, counted: false };
  }
}

async function spendRedemption(token) {
  const store = blobStore();
  if (!store) return { used: 0, allowed: true, counted: false };
  const id = counterId(token);
  try {
    const { used, again, left } = tally(await store.get(id));
    if (again) return { used, again, allowed: true, counted: true };
    if (!left) return { used, allowed: false, counted: true };
    await store.set(id, `${used + 1} ${Date.now()}`);
    return { used: used + 1, allowed: true, counted: true };
  } catch (err) {
    console.error("Redemption counter error:", err.message);
    return { used: 0, allowed: true, counted: false };
  }
}

// ── licensed copies ──────────────────────────────────────────────────────
// A file marked `stamp` is never sent as the master. Each download stamps the
// buyer's name, email and order on every page, uploads that copy under
// licensed/<paymentId>/ and sends the buyer there. Uploading is not optional:
// a Netlify Function cannot return a 6 MB body itself.
//
// ponytail: a visible line, not DRM. It names whose copy a shared file is;
// anyone determined can still edit it out of a PDF.
const { PDFDocument, StandardFonts, rgb, ParseSpeeds } = require("pdf-lib");

// Helvetica only covers Latin-1, and a name typed in Devanagari would throw
// mid-download, so keep plain ASCII. The email and order still identify them.
const ascii = (s) => String(s || "").normalize("NFKD").replace(/[^\x20-\x7E]/g, "").replace(/\s+/g, " ").trim();

function licenceLine({ name, email, paymentId }) {
  const n = ascii(name), e = ascii(email);
  const who = n && e ? `${n} (${e})` : n || e || "the buyer";
  // Razorpay's "pay_" prefix dropped so it reads as an order number; add it
  // back to look the payment up.
  return `Licensed to ${who}, order ${ascii(paymentId).replace(/^pay_/, "")}. Single-user licence. Not to be copied or redistributed.`;
}

// pdf-lib yields to the event loop every 100 objects by default, which takes
// the 116-page guide from 0.3 s to 4 s. Inside a 10 s function, no yielding.
async function stampPdf(bytes, line) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false, parseSpeed: ParseSpeeds.Fastest });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const page of doc.getPages()) {
    const { width } = page.getSize();
    // 5 pt, under the book's own footer (30 to 37 pt above the edge), on the
    // book's 51 pt text margin. Kept within 300 pt: the part openers' numerals
    // run off the bottom edge from x = 372 pt, so a longer line would sit on
    // them. A long name shrinks the type instead.
    const size = Math.min(5, Math.min(300, width - 102) / font.widthOfTextAtSize(line, 1));
    page.drawText(line, { x: 51, y: 14, size, font, color: rgb(0.45, 0.45, 0.45) });
  }
  doc.setSubject(line);
  return doc.save({ objectsPerTick: Infinity });
}

async function licensedCopy(key, who) {
  const master = await fetch(presign(key, 300));
  if (!master.ok) throw new Error(`master ${key}: HTTP ${master.status}`);
  const pdf = await stampPdf(new Uint8Array(await master.arrayBuffer()), licenceLine(who));
  const copy = `licensed/${String(who.paymentId).replace(/[^\w]/g, "")}/${key.split("/").pop()}`;
  const put = await fetch(presign(copy, 300, "PUT"), {
    method: "PUT",
    body: pdf,
    headers: { "Content-Type": "application/pdf" },
  });
  if (!put.ok) throw new Error(`upload ${copy}: HTTP ${put.status}`);
  return copy;
}

// Label and size for a key, so the confirm page can name what it is about to
// hand over instead of showing a bare object path.
const ALL_FILES = [START.architecture, ...FILES.drafting, ...FILES.presentation, ...FILES.contracts, ...FILES.lighting];
const isFile = (key) => ALL_FILES.some((f) => f.key === key);
const fileByKey = (key) =>
  ALL_FILES.find((f) => f.key === key) || { key, label: key.split("/").pop(), gb: 0 };

module.exports = {
  FILES,
  configured,
  makeToken,
  readToken,
  presign,
  tally,
  peekRedemption,
  spendRedemption,
  isFile,
  fileByKey,
  licenceLine,
  stampPdf,
  licensedCopy,
  MAX_REDEMPTIONS,
  PRESIGN_TTL_SECONDS,
};
