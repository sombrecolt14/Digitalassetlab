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
      var pct = s.percent;
      if (!pct) return;
      var html = (s.open ? "Launch code <b>" : "Code <b>") + s.code + "</b> takes <b>" + pct + "% off</b>";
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

// ── Snow, until the end of 5 January 2027 (IST) ──
// ponytail: switches itself off after the date; delete this block then.
// A canvas over the page (under the open menus, z 70), clicks pass through.
(function () {
  if (Date.now() >= Date.parse("2027-01-06T00:00:00+05:30")) return;
  if (window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  var c = document.createElement("canvas");
  c.setAttribute("aria-hidden", "true");
  c.style.cssText = "position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:50";
  document.body.appendChild(c);
  var ctx = c.getContext("2d"), flakes = [], w = 0, h = 0;

  // One flake drawn once and reused: white with a soft grey halo. Bright on
  // the dark bar, heroes and footer; faint on the paper pages.
  var sprite = document.createElement("canvas");
  sprite.width = sprite.height = 32;
  var s = sprite.getContext("2d"), g = s.createRadialGradient(16, 16, 0, 16, 16, 16);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.35, "rgba(255,255,255,0.9)");
  g.addColorStop(0.6, "rgba(150,160,180,0.14)");
  g.addColorStop(1, "rgba(150,160,180,0)");
  s.fillStyle = g;
  s.fillRect(0, 0, 32, 32);

  function flake(anywhere) {
    var r = 1 + Math.random() * 2.2;
    return {
      x: Math.random() * w,
      y: anywhere ? Math.random() * h : -8,
      r: r,
      vy: 14 + r * 9 + Math.random() * 8, // px a second: bigger flakes fall faster
      phase: Math.random() * 6.28,
      a: 0.55 + Math.random() * 0.45,
    };
  }
  function size() {
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = innerWidth;
    h = innerHeight;
    c.width = w * dpr;
    c.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var n = Math.min(110, Math.round((w * h) / 13000)); // about 30 on a phone, 90 on a laptop
    while (flakes.length < n) flakes.push(flake(true));
    flakes.length = n;
  }
  var last = 0;
  function tick(t) {
    var dt = last ? Math.min(0.05, (t - last) / 1000) : 0;
    last = t;
    ctx.clearRect(0, 0, w, h);
    flakes.forEach(function (f, i) {
      f.y += f.vy * dt;
      f.phase += dt * 0.7;
      f.x += Math.sin(f.phase) * 10 * dt;
      if (f.y > h + 8) flakes[i] = f = flake(false);
      ctx.globalAlpha = f.a;
      ctx.drawImage(sprite, f.x - f.r * 1.7, f.y - f.r * 1.7, f.r * 3.4, f.r * 3.4);
    });
    requestAnimationFrame(tick);
  }
  addEventListener("resize", size);
  size();
  requestAnimationFrame(tick);
})();
