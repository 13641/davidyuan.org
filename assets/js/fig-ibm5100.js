// IBM5100 pico, the machine: what the replica can do, done by its photograph.
//
// DISPLAY REGISTERS up: the films of its memory card. As on the real one, a letter or number plays its film and stays with it, the same key
// again plays its next film, and the space bar plays all of them, one after the other. Left alone, the figure does that by itself while it is
// in view. The visitor's own keyboard works while the screen is in view; the space bar and every other key stay the browser's.
//
// DISPLAY REGISTERS down: the IBM 5100. ibm5100.js is the firmware in JavaScript; it and IBM's program are fetched when the switch goes down
// for the first time, 60 KB for BASIC and as much again for APL. The IBM stands still while films play, and goes on exactly where it was.
// Once somebody has pressed something on it, all keys are the machine's; a click beside it gives them back to the page.
//
// The other switches do what they do on the replica. REVERSE DISPLAY and BASIC / APL color a film (its negative, one ink) and L32 / R32 shows
// one half of it; for the IBM they are what they were in 1975. While the mouse is over the console, a shade shows where each of them stands.
// An arrow at DISPLAY REGISTERS always names the other mode.
(() => {
  'use strict';
  const fig = document.querySelector('[data-m51]');
  if (!fig) return;
  const $ = (s) => fig.querySelector(s), $$ = (s) => [...fig.querySelectorAll(s)];
  const make = (tag, cls, into) => { const e = document.createElement(tag); if (cls) e.className = cls; if (into) into.appendChild(e); return e; };
  const films = new Map(JSON.parse($('script[type="application/json"]').textContent));   // key -> [[file, name, year, source, one ink, built in], …]
  const reduced = matchMedia('(prefers-reduced-motion: reduce)'), small = matchMedia('(max-width: 699.98px)'), mouse = matchMedia('(hover: hover)');
  const saving = !!(navigator.connection && navigator.connection.saveData);
  const REST = 10;    // seconds: while nobody chooses, a film of more than 16 seconds is left after this time (on the machine after 25),
  const LEAST = 6;    // and a loop shorter than this is played once more

  // ---- how the switches stand: true is up, and the cartridge is in. half: 0 the whole picture, 1 the left half, 2 the right one
  const S = { power: true, films: true, basic: true, plain: true, card: true, half: 0 };
  const playing = () => S.power && S.films, computing = () => S.power && !S.films;

  // the order in which everything is played: one film of every key, then the second ones, and so on. Without the cartridge there are only
  // the films in the machine's own memory
  const of = (k) => (films.get(k) || []).filter((f) => S.card || f[5]);
  let walk;
  function order() {
    walk = [];
    for (let i = 0, more = true; more; i++) {
      more = false;
      films.forEach((_, k) => { const f = of(k)[i]; if (f) { walk.push([k, f]); more = true; } });
    }
  }
  order();
  let now = walk[0];
  let pad = false;                              // the number pad was used
  let stay = false;                             // a key was pressed: its film goes round until another one is
  let held = reduced.matches || saving;         // paused
  let seen = false, near = false;               // the screen is in view; at least half of it is
  let started = false, rounds = 0, turn = 0, busy = false;       // busy: another film is on its way

  // ---- the screen: two players, so that a film is replaced only when the next one is ready
  const box = $('.m51-screen > div'), first = $('.m51-screen img'), FIRST = now[1][0];
  const players = [0, 1].map(() => {
    const v = make('video');
    v.muted = true; v.playsInline = true; v.preload = 'auto'; v.tabIndex = -1; v.disableRemotePlayback = true;
    v.setAttribute('muted', ''); v.setAttribute('playsinline', '');
    v.addEventListener('ended', () => { if (v !== players[0] || busy) return; rounds += 1; if (rounds * v.duration < LEAST) v.play().catch(() => {}); else step(1); });
    v.addEventListener('timeupdate', () => { if (v === players[0] && !busy && !stay && !held && v.duration > 16 && v.currentTime > REST) step(1); });
    v.addEventListener('seeked', () => color());
    box.appendChild(v);
    return v;
  });
  const file = (w) => w[1][0];
  function load(v, name) {
    if (v.dataset.film === name) return;
    v.dataset.film = name;
    v.src = `${fig.dataset.films}${name}.mp4`;
    v.load();
  }
  const next = (d) => { const i = walk.indexOf(now); return walk[(i + d + walk.length) % walk.length]; };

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
      color(); run();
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
    const i = walk.indexOf(now), to = next(1);
    if (i >= 0 && walk.length > 1) { walk.splice(i, 1); now = to; show(); }
  }
  function run() {
    const v = players[0];
    if (!v.classList.contains('is-on')) return;
    if (seen && !held && !document.hidden && playing()) v.play().then(color).catch(refused); else v.pause();
  }

  // ---- the films in other colors: the negative, and one ink on paper. Which colors of a film become ink is a table of 16 bits that belongs to
  // it: bit 1 to 7 say whether the color 1 to 7 (red 1, green 2, blue 4) is paper in the even lines, 9 to 15 the same for the odd ones, and
  // bit 0 whether the white lines of the paper are the odd ones; the others are yellow. The ink is red. Two lines mix, as they do for the eye.
  let gl, spot, drawing = false;
  const paint = make('canvas', 'm51-color', box);
  paint.width = 640; paint.height = 384;
  paint.addEventListener('webglcontextlost', () => { gl = null; color(); });
  function canvas() {
    gl = paint.getContext('webgl', { alpha: false, antialias: false, depth: false });
    if (!gl) return;
    const p = gl.createProgram();
    [[gl.VERTEX_SHADER, 'attribute vec2 a; varying vec2 p; void main() { p = a * vec2(.5, -.5) + .5; gl_Position = vec4(a, 0, 1); }'],
      [gl.FRAGMENT_SHADER, 'precision mediump float; uniform sampler2D f; uniform vec3 t[8]; varying vec2 p; void main() { vec3 c = pow(texture2D(f, p).rgb, vec3(2.2)); gl_FragColor = vec4(pow(mix(mix(mix(t[0], t[1], c.r), mix(t[2], t[3], c.r), c.g), mix(mix(t[4], t[5], c.r), mix(t[6], t[7], c.r), c.g), c.b), vec3(1. / 2.2)), 1); }'],
    ].forEach(([kind, text]) => { const s = gl.createShader(kind); gl.shaderSource(s, text); gl.compileShader(s); gl.attachShader(p, s); });
    gl.linkProgram(p); gl.useProgram(p); spot = gl.getUniformLocation(p, 't');
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const a = gl.getAttribLocation(p, 'a'); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  }
  function table(ink) {                           // what becomes of each of the eight colors
    const t = [];
    for (let c = 0; c < 8; c++) {
      let rgb = [c & 1, c >> 1 & 1, c >> 2];
      if (!S.basic) { rgb = [1, 0, 0]; for (const odd of [0, 1]) if (c && ink >> c + 8 * odd & 1) { rgb[1] += 0.5; if (odd === (ink & 1)) rgb[2] += 0.5; } }
      t.push(...(S.plain ? rgb : rgb.map((x) => 1 - x)));
    }
    return t;
  }
  function color() {
    const other = playing() && !(S.basic && S.plain);
    if (other && gl === undefined) canvas();
    paint.classList.toggle('is-on', other && !!gl);
    if (!other || !gl || drawing) return;
    const frame = () => {
      drawing = false;
      if (!paint.classList.contains('is-on')) return;
      const v = players[0], on = v.classList.contains('is-on'), film = on ? v.dataset.film : FIRST;
      if (on ? v.readyState > 1 : first.complete) {
        gl.uniform3fv(spot, table([...films.values()].flat().find((f) => f[0] === film)[4]));
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, on ? v : first); gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      if (on && !v.paused) { drawing = true; requestAnimationFrame(frame); }
    };
    drawing = true; requestAnimationFrame(frame);
  }

  // ---- choosing a film
  const say = make('p', 'm51-say', fig);
  say.setAttribute('role', 'status');
  const words = ([k, [, t, y, src]]) => [k, `${t}${y ? `, ${y}` : ''}.`, src];
  function choose(k, onPad) {
    const list = of(k);
    if (!list.length) return;
    const film = list[now[0] === k ? (list.indexOf(now[1]) + 1) % list.length : 0];
    now = walk.find((w) => w[1] === film) || walk.find((w) => w[0] === k) || now;
    pad = !!onPad; stay = true; held = false;
    tell(); show(); press();
  }
  function step(d) { now = next(d); pad = false; stay = false; show(); }
  function all() { stay = false; held = false; step(1); tell(); press(' '); }
  function tell() { const [k, t, src] = words(now); say.textContent = `${k}: ${t} ${src}`; }

  // ---- what is marked in the picture, and the caption
  const keys = $$('.m51-keys g');
  const line = $('.m51-now');
  function label() {
    keys.forEach((g) => { const k = g.dataset.k; if (!modifier(g)) g.classList.toggle('is-on', playing() && k === now[0] && (k < '0' || k > '9' || g.hasAttribute('data-pad') === pad)); });
    const [k, t, src] = !S.power ? ['', 'Switched off.', ''] : computing() ? state() : words(now);
    const b = make('b');
    b.textContent = t;
    line.replaceChildren(...(k ? [Object.assign(make('kbd'), { textContent: k })] : []), b, ` ${src}`);
    line.title = `${t} ${src}`;
    buttons();
  }
  function press(k) {
    const g = keys.find((x) => (k ? x.dataset.k === k : x.classList.contains('is-on')));
    if (!g || reduced.matches) return;
    g.classList.add('is-down'); requestAnimationFrame(() => requestAnimationFrame(() => g.classList.remove('is-down')));
  }

  // ---- the IBM 5100
  const reel = new Uint8Array(64 * 4096).fill(255);         // the tape. It is always there, and what is on it survives RESTART and POWER OFF
  const TEST = { basic: 8300, apl: 12950 };                 // milliseconds: how long the machine tests itself before it is ready
  const EXECUTE = 66, ATTN = 64, HOLD = 68, LEFT = 69, HAND = { Enter: EXECUTE, Escape: ATTN, Backspace: LEFT, ArrowLeft: LEFT, ArrowRight: 65, ArrowUp: 16, ArrowDown: 52 };
  const EXAMPLES = {
    basic: ["10 FOR I=0 TO 6 STEP .5\n20 PRINT TAB(30+25*SIN(I));'*'\n30 NEXT I\nRUN\n", '10 FOR I=1 TO 9\n20 PRINT I;I*I;SQR(I)\n30 NEXT I\nRUN\n'],
    apl: ['A∘.×A←⍳9\n', '+/⍳100\n', '(~A∊A∘.×A)/A←1↓⍳14\n'],
  };
  const turns = { basic: 0, apl: 0 };
  let core, m, font, lang = 'basic', lost = false;          // m: the machine, once it is switched on; lang: the language it was started with
  let session = 0, clock = 0, half = 0, mods = 0, sticky = 0, bells = [];                // clock: milliseconds of the machine
  let idle = 0, place = 0, same = 0, mood = '', told = false;             // idle: for how long it has been waiting for a key, or below 0 working; same: for how long its program has been at this place
  let going = false, then = 0, left = 0, typing = 0;
  const text = make('canvas', 'm51-text', box), ctx = text.getContext('2d');
  text.width = 800; text.height = 480;
  const pic = ctx.createImageData(800, 480), px = new Uint32Array(pic.data.buffer), shown = new Uint8Array(1025);

  const parts = {};
  const rom = (name) => parts[name] ||= fetch(`${fig.dataset.rom}${name}.bin`).then((r) => {
    if (!r.ok) throw new Error(String(r.status));
    return new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  }).then((b) => new Uint8Array(b));

  function reset() { session += 1; typing += 1; m = null; lost = false; sticky = mods = half = 0; release(); modifiers(); [...todo.splice(0).map((k) => k.done || Object), ...bells.splice(0).map(([, ring]) => ring)].forEach((f) => f()); }
  async function start() {                        // the IBM is switched on. It looks at the language switch now, and then never again
    reset();
    const mine = session; lang = S.basic ? 'basic' : 'apl';
    lamp('process', 1); ctx.clearRect(0, 0, 800, 480); shown.fill(1); label();
    try {
      const [js, b, apl] = await Promise.all([import(new URL(fig.dataset.ibm, document.baseURI).href), rom('basic'), S.basic ? new Uint8Array(0) : rom('apl')]);
      if (mine !== session) return;
      core = js; font = b.subarray(0x20000); clock = idle = same = free = 0; mood = '';
      m = js.ibm5100({ ros: b.subarray(0, 0x10000), basic: b.subarray(0x10000, 0x20000), apl }, reel);
      m.power(lang === 'basic' ? 0x40 : 0);
    } catch {                                     // without IBM's program the real machine shows its registers, and they are empty
      if (mine !== session) return;
      for (const k in parts) delete parts[k];
      lost = true; lamp('process', 0); text.style.opacity = 1; ctx.strokeStyle = '#8ff'; ctx.lineWidth = 2;
      for (let i = 0; i < 1024; i++) ctx.strokeRect(81 + i % 64 * 10, 16 + (i >> 6) * 29, 4, 18);
    }
    set(); wake();
  }

  const lapse = (ms) => new Promise((ring) => bells.push([clock + ms, ring]));                   // time that passes in the machine
  const awake = () => !!m && computing() && seen && !document.hidden;
  const ready = () => !!m && clock >= TEST[lang];
  function wake() { if (awake() && !going) { going = true; then = performance.now(); requestAnimationFrame(beat); } }
  function beat(t) {
    going = awake();
    if (!going) return;
    requestAnimationFrame(beat);
    const test = !ready();                        // while it tests itself or moves the tape, time runs four times as fast as on the real machine
    left += Math.max(0, Math.min(50, t - then)) * (test || m.winding ? 4 : 1); then = t;
    let n = 0, dark = 0, wind = 0;
    for (const from = performance.now(); left >= 1; left--) {
      feed(); m.run(1000); m.tick(1, mods); clock++; n++;
      dark += m.dark; wind += m.winding; idle = m.waiting ? Math.max(idle, 0) + 1 : Math.min(idle, 0) - 1;
      if (Math.abs(m.R[0] - place) > 32) { place = m.R[0]; same = 0; } else same++;
      if (bells.length) bells = bells.filter(([at, ring]) => at > clock || ring());
      if (n % 16 === 0 && performance.now() - from > 12) { left = 0; break; }     // a slow computer: then the machine is slower too
    }
    if (!n) return;
    lamp('process', dark / n); lamp('tape', wind / n);
    const disp = +S.plain | [0, 4, 12][S.half];
    let change = shown[1024] !== disp;
    for (let i = 0; i < 1024; i++) if (shown[i] !== m.S[0x200 + i]) { shown[i] = m.S[0x200 + i]; change = true; }
    if (change) {                                 // pale blue with a blue glow, like the tube
      shown[1024] = disp; core.picture(m.S, font, disp, px, [0xff000000, S.plain ? 0xffffff88 : 0xffffe088, 0xffff0000]); ctx.putImageData(pic, 0, 0);
    }
    text.style.opacity = ((1 - dark / n) ** 0.45).toFixed(2);
    const is = m.R[0] === 2 ? 'hold' : idle > -200 || rests() ? '' : /ERROR/.test(row(15)) ? 'error' : idle < -1500 ? 'work' : '';
    if ((test && ready()) || is !== mood) { mood = is; label(); }
    const quiet = idle > 600 || is === 'error';     // for those who cannot see it: what stands there when the machine has finished
    if (quiet && !told && !test) say.textContent = rows().filter(Boolean).slice(-6).join('\n');
    told = quiet;
  }
  const row = (r) => Array.from(m.S.subarray(0x200 + r * 64, 0x240 + r * 64), (c) => core.TEXT[c & 127] || ' ').join('').trimEnd();
  const rows = () => Array.from({ length: 16 }, (_, r) => row(r));

  function state() {
    const name = `IBM 5100, ${lang === 'apl' ? 'APL' : 'BASIC'}.`, wish = S.basic ? 'basic' : 'apl';
    if (lost) return ['', 'PROCESS CHECK.', 'IBM’s program is missing, so the screen shows the registers.'];
    if (!m) return ['', name, 'Its program is on the way.'];
    if (wish !== lang) return ['', name, `It reads this switch only when it starts: press RESTART for ${wish === 'apl' ? 'APL' : 'BASIC'}.`];
    if (!ready()) return ['', name, 'It tests itself first, here four times as fast as in 1975.'];
    const attn = mouse.matches ? 'Esc (ATTN)' : 'ATTN';
    if (mood) return ['', name, { hold: 'HOLD stops it. The same key again, and it goes on.', error: `It found a mistake: press ${attn} twice, then type on.`, work: `It is working. ${attn} stops it.` }[mood]];
    if (mouse.matches && document.activeElement !== type) return ['', name, 'Click the machine, and your keyboard is its own.'];
    return ['', name, lang === 'apl' ? (mouse.matches ? 'Try +/⍳100, the sum up to 100. Shift and I make the ⍳.' : 'Try +/7 8 9, the sum of these numbers.') : 'Try PRINT 7*6, or a program: 10 PRINT 7*6, then RUN.'];
  }

  // Keys go to the machine one after the other, each with a moment of its own, however fast they come. While it works it takes none, except ATTN
  // and HOLD. The others wait for it here, or the first letter after EXECUTE would be lost; ATTN throws them away. It waits for keys at other
  // places too, such as in its diagnostic mode (HOLD, then CMD and the minus of the number pad): then the screen is lit and it stays where it is.
  let todo = [], free = 0;
  const always = (key) => key === ATTN || key === HOLD, rests = () => same > 100 && !m.dark;
  function feed() {
    const k = todo[0];
    if (!k || clock < free || (k.down && !always(k.key) && !m.waiting && !rests())) return;
    todo.shift(); free = clock + k.ms; mods = k.down ? k.mod : 0; cap(k.key, k.down);
    if (k.down) m.down(k.key, k.mod); else m.up(k.key);
    if (k.done) bells.push([free, k.done]);
  }
  const code = keys.map((g) => Number(`0x${g.dataset.c}`)), cap = (key, down) => keys.forEach((g, i) => { if (code[i] === key) g.classList.toggle('is-down', down); });
  const modifier = (g) => ({ shift: 1, cmd: 2 })[g.dataset.c], downs = new Set();
  function down(key, shift = 0, ms = 20) {
    if (!ready() || todo.length > 500) return;    // during its test the real one would stop with an error
    const mod = shift | sticky;
    half = key === EXECUTE || key === ATTN ? 0 : half + 1;
    if (sticky) { sticky = 0; modifiers(); }
    if (always(key)) todo = todo.filter((k, i) => !k.down && !todo.slice(0, i).some((x) => x.down && x.key === k.key));      // what has been typed ahead is no longer wanted
    downs.add(key); todo.push({ key, mod, down: true, ms });
  }
  function up(key, ms = 20, done) { if (downs.delete(key)) todo.push({ key, down: false, ms, done }); else if (done) done(); }
  const hit = (key, shift, ms) => new Promise((done) => { down(key, shift, ms); up(key, ms, done); });
  function modifiers() { keys.forEach((g) => { if (modifier(g)) g.classList.toggle('is-on', !!(sticky & modifier(g))); }); }
  function release() { keys.forEach((g) => g.classList.remove('is-down')); [...downs].forEach((key) => up(key)); }      // in their turn: a key that goes before the machine has read it would be a 9

  // Does the machine wait for a key, at the latest after so many milliseconds? Not while a program runs, and not after a mistake in BASIC.
  async function settled(mine, ms = Infinity) {
    for (let t = 60; t < ms && mine === typing; t += 20) { await lapse(20); if (idle > 60) return true; }
    return false;
  }
  async function example() {
    if (!ready()) return;
    const mine = ++typing, list = EXAMPLES[lang];
    if (m.R[0] === 2) { await hit(HOLD); await lapse(50); }
    if (half && m.waiting) await hit(EXECUTE);    // something stands there already
    for (let i = 0; i < 5 && mine === typing; i++) {
      if (!(await settled(mine, 700))) await hit(ATTN); else if (lang === 'basic' && /^\s*\d{4}$/.test(row(15))) await hit(EXECUTE); else break;      // INPUT asks, below stands only the line of the program: no answer is a mistake, and ends it
    }
    if (/ERROR/.test(row(15))) await hit(ATTN);   // the wrong line goes with the second one
    for (const c of list[turns[lang]++ % list.length]) {
      if (mine !== typing) return;
      if (c === '\n') { await hit(EXECUTE); if (!(await settled(mine))) return; } else await hit(...core.KEY[c], 28);
    }
  }

  // ---- the switches
  const NAME = {
    films: ['DISPLAY REGISTERS up: the animations', 'DISPLAY REGISTERS down, on NORMAL: the IBM 5100'], basic: ['BASIC / APL: BASIC', 'BASIC / APL: APL'], plain: ['REVERSE DISPLAY up: light on dark', 'REVERSE DISPLAY down: dark on light'],
    power: ['POWER ON', 'POWER OFF'], card: ['The cartridge is in', 'The cartridge is out'], restart: ['RESTART'],
  };
  const lamp = (name, v) => { $(`[data-lamp="${name}"]`).style.opacity = v; };
  function flash(name, ms) { fig.classList.remove(name); void fig.offsetWidth; fig.classList.add(name); setTimeout(() => fig.classList.remove(name), ms); }
  function set() {                                // everything in the picture says how the switches stand
    $$('[data-sw]').forEach((b) => { const n = b.dataset.sw, name = NAME[n][S[n] === false ? 1 : 0]; b.classList.toggle('is-up', S[n] !== false); if (n !== 'films') b.title = name; b.setAttribute('aria-label', name); });
    $('.m51-hint i').textContent = S.films ? 'Original firmware' : 'Animations';
    $$('[data-half]').forEach((b) => { const on = +b.dataset.half === S.half; b.classList.toggle('is-up', on); b.setAttribute('aria-pressed', on); b.title = ['64: all of the screen', 'L32: the left half', 'R32: the right half'][b.dataset.half]; });
    type.disabled = !computing();
    fig.classList.toggle('is-lost', lost); fig.classList.toggle('is-off', !S.power); fig.classList.toggle('is-ibm', computing()); fig.classList.toggle('is-empty', !S.card);
    box.style.transform = playing() && S.half ? 'scale(2)' : ''; box.style.transformOrigin = S.half === 1 ? '0 50%' : '100% 50%';
    lamp('process', 0); lamp('check', +(computing() && lost)); lamp('tape', +(playing() && S.card));
    color(); label();
  }
  function enter() {                              // the films, or the IBM
    typing += 1; release(); if (!computing()) type.blur(); set(); run();
    if (computing()) { if (m || lost) wake(); else start(); return; }
    if (!small.matches) closer(false);
    if (playing() && !(held && !started) && (busy || players[0].dataset.film !== file(now))) show();
  }
  function begin() {                              // POWER ON and RESTART: everything from the start, only the tape stays
    reset(); flash('is-test', 700);
    now = walk[0]; pad = stay = false;
    if (players[0].readyState) players[0].currentTime = 0;
    enter();
  }
  const SWITCH = {
    films() { S.films = !S.films; if (S.power) enter(); else set(); },
    power() { S.power = !S.power; if (S.power) begin(); else { reset(); enter(); } },
    restart() { if (S.power) begin(); },
    card() {
      S.card = !S.card; order(); now = walk[0]; pad = stay = false;
      if (S.card && S.power) flash('is-hello', 1000);
      set(); if (playing() && !(held && !started)) show();
    },
  };
  $('.m51-panel').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.half) { S.half = +b.dataset.half; set(); }
    else if (SWITCH[b.dataset.sw]) SWITCH[b.dataset.sw]();
    else { S[b.dataset.sw] = !S[b.dataset.sw]; set(); }
    if (e.detail) grip();
  });
  const knob = $('.m51-knob input');
  function light() { const v = knob.value / 100; box.style.opacity = ((0.08 + 0.92 * v * v) ** 0.45).toFixed(3); knob.parentNode.style.setProperty('--v', v); }      // from 8 percent on, and the eye wants a square
  knob.addEventListener('input', light);

  // ---- the buttons under the picture
  const ICON = {
    back: '<path d="M11 2.5v11l-7-5.5z"/><path d="M3 3h1.6v10H3z"/>', on: '<path d="M5 2.5v11l7-5.5z"/><path d="M11.4 3H13v10h-1.6z"/>',
    pause: '<path d="M4 3h3v10H4zM9 3h3v10H9z"/>', play: '<path d="M4.5 2.5v11l9-5.5z"/>',
    in: '<path d="M2 6V2h4v1.6H3.6V6zM10 2h4v4h-1.6V3.6H10zM2 10h1.6v2.4H6V14H2zM12.4 10H14v4h-4v-1.6h2.4z"/>', out: '<path d="M4.4 2H6v4H2V4.4h2.4zM10 2h1.6v2.4H14V6h-4zM2 10h4v4H4.4v-2.4H2zM10 10h4v1.6h-2.4V14H10z"/>',
  };
  const icon = (n) => `<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">${ICON[n]}</svg>`;
  const ctl = make('div', 'm51-ctl');
  const button = (cls, name, act) => { const b = make('button', `m51-b${cls}`, ctl); b.type = 'button'; b.innerHTML = ICON[name] ? icon(name) : name; b.addEventListener('click', act); return b; };
  const back = button(' is-film is-step', 'back', () => { step(-1); tell(); }), hold = button(' is-film', 'pause', flip), on = button(' is-film is-step', 'on', () => { step(1); tell(); });
  back.setAttribute('aria-label', 'Previous animation'); on.setAttribute('aria-label', 'Next animation');
  const zoom = button(' is-near', 'in', (e) => { closer(!fig.classList.contains('is-near')); if (e.detail) grip(); });
  button(' is-word is-attn', 'ATTN', () => hit(ATTN));
  button(' is-word', 'Type an example', (e) => { example(); if (e.detail) grip(); });
  line.after(ctl);
  function flip() { held = !held; buttons(); if (players[0].classList.contains('is-on')) run(); else show(); }
  function buttons() { hold.innerHTML = icon(held ? 'play' : 'pause'); hold.setAttribute('aria-label', held ? 'Play the animations' : 'Pause the animations'); }

  // ---- on a phone, and everywhere when it shows the IBM's characters: a click on the screen comes closer to it, another one steps back
  const photo = $('.m51-photo'), sizes = photo.sizes, choice = [photo, ...photo.parentNode.querySelectorAll('source')];      // the <picture> offers a lighter copy first
  function closer(on) { fig.classList.toggle('is-near', on); choice.forEach((c) => { c.sizes = on ? '400vw' : sizes; }); zoom.innerHTML = icon(on ? 'out' : 'in'); zoom.setAttribute('aria-label', on ? 'Show the whole machine' : 'Come closer to the screen'); }     // a sharper copy of the photo for the close view
  small.addEventListener('change', () => { if (!small.matches && playing()) closer(false); });

  // ---- the keys in the photograph
  const board = $('.m51-keys');
  let finger = false;                             // the picture was touched, not clicked: then a key goes down only when it was a tap
  board.addEventListener('pointerdown', (e) => { finger = e.pointerType !== 'mouse'; const g = e.target.closest('g'); if (g && computing() && !finger && !e.button) tap(g); });
  board.addEventListener('mousedown', (e) => { if (computing()) { e.preventDefault(); grip(); } });
  board.addEventListener('click', (e) => {
    const g = e.target.closest('g');
    if (!S.power) return;
    if (e.target.hasAttribute('data-glass')) {
      if (!small.matches && playing()) { flip(); return; }
      const is = fig.classList.contains('is-near'), touch = computing() && !mouse.matches;
      if (touch && document.activeElement !== type) { closer(true); aim(); } else { closer(!is); if (touch) type.blur(); }      // the first tap also brings up the keyboard of a phone
    } else if (g && computing()) { if (finger) tap(g); } else if (g && g.dataset.k === ' ') all();
    else if (g && g.dataset.k) choose(g.dataset.k, g.hasAttribute('data-pad'));
  });
  function tap(g) {                               // SHIFT and CMD hold until the next key
    typing += 1;
    if (modifier(g)) { sticky ^= modifier(g); modifiers(); return; }
    const key = Number(`0x${g.dataset.c}`);
    if (finger) hit(key); else { down(key); addEventListener('pointerup', () => up(key), { once: true }); }
  }

  // ---- the visitor's own keyboard. For the IBM there is a field that nobody sees: while it has the focus, the keys are the machine's
  const type = make('input', 'm51-type', $('.m51-near'));
  for (const [k, v] of Object.entries({ type: 'text', 'aria-label': 'Keyboard of the IBM 5100', autocapitalize: 'characters', autocomplete: 'off', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'go' })) type.setAttribute(k, v);
  let aimed = false, shifts = false;              // aimed: a click or a tap gives it the focus, not the Tab key. shifts: this keyboard says when SHIFT is held
  function aim() { aimed = true; type.focus({ preventScroll: true }); aimed = false; }
  function grip() { if (computing() && mouse.matches) aim(); }
  const pressed = new Map();                      // the visitor's key -> the machine's
  type.addEventListener('keydown', (e) => {
    if (e.key === 'Shift') shifts = true;         // a keyboard on a screen writes capitals and does not say so: they are plain letters here
    if (!core || e.isComposing || e.metaKey || (e.ctrlKey && !e.altKey) || (e.altKey && /^[\w ]$/.test(e.key))) return;
    const k = HAND[e.key] ? [HAND[e.key], 0] : /^[a-z]$/i.test(e.key) ? [core.KEY[e.key.toUpperCase()][0], +(shifts && e.shiftKey)] : core.KEY[e.key];
    if (!k) return;
    e.preventDefault(); e.stopPropagation();
    if (e.repeat) return;                         // the machine repeats its keys by itself
    typing += 1; type.value = had = ''; pressed.set(e.code || e.key, k[0]); down(...k);
  });
  type.addEventListener('keyup', (e) => { const id = e.code || e.key; if (pressed.has(id)) { up(pressed.get(id)); pressed.delete(id); } });
  type.addEventListener('focus', () => { fig.classList.toggle('is-keyed', !aimed); if (computing()) label(); });
  type.addEventListener('blur', () => { pressed.clear(); release(); if (computing()) label(); });
  let had = '';                                   // keyboards on a screen do not say which key it was: then what stands in the field is compared
  type.addEventListener('input', () => {
    const v = type.value; let i = 0;
    if (!core) return;
    while (i < had.length && had[i] === v[i]) i++;
    for (let n = had.length - i; n > 0; n--) hit(LEFT);
    for (const c of v.slice(i)) { const k = core.KEY[c.toUpperCase()]; if (k) hit(...k); }
    had = v;
  });
  document.addEventListener('keydown', (e) => {
    if (!near || !playing() || e.defaultPrevented || e.repeat || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    if (document.documentElement.style.overflow === 'hidden') return;                                     // a picture is open full screen
    if (e.target.closest && e.target.closest('input:not([type="range"]), textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
    const code = /^(?:Key|Digit|Numpad)([A-Z0-9])$/.exec(e.code || '');
    const k = /^[a-z0-9]$/i.test(e.key) ? e.key.toUpperCase() : code ? code[1] : '';
    if (films.has(k)) choose(k, /^Numpad/.test(e.code));
  });

  // ---- only while it can be seen
  document.addEventListener('visibilitychange', () => { run(); wake(); });
  const screen = $('.m51-screen');
  const look = (part) => {
    seen = part > 0; near = part >= 0.5;
    if (seen && !started && !held && playing()) { started = true; show(); } else run();      // paused from the start: the still in the page stands for the first film
    wake();
  };
  if ('IntersectionObserver' in window) new IntersectionObserver((es) => look(es[es.length - 1].isIntersecting ? es[es.length - 1].intersectionRatio || 0.01 : 0), { threshold: [0, 0.5] }).observe(screen);
  else look(1);
  light(); closer(false); set();
})();
