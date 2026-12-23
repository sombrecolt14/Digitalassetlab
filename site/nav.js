// Shared top bar (.tb, styled by header.css): the Products and Studio tools
// menus, the phone menu, and the cart count.

// ── Menus: hover opens them on desktop (CSS); click, Escape and outside clicks here ──
(function () {
  var triggers = [].slice.call(document.querySelectorAll(".tb-trigger"));
  function closeAll(except) {
    triggers.forEach(function (t) { if (t !== except) t.setAttribute("aria-expanded", "false"); });
  }
  triggers.forEach(function (t) {
    t.addEventListener("click", function () {
      var open = t.getAttribute("aria-expanded") === "true";
      closeAll(t);
      t.setAttribute("aria-expanded", String(!open));
    });
  });
  document.addEventListener("click", function (e) { if (!e.target.closest(".tb-item")) closeAll(); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") closeAll(); });
})();

// ── Cart count on every page; checkout.js keeps it current as the cart changes ──
(function () {
  var cart = document.querySelector(".tb-cart");
  if (!cart || cart.querySelector(".cart-count")) return;
  var known = ["architecture", "presentation", "drafting", "contracts", "lighting"];
  var n = 0;
  try {
    n = JSON.parse(localStorage.getItem("dal-cart") || "[]").filter(function (k) { return known.indexOf(k) !== -1; }).length;
  } catch (e) {}
  if (!n) return;
  var b = document.createElement("span");
  b.className = "cart-count";
  b.textContent = n;
  cart.appendChild(b);
})();

// ── Live launch offer ──────────────────────────────────────────────────
// Every announce bar is filled from one server call so the code and the
// discount can't drift between pages. We deliberately publish no remaining
// count: the only honest one comes from real sales, and a running total is
// pressure dressed up as information.
(function () {
  var bars = document.querySelectorAll("[data-launch]");
  if (!bars.length || !window.fetch) return;

  fetch("/api/launch-status")
    .then(function (r) { return r.json(); })
    .then(function (s) {
      if (!s || !s.ok) return;
      var pct = s.open ? 15 : 5;
      var html = s.open
        ? 'Launch code <b>' + s.code + '</b> takes <b>' + pct + "% off</b>"
        : 'Launch price has ended · code <b>' + s.code + '</b> takes <b>' + pct + "% off</b>";
      bars.forEach(function (b) {
        (b.querySelector("[data-launch-text]") || b).innerHTML = html;
        b.setAttribute("data-live", "1");
      });
    })
    .catch(function () {});
})();

// ── Phone menu toggle ──
(function () {
  var bar = document.querySelector(".tb");
  var toggle = bar && bar.querySelector(".tb-toggle");
  if (!bar || !toggle) return;

  function setOpen(open) {
    bar.setAttribute("data-open", String(open));
    toggle.setAttribute("aria-expanded", String(open));
    toggle.setAttribute("aria-label", open ? "Close menu" : "Open menu");
  }
  toggle.addEventListener("click", function () {
    setOpen(bar.getAttribute("data-open") !== "true");
  });
  // close after tapping a link, or on Escape
  bar.querySelectorAll(".tb-nav a").forEach(function (a) {
    a.addEventListener("click", function () { setOpen(false); });
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") setOpen(false);
  });
})();
