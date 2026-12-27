// The one-off letter to people who bought before the dynamic blocks were added
// (22 Dec 2026): their link to the new blocks, the lighting guide, and a request
// for a review. Sent one at a time by netlify/functions/desk.cjs.
// The moving picture is real AutoCAD on a studio photo (buyer-email/make_pictures.py);
// Gmail does not play video, so it is a GIF.
//
//   node update-email.cjs out.html      writes it with a made-up order, sends nothing
const crypto = require("crypto");
const shop = require("./server.cjs");
const r2 = require("./r2-delivery.cjs");
const { C, FONT, emailPage } = shop.mail;

const BLOCKS = r2.FILES.drafting.find((f) => f.key === "drafting/10-CAD-Dynamic-Blocks.zip");

// Whose review a link belongs to. The admin page makes the same code to check it
// (reviewKey in dal-studio-kit/cloud/src/store.js).
const reviewCode = (id, key) => `${id}.${crypto.createHmac("sha256", key).update(`review:${id}`).digest("hex").slice(0, 32)}`;

// null when the order does not hold the dynamic blocks.
function updateEmail(paymentId, keys, storeKey, base = "https://digitalassetlab.in") {
  const owned = ["architecture", "drafting"].find((k) => keys.includes(k));
  if (!owned) return null;
  const what = shop.PRODUCTS[owned].name.replace(/^The /, "");
  const guide = !keys.includes("lighting") && `${base}/interior-lighting-guide.html?utm_source=email&utm_medium=update`;
  const review = `${base}/review?for=${owned}&code=${reviewCode(paymentId, storeKey)}`;
  const blocks = `${base}/api/download/${r2.makeToken(paymentId, BLOCKS.key)}`;

  const say = {
    hello: `Hello, and thank you for buying the ${what}. We have added a set of dynamic blocks to it. You already own it, so there is nothing to pay.`,
    blocks: "Drag a grip and a door stretches to fit the opening. Click the arrow and a dining table changes from rectangular to round. There are twenty sections, from doors and kitchens to people, plants and cars, in metric and imperial. They open in AutoCAD 2013 or newer, and a PDF inside shows them all without AutoCAD.",
    link: "The link has no end date, so you can download them whenever it suits you.",
    guide: "A 116-page book on lighting homes in India, for architects and interior designers. It has a chapter for each room, 9 details drawn with sizes in millimetres, and 8 templates to use on your projects.",
    price: "It is ₹1,499 at launch. The list price is ₹1,999.",
    review: `Tap a star to rate the ${what}, then add a few lines about it.`,
    why: `You are getting this because you bought the ${what}. If you would rather not hear about updates, reply with “no updates” and we will stop. It does not affect your files.`,
  };

  const p = (t, o = "") => `<p style="font-family:${FONT};font-size:15px;color:${C.inkSoft};line-height:1.65;margin:0 0 14px;${o}">${t}</p>`;
  const h2 = (t) => `<h2 style="font-family:${FONT};font-size:19px;font-weight:500;color:${C.ink};letter-spacing:-0.01em;line-height:1.3;margin:0 0 8px;">${t}</h2>`;
  const button = (url, t, solid) => `<a href="${url}" style="display:inline-block;background:${solid ? C.ink : C.surface};border:1px solid ${C.ink};color:${solid ? "#ffffff" : C.ink};font-family:${FONT};font-weight:500;font-size:15px;padding:13px 24px;border-radius:999px;text-decoration:none;">${t}</a>`;
  // Mail apps do not allow typing or forms in an email, so each star opens the review
  // page with that rating already chosen, and the box opens the same page.
  const stars = [1, 2, 3, 4, 5].map((n) => `<td style="padding:0 6px 0 0;"><a href="${review}&stars=${n}" title="${n} star${n > 1 ? "s" : ""}" aria-label="Rate it ${n} star${n > 1 ? "s" : ""}" style="display:block;font-family:'Segoe UI Symbol','Arial Unicode MS',Arial,sans-serif;font-size:40px;line-height:44px;color:${C.clay};text-decoration:none;">&#9734;</a></td>`).join("");
  const box = `<a href="${review}" style="display:block;background:${C.surface};border:1px solid ${C.inkSoft};border-radius:10px;padding:14px 16px 64px;font-family:${FONT};font-size:15px;line-height:1.5;color:${C.inkSoft};text-decoration:none;">Write your review here</a>`;
  const part = (html) => `<tr><td style="padding:0 32px;"><div style="border-top:1px solid ${C.line};padding:28px 0 30px;">${html}</div></td></tr>`;

  const html = emailPage(base, `
        <tr><td style="padding:38px 32px 26px;">
          <h1 style="font-family:${FONT};font-size:27px;font-weight:500;color:${C.ink};margin:0 0 12px;letter-spacing:-0.02em;line-height:1.2;">643 dynamic blocks, added to your ${what}</h1>
          ${p(say.hello, "margin-bottom:20px;")}
          <img src="${base}/assets/email/desk.gif" width="536" alt="AutoCAD on a studio desk: a door is dragged wider, then a rectangular dining table changes to a round one" style="display:block;width:100%;max-width:536px;height:auto;border:0;border-radius:10px;margin:0 0 20px;">
          ${p(say.blocks, "margin-bottom:20px;")}
          ${button(blocks, `Download the blocks (${BLOCKS.gb} GB)`, true)}
          ${p(say.link, "font-size:13px;margin:14px 0 0;")}
        </td></tr>
        ${guide ? part(`
          <a href="${guide}" style="text-decoration:none;"><img src="${base}/og-lighting-guide.jpg" width="536" alt="The Interior Lighting Guide: its cover beside the pages on a cove in a false ceiling" style="display:block;width:100%;max-width:536px;height:auto;border:0;border-radius:10px;margin:0 0 20px;"></a>
          ${h2("New: the Interior Lighting Guide")}
          ${p(say.guide)}
          ${p(say.price, `color:${C.ink};margin-bottom:18px;`)}
          ${button(guide, "See the guide")}`) : ""}
        ${part(`
          ${h2("How are the files working for you?")}
          ${p(say.review, "margin-bottom:10px;")}
          <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 14px -3px;"><tr>${stars}</tr></table>
          ${box}`)}
        <tr><td style="padding:0 32px 26px;">
          ${p(say.why, "font-size:12px;margin:0;")}
        </td></tr>`);

  const text = [
    say.hello, say.blocks,
    `Download the dynamic blocks (${BLOCKS.gb} GB): ${blocks}`,
    say.link,
    ...(guide ? [`New: the Interior Lighting Guide\n${say.guide} ${say.price}\n${guide}`] : []),
    `How are the files working for you?\nRate the ${what} and add a few lines about it: ${review}`,
    say.why, "Digital Asset Lab",
  ].join("\n\n");

  return { subject: `Your ${what} has 643 new dynamic blocks`, html, text };
}

module.exports = { updateEmail, reviewCode };

if (require.main === module) {
  const m = updateEmail("pay_Sample01", ["architecture"], "sample-key", process.argv[3]);
  require("fs").writeFileSync(process.argv[2] || "update-email-preview.html", m.html);
  console.log(m.subject + "\n\n" + m.text);
}
