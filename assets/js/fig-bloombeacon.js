// BloomBeacon: the slice map. Pointing at the disc "touches" a region; the
// blade sweeps (slowed down) and the region lights when the blade passes it,
// which is how the device finds a touch: by when, not where.
(() => {
  const fig = document.querySelector('[data-slicer]');
  if (!fig) return;
  const map = fig.querySelector('.slicer-map');
  const svg = fig.querySelector('svg');
  const hit = fig.querySelector('[data-hit]');
  const blade = fig.querySelector('[data-blade]');
  const out = (k) => fig.querySelector(`[data-o="${k}"]`);
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

  const R0 = 39, PITCH = 15, WIDTH = 10, RINGS = 8, R1 = 154;   // electrode rings, mm from the axis
  let rpm = 550;
  let ring = 3;        // electrode 4
  let a0 = 60;         // start of the touched 10 degree region
  let angle = 0;       // where the drawn blade is, degrees clockwise from the hall pulse
  let visible = false;

  const pol = (r, deg) => [r * Math.sin(deg * Math.PI / 180), -r * Math.cos(deg * Math.PI / 180)];
  const f = (n) => n.toFixed(2);
  function wedge(r0, r1, s, e) {
    const [x0, y0] = pol(r1, s), [x1, y1] = pol(r1, e), [x2, y2] = pol(r0, e), [x3, y3] = pol(r0, s);
    return `M${f(x0)},${f(y0)}A${r1},${r1} 0 0 1 ${f(x1)},${f(y1)}L${f(x2)},${f(y2)}A${r0},${r0} 0 0 0 ${f(x3)},${f(y3)}Z`;
  }
  const ms = (v) => (v >= 100 ? `${v.toFixed(0)} ms` : `${v.toFixed(1)} ms`);

  function render() {
    const turn = 60000 / rpm;                 // ms per turn
    const r0 = R0 + ring * PITCH;
    hit.setAttribute('d', wedge(r0, r0 + WIDTH, a0, a0 + 10));
    out('where').textContent = `Electrode ${ring + 1} · ${a0}–${a0 + 10}°`;
    out('slices').textContent = `${a0 / 2 + 1}–${a0 / 2 + 5} of 180`;
    out('turn').textContent = ms(turn);
    out('slice').textContent = `${Math.round(turn / 180 * 1000)} µs`;
    out('pass').textContent = ms(turn / 36);
    out('after').textContent = ms(turn * a0 / 360);
  }

  function point(e) {
    const box = svg.getBoundingClientRect();
    const vb = svg.viewBox.baseVal;
    const x = vb.x + (e.clientX - box.left) / box.width * vb.width;
    const y = vb.y + (e.clientY - box.top) / box.height * vb.height;
    const r = Math.hypot(x, y);
    if (r < R0 || r > R1) return;
    let deg = Math.atan2(x, -y) * 180 / Math.PI;
    if (deg < 0) deg += 360;
    // the nearest electrode ring, and the 10 degree region (five slices) around the pointer
    ring = Math.max(0, Math.min(RINGS - 1, Math.round((r - R0 - WIDTH / 2) / PITCH)));
    a0 = Math.max(0, Math.min(350, Math.floor((deg - 4) / 2) * 2));
    render();
  }
  map.addEventListener('pointermove', point);
  map.addEventListener('pointerdown', point);

  fig.querySelectorAll('[data-rpm]').forEach((b) => b.addEventListener('click', () => {
    rpm = Number(b.dataset.rpm);
    fig.querySelectorAll('[data-rpm]').forEach((o) => o.setAttribute('aria-pressed', String(o === b)));
    render();
  }));

  // The sweep: one drawn turn takes a few seconds, faster for a higher RPM.
  let last = 0;
  function tick(t) {
    if (!visible) { last = 0; return; }
    if (last) angle = (angle + (t - last) / 1000 * (rpm / 550) * 100) % 360;   // 100 degrees per second at 550 RPM
    last = t;
    blade.setAttribute('transform', `rotate(${angle.toFixed(1)})`);
    hit.classList.toggle('is-lit', angle >= a0 && angle <= a0 + 10);
    requestAnimationFrame(tick);
  }
  if (!reduced.matches && 'IntersectionObserver' in window) {
    new IntersectionObserver(([e]) => {
      const was = visible;
      visible = e.isIntersecting;
      if (visible && !was) requestAnimationFrame(tick);
    }, { threshold: 0.2 }).observe(fig);
  } else {
    blade.setAttribute('transform', 'rotate(42)');
  }
  render();
})();
