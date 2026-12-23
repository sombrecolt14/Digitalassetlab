// Shared header behaviour: Products dropdown + mobile nav toggle.

// ── Products dropdown — turns the top-nav "Products" link into a hover menu ──
(function () {
  var link = document.querySelector(".nav nav a[href='#shelf'], .nav nav a[href='/#shelf']");
  if (!link) return;

  var style = document.createElement("style");
  style.textContent =
    ".nav-drop{ position:relative; display:inline-block; }" +
    ".nav-drop-menu{ position:absolute; top:calc(100% + .55rem); left:50%; transform:translateX(-50%) translateY(4px); min-width:16rem;" +
    "  background:var(--surface,#fff); border:1px solid var(--line,#ddd); border-radius:14px; padding:.5rem;" +
    "  box-shadow:0 18px 44px rgba(15,20,15,.16); opacity:0; visibility:hidden;" +
    "  transition:opacity .18s, transform .18s, visibility .18s; z-index:70; }" +
    /* invisible bridge so the menu doesn't close crossing the gap */
    ".nav-drop-menu::before{ content:''; position:absolute; top:-.7rem; left:0; right:0; height:.7rem; }" +
    ".nav-drop:hover .nav-drop-menu, .nav-drop:focus-within .nav-drop-menu{ opacity:1; visibility:visible; transform:translateX(-50%) translateY(0); }" +
    ".nav-drop-menu a{ display:flex; justify-content:space-between; align-items:baseline; gap:1rem; padding:.62rem .8rem; border-radius:9px; font-size:.9rem; color:var(--ink,#1a1a1a); }" +
    ".nav-drop-menu a:hover{ background:color-mix(in oklab, var(--line,#ddd) 40%, transparent); }" +
    ".nav-drop-menu a b{ font-weight:650; }" +
    ".nav-drop-menu a .p{ color:var(--ink-soft,#666); font-size:.82rem; font-variant-numeric:tabular-nums; }" +
    ".nav-drop-menu a.all{ border-top:1px solid var(--line,#ddd); margin-top:.3rem; border-radius:0 0 9px 9px; color:var(--ink-soft,#666); font-size:.84rem; }" +
    /* Phone menu. Every page's own CSS gives `.nav nav a` a top border and padding,
       which also hit the dropdown rows; these rules (injected last, higher specificity)
       turn it into one list: a PRODUCTS label, five priced rows, then plain links. */
    "@media (max-width:720px){" +
    "  .nav[data-open='true'] nav{ max-height:calc(100svh - 6rem); overflow-y:auto; }" +
    "  .nav .nav-drop{ display:block; }" +
    "  .nav .nav-drop-menu{ position:static; transform:none; opacity:1; visibility:visible; border:none; box-shadow:none; padding:0 0 .4rem; background:transparent; min-width:0; }" +
    /* the desktop hover/focus rule re-applies translateX(-50%) on hover or tap and shoves the list off-screen */
    "  .nav .nav-drop:hover .nav-drop-menu, .nav .nav-drop:focus-within .nav-drop-menu{ transform:none; }" +
    "  .nav .nav-drop-menu a:hover{ background:transparent; }" +
    "  .nav .nav-drop-menu::before{ display:none; }" +
    "  .nav .nav-drop-menu a.all{ display:none; }" +
    "  .nav .nav-drop > a{ display:block; border-top:none; padding:1rem 0 .35rem; font-size:.72rem; font-weight:700; letter-spacing:.12em; text-transform:uppercase; opacity:.55; }" +
    "  .nav .nav-drop-menu a{ color:inherit; border-top:none; border-radius:0; padding:.8rem 0; font-size:1.02rem; }" +
    "  .nav .nav-drop-menu a + a{ border-top:1px solid color-mix(in oklab, currentColor 14%, transparent); }" +
    "  .nav .nav-drop-menu a b{ font-weight:600; }" +
    "  .nav .nav-drop-menu a .p{ color:inherit; opacity:.6; }" +
    /* Studio tools: nothing to buy yet, so on phones it's one row, not a section. */
    "  .nav .nav-tools .nav-drop-menu{ display:none; }" +
    "  .nav .nav-tools > a{ display:flex; justify-content:space-between; align-items:baseline; padding:.9rem .1rem; font-size:1.02rem; font-weight:inherit; letter-spacing:0; text-transform:none; opacity:1;" +
    "    border-top:1px solid color-mix(in oklab, currentColor 14%, transparent); }" +
    "  .nav .nav-tools > a::after{ content:'Coming soon'; font-size:.82rem; opacity:.6; }" +
    "}";
  document.head.appendChild(style);

  function drop(a, items) {
    var wrap = document.createElement("span");
    wrap.className = "nav-drop";
    a.parentNode.insertBefore(wrap, a);
    wrap.appendChild(a);
    a.setAttribute("aria-haspopup", "true");
    var menu = document.createElement("div");
    menu.className = "nav-drop-menu";
    menu.innerHTML = items;
    wrap.appendChild(menu);
    return wrap;
  }

  var products = drop(link,
    '<a href="/architecture-bundle.html"><b>The Architecture Bundle</b><span class="p">₹2,399</span></a>' +
    '<a href="/presentation-library.html"><b>Presentation Library</b><span class="p">₹1,299</span></a>' +
    '<a href="/drafting-library.html"><b>Drafting Library</b><span class="p">₹1,499</span></a>' +
    '<a href="/contracts-billing.html"><b>Contracts</b><span class="p">₹899</span></a>' +
    '<a href="/interior-lighting-guide.html"><b>Interior Lighting Guide</b><span class="p">₹1,499</span></a>' +
    '<a class="all" href="' + link.getAttribute("href") + '">All products →</a>');

  // Studio tools sit right after Products on every store page.
  var tools = document.createElement("a");
  tools.href = "/studio-tools.html";
  tools.textContent = "Studio tools";
  products.parentNode.insertBefore(tools, products.nextSibling);
  drop(tools,
    '<a href="/budget-planner.html"><b>Budget Planner</b><span class="p">Coming soon</span></a>' +
    '<a href="/invoice-generator.html"><b>Invoice Generator</b><span class="p">Coming soon</span></a>' +
    '<a href="/site-tracker.html"><b>Site Tracker</b><span class="p">Coming soon</span></a>' +
    '<a class="all" href="/studio-tools.html">All studio tools →</a>').classList.add("nav-tools");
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

// ── Mobile nav toggle — shared across all pages with the sticky .nav header ──
(function () {
  var nav = document.querySelector(".nav");
  var toggle = nav && nav.querySelector(".nav-toggle");
  if (!nav || !toggle) return;

  function setOpen(open) {
    nav.setAttribute("data-open", String(open));
    toggle.setAttribute("aria-expanded", String(open));
  }
  toggle.addEventListener("click", function () {
    setOpen(nav.getAttribute("data-open") !== "true");
  });
  // close after tapping a link, or on Escape
  nav.querySelectorAll("nav a").forEach(function (a) {
    a.addEventListener("click", function () { setOpen(false); });
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") setOpen(false);
  });
})();
