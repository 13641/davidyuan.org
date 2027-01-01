// Atlas of the Unseen: the controller, and the scans behind it.
// Eight unlabeled buttons, each with a slider, as on the TouchOSC layout in the exhibition. A pressed
// button switches the view to its camera; a slider sends a value from 0 to 1 (two decimals) and that
// value scales the camera's preset move, which is added to where the camera started. The cameras, their
// starting places and their moves are the ones stored in the project's Unreal level; they reach this
// page as the JSON inside the figure (written by _src/tools/atlas/, see the README).
// The picture is drawn here, in the browser, from the scan files (assets/js/splat.js). Each camera has
// its own file holding the splats it can see. Without WebGL2 the stills stay, and a slider only
// drifts its still a little.
(() => {
  const root = document.querySelector('[data-console]');
  if (!root) return;
  const cfg = JSON.parse(root.querySelector('script[type="application/json"]').textContent);
  const cams = cfg.cameras;
  const stage = root.querySelector('.console-stage');
  const stills = [...root.querySelectorAll('[data-view]')];
  const faders = [...root.querySelectorAll('[data-fader]')];
  const canvas = root.querySelector('canvas');
  const out = (k) => root.querySelector(`[data-o="${k}"]`);
  const clamp = (v) => Math.max(0, Math.min(1, v));
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const RAD = Math.PI / 180;

  // ---- the camera arithmetic of the level (Unreal's conventions: centimetres, x forward, y right, z up;
  //      a rotation is pitch, yaw, roll in degrees)
  const axes = ([pitch, yaw, roll]) => {
    const cp = Math.cos(pitch * RAD), sp = Math.sin(pitch * RAD), cy = Math.cos(yaw * RAD), sy = Math.sin(yaw * RAD), cr = Math.cos(roll * RAD), sr = Math.sin(roll * RAD);
    return {
      forward: [cp * cy, cp * sy, sp],
      right: [sr * sp * cy - cr * sy, sr * sp * sy + cr * cy, -sr * cp],
      up: [-(cr * sp * cy + sr * sy), cy * sr - cr * sp * sy, cr * cp],
    };
  };
  // where camera i is when its slider is at v: the start, plus v times the preset move
  const pose = (i, v) => {
    const c = cams[i];
    return { loc: c.start.loc.map((x, k) => x + v * c.move.loc[k]), rot: c.start.rot.map((x, k) => x + v * c.move.rot[k]), fov: c.fovX };
  };

  // ---- state
  const values = cams.map((c) => c.at);        // what each slider last sent
  const shown = values.slice();                 // what each camera is drawn at (follows `values` smoothly)
  let active = 0;
  let view = null;                              // the WebGL viewer, when there is one
  let live = false;                             // true once the active camera's scan is on screen
  const sets = cams.map(() => null);            // decoded scan per camera, once fetched: {n, pos, cov, col}
  let current = -1;                             // which camera's scan is in the viewer
  let anim = 0;
  let touched = false;                          // has the visitor used the controller yet?
  let wanted = 0;                               // the camera the visitor asked for last
  let onScreen = false;                         // near the window: time to start
  let inView = false;                           // in the window: worth animating
  const onView = []; const seen = (fn) => { if (inView) fn(); else onView.push(fn); };      // once it is in the window
  const wide = window.matchMedia('(min-width: 900px)');
  const grow = { t0: 0, time: 450 };
  let walking = -1;                             // the camera that moves by itself, until the controller is touched

  // ---- the stills (always there; the only picture without WebGL2, where a slider drifts its still a little)
  let plain = false;
  try { plain = !document.createElement('canvas').getContext('webgl2'); } catch (e) { plain = true; }
  const moves = [[0, -4, 0.10], [-4, 0, 0.06], [3, -3, 0.10], [0, 0, 0.16], [4, 0, 0.06], [0, 3, 0.12], [-3, -3, 0.08], [0, -4, 0.14]];
  function drift(i, v) {
    if (!plain) return;
    const img = stills[i];
    const [dx, dy, dz] = moves[i % moves.length]; const d = v - cams[i].at;
    img.style.setProperty('--tx', (dx * d * 2).toFixed(2));
    img.style.setProperty('--ty', (dy * d * 2).toFixed(2));
    img.style.setProperty('--s', (1.1 + dz * Math.abs(d)).toFixed(3));
  }

  function paintFader(i) {
    const track = faders[i].querySelector('.fader-track');
    track.style.setProperty('--v', values[i].toFixed(3));
    track.setAttribute('aria-valuenow', values[i].toFixed(2));
  }

  // ---- drawing
  const kick = () => { if (!anim) anim = requestAnimationFrame(frame); };
  function frame(now) {
    anim = 0;
    let again = false;
    // the camera follows the value sent, quickly but without jumping
    for (let i = 0; i < cams.length; i++) {
      if (i === walking) continue;              // its place is set to the exact point of its way, not to the slider's two decimals
      const d = values[i] - shown[i];
      if (Math.abs(d) > 0.0005 && !reduced.matches) { shown[i] += d * 0.35; again = true; } else shown[i] = values[i];
    }
    if (view && current >= 0) {
      const p = pose(current, shown[current]);
      if (grow.t0) {
        const g = Math.min(1, (now - grow.t0) / grow.time);
        view.grow = 0.6 + 0.4 * (1 - Math.pow(1 - g, 3));
        if (g >= 1) grow.t0 = 0; else again = true;
      }
      view.setCamera({ position: p.loc, ...axes(p.rot), fovX: p.fov });
    }
    if (again) kick(); else if (view && walking < 0) view.rest();
  }

  function status(text) { const el = out('load'); if (!el) return; el.textContent = text || ''; el.hidden = !text; }

  // ---- scans: fetched when first needed
  const waiting = cams.map(() => null);
  const used = cams.map(() => 0);
  const loads = new Set();                      // the ones on their way
  function fetchSet(i) {
    if (sets[i]) return Promise.resolve(sets[i]);
    if (waiting[i]) return waiting[i];
    const stop = new AbortController(); loads.add(stop);
    waiting[i] = (async () => {
      const res = await fetch(cams[i].file, { signal: stop.signal });
      if (!res.ok) throw new Error(`scan ${i + 1}: ${res.status}`);
      const total = cams[i].bytes || Number(res.headers.get('Content-Length')) || 0;
      let buf;
      if (res.body && total) {
        const reader = res.body.getReader(); const parts = []; let got = 0;
        for (;;) {
          const { done, value } = await reader.read(); if (done) break;
          parts.push(value); got += value.length;
          if (i === wanted && !sets[i]) status(`Loading the scan · ${Math.min(99, Math.round(got / total * 100))}%`);
        }
        const all = new Uint8Array(got); let o = 0; for (const p of parts) { all.set(p, o); o += p.length; }
        buf = all.buffer;
      } else buf = await res.arrayBuffer();
      loads.delete(stop);
      sets[i] = await view.read(buf);           // in a worker
      used[i] = performance.now();
      if (!wide.matches) {                      // a phone keeps three scans in memory
        const held = sets.map((s, j) => (s && j !== i && j !== current && j !== wanted ? j : -1)).filter((j) => j >= 0).sort((a, b) => used[a] - used[b]);
        while (held.length > 2) { const j = held.shift(); view.forget(sets[j]); sets[j] = null; waiting[j] = null; }
      }
      return sets[i];
    })();
    waiting[i].catch(() => { waiting[i] = null; loads.delete(stop); });
    return waiting[i];
  }
  // A page that is still loading something large when it is left cannot be kept by the browser, and "back" would start it from the beginning.
  addEventListener('pagehide', () => loads.forEach((stop) => stop.abort()));
  addEventListener('pageshow', (e) => { if (e.persisted && view && wanted >= 0 && !sets[wanted]) show(wanted); });

  // puts camera i on the display: a cut, as in the level (its Set View Target with Blend has a blend time of 0)
  async function show(i) {
    wanted = i;
    if (!view) return;
    let s = sets[i];
    if (!s) {
      // until this camera's scan has arrived its still is shown, not the camera that was on before
      if (live) { live = false; root.classList.remove('is-live'); }
      status('Loading the scan · 0%');
      try { s = await fetchSet(i); } catch (e) { if (i === wanted) status('This scan could not be loaded. The still stays.'); return; }
    }
    if (i !== wanted) return;                   // another button was pressed meanwhile
    used[i] = performance.now();
    status('');
    if (i === current) { if (!live) { live = true; root.classList.add('is-live'); } kick(); return; }
    current = i;
    view.setScan(s);
    if (!reduced.matches && live) { view.grow = 0.6; grow.t0 = performance.now(); }      // the splats settle into place
    const p = pose(i, shown[i]);
    view.setCamera({ position: p.loc, ...axes(p.rot), fovX: p.fov });
    await view.settle();
    if (!live) { live = true; root.classList.add('is-live'); }
    kick();
  }

  // ---- the controller
  function select(i, { fromUser = true } = {}) {
    active = i;
    stills.forEach((img, k) => { img.classList.toggle('is-on', k === i); img.setAttribute('aria-hidden', String(k !== i)); });
    faders.forEach((f, k) => {
      f.classList.toggle('is-on', k === i);
      f.querySelector('button').setAttribute('aria-pressed', String(k === i));
    });
    out('n').textContent = String(i + 1).padStart(2, '0');
    out('name').textContent = cams[i].label;
    if (fromUser) out('osc').textContent = `Button ${i + 1} · 1`;
    show(i);
  }

  function setValue(i, next, { fromUser = true } = {}) {
    walking = -1;
    values[i] = Math.round(clamp(next) * 100) / 100;          // two decimals, like the TouchOSC slider
    paintFader(i); drift(i, values[i]);
    if (fromUser) out('osc').textContent = `Slider ${i + 1} · ${values[i].toFixed(2)}`;
    kick();
  }

  const touch = () => { if (!touched) { touched = true; walking = -1; kick(); warm(true); } };
  faders.forEach((f, i) => {
    const track = f.querySelector('.fader-track');
    paintFader(i); drift(i, values[i]);
    f.querySelector('button').addEventListener('click', () => { touch(); select(i); });
    const fromPointer = (e) => { const box = track.getBoundingClientRect(); setValue(i, 1 - (e.clientY - box.top) / box.height); };
    track.addEventListener('pointerdown', (e) => { touch(); track.setPointerCapture(e.pointerId); fromPointer(e); });
    track.addEventListener('pointermove', (e) => { if (track.hasPointerCapture(e.pointerId)) fromPointer(e); });
    track.addEventListener('keydown', (e) => {
      const step = { ArrowUp: 0.01, ArrowRight: 0.01, ArrowDown: -0.01, ArrowLeft: -0.01, PageUp: 0.1, PageDown: -0.1 }[e.key];
      if (step) { e.preventDefault(); touch(); setValue(i, values[i] + step); }
      else if (e.key === 'Home') { e.preventDefault(); touch(); setValue(i, 0); }
      else if (e.key === 'End') { e.preventDefault(); touch(); setValue(i, 1); }
    });
  });

  // ---- start: the viewer is made when the figure comes near the screen, and the first scan with it
  function start() {
    if (view || plain || !canvas || !window.SplatView) return;
    try { view = new SplatView(canvas, { near: cfg.near || 10 }); } catch (e) { view = null; plain = true; stills.forEach((img, k) => drift(k, values[k])); return; }
    root.classList.add('has-gl');
    new ResizeObserver(() => { if (view) view.need(); }).observe(stage);
    canvas.addEventListener('webglcontextlost', () => { live = false; root.classList.remove('is-live'); });
    canvas.addEventListener('webglcontextrestored', () => { if (current >= 0) { live = true; root.classList.add('is-live'); } });
    show(active).then(() => { idle(); root.classList.add('is-warm'); seen(() => warm(false)); });      // from now on the other cameras' stills may load
  }

  // Until someone touches the controller, the slider of the camera on show moves by itself, slowly:
  // the picture is a place one can move through, and this shows it without a click.
  function idle() {
    if (reduced.matches || touched) return;
    const i = active; const from = values[i]; let t0 = 0;
    const span = 0.5; const base = Math.min(from, 1 - span);
    const phase = Math.acos(1 - 2 * clamp((from - base) / span));    // start from where the slider is
    const tick = (now) => {
      if (touched || active !== i) return;
      if (document.hidden || !inView) { t0 = 0; setTimeout(() => requestAnimationFrame(tick), 600); return; }
      if (!t0) t0 = now - (tick.t || 0);
      tick.t = now - t0;
      const v = base + span * (0.5 - 0.5 * Math.cos(phase + tick.t / 1000 * (2 * Math.PI / 18))), said = Math.round(clamp(v) * 100) / 100;
      walking = i; shown[i] = clamp(v); frame(now);
      if (said !== values[i]) { values[i] = said; paintFader(i); out('osc').textContent = `Slider ${i + 1} · ${said.toFixed(2)}`; }
      setTimeout(() => requestAnimationFrame(tick), 18);       // thirty pictures a second are enough for so slow a walk
    };
    setTimeout(() => requestAnimationFrame(tick), 1500);
  }

  // The other cameras' scans are fetched ahead, one at a time, so that their buttons answer at once: the
  // next camera's as soon as the first is up, the rest once the visitor has touched the controller. Only on
  // a wide screen: a phone fetches a scan when its button is pressed, and keeps the last three.
  // Not on a line that asks to save data or is slow.
  let warming = false; let warmAll = false;
  function warm(all) {
    if (all) warmAll = true;
    const c = navigator.connection;
    if (!view || warming || !wide.matches || (c && (c.saveData || /2g|3g/.test(c.effectiveType || '')))) return;
    const next = () => {
      const k = cams.findIndex((cam, j) => !sets[j] && !waiting[j] && (warmAll || j === (active + 1) % cams.length));
      if (k < 0) { warming = false; return; }
      warming = true;
      fetchSet(k).catch(() => {}).then(() => setTimeout(next, 250));
    };
    setTimeout(next, 600);
  }

  if ('IntersectionObserver' in window) {
    new IntersectionObserver((es) => { onScreen = es[0].isIntersecting; if (onScreen) start(); }, { rootMargin: '60% 0px' }).observe(root);
    new IntersectionObserver((es) => { inView = es[0].isIntersecting; if (inView) onView.splice(0).forEach((fn) => fn()); }, { threshold: 0.05 }).observe(root);
  } else { onScreen = inView = true; start(); }

  select(0, { fromUser: false });
  root.__atlas = { cams, values, shown, pose, axes, get view() { return view; }, get live() { return live; }, get current() { return current; }, get sets() { return sets; } };

  // ---- the film at the top: say which camera is on
  const hero = document.querySelector('.hero[data-shots]');
  if (hero) {
    const video = hero.querySelector('video'); const label = hero.querySelector('[data-shot]');
    const shots = hero.dataset.shots.split(',').map((s) => s.split(':').map(Number));     // [start in seconds, camera]
    let on = -1;
    const say = () => {
      let k = 0; while (k + 1 < shots.length && video.currentTime >= shots[k + 1][0]) k++;
      if (k !== on) { on = k; label.textContent = `Camera ${shots[k][1]} · ${cams[shots[k][1] - 1].label}`; }
    };
    if (video && label) { video.addEventListener('timeupdate', say); video.addEventListener('seeked', say); }
  }
})();
