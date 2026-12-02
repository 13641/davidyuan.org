// Atlas of the Unseen: the controller. Eight unlabeled buttons switch between
// eight views of the scans; each button's slider sends a value from
// 0 to 1 (two decimals, as TouchOSC did) and drifts the picture a little.
// In the exhibition the slider moved a camera through the scan itself.
(() => {
  const root = document.querySelector('[data-console]');
  if (!root) return;
  const stills = [...root.querySelectorAll('[data-view]')];
  const faders = [...root.querySelectorAll('[data-fader]')];
  const out = (k) => root.querySelector(`[data-o="${k}"]`);
  // each camera has its own preset move: [x drift %, y drift %, extra zoom] at slider = 1
  const moves = [[0, -4, 0.10], [-4, 0, 0.06], [3, -3, 0.10], [0, 0, 0.16], [4, 0, 0.06], [0, 3, 0.12], [-3, -3, 0.08], [0, -4, 0.14]];
  const clamp = (v) => Math.max(0, Math.min(1, v));

  function apply(i, v) {
    const track = faders[i].querySelector('.fader-track');
    track.style.setProperty('--v', v.toFixed(3));
    track.setAttribute('aria-valuenow', v.toFixed(2));
    const [dx, dy, dz] = moves[i];
    stills[i].style.setProperty('--tx', (dx * (v - 0.5) * 2).toFixed(2));
    stills[i].style.setProperty('--ty', (dy * (v - 0.5) * 2).toFixed(2));
    stills[i].style.setProperty('--s', (1 + dz * v).toFixed(3));
  }

  function select(i) {
    stills.forEach((img, k) => img.classList.toggle('is-on', k === i));
    faders.forEach((f, k) => {
      f.classList.toggle('is-on', k === i);
      f.querySelector('button').setAttribute('aria-pressed', String(k === i));
    });
    out('n').textContent = String(i + 1).padStart(2, '0');
    out('name').textContent = faders[i].dataset.name;
    out('osc').textContent = `Button ${i + 1} · 1`;
  }

  faders.forEach((f, i) => {
    const track = f.querySelector('.fader-track');
    let v = Number(track.getAttribute('aria-valuenow'));
    const set = (next) => {
      v = Math.round(clamp(next) * 100) / 100;          // two decimals, like the TouchOSC slider
      apply(i, v);
      out('osc').textContent = `Slider ${i + 1} · ${v.toFixed(2)}`;
    };
    apply(i, v);
    f.querySelector('button').addEventListener('click', () => select(i));

    const fromPointer = (e) => {
      const box = track.getBoundingClientRect();
      set(1 - (e.clientY - box.top) / box.height);
    };
    track.addEventListener('pointerdown', (e) => { track.setPointerCapture(e.pointerId); fromPointer(e); });
    track.addEventListener('pointermove', (e) => { if (track.hasPointerCapture(e.pointerId)) fromPointer(e); });
    track.addEventListener('keydown', (e) => {
      const step = { ArrowUp: 0.01, ArrowRight: 0.01, ArrowDown: -0.01, ArrowLeft: -0.01, PageUp: 0.1, PageDown: -0.1 }[e.key];
      if (step) { e.preventDefault(); set(v + step); }
      else if (e.key === 'Home') { e.preventDefault(); set(0); }
      else if (e.key === 'End') { e.preventDefault(); set(1); }
    });
  });
})();
