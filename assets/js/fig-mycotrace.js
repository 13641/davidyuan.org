// MycoTrace: the six tubes, replaying the digits a device logged (media/mycotrace-replay.json,
// made by _src/tools/mycotrace_replay.py from the device's SD-card log).
// Time runs 120 times faster than it did: one second here is two minutes there.
// Each change is drawn as the tube does it: through all ten cathodes once, in random order, 40 ms apart.
(() => {
  const root = document.querySelector('[data-replay]');
  if (!root) return;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const SPEED = 120;
  const SCROLL_MS = 40;
  const glyphs = [...root.querySelectorAll('.nixie span')];
  const toggle = root.querySelector('[data-toggle]');
  const track = root.querySelector('[data-track]');
  const fill = root.querySelector('.replay-fill');
  const clock = root.querySelector('[data-o="clock"]');

  let series = null;          // six lists of [seconds, digit, seconds, digit, ...]
  let total = 1;              // seconds in the recording
  let t = 0;                  // where we are in it
  let playing = false;
  let visible = false;
  let before = 0;
  const at = [0, 0, 0, 0, 0, 0];           // position in each list
  const shown = [null, null, null, null, null, null];
  const timers = [0, 0, 0, 0, 0, 0];

  function scrollTo(i, digit) {
    clearInterval(timers[i]);
    if (reduced.matches) { glyphs[i].textContent = digit; return; }
    const order = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].filter((d) => d !== digit);
    for (let k = order.length - 1; k > 0; k--) { const j = Math.floor(Math.random() * (k + 1)); [order[k], order[j]] = [order[j], order[k]]; }
    order.push(digit);
    let k = 0;
    timers[i] = setInterval(() => { glyphs[i].textContent = order[k++]; if (k >= order.length) clearInterval(timers[i]); }, SCROLL_MS);
  }

  // the digit a tube shows at time t (the last change at or before t)
  function locate(list, time) {
    let lo = 0, hi = list.length / 2 - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (list[mid * 2] <= time) lo = mid; else hi = mid - 1; }
    return lo;
  }

  function paint() {
    fill.style.setProperty('--p', `${((t / total) * 100).toFixed(2)}%`);
    const hour = Math.floor(t / 3600);
    clock.textContent = `Hour ${hour}`;
    track.setAttribute('aria-valuenow', String(hour));
  }

  // jump: set every tube straight to its digit
  function seek(time) {
    t = Math.max(0, Math.min(total, time));
    series.forEach((list, i) => {
      at[i] = locate(list, t);
      clearInterval(timers[i]);
      shown[i] = list[at[i] * 2 + 1];
      glyphs[i].textContent = shown[i];
    });
    paint();
  }

  function advance(dt) {
    t += dt * SPEED;
    if (t >= total) { seek(0); return; }           // start over
    series.forEach((list, i) => {
      let moved = false;
      while (at[i] + 1 < list.length / 2 && list[(at[i] + 1) * 2] <= t) { at[i] += 1; moved = true; }
      const digit = list[at[i] * 2 + 1];
      if (moved && digit !== shown[i]) { shown[i] = digit; scrollTo(i, digit); }
    });
    paint();
  }

  function frame(now) {
    const dt = Math.min(0.1, (now - before) / 1000 || 0); before = now;
    if (playing && visible && series) advance(dt);
    requestAnimationFrame(frame);
  }

  function setPlaying(on) {
    playing = on;
    toggle.setAttribute('aria-pressed', String(on));
    toggle.querySelector('span').textContent = on ? 'Pause' : 'Play';
  }

  toggle.addEventListener('click', () => setPlaying(!playing));
  const fromPointer = (e) => { const box = track.getBoundingClientRect(); seek(((e.clientX - box.left) / box.width) * total); };
  track.addEventListener('pointerdown', (e) => { track.setPointerCapture(e.pointerId); fromPointer(e); });
  track.addEventListener('pointermove', (e) => { if (track.hasPointerCapture(e.pointerId)) fromPointer(e); });
  track.addEventListener('keydown', (e) => {
    const step = { ArrowRight: 3600, ArrowUp: 3600, ArrowLeft: -3600, ArrowDown: -3600, PageUp: 86400, PageDown: -86400 }[e.key];
    if (step) { e.preventDefault(); seek(t + step); } else if (e.key === 'Home') { e.preventDefault(); seek(0); } else if (e.key === 'End') { e.preventDefault(); seek(total - 60); }
  });

  new IntersectionObserver(([e]) => {
    visible = e.isIntersecting;
    if (visible && !series && !root.dataset.loading) {
      root.dataset.loading = '1';
      fetch(root.dataset.replay).then((r) => r.json()).then((data) => {
        series = [...data.tubes, data.impedance];
        total = data.seconds;
        seek(0);
        if (!reduced.matches) setPlaying(true);     // it runs by itself; with "reduce motion" on, it waits for Play
      }).catch(() => {});
    }
  }, { rootMargin: '200px 0px' }).observe(root);
  requestAnimationFrame(frame);
  window.__replay = { get t() { return t; }, get playing() { return playing; }, seek: (x) => seek(x), get ready() { return !!series; } };   // for the automated checks
})();
