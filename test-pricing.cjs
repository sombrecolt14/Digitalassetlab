// Money math, checked. Run with: node test-pricing.cjs
// Covers the two things that would be expensive to get wrong: what a buyer is
// charged after a code, and whether a launch-only code still works once the
// 100 spots are gone.
const assert = require("node:assert/strict");
const { PRODUCTS, totalAmount, couponRule, discountFor, resolveProducts } = require("./server.cjs").__pricing;

const rupees = (paise) => paise / 100;
const priceOf = (...keys) => totalAmount(keys.map((k) => PRODUCTS[k]));
const after = (code, open, ...keys) => {
  const sub = priceOf(...keys);
  const c = couponRule(code, open);
  return rupees(sub - (c.valid ? discountFor(sub, c.percent) : 0));
};

// Catalogue
assert.equal(rupees(priceOf("architecture")), 2399);
assert.equal(rupees(priceOf("presentation", "drafting", "contracts")), 3697);

// The advertised drops
assert.equal(after("NEW15", true, "architecture"), 2039, "NEW15 on the bundle");
assert.equal(after("LAB5", true, "architecture"), 2279, "LAB5 on the bundle");

// Codes are case- and whitespace-insensitive, because buyers paste them
assert.equal(after(" new15 ", true, "architecture"), 2039);

// Discounts land on whole rupees — nobody is billed 2,039.15
assert.equal(discountFor(239900, 15) % 100, 0);
assert.equal(discountFor(199800, 15), 30000);

// Launch-only expiry: NEW15 dies with the last spot, LAB5 carries on
assert.equal(couponRule("NEW15", false).valid, false);
assert.equal(couponRule("NEW15", false).reason, "expired");
assert.equal(after("NEW15", false, "architecture"), 2399, "expired code charges full price");
assert.equal(after("LAB5", false, "architecture"), 2279, "LAB5 outlives the launch");

// Anything else is worth nothing
assert.equal(couponRule("FREE", true).valid, false);
assert.equal(couponRule("NEW5", false).valid, false, "NEW5 is retired");
assert.equal(couponRule("", true).valid, false);
assert.equal(after("FREE", true, "architecture"), 2399);

// Codes apply to part-carts too
assert.equal(after("NEW15", true, "presentation", "contracts"), 1868);

// An empty cart resolves to nothing, never to a default product. Billing a
// buyer ₹2,399 for a bundle they never chose is the expensive failure here.
assert.equal(resolveProducts({}), null, "empty body must not resolve");
assert.equal(resolveProducts({ products: [] }), null, "empty cart must not resolve");
assert.equal(resolveProducts({ products: ["nope"] }), null, "unknown key must not resolve");
assert.deepEqual(resolveProducts({ products: ["contracts"] }).keys, ["contracts"]);
assert.deepEqual(resolveProducts({ product: "architecture" }).keys, ["architecture"], "legacy single key still works");

// The lighting guide: ₹1,499 on its own, LAB5 applies, and it sits beside the
// bundle rather than inside it. Next to the bundle it is the ₹1,299 add-on.
assert.equal(rupees(priceOf("lighting")), 1499);
assert.equal(after("LAB5", false, "lighting"), 1424, "LAB5 on the guide, rounded to whole rupees");
assert.equal(rupees(priceOf("architecture", "lighting")), 3698, "bundle plus the ₹1,299 add-on");
assert.equal(rupees(priceOf("lighting", "architecture")), 3698, "order in the cart doesn't matter");
assert.equal(after("LAB5", false, "architecture", "lighting"), 3513, "LAB5 applies to the whole order, add-on included");
assert.equal(rupees(priceOf("presentation", "lighting")), 2798, "no add-on price without the bundle");
assert.equal(rupees(priceOf("presentation", "drafting", "contracts", "lighting")), 5196, "all three parts is not the bundle");
assert.deepEqual(resolveProducts({ products: ["lighting", "architecture"] }).keys, ["lighting", "architecture"]);

console.log("pricing ok: bundle 2399, NEW15 2039, LAB5 2279, guide 1499 (LAB5 1424), bundle + guide 3698 (LAB5 3513), expiry holds, empty cart resolves to nothing");
