// Recompass: the page's moving parts.
//   - clips play only while they are on screen (and not at all, until asked, for people who prefer reduced motion)
//   - the four hand-fed clips stay in step with each other
//   - "Point it yourself": dragging looks up the frame of the recording whose needle points that way
//   - the charts follow their videos, show values under the pointer, and jump the video when clicked
//   - KiCad 3D views that turn when dragged; the base board, part by part, stepping through its stops by itself
//   - copper layers
//   - "All at once": five ways of moving the needle, simulated live with the model in needle-sim.js
// Every number shown comes from media/recompass/data.json (measured from the recordings),
// from the firmware's drive rule, repeated below, or, in the simulated figure, from the needle model.
(() => {
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const rad = Math.PI / 180;
  const wrap = (d) => ((d + 540) % 360) - 180;
  const mod = (d) => ((d % 360) + 360) % 360;
  const deg = (v) => `${Math.round(mod(v)) % 360}°`;
  const pad3 = (v) => String(Math.round(mod(v)) % 360).padStart(3, '0');
  const signed = (v, digits = 0) => `${v < 0 ? '−' : '+'}${Math.abs(v).toFixed(digits)}`;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const frameOf = (t, fps, n) => clamp(Math.floor(t * fps + 0.01), 0, n - 1);
  const onScreen = (el, cb, threshold = 0.15) => {
    if ('IntersectionObserver' in window) new IntersectionObserver(([e]) => cb(e.isIntersecting), { threshold }).observe(el); else cb(true);
  };
  // once, a little before the element comes into view: time to fetch what it needs
  const ahead = (el, cb) => {
    if (!('IntersectionObserver' in window)) { cb(); return; }
    const io = new IntersectionObserver((es) => { if (es[es.length - 1].isIntersecting) { io.disconnect(); cb(); } }, { rootMargin: '500px 0px' });
    io.observe(el);
  };

  // ---- the measurements
  const srcEl = $('[data-src$="data.json"]');
  let dataPromise = null;
  const getData = () => {
    if (!dataPromise) dataPromise = srcEl ? fetch(srcEl.dataset.src).then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status)))) : Promise.reject(new Error('no data'));
    return dataPromise;
  };

  // ---- calls cb(seconds) each time the video shows a new frame
  function onFrame(video, cb) {
    if ('requestVideoFrameCallback' in HTMLVideoElement.prototype) {
      const tick = (now, meta) => { cb(meta.mediaTime); video.requestVideoFrameCallback(tick); };
      video.requestVideoFrameCallback(tick);
    } else {
      let last = -1;
      const tick = () => { if (video.currentTime !== last) { last = video.currentTime; cb(last); } requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
    }
  }

  // ---- clips that play while they are on screen
  const states = new WeakMap();
  const st = (v) => { if (!states.has(v)) states.set(v, { inView: false, held: false, asked: false }); return states.get(v); };
  const wants = (v) => { const s = st(v); return !s.held && (!reduced.matches || s.asked); };
  function sync(v) {
    if (st(v).inView && wants(v) && !document.hidden && (v.getAttribute('src') || v.querySelector('source'))) {
      const p = v.play(); if (p && p.catch) p.catch(() => {});
    } else v.pause();
  }
  // held = paused by the visitor; releasing it also counts as asking for motion
  const hold = (v, held) => { const s = st(v); s.held = held; if (!held) s.asked = true; sync(v); };
  const autos = $$('video[data-auto]');
  const io = 'IntersectionObserver' in window
    ? new IntersectionObserver((entries) => entries.forEach((e) => { st(e.target).inView = e.isIntersecting; sync(e.target); }), { threshold: 0.15 })
    : null;
  autos.forEach((v) => { v.muted = true; if (io) io.observe(v); else { st(v).inView = true; sync(v); } });
  document.addEventListener('visibilitychange', () => autos.forEach(sync));
  // a click on a plain disc pauses or plays it
  $$('.disc--hero, .disc--rec, .disc--clip').forEach((el) => {
    const v = $('video', el);
    if (v) el.addEventListener('click', () => { hold(v, !v.paused); el.dispatchEvent(new CustomEvent('held', { bubbles: true })); });
  });

  // ---- hero: the needle's direction and the two coils' share of the field (two bars), read off the recording as it plays
  const heroVideo = $('.disc--hero video');
  if (heroVideo) {
    const outPhi = $('[data-hero-phi]');
    // a bar grows from its middle: to the right for a positive value, to the left for a negative one
    const heroBar = (name, v) => {
      const el = $(`[data-hero-bar="${name}"]`); if (!el) return;
      $('i', el).style.setProperty('--v', v.toFixed(4));
      el.dataset.v = signed(v, 2);
    };
    getData().then((d) => {
      const T = d.turn;
      onFrame(heroVideo, (t) => {
        const i = frameOf(t, T.fps, T.frames);
        if (outPhi) outPhi.textContent = pad3(T.phi[i]);
        heroBar('x', Math.sin(T.theta[i] * rad));
        heroBar('y', Math.cos(T.theta[i] * rad));
      });
    }).catch(() => {});
  }

  // ---- a row of tabs (the board tour): arrow keys move along, one panel shows at a time
  function tabset(root, { tabs, panels, prev, next, onChange, onUser }) {
    let at = 0;
    const byHand = () => { if (onUser) onUser(); };   // a person, not the timer, picked a tab
    const go = (i, focus) => {
      at = clamp(i, 0, tabs.length - 1);
      tabs.forEach((t, k) => { t.setAttribute('aria-selected', String(k === at)); t.tabIndex = k === at ? 0 : -1; });
      panels.forEach((p, k) => p.classList.toggle('is-on', k === at));
      if (prev) prev.disabled = at === 0;
      if (next) next.disabled = at === tabs.length - 1;
      const list = tabs[at].closest('[role="tablist"]');
      if (list && list.scrollWidth > list.clientWidth) { const r = tabs[at].getBoundingClientRect(); const l = list.getBoundingClientRect(); if (r.left < l.left || r.right > l.right) list.scrollLeft += r.left - l.left - (l.width - r.width) / 2; }
      if (focus) tabs[at].focus({ preventScroll: true });
      root.dataset.at = String(at);
      if (onChange) onChange(at);
    };
    tabs.forEach((t, k) => {
      t.addEventListener('click', () => { byHand(); go(k); });
      t.addEventListener('keydown', (e) => {
        let i = null;
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') i = at + 1; else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') i = at - 1; else if (e.key === 'Home') i = 0; else if (e.key === 'End') i = tabs.length - 1;
        if (i === null) return;
        e.preventDefault(); byHand(); go(i, true);
      });
    });
    if (prev) prev.addEventListener('click', () => { byHand(); go(at - 1); });
    if (next) next.addEventListener('click', () => { byHand(); go(at + 1); });
    go(0);
    return { go, get at() { return at; } };
  }

  // ---- by hand: four clips from one recording, kept in step
  $$('figure[data-hand]').forEach((fig) => {
    const vids = $$('video[data-hand]', fig);
    const fill = $('.hand-fill', fig);
    if (!vids.length) return;
    const lead = vids[0];
    let inView = false; let held = false; let asked = false;
    vids.forEach((v) => { v.muted = true; v.loop = false; });
    const playAll = () => vids.forEach((v) => {
      if (v !== lead && Math.abs(v.currentTime - lead.currentTime) > 0.12) v.currentTime = lead.currentTime;
      const p = v.play(); if (p && p.catch) p.catch(() => {});
    });
    const run = () => { if (inView && !held && !document.hidden && (!reduced.matches || asked)) playAll(); else vids.forEach((v) => v.pause()); };
    lead.addEventListener('ended', () => { vids.forEach((v) => { v.currentTime = 0; }); run(); });
    if (fill) onFrame(lead, (t) => fill.style.setProperty('--p', clamp(t / (lead.duration || 6.5), 0, 1).toFixed(4)));
    $$('.disc', fig).forEach((d) => d.addEventListener('click', () => { held = !lead.paused; if (!held) asked = true; run(); }));
    onScreen(fig, (on) => { inView = on; run(); }, 0.2);
    document.addEventListener('visibilitychange', run);
  });

  // ---- charts: a playhead that follows the video, values under the pointer, click to jump
  // o: { n, fps, value(i) → what the playhead's dot sits on, rows(i) → [[key class, value, label], …], seek(i) }
  function setupChart(el, o) {
    const plot = $('.chart-plot', el); const head = $('.chart-head', el); const cross = $('.chart-cross', el); const tip = $('.chart-tip', el);
    const y0 = Number(el.dataset.y0); const y1 = Number(el.dataset.y1);
    const q = (v) => clamp(1 - (v - y0) / (y1 - y0), 0, 1);
    let at = 0;
    const setHead = (i) => { head.style.setProperty('--p', (i / o.n).toFixed(5)); head.style.setProperty('--q', q(o.value(i)).toFixed(5)); el.classList.add('is-live'); };
    const show = (i) => {
      at = i;
      cross.style.setProperty('--p', (i / o.n).toFixed(5));
      tip.style.setProperty('--p', (i / o.n).toFixed(5));
      tip.classList.toggle('is-left', i / o.n > 0.58);
      tip.replaceChildren(...o.rows(i).map(([cls, value, label]) => {
        const row = document.createElement('p');
        const k = document.createElement('i'); if (cls) k.className = cls; row.append(k);
        const b = document.createElement('b'); b.textContent = value;
        const s = document.createElement('span'); s.textContent = label;
        row.append(b, s);
        return row;
      }));
      el.classList.add('is-hover');
    };
    const hide = () => el.classList.remove('is-hover');
    const iAt = (e) => { const r = plot.getBoundingClientRect(); return clamp(Math.round(((e.clientX - r.left) / r.width) * o.n), 0, o.n - 1); };
    plot.addEventListener('pointermove', (e) => { show(iAt(e)); if (e.buttons & 1) o.seek(at); });
    plot.addEventListener('pointerdown', (e) => { show(iAt(e)); o.seek(at); });
    plot.addEventListener('pointerleave', hide);
    plot.addEventListener('pointercancel', hide);
    plot.addEventListener('blur', hide);
    plot.addEventListener('keydown', (e) => {
      const step = e.shiftKey ? 15 : 1;
      let i = el.classList.contains('is-hover') ? at : o.now();
      if (e.key === 'ArrowRight') i += step; else if (e.key === 'ArrowLeft') i -= step; else if (e.key === 'Home') i = 0; else if (e.key === 'End') i = o.n - 1; else if (e.key === 'Escape') { hide(); return; } else return;
      e.preventDefault();
      i = clamp(i, 0, o.n - 1);
      show(i); o.seek(i);
    });
    return { setHead };
  }
  const time = (i, fps) => `${(i / fps).toFixed(1)} s`;

  // ---- "Point it yourself"
  // The firmware's drive rule (CoilCompass_SmoothRotate.ino): X coil ~ sin θ, Y coil ~ cos θ,
  // each as a PWM duty out of 255, never above 128.
  const F_MAX = 0.435; const D_OFFSET = 0.065; const MAX_DUTY = 128;
  const dutyOf = (f) => { const a = Math.abs(f) * F_MAX; return a < 0.002 ? 0 : Math.min(MAX_DUTY, Math.floor((a + D_OFFSET * (1 - Math.exp(-a / 0.03))) * 255 + 0.5)); };

  function setupAim(fig, T) {
    const disc = $('[data-aim-disc]', fig); const video = $('video', disc);
    const out = (k) => $(`[data-o="${k}"]`, fig);
    const el = (k) => $(`[data-f="${k}"]`, fig);
    const n = T.frames; const fps = T.fps; const [u0, v0] = T.pivot;
    const modelLead = (th) => wrap(Math.atan2(Math.sin(th * rad) + T.k * Math.sin(T.earth * rad), Math.cos(th * rad) + T.k * Math.cos(T.earth * rad)) / rad - th);
    // which frame shows the needle nearest to each whole degree
    const lookup = new Uint16Array(360);
    for (let a = 0; a < 360; a++) {
      let best = 0; let bd = 1e9;
      for (let i = 0; i < n; i++) { const dd = Math.abs(wrap(T.phi[i] - a)); if (dd < bd) { bd = dd; best = i; } }
      lookup[a] = best;
    }
    const L = 0.6;   // the coil arrow's length, as a share of the board's radius
    const line = (node, x1, y1, x2, y2) => { node.setAttribute('x1', x1.toFixed(4)); node.setAttribute('y1', y1.toFixed(4)); node.setAttribute('x2', x2.toFixed(4)); node.setAttribute('y2', y2.toFixed(4)); };
    const headAt = (node, x, y, ux, uy, size) => {
      const bx = x - ux * size; const by = y - uy * size; const px = -uy * size * 0.48; const py = ux * size * 0.48;
      node.setAttribute('d', `M${x.toFixed(4)},${y.toFixed(4)}L${(bx + px).toFixed(4)},${(by + py).toFixed(4)}L${(bx - px).toFixed(4)},${(by - py).toFixed(4)}Z`);
    };
    const bar = (name, v) => $(`[data-bar="${name}"] .coilbar-t i`, fig).style.setProperty('--v', v.toFixed(4));
    let chart = null; let shown = -1;
    function show(i) {
      if (i === shown) return;
      shown = i;
      const th = T.theta[i]; const ph = T.phi[i];
      const cx = Math.sin(th * rad); const cy = -Math.cos(th * rad);
      const ex = Math.sin(T.earth * rad); const ey = -Math.cos(T.earth * rad);
      const ax = u0 + L * cx; const ay = v0 + L * cy;                       // tip of the coils' arrow
      const bx = ax + L * T.k * ex; const by = ay + L * T.k * ey;           // tip of Earth's arrow, drawn from there
      line(el('coil'), u0, v0, ax - cx * 0.05, ay - cy * 0.05); headAt(el('coil-h'), ax, ay, cx, cy, 0.085);
      line(el('earth'), ax, ay, bx - ex * 0.04, by - ey * 0.04); headAt(el('earth-h'), bx, by, ex, ey, 0.07);
      const sm = Math.hypot(bx - u0, by - v0) || 1;
      line(el('sum'), u0, v0, u0 + ((bx - u0) / sm) * 0.95, v0 + ((by - v0) / sm) * 0.95);   // the sum's direction, out to the rim
      out('theta').textContent = deg(th);
      out('phi').textContent = deg(ph);
      out('pull').textContent = `${signed(wrap(Math.round(ph) - Math.round(th)))}°`;   // from the rounded figures, so the three add up
      const x = Math.sin(th * rad); const y = Math.cos(th * rad);
      out('x').textContent = signed(x, 2); out('y').textContent = signed(y, 2);
      out('xpin').textContent = `${x >= 0 ? 'AIN1' : 'AIN2'} · ${Math.round((dutyOf(x) / 255) * 100)}%`;
      out('ypin').textContent = `${y >= 0 ? 'BIN1' : 'BIN2'} · ${Math.round((dutyOf(y) / 255) * 100)}%`;
      bar('x', x); bar('y', y);
      disc.setAttribute('aria-valuenow', String(Math.round(mod(ph)) % 360));
      disc.setAttribute('aria-valuetext', `Needle at ${Math.round(mod(ph)) % 360} degrees; the coils’ field, fitted, at ${Math.round(mod(th)) % 360}`);
      if (chart) chart.setHead(i);
    }

    // jump the video to a frame; while one jump is under way, remember only the latest request
    let pending = -1; let dragging = false; let loading = false;
    const go = () => {
      if (pending < 0 || video.seeking) return;
      if (video.readyState < 1) {   // not loaded yet (it loads when it first plays): fetch it, then jump
        if (!loading) { loading = true; video.preload = 'auto'; video.addEventListener('loadedmetadata', () => { loading = false; go(); }, { once: true }); video.load(); }
        return;
      }
      const t = (pending + 0.5) / fps; pending = -1; video.currentTime = t;
    };
    video.addEventListener('seeked', go);
    const btn = $('[data-toggle]', fig);
    const paint = () => { const playing = wants(video); btn.setAttribute('aria-pressed', String(playing)); btn.firstElementChild.textContent = playing ? 'Pause' : 'Play'; };
    const jump = (i) => { hold(video, true); paint(); pending = i; show(i); go(); fig.classList.add('is-used'); };
    btn.addEventListener('click', () => { hold(video, wants(video)); paint(); });
    paint();
    onFrame(video, (t) => { if (!dragging && pending < 0) show(frameOf(t, fps, n)); });

    const angleAt = (e) => { const r = disc.getBoundingClientRect(); const R = r.width / 2; return mod(Math.atan2(e.clientX - (r.left + R) - u0 * R, -(e.clientY - (r.top + R) - v0 * R)) / rad); };
    const pointTo = (e) => jump(lookup[Math.round(angleAt(e)) % 360]);
    disc.addEventListener('pointerdown', (e) => { if (e.button) return; dragging = true; try { disc.setPointerCapture(e.pointerId); } catch (err) { /* not capturable */ } pointTo(e); });
    disc.addEventListener('pointermove', (e) => { if (dragging) pointTo(e); });
    const drop = () => { dragging = false; };
    disc.addEventListener('pointerup', drop); disc.addEventListener('pointercancel', drop); disc.addEventListener('lostpointercapture', drop);
    disc.addEventListener('keydown', (e) => {
      const step = e.shiftKey ? 10 : 2;
      const now = shown < 0 ? 0 : shown;
      let i;
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp') i = (now + step) % n;
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') i = (now - step + n) % n;
      else if (e.key === 'Home') i = lookup[0];
      else if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); btn.click(); return; }
      else return;
      e.preventDefault(); jump(i);
    });

    const arrows = $('[data-fields-toggle]', fig);
    arrows.addEventListener('click', () => {
      const on = arrows.getAttribute('aria-pressed') !== 'true';
      arrows.setAttribute('aria-pressed', String(on)); arrows.firstElementChild.textContent = on ? 'Arrows on' : 'Arrows off';
      fig.classList.toggle('no-arrows', !on);
    });

    const chartEl = $('[data-chart="lead"]', fig);
    if (chartEl) {
      chart = setupChart(chartEl, {
        n, fps,
        value: (i) => wrap(T.phi[i] - T.theta[i]),
        rows: (i) => [['', time(i, fps), 'into the turn'], ['k-line', `${signed(wrap(T.phi[i] - T.theta[i]))}°`, 'measured'], ['k-dash', `${signed(modelLead(T.theta[i]))}°`, 'two-field model']],
        seek: jump,
        now: () => (shown < 0 ? 0 : shown),
      });
    }
    show(0);
    fig.classList.add('is-ready');
  }
  const aim = $('[data-aim]');
  if (aim) getData().then((d) => setupAim(aim, d.turn)).catch(() => {});

  // ---- the two recordings side by side
  const motion = $('[data-motion]');
  if (motion) {
    const vids = $$('video[data-rec-video]', motion);
    const btn = $('[data-motion-toggle]');
    const paint = () => { if (!btn) return; const playing = vids.some(wants); btn.setAttribute('aria-pressed', String(playing)); btn.firstElementChild.textContent = playing ? 'Pause both' : 'Play both'; };
    if (btn) btn.addEventListener('click', () => { const playing = vids.some(wants); vids.forEach((v) => hold(v, playing)); paint(); });
    motion.addEventListener('held', paint);
    paint();
    getData().then((d) => {
      const jumpTo = (video, fps) => (i) => { video.currentTime = (i + 0.5) / fps; };
      const one = (name, o) => {
        const fig = $(`[data-rec="${name}"]`, motion); if (!fig) return;
        const video = $('video', fig); const chartEl = $('.chart', fig); if (!video || !chartEl) return;
        let now = 0;
        const chart = setupChart(chartEl, { ...o, seek: jumpTo(video, o.fps), now: () => now });
        onFrame(video, (t) => { now = frameOf(t, o.fps, o.n); chart.setHead(now); });
        chart.setHead(0);
      };
      const S = d.step; const T = d.turn;
      // the stepping chart is drawn without the jump back at 12 o'clock
      const stepU = []; let turns = 0;
      S.phi.forEach((a, i) => { if (i && a + turns * 360 - stepU[i - 1] > 180) turns -= 1; else if (i && a + turns * 360 - stepU[i - 1] < -180) turns += 1; stepU.push(a + turns * 360); });
      if (stepU[0] > 180) for (let i = 0; i < stepU.length; i++) stepU[i] -= 360;
      one('step', { n: S.frames, fps: S.fps, value: (i) => stepU[i], rows: (i) => [['', time(i, S.fps), 'into the recording'], ['k-line', deg(S.phi[i]), 'needle']] });
      const phiU = []; turns = 0;
      T.phi.forEach((a, i) => { if (i && a + turns * 360 - phiU[i - 1] > 180) turns -= 1; else if (i && a + turns * 360 - phiU[i - 1] < -180) turns += 1; phiU.push(a + turns * 360); });
      one('turn', { n: T.frames, fps: T.fps, value: (i) => phiU[i], rows: (i) => [['', time(i, T.fps), 'into the turn'], ['k-line', deg(T.phi[i]), 'needle'], ['k-dash', deg(T.theta[i]), 'coils’ field, fitted']] });
    }).catch(() => {});
  }

  // ---- 3D views from KiCad: 24 frames in one sheet; dragging sideways turns the board.
  // Views that share data-turn-group (the base board's front and back) turn together.
  const turnGroups = new Map();
  $$('[data-turn]').forEach((el) => {
    const n = Number(el.dataset.frames); const cols = Number(el.dataset.cols); const rows = Math.ceil(n / cols);
    const group = el.dataset.turnGroup || '';
    if (group && !turnGroups.has(group)) turnGroups.set(group, []);
    const leads = !group || turnGroups.get(group).length === 0;   // one view of a group keeps time for all of it
    const peers = () => (group ? turnGroups.get(group).filter((t) => t.el !== el) : []);
    let frame = 0; let loaded = false; let loading = false; let used = false; let inView = false; let timer = 0;
    const show = (f, fromPeer) => {
      frame = ((f % n) + n) % n;
      el.setAttribute('aria-valuenow', String(frame * (360 / n)));
      if (loaded) el.style.backgroundPosition = `${((frame % cols) / (cols - 1)) * 100}% ${(Math.floor(frame / cols) / (rows - 1)) * 100}%`;
      if (!fromPeer) peers().forEach((t) => t.show(frame, true));
    };
    const load = () => {
      if (loaded || loading) return; loading = true;
      const im = new Image();
      const ready = () => { loaded = true; el.style.backgroundImage = `url("${el.dataset.sheet}")`; el.style.backgroundSize = `${cols * 100}% ${rows * 100}%`; el.classList.add('is-live'); show(frame, true); };
      im.src = el.dataset.sheet;
      if (im.decode) im.decode().then(ready, () => { if (im.naturalWidth) ready(); }); else im.onload = ready;      // unpacked first (it is large), then shown
    };
    const spin = () => { clearInterval(timer); if (leads && inView && !used && !reduced.matches && !document.hidden) timer = setInterval(() => show(frame + 1), 150); };
    const stop = (fromPeer) => { used = true; spin(); el.classList.add('is-used'); if (!fromPeer) peers().forEach((t) => t.stop(true)); };
    let x0 = 0; let f0 = 0; let dragging = false;
    el.addEventListener('pointerdown', (e) => { if (e.button) return; dragging = true; stop(); x0 = e.clientX; f0 = frame; try { el.setPointerCapture(e.pointerId); } catch (err) { /* not capturable */ } });
    el.addEventListener('pointermove', (e) => { if (!dragging) return; const per = Math.max(8, el.getBoundingClientRect().width / 30); show(f0 + Math.round((e.clientX - x0) / per)); });
    const drop = () => { dragging = false; };
    el.addEventListener('pointerup', drop); el.addEventListener('pointercancel', drop); el.addEventListener('lostpointercapture', drop);
    el.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight') show(frame + 1); else if (e.key === 'ArrowLeft') show(frame - 1); else if (e.key === 'Home') show(0); else return;
      e.preventDefault(); stop();
    });
    ahead(el, load);
    onScreen(el, (on) => { inView = on; if (on) { load(); peers().forEach((t) => t.load()); } spin(); }, 0.25);
    document.addEventListener('visibilitychange', spin);
    const api = { el, show, stop, load, get frame() { return frame; }, get loaded() { return loaded; } };
    if (group) turnGroups.get(group).push(api);
    el.__turn = api;
  });

  // ---- the base board from above (KiCad render), with parts outlined and routes drawn from the board file
  const NS = 'http://www.w3.org/2000/svg';
  const svgEl = (name, attrs = {}, text) => { const node = document.createElementNS(NS, name); for (const k in attrs) node.setAttribute(k, attrs[k]); if (text != null) node.textContent = text; return node; };
  const words = (s) => (s ? s.trim().split(/\s+/) : []);
  const readPcb = (node, base = {}) => ({
    side: node.dataset.side || base.side || 'a',
    parts: words(node.dataset.parts), also: words(node.dataset.also), flows: words(node.dataset.flows),
    tags: (node.dataset.tags || '').split(';').filter(Boolean).map((t) => [t.slice(0, t.indexOf(':')).trim(), t.slice(t.indexOf(':') + 1).trim()]),
    fit: node.dataset.fit || base.fit || 'full',
  });
  function pcbView(el, T) {
    const H = T.half;
    const svg = svgEl('svg', { viewBox: `${-H} ${-H} ${2 * H} ${2 * H}`, 'aria-hidden': 'true' });
    const imgs = {};
    for (const side of ['a', 'b']) { imgs[side] = svg.appendChild(svgEl('image', { href: el.dataset[side === 'a' ? 'imgA' : 'imgB'], x: -H, y: -H, width: 2 * H, height: 2 * H, class: 'pcb-img' })); }
    const over = svg.appendChild(svgEl('g'));
    el.replaceChildren(svg);
    // the view: centre (x, y) and width s, in millimetres; its height follows the picture's own shape
    let view = { x: 0, y: 0, s: 2 * H }; let raf = 0; let last = null; let lastSize = '';
    const shape = () => (el.clientHeight ? el.clientWidth / el.clientHeight : 1);
    const apply = (v, ar) => svg.setAttribute('viewBox', `${(v.x - v.s / 2).toFixed(3)} ${(v.y - v.s / ar / 2).toFixed(3)} ${v.s.toFixed(3)} ${(v.s / ar).toFixed(3)}`);
    const glide = (to, ar, jump) => {
      cancelAnimationFrame(raf);
      if (jump || reduced.matches || !el.offsetParent) { view = to; apply(view, ar); return; }
      const from = { ...view }; const t0 = performance.now();
      const tick = (now) => { const k = clamp((now - t0) / 450, 0, 1); const e = 1 - (1 - k) ** 3; view = { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e, s: from.s + (to.s - from.s) * e }; apply(view, ar); if (k < 1) raf = requestAnimationFrame(tick); };
      raf = requestAnimationFrame(tick);
    };
    function set(o, jump) {
      const sx = o.side === 'a' ? 1 : -1; const seen = o.side === 'a' ? 'F' : 'B';
      const ar = shape();
      imgs.a.style.opacity = o.side === 'a' ? 1 : 0; imgs.b.style.opacity = o.side === 'b' ? 1 : 0;
      const P = (p) => `${(sx * p[0]).toFixed(2)},${(-p[1]).toFixed(2)}`;
      const here = (ref) => T.parts[ref] && T.parts[ref].s === o.side;
      const boxOf = (ref) => { const xs = T.parts[ref].p.map((q) => sx * q[0]); const ys = T.parts[ref].p.map((q) => -q[1]); return { ref, x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }; };
      over.replaceChildren();
      for (const id of o.flows) for (const run of T.flows[id] || []) over.appendChild(svgEl('polyline', { points: run.p.map(P).join(' '), class: `pcb-flow${run.l === seen ? '' : ' is-under'}` }));
      const lit = [...o.also, ...o.parts].filter((r) => T.parts[r]).map(boxOf);
      for (const ref of o.also) if (T.parts[ref]) over.appendChild(svgEl('polygon', { points: T.parts[ref].p.map(P).join(' '), class: `pcb-part is-also${here(ref) ? '' : ' is-under'}` }));
      for (const ref of o.parts) if (T.parts[ref]) over.appendChild(svgEl('polygon', { points: T.parts[ref].p.map(P).join(' '), class: `pcb-part${here(ref) ? '' : ' is-under'}` }));
      // where to look: the whole board, or close on the parts that are lit
      const full = 2 * H * Math.max(1, ar);
      let to = { x: 0, y: 0, s: full };
      const main = o.parts.filter((r) => T.parts[r]).map(boxOf);   // the parts the view closes in on; the others stay outlined around them
      if (o.fit === 'parts' && (main.length || lit.length)) {
        const on = main.length ? main : lit;
        const bx0 = Math.min(...on.map((b) => b.x0)); const bx1 = Math.max(...on.map((b) => b.x1)); const by0 = Math.min(...on.map((b) => b.y0)); const by1 = Math.max(...on.map((b) => b.y1));
        const s = clamp(Math.max((bx1 - bx0) * 1.35 + 9, ((by1 - by0) * 1.35 + 9) * ar), 22, full);
        const fitX = (v) => (s >= 2 * H ? 0 : clamp(v, -H + s / 2, H - s / 2)); const fitY = (v) => (s / ar >= 2 * H ? 0 : clamp(v, -H + s / ar / 2, H - s / ar / 2));
        to = { x: fitX((bx0 + bx1) / 2), y: fitY((by0 + by1) / 2), s };
      }
      // labels: sized in screen pixels, and placed on whichever side of their part runs into nothing else
      const wpx = el.clientWidth;
      const fs = wpx ? clamp(wpx * 0.03, 11, 15) * (to.s / wpx) : to.s * 0.035;
      const hit = (a, b) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
      const vb = { x0: to.x - to.s / 2, x1: to.x + to.s / 2, y0: to.y - to.s / ar / 2, y1: to.y + to.s / ar / 2 };
      const others = Object.keys(T.parts).filter((r) => T.parts[r].s === o.side && !/^H\d/.test(r) && !lit.some((b) => b.ref === r)).map(boxOf);   // other parts on this face: a label over one would seem to name it
      const placed = [];
      for (const [ref, text] of o.tags) {
        if (!T.parts[ref]) continue;
        const pb = boxOf(ref); const w = text.length * fs * 0.56 + fs * 0.5; const h = fs * 1.3; const gap = fs * 0.45;
        const cx = (pb.x0 + pb.x1) / 2; const cy = (pb.y0 + pb.y1) / 2;
        const tries = [
          { x: pb.x1 + gap, y: cy, anchor: 'start' }, { x: pb.x0 - gap, y: cy, anchor: 'end' },
          { x: cx, y: pb.y0 - gap - h / 2, anchor: 'middle' }, { x: cx, y: pb.y1 + gap + h / 2, anchor: 'middle' },
        ];
        if (pb.x1 - pb.x0 > w * 0.95 && pb.y1 - pb.y0 > h * 1.6) tries.unshift({ x: cx, y: cy, anchor: 'middle', inside: true });
        let best = null;
        for (const c of tries) {
          const x0 = c.anchor === 'start' ? c.x : c.anchor === 'end' ? c.x - w : c.x - w / 2;
          const box = { x0, x1: x0 + w, y0: c.y - h / 2, y1: c.y + h / 2 };
          let cost = (Math.max(0, vb.x0 - box.x0) + Math.max(0, box.x1 - vb.x1)) * h * 4 + (Math.max(0, vb.y0 - box.y0) + Math.max(0, box.y1 - vb.y1)) * w * 4;
          for (const b of placed) cost += hit(box, b) * 3;
          for (const b of lit) if (!(c.inside && b.ref === ref)) cost += hit(box, b);
          for (const b of others) cost += hit(box, b) * 0.8;
          if (!best || cost < best.cost - 1e-9) best = { ...c, box, cost };
          if (cost === 0) break;
        }
        placed.push(best.box);
        over.appendChild(svgEl('text', { x: best.x.toFixed(2), y: best.y.toFixed(2), class: 'pcb-tag', 'text-anchor': best.anchor, 'font-size': fs.toFixed(3), 'stroke-width': (fs * 0.26).toFixed(3) }, text));
      }
      last = o;
      glide(to, ar, jump);
    }
    // built while hidden, or resized: lay out again once the picture has its real size
    if ('ResizeObserver' in window) new ResizeObserver(() => { const size = `${el.clientWidth}x${el.clientHeight}`; if (last && el.clientWidth && size !== lastSize) { lastSize = size; set(last, true); } }).observe(el);
    return { set };
  }
  let tourPromise = null;
  const getTour = (src) => { if (!tourPromise) tourPromise = fetch(src).then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status)))); return tourPromise; };
  const tourSrc = ($('[data-tour]') || {}).dataset ? $('[data-tour]').dataset.src : null;
  if (tourSrc) {
    getTour(tourSrc).then((T) => {
      // pictures of the board among the pictures of the process: fixed
      $$('[data-pcb]:not(.tour-pcb)').forEach((el) => pcbView(el, T).set(readPcb(el)));
      // the tour: one picture that follows the selected part
      const fig = $('[data-tour]'); const stage = $('.tour-pcb', fig);
      const view = pcbView(stage, T);
      const panels = $$('.tour-step', fig); const tabs = $$('.tour-tabs [role="tab"]', fig);
      // It moves on by itself while it is on screen, so its seven stops are seen without a click.
      // It waits while the pointer is on the picture or the text, and stops for good once a stop is picked by hand.
      const toggle = $('[data-auto-toggle]', fig);
      let auto = !reduced.matches; let inView = false; let over = false; let timer = 0; let set = null;
      const dwell = () => Number(fig.dataset.dwell) || 6500;
      const paint = () => { if (toggle) { toggle.setAttribute('aria-pressed', String(auto)); toggle.firstElementChild.textContent = auto ? 'Pause' : 'Play'; } };
      const arm = () => {
        clearTimeout(timer); fig.classList.remove('is-running');
        if (!set || !auto || !inView || over || document.hidden || fig.querySelector(':focus-visible')) return;
        void fig.offsetWidth;   // so the tab's progress line starts over
        fig.style.setProperty('--dwell', `${dwell()}ms`); fig.classList.add('is-running');
        timer = setTimeout(() => { set.go((set.at + 1) % tabs.length); arm(); }, dwell());
      };
      set = tabset(fig, { tabs, panels, prev: $('.tour-nav [data-prev]', fig), next: $('.tour-nav [data-next]', fig), onChange: (i) => view.set(readPcb(panels[i])), onUser: () => { auto = false; paint(); arm(); } });
      if (toggle) toggle.addEventListener('click', () => { auto = !auto; paint(); arm(); });
      [$('.tour-stage', fig), $('.tour-panels', fig)].filter(Boolean).forEach((zone) => {
        zone.addEventListener('pointerenter', () => { over = true; arm(); });
        zone.addEventListener('pointerleave', () => { over = false; arm(); });
      });
      fig.addEventListener('focusin', arm); fig.addEventListener('focusout', () => setTimeout(arm, 0));
      onScreen(fig, (on) => { inView = on; arm(); }, 0.5);
      document.addEventListener('visibilitychange', arm);
      paint();
      // inside the capacitor and resistor steps, each row picks out its own parts
      panels.forEach((p) => $$('.tour-items li', p).forEach((li) => {
        const on = () => { const base = readPcb(p); const mine = words(li.dataset.parts); view.set({ ...base, side: li.dataset.side || base.side, parts: mine, also: base.parts.filter((r) => !mine.includes(r)), tags: mine.map((r) => [r, r]), fit: 'parts' }); $$('.tour-items li', p).forEach((x) => x.classList.toggle('is-on', x === li)); };
        const off = () => { view.set(readPcb(p)); li.classList.remove('is-on'); };
        li.addEventListener('pointerenter', on); li.addEventListener('focus', on); li.addEventListener('click', on);
        li.addEventListener('pointerleave', off); li.addEventListener('blur', off);
      }));
      fig.classList.add('is-ready');
    }).catch(() => {});
  }

  // ---- copper layers: apart or together, one coil or both
  $$('[data-layers]').forEach((fig) => {
    const set = (attr, val) => {
      fig.dataset[attr] = val;
      $$(`[data-${attr}-set]`, fig).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset[`${attr}Set`] === val)));
    };
    ['state', 'show'].forEach((attr) => $$(`[data-${attr}-set]`, fig).forEach((b) => b.addEventListener('click', () => set(attr, b.dataset[`${attr}Set`]))));
    const key = $('[data-layers-key]', fig.closest('.row') || document);
    const hot = (l) => { if (l) fig.dataset.hot = l; else delete fig.dataset.hot; if (key) $$('li', key).forEach((li) => li.classList.toggle('is-on', li.dataset.l === l)); };
    const link = (node) => {
      node.addEventListener('pointerenter', () => hot(node.dataset.l)); node.addEventListener('pointerleave', () => hot(''));
      node.addEventListener('focus', () => hot(node.dataset.l)); node.addEventListener('blur', () => hot(''));
    };
    if (key) $$('li', key).forEach(link);
    $$('.lay', fig).forEach(link);
  });

  // ---- "All at once": five ways of moving the needle, simulated as you watch
  // The needle model and the five motions are in needle-sim.js, which the build also uses to draw the figure's
  // still state. Here the same needles are stepped on in real time, so a needle that is dragged aside and let go
  // swings back the way the model says. The figure's clock runs through one plot (4 s) after another.
  $$('[data-prims]').forEach((fig) => {
    const Sim = window.NeedleSim; if (!Sim) return;
    const w0 = Number(fig.dataset.w0); const zeta = Number(fig.dataset.zeta);
    const HZ = 60; const WIN = Sim.WINDOW; const NW = WIN * HZ; const DT = Sim.DT;
    const btn = $('[data-prims-toggle]', fig);
    const xs = Array.from({ length: NW + 1 }, (_, i) => i / NW);
    let t = 0;                       // the figure's clock, seconds
    let win = 0;                     // which plot it is in
    let held = reduced.matches;      // paused by the visitor, or waiting to be asked
    let inView = false; let raf = 0; let last = 0; let frames = 0;

    const panels = Sim.primitives(w0, zeta).map((p) => {
      const el = $(`[data-prim="${p.id}"]`, fig); if (!el) return null;
      const plan = Sim.settled(p, w0, zeta, HZ);
      return { p, el, plan, wrap: Sim.wraps(p), s: { th: plan.th[0], om: plan.om[0] }, grab: null, tx: [], tv: [], trail: [],
        dial: $('.dial', el), needle: $('.dial-needle', el), cast: $('.dial-cast', el), field: $('.dial-field', el), ghosts: $$('.dial-ghost', el), out: $('[data-prim-v]', el), run: $('.prim-run', el),
        own: false,                  // the needle has left the planned motion (somebody moved it): its line is then drawn point by point
        chart: $('.chart', el), plot: $('.chart-plot', el), head: $('.chart-head', el), live: $('[data-prim-live]', el), planPath: $('[data-prim-plan]', el), fieldPath: $('[data-prim-field]', el) };
    }).filter(Boolean);
    if (!panels.length) return;

    // the settled motion at sample i of the plot the clock is in (the motions repeat every two plots)
    const at = (o, i) => (win % 2) * NW + i;
    const slides = window.CSS && CSS.supports('width: 1cqw');       // the drawn line can be uncovered instead of drawn (sheet.css)
    // how far the needle is from that motion now, in degrees
    const astray = (o) => { const x = clamp((t - win * WIN) * HZ, 0, NW), i = Math.min(NW - 1, Math.floor(x)), a = o.plan.th[at(o, i)], b = o.plan.th[at(o, i + 1)]; return Math.abs(wrap(o.s.th - a - (b - a) * (x - i))); };
    // writes a style only when it is another one than before
    const put = (node, key, value) => { const was = node.__put || (node.__put = {}); if (was[key] === value) return; was[key] = value; if (key[0] === '-') node.style.setProperty(key, value); else node.style[key] = value; };
    const shown = (o, v) => (o.wrap ? Sim.mod(v) : v);
    const q = (v) => clamp(1 - (v - Sim.Y0) / (Sim.Y1 - Sim.Y0), 0, 1);

    function paintPlan(o) {           // the whole of this plot's motion: the field, and the needle once it has settled into it
      const a = (win % 2) * NW;
      const d = Sim.pathOf(xs, o.plan.th.slice(a, a + NW + 1), o.wrap);
      o.planPath.setAttribute('d', d);
      o.own = !slides || astray(o) > 0.6;
      if (!o.own) o.live.setAttribute('d', d);
      o.fieldPath.setAttribute('d', Sim.pathOf(xs, o.plan.phi.slice(a, a + NW + 1), o.wrap));
      o.dial.dataset.dir = win % 2 ? 'back' : 'there';
    }
    function paint(o) {               // one instrument and its plot, as they are now
      const turn = `rotate(${Sim.mod(o.s.th).toFixed(1)}deg)`; const x = clamp((t - win * WIN) / WIN, 0, 1);
      put(o.needle, 'transform', turn);
      put(o.cast, 'transform', `${Sim.CAST} ${turn}`);
      put(o.field, 'transform', `rotate(${Sim.mod(o.p.field(t)).toFixed(1)}deg)`);
      // where the needle was a moment ago, fainter the further back: only seen while it moves
      o.trail.push(o.s.th); if (o.trail.length > 10) o.trail.shift();
      o.ghosts.forEach((g, k) => {
        const past = o.trail[Math.max(0, o.trail.length - 1 - (k + 1) * 3)];
        const away = Math.abs(o.s.th - past);
        const seen = (clamp((away - 1.5) / 22, 0, 1) * [0.2, 0.13, 0.07][k]).toFixed(2);
        put(g, 'opacity', seen);
        if (seen !== '0.00') put(g, 'transform', `rotate(${Sim.mod(past).toFixed(1)}deg)`);
      });
      const says = deg(o.s.th);
      if (says !== o.says && (!running() || o.beat !== (o.beat = frames >> 1))) { o.says = says; o.out.textContent = says; }      // the number changes with every second picture
      if (!o.own && (o.grab || astray(o) > 0.6)) o.own = true;
      if (o.own) o.live.setAttribute('d', Sim.pathOf(o.tx, o.tv, o.wrap));
      put(o.run, '--p', o.own ? '1' : x.toFixed(4));
      put(o.head, '--p', x.toFixed(5));
      put(o.head, '--q', q(shown(o, o.s.th)).toFixed(4));
    }
    function note(o) { o.tx.push(clamp((t - win * WIN) / WIN, 0, 1)); o.tv.push(o.s.th); }
    function turnOver() {             // the clock has run into the next plot
      win = Math.floor(t / WIN + 1e-9);
      panels.forEach((o) => { o.tx = []; o.tv = []; paintPlan(o); note(o); });
    }
    function advance(dt) {
      for (let n = Math.max(1, Math.round(dt / DT)); n > 0; n--) {
        panels.forEach((o) => { if (!o.grab) Sim.step(o.s, o.p.field(t), DT, w0, zeta); });
        t += DT;
        if (Math.floor(t / WIN + 1e-9) !== win) turnOver();
      }
      panels.forEach(note);
    }
    // put every needle where its settled motion has it at sample i of this plot (used by the plots: click to jump)
    function jump(i) {
      t = win * WIN + i / HZ;
      panels.forEach((o) => {
        const k = at(o, i);
        o.s.th = o.p.field(t) - (o.plan.phi[k] - o.plan.th[k]); o.s.om = o.plan.om[k]; o.grab = null; o.trail = [];
        const a = (win % 2) * NW; const base = o.s.th - o.plan.th[k];
        o.tx = xs.slice(0, i + 1); o.tv = o.plan.th.slice(a, a + i + 1).map((v) => v + base);
        o.own = !slides; if (!o.own) o.live.setAttribute('d', o.planPath.getAttribute('d'));
        paint(o);
      });
    }

    const running = () => inView && !held && !document.hidden;
    const tick = (now) => {
      raf = 0; if (!running()) return;
      if (last && now - last < 14) { raf = requestAnimationFrame(tick); return; }      // sixty pictures a second, also on a display that shows more
      frames += 1;
      advance(Math.min(0.05, last ? (now - last) / 1000 : 1 / 60)); last = now;
      panels.forEach(paint);
      raf = requestAnimationFrame(tick);
    };
    const kick = () => { if (running()) { if (!raf) { last = 0; raf = requestAnimationFrame(tick); } } else if (raf) { cancelAnimationFrame(raf); raf = 0; } paintBtn(); };
    function paintBtn() { if (!btn) return; btn.setAttribute('aria-pressed', String(!held)); btn.firstElementChild.textContent = held ? 'Play' : 'Pause'; }
    const start = () => {
      held = false; fig.classList.add('is-live');
      panels.forEach((o) => {
        o.chart.classList.add('is-live');
        if (o.live.getAttribute('d')) return;      // the first plot: its line lies ready, and nothing of it is uncovered yet
        o.own = !slides; if (slides) { put(o.run, '--p', '0'); o.live.setAttribute('d', o.planPath.getAttribute('d')); }
      });
      kick();
    };

    // dragging a needle: it goes where the pointer is, and on letting go it is the model's again
    const angleTo = (o, e) => { const r = o.dial.getBoundingClientRect(); const cx = r.left + r.width * (52 / 104); const cy = r.top + r.height * (59.5 / 111.5); return Math.atan2(e.clientX - cx, cy - e.clientY) / rad; };
    panels.forEach((o) => {
      o.dial.addEventListener('pointerdown', (e) => {
        if (e.button) return;
        const a = angleTo(o, e);
        o.grab = { id: e.pointerId, off: wrap(a - o.s.th), at: performance.now(), th: o.s.th };
        o.dial.classList.add('is-held'); try { o.dial.setPointerCapture(e.pointerId); } catch (err) { /* not capturable */ }
        if (held) start();
      });
      o.dial.addEventListener('pointermove', (e) => {
        if (!o.grab || e.pointerId !== o.grab.id) return;
        const want = o.s.th + wrap(angleTo(o, e) - o.grab.off - o.s.th); const now = performance.now();
        const dt = Math.max(0.008, (now - o.grab.at) / 1000);
        o.s.om = clamp(0.6 * o.s.om + 0.4 * (want - o.s.th) / dt, -1440, 1440); o.s.th = want; o.grab.at = now;
      });
      const drop = (e) => { if (!o.grab || (e.pointerId !== undefined && e.pointerId !== o.grab.id)) return; if (performance.now() - o.grab.at > 120) o.s.om = 0; o.grab = null; o.dial.classList.remove('is-held'); };
      o.dial.addEventListener('pointerup', drop); o.dial.addEventListener('pointercancel', drop); o.dial.addEventListener('lostpointercapture', drop);
      // the plot: values under the pointer, and a click puts the whole figure at that moment
      setupChart(o.chart, { n: NW, fps: HZ, now: () => Math.round((t - win * WIN) * HZ), seek: (i) => { jump(i); if (!running()) panels.forEach(paint); },
        value: (i) => shown(o, o.plan.th[at(o, i)]),
        rows: (i) => [['', time(i, HZ), 'into the motion'], ['k-line', deg(o.plan.th[at(o, i)]), 'needle'], ['k-dash', deg(o.plan.phi[at(o, i)]), 'coils’ field']] });
    });
    if (btn) btn.addEventListener('click', () => { if (held) start(); else { held = true; kick(); } });
    onScreen(fig, (on) => { inView = on; kick(); }, 0.15);
    document.addEventListener('visibilitychange', kick);
    fig.__prims = { panels, state: () => ({ t, win, held, running: running() }) };       // for the site's own checks
    if (!held) start(); else paintBtn();
  });

  window.__recompass = { getData, st };   // for the automated checks
})();
