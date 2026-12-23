// Digital Asset Lab — shared page behaviour: scroll reveals, CAD draw-in,
// deck stack and page viewers.
(function () {

  document.documentElement.classList.add('js');



  // reveals + stagger + CAD draw-in
  var io = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) {
      if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); }
    });
  }, { threshold: 0.14 });
  document.querySelectorAll('.reveal, [data-stagger]').forEach(function (el) { io.observe(el); });
  function forceIn() {
    document.querySelectorAll('.reveal:not(.in), [data-stagger]:not(.in)').forEach(function (el) { el.classList.add('in'); });
  }
  setTimeout(forceIn, 1800);

  // delegated clicks: book filmstrip, deck viewer, deck stack.
  // (delegation + reading the thumb's own img src: survives the artifact's
  // asset inlining, where only src attributes become data URIs)
  document.addEventListener('click', function (e) {
    var bt = e.target.closest('.bthumb');
    if (bt) {
      var L = document.getElementById('spreadL'), R = document.getElementById('spreadR');
      if (!L || !R) return;
      document.querySelectorAll('.bthumb').forEach(function (x) { x.classList.remove('on'); });
      bt.classList.add('on');
      var srcB = bt.querySelector('img').getAttribute('src');
      L.style.opacity = 0; R.style.opacity = 0;
      setTimeout(function () {
        L.setAttribute('src', R.getAttribute('src'));   // page turns: old right becomes left
        R.setAttribute('src', srcB);
        L.style.opacity = 1; R.style.opacity = 1;
      }, 140);
      return;
    }
    var vt = e.target.closest('.vthumb');
    if (vt) {
      var v = vt.closest('.viewer');
      var main = v.querySelector('.viewer-main img');
      v.querySelectorAll('.vthumb').forEach(function (x) { x.classList.remove('on'); });
      vt.classList.add('on');
      var tEl = document.getElementById('viewerT'), xEl = document.getElementById('viewerX');
      main.style.opacity = 0;
      var srcV = vt.querySelector('img').getAttribute('src');
      setTimeout(function () {
        main.setAttribute('src', srcV); main.style.opacity = 1;
        if (tEl) tEl.textContent = vt.getAttribute('data-t') || '';
        if (xEl) xEl.textContent = vt.getAttribute('data-x') || '';
      }, 120);
      return;
    }
    if (e.target.closest('#deckStack') || e.target.closest('#deckNext')) deckAdvance();
  });

  // deck stack: card-deck shuffle
  var deckOrder = [], deckTimer = null, deckShown = 1;
  (function () {
    var stack = document.getElementById('deckStack');
    if (!stack) return;
    deckOrder = Array.prototype.slice.call(stack.querySelectorAll('.scard'));
    deckLayout();
    var mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (!mq.matches) deckTimer = setInterval(deckAdvance, 4500);
  })();
  function deckLayout() {
    deckOrder.forEach(function (c, i) {
      c.classList.remove('gone');
      c.style.zIndex = 40 - i;
      c.style.opacity = i > 3 ? 0 : (i === 3 ? 0.35 : 1);
      c.style.transform = i === 0 ? 'none'
        : 'translate(' + (i * 13) + 'px,' + (i * 9) + 'px) rotate(' + (i * 2.2) + 'deg)';
    });
    var top = deckOrder[0];
    var t = document.getElementById('deckT'), x = document.getElementById('deckX'), n = document.getElementById('deckIdx');
    if (t) t.textContent = top.getAttribute('data-t');
    if (x) x.textContent = top.getAttribute('data-x');
    if (n) n.textContent = deckShown;
  }
  function deckAdvance() {
    if (!deckOrder.length) return;
    var top = deckOrder.shift();
    deckOrder.push(top);
    deckShown = (deckShown % deckOrder.length) + 1;
    top.classList.add('gone');
    setTimeout(deckLayout, 380);
  }
})();

// Phone buy bar: visible only while no other buy button is on screen
// (the hero CTA at the top, the closing band, the footer at the bottom).
(function () {
  var bar = document.querySelector('[data-buybar]');
  if (!bar || !window.IntersectionObserver) return;
  var onScreen = new Set();
  var io = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) { e.isIntersecting ? onScreen.add(e.target) : onScreen.delete(e.target); });
    bar.classList.toggle('on', onScreen.size === 0);
  });
  document.querySelectorAll('.hero-cta, .band, footer.site').forEach(function (el) { io.observe(el); });
})();
