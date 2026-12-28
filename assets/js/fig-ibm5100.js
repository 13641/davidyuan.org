// IBM5100 pico, the machine: the films of its memory card play on the screen in the photograph.
// As on the real one: a letter or number plays its film and stays with it, the same key again plays its next film,
// and the space bar plays all of them, one after the other. Left alone, the figure does that by itself while it is in view.
// The visitor's own keyboard works while the screen is in view; the space bar and every other key stay the browser's.
(() => {
  'use strict';
  const fig = document.querySelector('[data-m51]');
  if (!fig) return;
  const $ = (s) => fig.querySelector(s);
  const films = new Map(JSON.parse($('script[type="application/json"]').textContent));   // key -> [[file, name, year, source], …]
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const saving = !!(navigator.connection && navigator.connection.saveData);
  const REST = 10;    // seconds: while nobody chooses, a film of more than 16 seconds is left after this time (on the machine after 25),
  const LEAST = 6;    // and a loop shorter than this is played once more

  // the order in which everything is played: one film of every key, then the second ones, and so on
  const walk = [];
  for (let i = 0, more = true; more; i++) {
    more = false;
    films.forEach((list, k) => { if (list[i]) { walk.push([k, i]); more = true; } });
  }
  let now = walk[0];
  let pad = false;                              // the number pad was used
  let stay = false;                             // a key was pressed: its film goes round until another one is
  let held = reduced.matches || saving;         // paused
  let seen = false, near = false;               // the screen is in view; at least half of it is
  let started = false, rounds = 0, turn = 0, busy = false;       // busy: another film is on its way

  // ---- the screen: two players, so that a film is replaced only when the next one is ready
  const box = $('.m51-screen > div');
  const players = [0, 1].map(() => {
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.preload = 'auto'; v.tabIndex = -1; v.disableRemotePlayback = true;
    v.setAttribute('muted', ''); v.setAttribute('playsinline', '');
    v.addEventListener('ended', () => { if (v !== players[0] || busy) return; rounds += 1; if (rounds * v.duration < LEAST) v.play().catch(() => {}); else step(1); });
    v.addEventListener('timeupdate', () => { if (v === players[0] && !busy && !stay && !held && v.duration > 16 && v.currentTime > REST) step(1); });
    box.appendChild(v);
    return v;
  });
  const file = ([k, i]) => films.get(k)[i][0];
  function load(v, name) {
    if (v.dataset.film === name) return;
    v.dataset.film = name;
    v.src = `${fig.dataset.films}${name}.mp4`;
    v.load();
  }
  const next = (d) => { const i = walk.findIndex((w) => w[0] === now[0] && w[1] === now[1]); return walk[(i + d + walk.length) % walk.length]; };

  function show() {
    started = true;
    const mine = ++turn, name = file(now);
    label();
    const old = players[0];
    if (old.dataset.film === name && old.classList.contains('is-on')) { old.loop = stay; if (stay || old.ended) old.currentTime = 0; rounds = 0; busy = false; run(); return; }
    const v = players[1];
    busy = true;
    load(v, name);
    v.loop = stay;
    const ready = () => {
      if (mine !== turn || !busy) return;
      players.reverse(); rounds = 0; busy = false;
      v.classList.add('is-on'); old.classList.remove('is-on'); old.pause();
      run();
      if (!held && !saving && !stay) load(old, file(next(1)));      // the one after it, so that there is no wait
    };
    const drawn = () => { if (v.requestVideoFrameCallback) { v.requestVideoFrameCallback(ready); setTimeout(ready, 400); } else requestAnimationFrame(ready); };
    v.onerror = () => { if (mine === turn) skip(); };
    if (held || !seen) {                          // a still picture: a moment into the film, when there is something to see
      const still = () => { if (mine !== turn) return; v.onseeked = () => { v.onseeked = null; ready(); }; v.currentTime = Math.min(4, (v.duration || 4) * 0.4); };
      if (v.readyState >= 1) still(); else v.onloadedmetadata = () => { v.onloadedmetadata = null; still(); };
    } else {
      if (v.currentTime) v.currentTime = 0;
      v.play().then(drawn).catch((e) => { if (v.error) { if (mine === turn) skip(); } else refused(e); });
    }
  }
  function refused(e) { if (e && e.name === 'NotAllowedError') { held = true; buttons(); } }   // the browser does not let films start by themselves
  function skip() {                                // a film that cannot be loaded is left out
    const i = walk.findIndex((w) => w === now); const to = next(1);
    if (i >= 0 && walk.length > 1) { walk.splice(i, 1); now = to; show(); }
  }
  function run() {
    const v = players[0];
    if (!v.classList.contains('is-on')) return;
    if (seen && !held && !document.hidden) v.play().catch(refused); else v.pause();
  }

  // ---- choosing
  const say = document.createElement('p');
  say.className = 'm51-say'; say.setAttribute('role', 'status');
  fig.appendChild(say);
  const words = ([k, i]) => { const [, t, y, src] = films.get(k)[i]; return [k, `${t}${y ? `, ${y}` : ''}.`, src]; };
  function choose(k, onPad) {
    const list = films.get(k);
    if (!list) return;
    const again = now[0] === k ? (now[1] + 1) % list.length : 0;
    now = walk.find((w) => w[0] === k && w[1] === again) || walk.find((w) => w[0] === k) || now;
    pad = !!onPad; stay = true; held = false;
    tell(); show(); press();
  }
  function step(d) { now = next(d); pad = false; stay = false; show(); }
  function all() { stay = false; held = false; step(1); tell(); press(' '); }
  function tell() { const [k, t, src] = words(now); say.textContent = `${k}: ${t} ${src}`; }

  // ---- what is marked in the picture, and the caption
  const keys = [...fig.querySelectorAll('.m51-keys g')];
  const line = $('.m51-now');
  function label() {
    const [k, t, src] = words(now);
    keys.forEach((g) => g.classList.toggle('is-on', g.dataset.k === k && (k < '0' || k > '9' || g.hasAttribute('data-pad') === pad)));
    const kbd = document.createElement('kbd'), b = document.createElement('b');
    kbd.textContent = k; b.textContent = t;
    line.replaceChildren(kbd, b, ` ${src}`);
    line.title = `${t} ${src}`;
    buttons();
  }
  function press(k) {
    const g = keys.find((x) => (k ? x.dataset.k === k : x.classList.contains('is-on')));
    if (!g || reduced.matches) return;
    g.classList.add('is-down'); requestAnimationFrame(() => requestAnimationFrame(() => g.classList.remove('is-down')));
  }

  // ---- the buttons under the picture
  const ICON = {
    back: '<path d="M11 2.5v11l-7-5.5z"/><path d="M3 3h1.6v10H3z"/>', on: '<path d="M5 2.5v11l7-5.5z"/><path d="M11.4 3H13v10h-1.6z"/>',
    pause: '<path d="M4 3h3v10H4zM9 3h3v10H9z"/>', play: '<path d="M4.5 2.5v11l9-5.5z"/>',
  };
  const icon = (n) => `<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">${ICON[n]}</svg>`;
  const ctl = document.createElement('div');
  ctl.className = 'm51-ctl';
  const button = (cls, name, act) => { const b = document.createElement('button'); b.type = 'button'; b.className = `m51-b${cls}`; b.innerHTML = icon(name); b.addEventListener('click', act); ctl.appendChild(b); return b; };
  const back = button(' is-step', 'back', () => { step(-1); tell(); }), hold = button('', 'pause', flip), on = button(' is-step', 'on', () => { step(1); tell(); });
  back.setAttribute('aria-label', 'Previous animation'); on.setAttribute('aria-label', 'Next animation');
  line.after(ctl);
  function flip() { held = !held; buttons(); if (players[0].classList.contains('is-on')) run(); else show(); }
  function buttons() { hold.innerHTML = icon(held ? 'play' : 'pause'); hold.setAttribute('aria-label', held ? 'Play the animations' : 'Pause the animations'); }

  // ---- on a phone: a tap on the screen comes closer to it, another one steps back
  const small = matchMedia('(max-width: 699.98px)');
  const photo = $('.m51-photo'), sizes = photo.sizes;
  function closer(on) { fig.classList.toggle('is-near', on); photo.sizes = on ? '400vw' : sizes; }     // a sharper copy of the photo for the close view
  small.addEventListener('change', () => { if (!small.matches) closer(false); });

  // ---- the keys in the photograph
  $('.m51-keys').addEventListener('click', (e) => {
    const g = e.target.closest('g');
    if (e.target.hasAttribute('data-glass')) { if (small.matches) closer(!fig.classList.contains('is-near')); else flip(); }
    else if (g && g.dataset.k === ' ') all();
    else if (g) choose(g.dataset.k, g.hasAttribute('data-pad'));
  });

  // ---- the visitor's own keyboard
  document.addEventListener('keydown', (e) => {
    if (!near || e.defaultPrevented || e.repeat || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    if (document.documentElement.style.overflow === 'hidden') return;                                     // a picture is open full screen
    if (e.target.closest && e.target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
    const code = /^(?:Key|Digit|Numpad)([A-Z0-9])$/.exec(e.code || '');
    const k = /^[a-z0-9]$/i.test(e.key) ? e.key.toUpperCase() : code ? code[1] : '';
    if (films.has(k)) choose(k, /^Numpad/.test(e.code));
  });

  // ---- only while it can be seen
  document.addEventListener('visibilitychange', run);
  const screen = $('.m51-screen');
  const look = (part) => {
    seen = part > 0; near = part >= 0.5;
    if (seen && !started && !held) { started = true; show(); } else run();      // paused from the start: the still in the page stands for the first film
  };
  if ('IntersectionObserver' in window) new IntersectionObserver((es) => look(es[es.length - 1].isIntersecting ? es[es.length - 1].intersectionRatio || 0.01 : 0), { threshold: [0, 0.5] }).observe(screen);
  else look(1);
  label();
})();
