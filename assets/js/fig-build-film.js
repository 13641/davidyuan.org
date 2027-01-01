// IBM5100 pico: the film of the build ([data-build-film]).
// It plays in a loop, without sound, while it is in view. The line under it names the stage that is on and its date
// and time; a press on a stage goes there. The round button (or a click on the film) pauses it. With reduced motion
// it stands still until it is asked to play. A phone gets the cut with one picture at a time.
(() => {
  'use strict';
  const root = document.querySelector('[data-build-film]');
  if (!root) return;
  const box = root.querySelector('.bf-film');
  const video = root.querySelector('video');
  const marks = [...root.querySelectorAll('.bf-s')];
  const now = root.querySelector('.bf-now');
  const filled = [];              // how far each part of the line is filled, as last written
  const total = Number(root.dataset.length);
  const at = marks.map((m) => Number(m.dataset.at)).concat(total);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const narrow = matchMedia('(max-width: 599.98px)');
  const PAUSE = '<svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor" aria-hidden="true"><path d="M4 3h3v10H4zM9 3h3v10H9z"/></svg>';
  const PLAY = '<svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor" aria-hidden="true"><path d="M4.5 2.5v11l9-5.5z"/></svg>';
  let seen = false;               // in view
  let held = reduced.matches;     // paused by hand, or not yet asked for
  let stage = -1;
  let goal = null;                // a time to go to as soon as the film is there
  let file = '';

  const button = document.createElement('button');
  button.type = 'button'; button.className = 'clip-b';
  box.appendChild(button);

  // which of the three files: one picture for phones, the smaller one where the film is small or data is to be saved
  function choose() {
    if (narrow.matches) return root.dataset.phone;
    const save = navigator.connection && navigator.connection.saveData;
    return save || box.clientWidth * Math.min(2, window.devicePixelRatio || 1) <= 1000 ? root.dataset.small : root.dataset.wide;
  }
  function load() {
    const next = choose();
    if (next === file) return;
    if (file) goal = video.currentTime;
    file = next; video.src = next;
  }

  function paint() {
    const t = goal === null ? video.currentTime : goal;
    let k = 0;
    while (k + 1 < marks.length && t >= at[k + 1] - 0.02) k += 1;
    marks.forEach((m, i) => { const p = Math.min(1, Math.max(0, (t - at[i]) / (at[i + 1] - at[i]))).toFixed(4); if (p !== filled[i]) m.style.setProperty('--p', filled[i] = p); });
    if (k === stage) return;
    stage = k;
    marks.forEach((m, i) => { if (i === k) m.setAttribute('aria-current', 'true'); else m.removeAttribute('aria-current'); });
    const name = document.createElement('b');
    name.textContent = marks[k].querySelector('.bf-n').textContent;
    now.replaceChildren(name, marks[k].querySelector('.bf-w').textContent);
  }
  // with every picture of the film, where the browser can say when there is one
  const picture = (fn) => (video.requestVideoFrameCallback ? video.requestVideoFrameCallback(fn) : requestAnimationFrame(fn));
  let ticking = false;
  function tick() { ticking = false; paint(); if (!video.paused) { ticking = true; picture(tick); } }

  function sync() {
    if (seen && !held && !document.hidden) { load(); video.play().catch(() => {}); } else video.pause();
  }
  function show() {
    button.innerHTML = held ? PLAY : PAUSE;
    button.setAttribute('aria-label', `${held ? 'Play' : 'Pause'} the film of the build`);
    box.classList.toggle('is-held', held);
  }
  function flip() { held = !held; show(); sync(); }

  // While it plays, a stage is entered at its first picture; while it rests, where all three pictures belong to it.
  function go(k) {
    goal = at[k] + (held ? 2.45 : 0.01);
    load();
    if (video.readyState > 0) video.currentTime = goal;
    else { video.preload = 'auto'; if (video.networkState !== 2) video.load(); }
    paint();
  }

  video.muted = true;
  video.addEventListener('loadedmetadata', () => { if (goal !== null) video.currentTime = goal; });
  video.addEventListener('seeked', () => { goal = null; paint(); });
  video.addEventListener('playing', () => { if (!ticking) tick(); });
  button.addEventListener('click', (e) => { e.stopPropagation(); flip(); });
  box.addEventListener('click', flip);
  marks.forEach((m, k) => m.addEventListener('click', () => go(k)));
  narrow.addEventListener('change', () => { if (file) { load(); sync(); } });
  document.addEventListener('visibilitychange', sync);
  if ('IntersectionObserver' in window) {
    new IntersectionObserver((entries) => { seen = entries[entries.length - 1].isIntersecting; sync(); }, { threshold: 0.2, rootMargin: '0px 0px 8% 0px' }).observe(box);
  } else { seen = true; sync(); }
  show(); paint();
})();
