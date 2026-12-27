// Shows approved reviews wherever a page has <section data-reviews="<product>" hidden>.
// The reviews live in the owner's admin page (app.digitalassetlab.in/admin); nothing
// arrives here until it is approved there, and the section stays hidden until then.
(function () {
  var API = "https://app.digitalassetlab.in/api/store/reviews?product=";
  var slots = document.querySelectorAll("[data-reviews]");
  if (!slots.length) return;

  var el = function (tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text; // buyers' words are only ever text, never markup
    return n;
  };
  var stars = function (n) {
    var s = el("span", "rv-stars");
    s.style.setProperty("--n", n);
    s.setAttribute("role", "img");
    s.setAttribute("aria-label", n + " out of 5 stars");
    return s;
  };

  slots.forEach(function (slot) {
    fetch(API + encodeURIComponent(slot.dataset.reviews))
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (!d || !d.count) return;
        var wrap = el("div", "wrap"), head = el("div", "rv-head"), list = el("div", "rv-list");
        head.append(el("h2", "", "What buyers say"));
        if (d.average) {
          var avg = el("p", "rv-avg");
          avg.append(stars(d.average), el("span", "", d.average + " out of 5, from " + d.count + " reviews"));
          head.append(avg);
        }
        d.reviews.slice(0, 6).forEach(function (r) {
          var card = el("article", "rv");
          var who = el("p", "rv-who");
          who.append(el("b", "", r.name), el("span", "", r.free ? "Received a free copy" : "Verified buyer"));
          card.append(stars(r.stars), el("p", "rv-text", r.text), who);
          if (r.reply) {
            var a = el("p", "rv-reply");
            a.append(el("b", "", "Digital Asset Lab replied"), document.createTextNode(r.reply));
            card.append(a);
          }
          list.append(card);
        });
        wrap.append(head, list);
        slot.append(wrap);
        slot.classList.add("rv-sec");
        slot.hidden = false;
      })
      .catch(function () {}); // no reviews is not an error a visitor needs to see
  });

  // Icon: Tabler (MIT) star, filled.
  var star = "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M8.243 7.34l-6.38 .925l-.113 .023a1 1 0 0 0 -.44 1.684l4.622 4.499l-1.09 6.355l-.013 .11a1 1 0 0 0 1.464 .944l5.706 -3l5.693 3l.1 .046a1 1 0 0 0 1.352 -1.1l-1.091 -6.355l4.624 -4.5l.078 -.085a1 1 0 0 0 -.633 -1.62l-6.38 -.926l-2.852 -5.78a1 1 0 0 0 -1.794 0l-2.853 5.78z'/%3E%3C/svg%3E\")";
  var css = el("style");
  css.textContent =
    ".rv-sec{padding-block:clamp(3.5rem,7vh,5.5rem);border-top:1px solid var(--line)}" +
    ".rv-head{margin-bottom:2rem}.rv-head h2{font-size:clamp(1.7rem,3vw,2.4rem);font-weight:730;letter-spacing:-.02em;line-height:1.1}" +
    ".rv-avg{display:flex;align-items:center;gap:.6rem;margin-top:.7rem;color:var(--ink-soft);font-size:.95rem}" +
    ".rv-stars{display:inline-block;width:5.5rem;height:1.1rem;background:linear-gradient(90deg,oklch(56% .13 42) calc(var(--n)*20%),var(--line) 0);" +
    "-webkit-mask:" + star + " 0 0/1.1rem 1.1rem repeat-x;mask:" + star + " 0 0/1.1rem 1.1rem repeat-x}" +
    ".rv-list{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,18rem),1fr));gap:1.1rem;align-items:start}" +
    ".rv{padding:1.3rem 1.4rem;background:var(--surface);border:1px solid var(--line);border-radius:16px}" +
    ".rv-text{margin-top:.6rem;font-size:.98rem;line-height:1.6;white-space:pre-line;overflow-wrap:anywhere}" +
    ".rv-who{margin-top:.9rem;font-size:.88rem;display:flex;gap:.6rem;flex-wrap:wrap}.rv-who span{color:var(--ink-soft)}" +
    ".rv-reply{margin-top:.9rem;padding-top:.9rem;border-top:1px solid var(--line);font-size:.9rem;line-height:1.55;color:var(--ink-soft);white-space:pre-line}" +
    ".rv-reply b{display:block;color:var(--ink)}";
  document.head.append(css);
})();
