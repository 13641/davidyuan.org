// IBM5100 pico: the keyboard as a wall of pictures (_src/pages/ibm5100-pico/wall.js).
// Pointing at a key, tapping it or reaching it with Tab and the arrow keys plays its film in place, larger than the key; pressing it
// again goes to the key's next film, as on the machine. There is one video for the whole wall, and a film is fetched only when it is asked for.
// Without this script the wall is 36 pictures with their letters.
(() => {
  'use strict';
  const wall = document.querySelector('.wall');
  if (!wall) return;
  const films = JSON.parse(wall.querySelector('script').textContent);
  const keys = [...wall.querySelectorAll('.wall-k')];
  const line = wall.parentElement.querySelector('figcaption');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const rest = `<b>What each key plays.</b> Point at a key or tap it. Press it again for another film. ${wall.dataset.here} of the machine’s 112 films are here.`;
  const el = (name, text) => { const e = document.createElement(name); e.textContent = text; return e; };

  const now = document.createElement('div');
  now.className = 'wall-now'; now.setAttribute('aria-hidden', 'true');
  now.innerHTML = '<img alt=""><video muted loop playsinline preload="none"></video>';
  const [picture, video] = now.children;
  video.muted = true;
  wall.appendChild(now);
  keys.forEach((k, i) => { k.disabled = false; k.at = 0; k.tabIndex = i ? -1 : 0; });     // one stop for the Tab key; inside the wall the arrow keys lead on
  wall.setAttribute('role', 'toolbar'); wall.setAttribute('aria-label', 'The keys and their films');
  line.innerHTML = rest; line.setAttribute('aria-live', 'polite');

  let on = null;      // the key whose film is shown
  let wait = 0;       // a film starts when the pointer has rested on its key for a moment
  let motion = null;

  function stop() {
    clearTimeout(wait); now.classList.remove('is-playing');
    if (video.getAttribute('src')) { video.pause(); video.removeAttribute('src'); video.load(); }
  }
  function play(film) {
    video.src = wall.dataset.films + film.f;
    const seen = () => { if (video.getAttribute('src')) now.classList.add('is-playing'); };
    if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(seen); else video.addEventListener('playing', seen, { once: true });
    video.play().catch(() => {});
  }
  // The screen covers its key and stays inside the wall: over the first key it grows to the right, over the last one to the left.
  function place(k, grow) {
    const w = wall.getBoundingClientRect(), b = k.querySelector('img').getBoundingClientRect(), p = parseFloat(getComputedStyle(k).paddingLeft);
    const wide = w.width - 2 * p, high = w.height - 2 * p;      // from the first picture to the last
    const width = 5 * Math.floor(Math.min(320, wide * 0.86, (high * 5) / 3) / 5), height = (width * 3) / 5;      // whole pixels, so the film covers the picture exactly
    const whole = (v, edge) => Math.round(v + edge) - edge;
    const x = whole(p + ((b.left - w.left - p) / Math.max(1, wide - b.width)) * (wide - width), w.left);
    const y = whole(p + ((b.top - w.top - p) / Math.max(1, high - b.height)) * (high - height), w.top);
    now.style.width = `${width}px`; now.style.transform = `translate(${x}px, ${y}px)`;
    if (motion) motion.cancel();
    if (grow && !reduced.matches && now.animate) {
      motion = now.animate([{ transform: `translate(${b.left - w.left}px, ${b.top - w.top}px) scale(${b.width / width})` }, { transform: `translate(${x}px, ${y}px)` }], { duration: 170, easing: 'cubic-bezier(0.2, 0.7, 0.1, 1)' });
    }
  }
  function name(k) {
    const list = films[k.dataset.k], film = list[k.at], next = list[(k.at + 1) % list.length];
    const said = film.y ? `, ${film.y}` : '';
    line.replaceChildren(el('b', film.t), `${said}. ${film.src}.`, list.length > 1 ? ` Press ${k.dataset.k} again${next.t === film.t ? ' for a second film' : `: ${next.t}`}.` : '');
    k.setAttribute('aria-label', `${k.dataset.k}: ${film.t}${said}`);
  }
  // asked: with less motion wanted, a film plays only when its key is pressed
  function show(k, asked) {
    const fresh = on !== k; on = k; stop();
    keys.forEach((o) => { o.tabIndex = o === k ? 0 : -1; });
    const film = films[k.dataset.k][k.at];
    const lighter = /\.avif/.test(k.querySelector('img').currentSrc);      // the browser took the lighter copy of the key's picture, so it can show this one's too
    picture.src = wall.dataset.stills + (lighter ? film.s.replace(/\.jpg$/, '.avif') : film.s);
    now.classList.add('is-on'); place(k, fresh); name(k);
    if (!reduced.matches || asked) wait = setTimeout(play, fresh && !asked ? 90 : 0, film);
  }
  function hide() {
    if (!on) return;
    on = null; stop(); now.classList.remove('is-on'); line.innerHTML = rest;
  }

  keys.forEach((k) => {
    let before = false;                   // was this key's film on the screen already when it was pressed?
    k.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse' && on !== k) show(k); });
    k.addEventListener('pointerdown', () => { before = on === k; });
    k.addEventListener('focus', () => { if (on !== k && k.matches(':focus-visible')) show(k); });
    k.addEventListener('click', (e) => {
      const again = e.detail ? before : on === k;       // detail is 0 when the key is pressed on a keyboard
      if (again && !(reduced.matches && !video.getAttribute('src'))) k.at = (k.at + 1) % films[k.dataset.k].length;
      show(k, true);
    });
    k.addEventListener('blur', () => { if (on === k && !k.matches(':hover')) hide(); });
  });
  wall.addEventListener('keydown', (e) => {
    const way = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key], from = e.target.closest('.wall-k');
    if (!way || !from || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    const middle = (k) => { const r = k.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2, r.height]; };
    const [x, y, high] = middle(from); let best = null, least = Infinity;
    if (way[0]) best = keys[keys.indexOf(from) + way[0]];
    else keys.forEach((k) => {            // the nearest key of the next row
      const [a, b] = middle(k), rows = ((b - y) * way[1]) / high;
      if (rows > 0.5 && rows * 1e4 + Math.abs(a - x) < least) { least = rows * 1e4 + Math.abs(a - x); best = k; }
    });
    if (best) best.focus({ preventScroll: true });
  });
  wall.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' && !wall.querySelector('.wall-k:focus-visible')) hide(); });
  document.addEventListener('pointerdown', (e) => { if (on && !wall.contains(e.target)) hide(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hide(); });
  addEventListener('resize', () => { if (on) place(on, false); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) video.pause(); else if (video.getAttribute('src')) video.play().catch(() => {}); });
  if ('IntersectionObserver' in window) new IntersectionObserver((e) => { if (!e[e.length - 1].isIntersecting) hide(); }).observe(wall);
})();
