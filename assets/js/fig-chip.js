// Character in a Chip: the whole chip as a page. Every signal wire of the finished circuit lies at its place, and the circuit runs:
// chip-circuit.js works out all its gates, tick by tick, with real weights of the model. Nothing on the wires is made up here.
// Markup:  <section data-chip data-wiring data-circuit data-rows data-still> .die-map ( .die-gl, .die-ink, … ) … </section>
//   - the weights wait where the memory ports are, one sign per tile, and run along their wires to their gates
//   - press a sign: it changes from plus to minus or back, before the circuit reads it; drag across them to change many
//   - move over the wires: they light up;  press a wire: its weights are followed;  zoom in: numbers at the gates and adders
//   - at the start the chip is empty and its switches close in the order in which it reads its configuration file; [data-load] shows that again
// Needs WebGL2; without it, or without scripts, a still picture stands there.
(() => {
  const root = document.querySelector('[data-chip]'); if (!root) return;
  const one = (s) => root.querySelector(s), all = (s) => [...root.querySelectorAll(s)];
  const map = one('.die-map'), glc = one('.die-gl'), ink = one('.die-ink');
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const gl = glc.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' });
  const still = () => { root.classList.remove('is-loading'); root.classList.add('is-still'); const p = new Image(); p.className = 'die-still'; p.alt = root.dataset.alt; p.src = root.dataset.still; glc.replaceWith(p); };
  if (!gl) { still(); return; }
  root.classList.toggle('is-loading', !calm.matches);

  // ------------------------------------------------------------------ what the wires are
  const NS = 20480, KEEP = 16;                        // signals in a row of the value table, moments that are kept
  const SUM = { a: [9, 1, 576], b: [10, 2, 320], c: [11, 3, 176], d: [12, 4, 96], e: [13, 5, 52], f: [14, 6, 28], p: [15, 7, 15] };      // bits, rounds, wires per half
  const PER = { s10: 16, x9: 32, a10: 35 };
  // which of the 256 weights of a word a wire has to do with: [first, last], or null
  function family(r, i, auto) {
    if (r === 'rdata' || r === 'din' || r === 'dout' || r === 'd1' || r === 'w0' || r === 'w1') return i < 256 ? [i, i] : null;
    if (r === 'xq') return [i >> 3, i >> 3];
    if (r === 'g') { const n = i >> 3; return auto ? [n, n + 1] : [n, n]; }
    if (SUM[r]) { const [w, up, per] = SUM[r], h = Math.floor(i / per), s = Math.floor((i % per) / w), lo = h * 128 + s * 2 ** up; return [lo, Math.min(lo + 2 ** (up + (auto && r !== 'p' ? 1 : 0)) - 1, h * 128 + 127)]; }
    if (PER[r]) { const h = Math.floor(i / PER[r]); return [h * 128, h * 128 + 127]; }
    if (r === 'acc') { const h = Math.floor((i % 96) / 48); return [h * 128, h * 128 + 127]; }
    return ['sum', 'row', 'y18', 'y19', 'ys', 'lo', 'wr'].includes(r) ? [0, 255] : null;
  }

  // ------------------------------------------------------------------ drawing programs
  function program(vs, fs) {
    const p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); gl.attachShader(p, s); }
    gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {}; for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) { const name = gl.getActiveUniform(p, i).name; u[name] = gl.getUniformLocation(p, name); } return { p, u };
  }
  // the chip can lie turned by a quarter: x becomes down, y becomes left
  const PLACE = `uniform vec4 uView; uniform vec2 uRes; uniform float uTurn;
    vec2 at(vec2 p) { return mix(p, vec2(156.0 - p.y, p.x), uTurn) * uView.x + uView.zw; }
    vec4 clip(vec2 p) { return vec4(p.x / uRes.x * 2.0 - 1.0, 1.0 - p.y / uRes.y * 2.0, 0.0, 1.0); }`;
  // the value of a signal at a kept moment
  // (first bit: the value;  second: is it another one than in the unchanged circuit;  third: was it another one lately)
  const BITS = `uniform highp usampler2D uBits; uniform int uWhen; uniform int uBit;
    float bit(uint n) { return n == 65535u ? 0.0 : float(texelFetch(uBits, ivec2(int(n) & 4095, (int(n) >> 12) + 5 * uWhen), 0).r >> uBit & 1u); }`;
  // The order in which the chip reads its configuration file (AMD UG470, frame address register): three rows of the chip one after the other, in each
  // of them the columns from left to right. since: how many columns ago the file came past this place; below 0 it has not got there yet
  const FROM = [-50.5, 13.5, 128.5], order = (x, y) => Math.min(x, 110) + Math.max(0, x - 110) / 25 + FROM[y < 52 ? 0 : y < 104 ? 1 : 2];      // FROM: where each row begins, less its first column. The columns under the text, where hardly any wires are, go by quickly
  const SET = `uniform float uSet; uniform vec3 uFrom;
    float since(vec2 t) { return uSet - min(t.x, 110.0) - max(0.0, t.x - 110.0) / 25.0 - (t.y < 52.0 ? uFrom.x : t.y < 104.0 ? uFrom.y : uFrom.z); }`;
  const VS_WIRE = `#version 300 es
    layout(location=0) in vec4 aEnds; layout(location=1) in vec2 aWay; layout(location=2) in uint aNet;
    uniform float uW; uniform float uBead; ${PLACE} ${BITS} ${SET}
    out float vSide; out float vWay; flat out float vBit; flat out float vNew;
    void main() {
      float age = min(since(aEnds.xy / 128.0), since(aEnds.zw / 128.0)); if (age < 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }      // a piece of wire is there once the switches at both its ends are closed
      vNew = exp(-age / 7.0); vec2 a = at(aEnds.xy / 128.0), b = mix(a, at(aEnds.zw / 128.0), min(1.0, age / 3.0)), d = b - a; float len = length(d);
      if (len < 0.001 && aWay.x == aWay.y && aWay.x == 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
      vec2 e = len > 0.001 ? d / len : vec2(1.0, 0.0), n = vec2(-e.y, e.x);
      float reach = max(max(uW, 1.0) * 0.5, uBead) + 0.75, u = float(gl_VertexID & 1), s = gl_VertexID < 2 ? -1.0 : 1.0;
      vec2 p = mix(a, b, u) + n * s * reach + e * (u * 2.0 - 1.0) * uW * 0.5;
      vSide = s * reach; vWay = mix(aWay.x, aWay.y, u); vBit = uWhen < 0 ? 1.0 : bit(aNet); gl_Position = clip(p);
    }`;
  const FS_WIRE = `#version 300 es
    precision highp float; in float vSide; in float vWay; flat in float vBit; flat in float vNew;
    uniform float uW; uniform float uBead; uniform vec4 uColor; uniform vec3 uLit; uniform vec4 uLight; uniform float uPx; uniform float uDark;
    out vec4 color;                       // uLight: where the bead is (tiles from the start), length of the trail, what stays lit, on.  uDark: how strong a wire is that carries a 0
    void main() {
      float q = mix(uDark, 1.0, vBit); if (q <= 0.0) discard;
      float a = clamp(uW * 0.5 + 0.5 - abs(vSide), 0.0, 1.0) * min(uW, 1.0) * q;
      if (uLight.w > 0.0) {
        float behind = uLight.x - vWay; a *= behind < 0.0 ? 0.0 : mix(uLight.z, 1.0, exp(-behind / uLight.y));
        a = max(a, clamp(uBead * mix(0.6, 1.0, vBit) + 0.5 - length(vec2(behind * uPx, vSide)), 0.0, 1.0) * mix(uDark, 1.0, vBit));
      }
      a *= min(1.0, uColor.a * (1.0 + 2.4 * vNew)); color = vec4(mix(uColor.rgb, uLit, vNew) * a, a);
    }`;
  const VS_FULL = `#version 300 es
    void main() { vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;
  // the chip itself, faintly: columns of logic, switches, memory blocks and multipliers
  const FS_GRID = `#version 300 es
    precision highp float; precision highp usampler2D; uniform usampler2D uKind; uniform vec4 uView; uniform vec2 uRes; uniform float uTurn; uniform vec4 uColor; uniform vec3 uLit; out vec4 color; ${SET}
    float box(vec2 q, vec2 c, vec2 h, float px) { vec2 d = abs(q - c) - h; return clamp(0.5 - max(d.x, d.y) * px, 0.0, 1.0); }
    void main() {
      vec2 g = (vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) - uView.zw) / uView.x, t = mix(g, vec2(g.y, 156.0 - g.x), uTurn) + 0.5; ivec2 i = ivec2(floor(t));
      if (i.x < 0 || i.y < 0 || i.x > 186 || i.y > 156) { color = vec4(0.0); return; }
      uint k = texelFetch(uKind, i, 0).r; vec2 q = fract(t) - 0.5; float s = uView.x, a = 0.0;
      if (k == 1u) a = 0.55 * max(box(q, vec2(-0.23, 0.0), vec2(0.19, 0.44), s), box(q, vec2(0.23, 0.0), vec2(0.19, 0.44), s));
      else if (k == 2u) a = 0.2 * box(q, vec2(0.0), vec2(0.46), s);
      else if (k == 3u) a = 1.5 * box(q, vec2(0.0), vec2(0.4, 0.5), s);
      else if (k == 4u) a = 1.05 * box(q, vec2(0.0), vec2(0.4, 0.5), s);
      else if (k == 5u) a = 0.8 * box(q, vec2(0.0), vec2(0.5, 0.46), s);
      else if (k == 6u) a = 0.5 * box(q, vec2(0.0), vec2(0.4, 0.5), s);
      float age = since(vec2(i)), hot = age < 0.0 ? 0.0 : exp(-age / 2.2); a *= uColor.a * (1.0 + 7.0 * hot); color = vec4(mix(uColor.rgb, uLit, hot) * a, a);
    }`;
  // the parts that are used. A flip-flop or table that puts out a 1 can be shown filled
  const VS_PART = `#version 300 es
    layout(location=0) in vec4 aBox; layout(location=1) in uint aNet; ${PLACE} ${BITS} ${SET} out vec2 vQ; flat out vec2 vH; flat out float vBit; flat out float vNew;
    void main() {
      float age = since(aBox.xy / 128.0); vNew = exp(-max(age, 0.0) / 7.0);
      vec2 c = at(aBox.xy / 128.0), s = vec2((gl_VertexID & 1) == 1 ? 1.0 : -1.0, gl_VertexID < 2 ? -1.0 : 1.0);
      vH = mix(aBox.zw, aBox.wz, uTurn) / 128.0 * uView.x; vQ = s * (vH + 0.75); vBit = uWhen < 0 ? 0.0 : bit(aNet); gl_Position = aBox.z <= 0.0 || age < 0.0 ? vec4(2.0) : clip(c + vQ);
    }`;
  const FS_PART = `#version 300 es
    precision highp float; in vec2 vQ; flat in vec2 vH; flat in float vBit; flat in float vNew; uniform vec4 uColor; uniform vec3 uLit; uniform float uLine; uniform float uOnly; out vec4 color;
    void main() {
      vec2 d = abs(vQ) - vH; float e = max(d.x, d.y), full = clamp(0.5 - e, 0.0, 1.0), rim = clamp(1.0 - abs(e + 0.5), 0.0, 1.0);
      float a = mix(full * 0.5, max(rim, full * 0.12), uLine) * min(1.0, min(vH.x, vH.y) * 2.0) * uColor.a * (1.0 - uOnly); vec3 c = mix(uColor.rgb, uLit, vNew) * a;
      float l = vBit * full * uOnly * uColor.a; color = vec4(c + uLit * l, a + l);
    }`;
  // the weights: a plus or a minus; the bits of a word of scale factors as small squares
  const VS_SIGN = `#version 300 es
    layout(location=0) in vec4 aAt; layout(location=1) in vec4 aHow; uniform vec4 uView; uniform vec2 uRes; out vec2 vP; flat out float vR; flat out vec4 vHow; flat out float vHalo;
    void main() {
      vec2 s = vec2((gl_VertexID & 1) == 1 ? 1.0 : -1.0, gl_VertexID < 2 ? -1.0 : 1.0); vR = aAt.z * uView.x * 0.5; vHow = vec4(aHow.xyz, aAt.w); vHalo = aHow.w;
      vP = s * (vR * 1.7 + 2.0); vec2 p = aAt.xy * uView.x + uView.zw + vP; gl_Position = aAt.w <= 0.0 ? vec4(2.0) : vec4(p.x / uRes.x * 2.0 - 1.0, 1.0 - p.y / uRes.y * 2.0, 0.0, 1.0);
    }`;
  const FS_SIGN = `#version 300 es
    precision highp float; in vec2 vP; flat in float vR; flat in vec4 vHow; flat in float vHalo; uniform vec3 uInk; uniform vec3 uLit; uniform vec3 uPaper; uniform float uPen; out vec4 color;
    float box(vec2 q, vec2 h) { vec2 d = abs(q) - h; return clamp(0.5 - max(d.x, d.y), 0.0, 1.0); }
    void main() {                         // vHow: 0 minus to 1 plus (2: hollow square, 3: full square), from ink to light, frame, strength
      float up = vHow.x, t = max(vR * uPen, 0.55), a, g = max(1.0, vR * 0.34), halo;
      if (up > 1.5) { vec2 h = vec2(vR * 0.52); a = up > 2.5 ? box(vP, h) : max(0.0, box(vP, h) - box(vP, h - max(1.0, vR * 0.16))); halo = box(vP, h + g); }
      else { vec2 h = vec2(vR * 0.86, t), v = vec2(t, vR * 0.86 * up); a = max(box(vP, h), up > 0.02 ? box(vP, v) : 0.0); halo = max(box(vP, h + g), up > 0.02 ? box(vP, v + g) : 0.0); }
      float r = 0.0; halo *= vHalo; if (vHow.z > 0.0) { vec2 h = vec2(vR * 1.45); r = max(0.0, box(vP, h) - box(vP, h - max(1.0, vR * 0.14))) * vHow.z; halo = max(halo, box(vP, h) * 0.94 * vHow.z); }
      vec3 c = r > a ? uLit : mix(uInk, uLit, vHow.y); float ink = max(a, r) * vHow.w; halo *= vHow.w; color = vec4(c * ink + uPaper * halo * (1.0 - ink), ink + halo * (1.0 - ink));
    }`;
  // the drawing, with the light of the last two ticks on it: how strongly each point is lit is kept in two gray pictures
  const FS_COPY = `#version 300 es
    precision highp float; uniform sampler2D uPic; uniform sampler2D uOld; uniform sampler2D uNew; uniform float uKeep; uniform float uMix; uniform float uGlow; uniform float uFine; uniform vec3 uPaper; uniform vec3 uLit; out vec4 color;
    void main() { ivec2 p = ivec2(gl_FragCoord.xy); vec3 c = mix(uPaper, texture(uPic, gl_FragCoord.xy * uFine / vec2(textureSize(uPic, 0))).rgb, uKeep); color = vec4(mix(c, uLit, uGlow * mix(texelFetch(uOld, p, 0).r, texelFetch(uNew, p, 0).r, uMix)), 1.0); }`;
  const P = { wire: program(VS_WIRE, FS_WIRE), grid: program(VS_FULL, FS_GRID), part: program(VS_PART, FS_PART), sign: program(VS_SIGN, FS_SIGN), copy: program(VS_FULL, FS_COPY) };
  const blank = gl.createVertexArray();

  // ------------------------------------------------------------------ the page's colors
  function cssColor(value) {
    const probe = document.createElement('span'); probe.style.cssText = `position:absolute;visibility:hidden;color:${value}`; map.append(probe);
    const c = document.createElement('canvas').getContext('2d'); c.fillStyle = getComputedStyle(probe).color; c.fillRect(0, 0, 1, 1); probe.remove(); const d = c.getImageData(0, 0, 1, 1).data; return [d[0] / 255, d[1] / 255, d[2] / 255];
  }
  const COL = { paper: cssColor('var(--die-paper, var(--panel))'), ink: cssColor('var(--fg)'), lit: cssColor('var(--accent)') }, rgb = (c, a = 1) => `rgb(${c.map((v) => Math.round(v * 255)).join(' ')} / ${a})`;

  // ------------------------------------------------------------------ state
  const ALL = 1e6, END = 242, LOAD = 4400;                                // the whole file has been read;  its last column;  how long the page takes for it
  const MS = 797;                                                         // a tick lasts 7.97 billionths of a second on the chip; here it is 100 million times slower
  const START = 12;                                                       // where the picture begins: in the first row, a moment before its last weights come and their light begins
  let D = null, R = null;                                                 // the wiring;  the running circuit
  const S = { w: 0, h: 0, dpr: 1, turn: 1, view: { s: 1, x: 0, y: 0 }, fit: null, move: null, T: 0, rate: 0, run: !calm.matches, until: -1, grow: calm.matches ? 1 : 0, keep: 1, light: 1, glowing: 0, seen: true, fresh: true,
    mark: null, over: -1, glow: new Map(), sign: null, cur: null, paint: null, near: null, pick: null, pin: null, step: null, trail: null, born: new Map(), busy: true, want: null, rush: null, stay: false, rolled: -1e9 };
  const XY = (x, y) => (S.turn ? [156 - y, x] : [x, y]), CH = (X, Y) => (S.turn ? [Y, 156 - X] : [X, Y]);      // chip to page and back
  let raf = 0, before = 0; const wake = () => { if (!raf && D) raf = requestAnimationFrame(frame); };
  const get = async (url) => { let b = new Uint8Array(await (await fetch(url)).arrayBuffer()); if (b[0] === 0x1f && b[1] === 0x8b) b = new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()); return b; };
  const parts = (b, pad) => { const n = new DataView(b.buffer).getUint32(0, true), M = JSON.parse(new TextDecoder().decode(b.subarray(4, 4 + n))), c = {}; let o = 4 + n; for (const [k, len] of M.columns) { c[k] = b.slice(o, o + len); o += len + (pad ? len & 1 : 0); } return [M, c]; };
  const many = (n) => n.toLocaleString('en-US').replace('-', '−'), breathe = () => new Promise((ok) => { const m = new MessageChannel(); m.port1.onmessage = ok; m.port2.postMessage(0); });

  // ------------------------------------------------------------------ unpacking the wiring
  function wiring(b, cellNet) {
    const [M, c] = parts(b), N = M.nets, H = M.hops, W = M.w, roles = M.roles.map((r) => r[0]), groups = M.roles.map((r) => r[1]), ticks = M.roles.map((r) => r[2]);
    const sx = new Int16Array(M.spots.length / 3), sy = new Int16Array(sx.length); for (let i = 0; i < sx.length; i++) { sx[i] = M.spots[3 * i + 1]; sy[i] = M.spots[3 * i + 2]; }
    const first = new Uint32Array(N + 1), index = new Uint16Array(N); for (let i = 0; i < N; i++) { first[i + 1] = first[i] + c.cnt0[i] + c.cnt1[i] * 256; index[i] = c.idx0[i] + c.idx1[i] * 256; }
    // reach: the piece of wire that leads to a switch; turn: the switch itself. Both as x, y, x, y in 1/128 tile, with the way from the wire's start in tiles
    const from = new Int32Array(H), tx = new Uint8Array(H), ty = new Uint8Array(H), reach = new Int16Array(H * 4), turn = new Int16Array(H * 4), wayR = new Float32Array(H * 2), wayT = new Float32Array(H * 2), net = new Uint16Array(H), leaf = new Uint8Array(H).fill(1), longest = new Float32Array(roles.length);
    for (let k = 0; k < N; k++) for (let i = first[k], r = c.role[k]; i < first[k + 1]; i++) {
      const back = c.par0[i] + c.par1[i] * 256, p = back ? i - back : -1, a = c.s0[i] + c.s1[i] * 256, z = c.d0[i] + c.d1[i] * 256; from[i] = p; net[i] = k; if (p >= 0) leaf[p] = 0;
      tx[i] = p < 0 ? c.tx[i] : tx[p] + c.tx[i]; ty[i] = p < 0 ? c.ty[i] : ty[p] + c.ty[i];
      const x0 = tx[i] * 128 + sx[a], y0 = ty[i] * 128 + sy[a], x1 = tx[i] * 128 + sx[z], y1 = ty[i] * 128 + sy[z], px = p < 0 ? x0 : turn[4 * p + 2], py = p < 0 ? y0 : turn[4 * p + 3];
      turn[4 * i] = x0; turn[4 * i + 1] = y0; turn[4 * i + 2] = x1; turn[4 * i + 3] = y1; reach[4 * i] = px; reach[4 * i + 1] = py; reach[4 * i + 2] = x0; reach[4 * i + 3] = y0;
      const d0 = p < 0 ? c.t0[k] / 2 : wayT[2 * p + 1], d1 = d0 + Math.hypot(x0 - px, y0 - py) / 128, d2 = d1 + Math.hypot(x1 - x0, y1 - y0) / 128; wayR[2 * i] = d0; wayR[2 * i + 1] = d1; wayT[2 * i] = d1; wayT[2 * i + 1] = d2; if (d2 > longest[r]) longest[r] = d2;
    }
    const isSwitch = (i) => c.sw[i >> 3] >> (i & 7) & 1, run = roles.map(() => [N, 0]), lo = new Int16Array(N).fill(-1), hi = new Int16Array(N).fill(-1), at = {}, sum = {};      // at: role -> index -> wire
    for (let k = 0; k < N; k++) {
      const r = c.role[k], g = (sum[groups[r]] ||= [0, 0]); run[r][0] = Math.min(run[r][0], k); run[r][1] = Math.max(run[r][1], k + 1); g[0]++; for (let i = first[k]; i < first[k + 1]; i++) g[1] += isSwitch(i);
      const f = family(roles[r], index[k], c.flag[k] & 1); if (f) { lo[k] = f[0]; hi[k] = f[1]; } const q = (at[roles[r]] ||= new Map()); if (!q.has(index[k]) || !(c.flag[k] & 1)) q.set(index[k], k);
    }
    // the parts: a box for each, with its place inside the tile
    const nc = M.cells, box = new Int16Array(nc * 4), ROW = [0.33, 0.11, -0.11, -0.33], cellRun = roles.map(() => [nc, 0]), blocks = [];
    for (let i = 0; i < nc; i++) {
      const kind = c.ck[i] & 15, right = c.ck[i] >> 4 & 1, letter = c.ck[i] >> 5, r = c.cr[i], ox = right ? 0.23 : -0.23; let x = c.cx[i], y = c.cy[i], hx, hy;
      if (kind === 0) { x += ox - 0.085; y += ROW[letter] - 0.035; hx = 0.055; hy = 0.045; } else if (kind === 1) { x += ox - 0.085; y += ROW[letter] + 0.045; hx = 0.055; hy = 0.025; }
      else if (kind === 2) { x += ox + 0.1; y += ROW[letter] - 0.03; hx = 0.035; hy = 0.045; } else if (kind === 3) { x += ox + 0.1; y += ROW[letter] + 0.05; hx = 0.035; hy = 0.025; }
      else if (kind === 4) { x += ox + 0.02; hx = 0.022; hy = 0.42; }
      else if (kind === 5) { y -= 2; hx = 0.5; hy = 2.42; blocks.push({ x, y, hx: 0.5, hy: 2.45, kind: 'memory', role: roles[r] }); } else if (kind === 6) { y -= 0.75 + (right ? 2.5 : 0); hx = 0.5; hy = 1.18; blocks.push({ x, y, hx: 0.5, hy: 1.2, kind: 'mult', role: roles[r] }); }
      else if (kind === 9) { hx = 0; hy = 0; } else { hx = 0.4; hy = 0.4; }
      box[4 * i] = Math.round(x * 128); box[4 * i + 1] = Math.round(y * 128); box[4 * i + 2] = Math.round(hx * 128); box[4 * i + 3] = Math.round(hy * 128); cellRun[r][0] = Math.min(cellRun[r][0], i); cellRun[r][1] = Math.max(cellRun[r][1], i + 1);
    }
    const cls = M.kinds.map((k) => (/^CLBL/.test(k) ? 1 : /^INT_[LR]$/.test(k) ? 2 : /^BRAM_[LR]$/.test(k) ? 3 : /^DSP_[LR]$/.test(k) ? 4 : /^[RL]IOB/.test(k) ? 5 : /^(CLK_|CMT|CFG)/.test(k) ? 6 : 0));
    const ground = new Uint8Array(W * M.h); for (let i = 0; i < ground.length; i++) ground[i] = cls[c.tk[i]];
    for (let y = 0; y < M.h; y++) for (let x = 0; x < W; x++) { const v = cls[c.tk[y * W + x]]; if (v === 3 || v === 4) for (let r = 1; r < 5; r++) if (y >= r) ground[(y - r) * W + x] = v; }
    return { M, c, N, H, W, roles, groups, ticks, first, index, from, leaf, reach, turn, wayR, wayT, net, longest, run, lo, hi, at, sum, isSwitch, tx, ty, nc, box, cellNet, cellRun, blocks, ground };
  }

  // how many switches are closed once the file has been read up to a column
  function closed(D) {
    const sum = new Uint32Array(Math.ceil(END) + 2); for (let i = 0; i < D.H; i++) if (D.isSwitch(i)) sum[Math.min(sum.length - 1, Math.max(0, Math.ceil(order(D.tx[i], D.ty[i]))))]++;
    for (let k = 1; k < sum.length; k++) sum[k] += sum[k - 1]; return (at) => (at < 0 ? 0 : sum[Math.min(sum.length - 1, Math.floor(at))]);
  }

  // the way of each weight: up to six wires, one after the other, from its memory port to its gate. Of each wire only the branch that leads on.
  function routes() {
    const start = (n) => [D.turn[4 * D.first[n]] / 128, D.turn[4 * D.first[n] + 1] / 128], order = ['rdata', 'din', 'dout', 'd1', 'w0', 'w1'], way = [], pins = [];
    for (let i = 0; i < 256; i++) {
      const nets = order.map((r) => D.at[r].get(i) ?? -1), gate = start(D.at.g.get(8 * i)), legs = []; let last = null;
      nets.forEach((n, k) => {
        let next = gate; for (let j = k + 1; j < 6; j++) if (nets[j] >= 0) { next = start(nets[j]); break; }
        if (n < 0) { legs.push([...(last || next), ...next]); return; }
        let best = -1, bd = 1e9; for (let h = D.first[n]; h < D.first[n + 1]; h++) { const d = Math.hypot(D.turn[4 * h + 2] / 128 - next[0], D.turn[4 * h + 3] / 128 - next[1]); if (d < bd - 1e-6) { bd = d; best = h; } }
        const p = []; for (let h = best; h >= 0; h = D.from[h]) p.push(D.turn[4 * h + 3] / 128, D.turn[4 * h + 2] / 128, D.turn[4 * h + 1] / 128, D.turn[4 * h] / 128); p.reverse(); if (k === 5) p.push(...gate); legs.push(p); last = p.slice(-2);
      });
      pins.push(legs[0].slice(0, 2)); way.push(legs);
    }
    // where a weight waits: eight tiles deep in front of its port, one tile for each; eight wires leave the port in every tile
    const rows = new Map(); pins.forEach((p, i) => { const k = Math.round(p[1]); (rows.get(k) || rows.set(k, []).get(k)).push(i); }); const wait = [], line = [...rows.keys()].sort((a, b) => a - b), grid = [];
    line.forEach((ty, c) => { const list = rows.get(ty); list.sort((a, b) => pins[a][1] - pins[b][1]).forEach((i, k) => { wait[i] = [ty, list.length - k - 0.5]; (grid[c] ||= [])[list.length - 1 - k] = i; }); });      // grid: across the ports, then away from them
    const len = way.map((legs) => legs.map((p) => { const l = [0]; for (let k = 2; k < p.length; k += 2) l.push(l[l.length - 1] + Math.hypot(p[k] - p[k - 2], p[k + 1] - p[k - 1])); return l; }));
    return { way, len, pins, wait, grid };
  }

  // ------------------------------------------------------------------ the running circuit
  // Two copies of it: one reads the weights as you leave them, the other the weights as they were. Where they differ is what a change does.
  // The bytes in memory are laid out as the circuit reads them (engine.v): inputs, then for every two rows a line of scale factors and 32 lines of 256 weights.
  function machine(bc, br) {
    const [Q, q] = parts(br), u16 = (a) => new Uint16Array(a.buffer), base = u16(q.base), step = u16(q.step), size = u16(q.a), X = new Int8Array(q.x.buffer), ROWS = Q.rows, LINES = ROWS / 2 * 33;
    const code = (r, g) => { let v = 0; for (let b = 0; b < 3; b++) { const o = 3 * (32 * r + g) + b; v |= (q.code[o >> 3] >> (o & 7) & 1) << b; } return v; };
    const AT = { x: 0x1000, w: 0x4000, y: 0x4000 + Math.ceil(LINES / 16) * 512 }, plain = new Uint8Array(AT.y + 4 * ROWS + 1024), byte = (from, n, i) => from + 512 * (n >> 4) + 128 * (i >> 6) + 8 * (n & 15) + (i >> 3 & 7);
    const put = (mem, from, n, i, v) => { const o = byte(from, n, i); if (v) mem[o] |= 1 << (i & 7); else mem[o] &= ~(1 << (i & 7)); }, bit = (mem, n, i) => mem[byte(AT.w, n, i)] >> (i & 7) & 1;
    for (let r = 0; r < ROWS; r++) {
      const h = 33 * (r >> 1), half = r & 1; for (let b = 0; b < 16; b++) { put(plain, AT.w, h, 32 * half + b, base[r] >> b & 1); put(plain, AT.w, h, 32 * half + 16 + b, step[r] >> b & 1); }
      for (let g = 0; g < 32; g++) for (let b = 0; b < 3; b++) put(plain, AT.w, h, 64 + 3 * (32 * half + g) + b, code(r, g) >> b & 1);
      for (let k = 0; k < 16; k++) for (let i = 0; i < 256; i++) put(plain, AT.w, h + 1 + 16 * half + k, i, q.signs[512 * r + 32 * k + (i >> 3)] >> (i & 7) & 1);
    }
    const mine = plain.slice(), two = [mine, plain].map((mem) => { const C = Chip.open(bc); return { C, mem, new0: C.keep(), B: null }; });
    const E = { ROWS, LINES, v: two[0].C.v, w: two[1].C.v, open: -1, word: 0, out: new Map(),
      take: (n, i) => bit(mine, n, i), was: (n, i) => bit(plain, n, i), info: (n) => { const k = n % 33; return k ? { row: 2 * Math.floor(n / 33) + (k > 16 ? 1 : 0), part: (k - 1) % 16 } : { row: 2 * Math.floor(n / 33), part: -1 }; },
      x: (k, i) => X[4096 * E.word + 256 * k + i], unit: () => Q.unit[E.word] };
    // the result of a row, added up directly from the same bytes: it is there at once, the circuit confirms it later
    E.sum = (row, now = true, upto = 16) => { let A = 0, B = 0; const mem = now ? mine : plain; for (let k = 0; k < upto; k++) { const n = 33 * (row >> 1) + 1 + 16 * (row & 1) + k; for (let g = 0; g < 2; g++) { let t = 0; for (let j = 0; j < 128; j++) { const x = E.x(k, 128 * g + j); t += bit(mem, n, 128 * g + j) ? x : -x; } const a = size[32 * E.word + 2 * k + g]; A += t * a; B += t * a * code(row, 2 * k + g); } } return Math.floor((Math.floor(A / 8192) * base[row] + Math.floor(B / 65536) * step[row]) / 1024); };
    E.set = (n, i, v) => { if (n <= E.open || n % 33 === 0 || n >= LINES || bit(mine, n, i) === v) return false; put(mine, AT.w, n, i, v); return true; };
    E.reset = () => mine.set(plain);
    // a new job, as the processor starts it: the input numbers of a part of the question are loaded, then the weights come in, one line in every tick. In slices, so that the page stays quick
    E.begin = async (word, lines) => {
      E.word = word; E.out.clear();
      for (const m of two) {
        for (let k = 0; k < 16; k++) for (let g = 0; g < 2; g++) { let s = 0; for (let j = 0; j < 128; j++) s += E.x(k, 128 * g + j); for (let b = 0; b < 16; b++) { put(m.mem, AT.x, k, 32 * g + b, size[32 * word + 2 * k + g] >> b & 1); put(m.mem, AT.x, k, 32 * g + 16 + b, s >> b & 1); } }
        for (let n = 0; n < 128; n++) for (let j = 0; j < 32; j++) { const v = X[4096 * word + 32 * n + j]; for (let b = 0; b < 8; b++) put(m.mem, AT.x, 16 + n, 8 * j + b, v >> b & 1); }
        m.C.back(m.new0); m.B = Chip.memory(m.C, m.mem, { wait: 20 }); m.B.gate = (a) => a < AT.w || Math.floor((a - AT.w) / 512) * 16 + (a - AT.w) % 128 / 8 <= E.open;
        m.B.job({ x: AT.x, w: AT.w, y: AT.y, xb: 9, wb: Math.ceil(LINES / 16), rows: ROWS });
      }
      E.open = -1; let t = performance.now(); const rest = async () => { if (performance.now() - t > 9) { await breathe(); t = performance.now(); } };
      for (let i = 0; i < 421; i++) { for (const m of two) m.B.tick(); await rest(); } while (E.open < lines) { E.go(); await rest(); }
    };
    E.go = () => {
      E.open++; for (const m of two) m.B.tick();
      const n = E.open - 23, at = n >= 0 && n < LINES ? E.info(n) : null; if (at && at.part === 15) E.out.set(at.row, [E.v, E.w].map((v) => { let x = 0; for (let b = 0; b < 32; b++) x |= v[D.at.y19.get(b)] << b; return x; }));      // read off the 32 wires of the result, 19 ticks behind the gates
    };
    return E;
  }

  // ------------------------------------------------------------------ buffers
  const G = {};
  function wires(ends, way, net) {
    const v = gl.createVertexArray(), bufs = [ends, way, net].map((d) => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, d, gl.STATIC_DRAW); return b; });
    gl.bindVertexArray(v); for (let k = 0; k < 3; k++) { gl.enableVertexAttribArray(k); gl.vertexAttribDivisor(k, 1); }
    return { draw(a, b) {
      if (b <= a) return; gl.bindVertexArray(v); gl.bindBuffer(gl.ARRAY_BUFFER, bufs[0]); gl.vertexAttribPointer(0, 4, gl.SHORT, false, 0, a * 8); gl.bindBuffer(gl.ARRAY_BUFFER, bufs[1]); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 0, a * 8); gl.bindBuffer(gl.ARRAY_BUFFER, bufs[2]); gl.vertexAttribIPointer(2, 1, gl.UNSIGNED_SHORT, 0, a * 2);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, b - a);
    }, free() { gl.deleteVertexArray(v); bufs.forEach((b) => gl.deleteBuffer(b)); } };
  }
  const plainly = (how = gl.NEAREST) => { for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, p, how); for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, p, gl.CLAMP_TO_EDGE); };
  const texture = (w, h, inner, format, data) => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texImage2D(gl.TEXTURE_2D, 0, inner, w, h, 0, format, gl.UNSIGNED_BYTE, data); plainly(); return t; };
  function upload() {
    G.reach = wires(D.reach, D.wayR, D.net); G.turn = wires(D.turn, D.wayT, D.net);
    const v = gl.createVertexArray(), b = gl.createBuffer(), n = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, D.box, gl.STATIC_DRAW); gl.bindBuffer(gl.ARRAY_BUFFER, n); gl.bufferData(gl.ARRAY_BUFFER, D.cellNet, gl.STATIC_DRAW);
    gl.bindVertexArray(v); for (const k of [0, 1]) { gl.enableVertexAttribArray(k); gl.vertexAttribDivisor(k, 1); }
    G.parts = { draw(a, z) { if (z <= a) return; gl.bindVertexArray(v); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.vertexAttribPointer(0, 4, gl.SHORT, false, 0, a * 8); gl.bindBuffer(gl.ARRAY_BUFFER, n); gl.vertexAttribIPointer(1, 1, gl.UNSIGNED_SHORT, 0, a * 2); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, z - a); } };
    G.kind = texture(D.W, D.M.h, gl.R8UI, gl.RED_INTEGER, D.ground); G.bits = texture(4096, 5 * KEEP, gl.R8UI, gl.RED_INTEGER, null); G.shots = [0, 1, 2].map(() => ({ t: gl.createTexture(), f: gl.createFramebuffer() }));      // the drawing, and the light of two ticks
    const sv = gl.createVertexArray(), sb = gl.createBuffer(); gl.bindVertexArray(sv); gl.bindBuffer(gl.ARRAY_BUFFER, sb); for (const k of [0, 1]) { gl.enableVertexAttribArray(k); gl.vertexAttribDivisor(k, 1); gl.vertexAttribPointer(k, 4, gl.FLOAT, false, 32, 16 * k); }
    G.signs = { list: new Float32Array(8 * 4096), n: 0, add(x, y, size, a, kind, color, ring = 0, halo = 0) { if (this.n >= 4096 || a <= 0) return; const o = 8 * this.n++, l = this.list; l[o] = x; l[o + 1] = y; l[o + 2] = size; l[o + 3] = a; l[o + 4] = kind; l[o + 5] = color; l[o + 6] = ring; l[o + 7] = halo; }, draw(pen) {
      if (!this.n) return; const u = use(P.sign); gl.uniform3f(u.uInk, ...COL.ink); gl.uniform3f(u.uLit, ...COL.lit); gl.uniform3f(u.uPaper, ...COL.paper); gl.uniform1f(u.uPen, pen); gl.bindVertexArray(sv); gl.bindBuffer(gl.ARRAY_BUFFER, sb); gl.bufferData(gl.ARRAY_BUFFER, this.list.subarray(0, 8 * this.n), gl.DYNAMIC_DRAW); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.n); this.n = 0; } };
  }
  const ring = new Uint8Array(NS * KEEP), ever = new Uint8Array(NS); let now = 0;       // the last moments of all signals;  now = the line of weights that is on the port wires in this tick
  function remember() {
    const k = (now & KEEP - 1) * NS, v = R.v, w = R.w; for (let n = 0; n < NS; n++) { const d = v[n] ^ w[n]; if (d) ever[n] = 1; ring[k + n] = v[n] | d << 1 | ever[n] << 2; }
    gl.bindTexture(gl.TEXTURE_2D, G.bits); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 5 * (now & KEEP - 1), 4096, 5, gl.RED_INTEGER, gl.UNSIGNED_BYTE, ring, k);
  }
  const kept = (t) => t <= now && t > now - KEEP + 1, bitAt = (n, t, was) => { const v = ring[(t & KEEP - 1) * NS + n]; return was ? (v ^ v >> 1) & 1 : v & 1; };

  // ------------------------------------------------------------------ numbers: several wires side by side are one
  // the wires of number j of a kind, lowest bit first: xq input, g behind the gate, a to p sums of 2 to 128, s10 the group with its signs, y19 the result
  const lists = new Map(), WIDE = { xq: [8, 256], g: [8, 256], s10: [16, 2], y19: [32, 1] };
  function bitsOf(r, j) {
    const key = `${r}${j}`; let l = lists.get(key); if (l) return l; let from, w; if (SUM[r]) { const per = SUM[r][2]; w = SUM[r][0]; const each = Math.floor(per / w); from = Math.floor(j / each) * per + (j % each) * w; } else { w = WIDE[r][0]; from = r === 's10' ? 16 * j : w * j; }
    l = []; for (let b = 0; b < w; b++) l.push(D.at[r].get(from + b)); let x = 0, y = 0; for (const n of l) { x += D.turn[4 * D.first[n]] / 128; y += D.turn[4 * D.first[n] + 1] / 128; } l.at = [x / w, y / w]; lists.set(key, l); return l;
  }
  const value = (r, j, t, was) => { const l = bitsOf(r, j), w = l.length; let x = 0; for (let b = 0; b < w; b++) if (bitAt(l[b], t, was)) x += b === w - 1 ? -(2 ** b) : 2 ** b; return x; };
  const stage = (t, i) => (t === 1 ? ['xq', i] : t === 2 ? ['g', i] : t > 2 && t < 10 ? ['abcdefp'[t - 3], i >> (t - 2)] : t === 10 ? ['s10', i >> 7] : null);      // the number that weight i has a part in, t ticks behind the start

  // ------------------------------------------------------------------ size and view
  const zoomed = () => S.view.s > S.fit.s * 1.02;
  function hold(v) {
    const f = S.fit, s = Math.min(Math.max(v.s, f.s), 170); if (s <= f.s * 1.001) return { ...f };
    const [x1, y1] = S.turn ? [158, 108.5] : [108, 146], ax = (lo, hi, size, o) => Math.min(-lo * s, Math.max(size - hi * s, o)); return { s, x: ax(-1, x1, S.w, v.x), y: ax(S.turn ? -1 : 1.5, y1, S.h, v.y) };
  }
  function show(v) {
    S.view = v; S.fresh = true; const z = zoomed(); map.style.setProperty('--s', `${v.s}px`); map.style.setProperty('--ox', `${v.x}px`); map.style.setProperty('--oy', `${v.y}px`);
    root.classList.toggle('is-near', z); root.classList.toggle('is-close', v.s > 44); for (const b of all('[data-out]')) b.disabled = !z; for (const b of all('[data-in]')) b.disabled = v.s >= 169; pinCard(); wake();
  }
  // the words of the enlarged drawing stay in the window when the page is scrolled
  function pinCard() { if (S.fit && zoomed()) map.style.setProperty('--top', `${Math.max(0, Math.min(S.h - 220, barH - map.getBoundingClientRect().top)).toFixed(0)}px`); }
  const barH = (document.querySelector('.bar') || { offsetHeight: 44 }).offsetHeight; addEventListener('scroll', pinCard, { passive: true });
  function glide(v, ms = 520) { v = hold(v); if (calm.matches) { S.move = null; show(v); return; } S.move = { a: { ...S.view }, b: v, t: 0, ms }; wake(); }
  function zoomAt(px, py, k, soft = true) { const o = S.move ? S.move.b : S.view, s = Math.min(Math.max(o.s * k, S.fit.s), 170), q = s / o.s, v = { s, x: px - (px - o.x) * q, y: py - (py - o.y) * q }; if (soft) glide(v); else { S.move = null; show(hold(v)); } }
  const intro = one('.die-in'), crown = () => { S.head = S.fit && S.turn && intro && intro.offsetHeight ? (intro.offsetTop + intro.offsetHeight) / S.fit.s - 0.4 : -0.8; };
  function resize() {
    const W = map.clientWidth; if (!W || !D) return; const near = S.fit && zoomed(), mid = near && [(S.w / 2 - S.view.x) / S.view.s, (S.h / 2 - S.view.y) / S.view.s], turn = W >= 640 ? 1 : 0, s = turn ? W / 159 : W / 109, h = Math.round((turn ? 109.5 : 145) * s), same = S.turn === turn; S.turn = turn;
    S.w = W; S.h = h; S.fit = turn ? { s, x: s, y: s } : { s, x: s, y: -1.5 * s }; map.style.height = `${h}px`; root.style.setProperty('--fs', `${s}px`); root.classList.toggle('is-upright', !turn); crown();
    S.dpr = Math.min(window.devicePixelRatio || 1, 2.5, Math.sqrt(8.5e6 / (W * h))); for (const c of [glc, ink]) { c.width = Math.round(W * S.dpr); c.height = Math.round(h * S.dpr); }
    G.shots.forEach((q, i) => { gl.bindTexture(gl.TEXTURE_2D, q.t); if (i) gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, glc.width, glc.height, 0, gl.RED, gl.UNSIGNED_BYTE, null); else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, glc.width, glc.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); plainly(i ? gl.NEAREST : gl.LINEAR); gl.bindFramebuffer(gl.FRAMEBUFFER, q.f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, q.t, 0); }); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    S.move = null; show(near && same ? hold({ s: S.view.s, x: S.w / 2 - mid[0] * S.view.s, y: S.h / 2 - mid[1] * S.view.s }) : { ...S.fit }); listed = ''; ground();
  }

  // ------------------------------------------------------------------ painting
  let fine = 1;                                                           // while the drawing moves it is painted with half the points, so that the movement stays smooth
  function use(p) {
    gl.useProgram(p.p); const u = p.u, v = S.view, d = S.dpr * fine; if (u.uView) gl.uniform4f(u.uView, v.s * d, 0, v.x * d, v.y * d); if (u.uRes) gl.uniform2f(u.uRes, Math.round(glc.width * fine), Math.round(glc.height * fine)); if (u.uTurn) gl.uniform1f(u.uTurn, S.turn); if (u.uSet) { gl.uniform1f(u.uSet, ALL); gl.uniform3f(u.uFrom, ...FROM); }
    if (u.uBits) { gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, G.bits); gl.activeTexture(gl.TEXTURE0); gl.uniform1i(u.uBits, 1); gl.uniform1i(u.uWhen, -1); gl.uniform1i(u.uBit, 0); } return u;
  }
  const look = () => { const z = S.view.s / 5; return { w: Math.min(1.15, 0.5 * z ** 0.33), a: Math.min(0.74, 0.135 * Math.max(z, 0.4) ** 0.5) }; }, near = () => S.view.s > (S.turn ? 9.2 : 5);
  // when: the tick whose values count (none: all wires alike);  what: 0 the value, 1 changed now, 2 changed lately;  dark: how strong a wire is where that is 0
  const ink_ = (w) => (w < 1 ? (w / 2 + 0.5) ** 2 * w : w);              // how much ink a line of this width leaves behind, in points: thin lines come out weaker; so that the drawing is equally dark on every screen
  function pen(color, a, w, { light = null, bead = 0, set = ALL, when = -1, what = 0, dark = 0 } = {}) {
    const u = use(P.wire), d = S.dpr * fine; a *= ink_(w) * d / ink_(w * d); gl.uniform1f(u.uW, w * d); gl.uniform1f(u.uBead, bead * d); gl.uniform4f(u.uColor, ...color, a); gl.uniform1f(u.uSet, set); gl.uniform3f(u.uLit, ...COL.lit); gl.uniform4f(u.uLight, ...(light || [0, 1, 0, 0])); gl.uniform1f(u.uPx, S.view.s * d); gl.uniform1i(u.uWhen, when < 0 ? -1 : when & KEEP - 1); gl.uniform1i(u.uBit, what); gl.uniform1f(u.uDark, dark);
  }
  const both = (a, b) => { G.reach.draw(a, b); G.turn.draw(a, b); }, kindOf = (k) => [D.first[D.run[k][0]], D.first[D.run[k][1]] || 0], ease = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
  const read = () => (S.grow >= 1 ? ALL : S.grow * (END + 36) - 16);      // how far the file has been read: a moment before its first column, and on past the last one until the light has gone
  function base(moving) {
    fine = G.fine = moving && S.dpr > 1.2 ? 0.5 : 1; const L = look(), close = near(); gl.bindFramebuffer(gl.FRAMEBUFFER, G.shots[0].f); gl.viewport(0, 0, Math.round(glc.width * fine), Math.round(glc.height * fine)); gl.clearColor(...COL.paper, 1); gl.clear(gl.COLOR_BUFFER_BIT); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    let u = use(P.grid); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, G.kind); gl.uniform1i(u.uKind, 0); const set = read(); gl.uniform1f(u.uSet, set); gl.uniform3f(u.uLit, ...COL.lit); gl.uniform4f(u.uColor, ...COL.ink, 0.07); gl.bindVertexArray(blank); gl.drawArrays(gl.TRIANGLES, 0, 3);
    D.roles.forEach((r, k) => { const [a, b] = kindOf(k); if (b <= a) return; const q = r === 'clock' ? 0.45 : 1; pen(COL.ink, L.a * q, L.w, { set }); G.reach.draw(a, b); if (close && !(moving && S.view.s < 30)) { pen(COL.ink, L.a * q * 0.62, L.w * 0.9, { set }); G.turn.draw(a, b); } });
    u = use(P.part); gl.uniform1f(u.uSet, set); gl.uniform3f(u.uLit, ...COL.lit); gl.uniform4f(u.uColor, ...COL.ink, close ? 0.85 : 0.55); gl.uniform1f(u.uLine, Math.min(1, Math.max(0, (S.view.s - 14) / 20))); gl.uniform1f(u.uOnly, 0); G.parts.draw(0, D.nc); gl.bindFramebuffer(gl.FRAMEBUFFER, null); S.fresh = false; fine = 1;
  }
  // everything that carries a 1 in tick t, faintly; from close by also the flip-flops and tables that put out a 1
  function shine(q, t) {
    const L = look(), full = [1, 1, 1]; gl.bindFramebuffer(gl.FRAMEBUFFER, q.f); gl.viewport(0, 0, glc.width, glc.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    pen(full, Math.min(0.5, 0.078 * Math.max(S.view.s / 5, 0.5) ** 0.58), L.w, { when: t }); both(0, D.H);
    if (S.view.s > 12) { const u = use(P.part); gl.uniform1i(u.uWhen, t & KEEP - 1); gl.uniform4f(u.uColor, ...full, Math.min(0.9, (S.view.s - 12) / 12)); gl.uniform3f(u.uLit, ...full); gl.uniform1f(u.uLine, 0); gl.uniform1f(u.uOnly, 1); G.parts.draw(0, D.nc); }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); q.of = t;
  }
  // the light of one line of weights: the wires its values travel on now, and the ones just before, fading. A wire that carries a 0 stays faint
  function wave(n, alpha, src = null) {
    const z = S.view.s / 5, w = Math.min(1.6, (src ? 1.05 : 0.85) * z ** 0.25), bead = Math.min(2.6, (src ? 1.7 : 1.15) * z ** 0.3);
    D.roles.forEach((r, k) => {
      const t = D.ticks[k]; if (t === null || t > 21) return; const from = n + 4 + t, x = S.T - from; if (x < 0 || x > 2.5 || !kept(from)) return;
      const len = D.longest[k], front = x / 0.86 * len, out = x < 1 ? 1 : Math.max(0, 1 - (x - 1) / 1.5) ** 1.4; if (out <= 0) return; const [a, b] = src ? src.run[k] || [0, 0] : kindOf(k); if (b <= a) return;
      const crowd = src ? 1 : Math.min(1, (5200 * z ** 1.3 / (b - a)) ** 0.42); pen(COL.lit, alpha * out * (0.45 + 0.55 * crowd), w * (0.7 + 0.3 * crowd), { light: [front, Math.max(2.5, len * 0.16), 0.4 * crowd, 1], bead: x < 1 ? bead * (0.72 + 0.28 * crowd) : 0, when: from, dark: src ? 0.3 : 0.16 });
      if (src) { src.reach.draw(a, b); src.turn.draw(a, b); } else both(a, b);
    });
  }
  // what a change does: every wire that now carries something else than it would have
  const QUIET = new Set(['check', 'clock', 'cable', 'load', 'regs']);
  function thread(alpha) {
    const z = S.view.s / 5, w = Math.min(2.1, 1.45 * z ** 0.2), bead = Math.min(3.4, 2.3 * z ** 0.25), f = S.T - now;
    D.roles.forEach((r, k) => {
      if (QUIET.has(r)) return; const [a, b] = kindOf(k), len = D.longest[k]; if (b <= a) return;
      pen(COL.lit, 0.34 * alpha, w * 0.7, { when: now, what: 2 }); both(a, b);
      if (f < 1 && kept(now - 1)) { pen(COL.lit, alpha * Math.max(0, 1 - f / 0.9), w, { when: now - 1, what: 1 }); both(a, b); }
      pen(COL.lit, alpha, w, { light: [f / 0.86 * len, Math.max(5, len * 0.3), 0.6, 1], bead: f < 0.95 ? bead : 0, when: now, what: 1 }); both(a, b);
    });
  }
  function group(g, alpha) {
    const L = look(); D.roles.forEach((r, k) => { if (D.groups[k] !== g) return; const [a, b] = kindOf(k); pen(COL.lit, alpha * Math.min(0.9, L.a * 2.4), Math.max(0.7, L.w * 1.1)); both(a, b); const u = use(P.part); gl.uniform4f(u.uColor, ...COL.lit, alpha); gl.uniform1f(u.uLine, 0); gl.uniform1f(u.uOnly, 0); G.parts.draw(...D.cellRun[k]); });
  }
  // the way of one weight, or of the numbers a wire has to do with: every wire on it
  function path(lo, hi) {
    const order = [], run = {}, has = new Set(); let total = 0; for (let k = 0; k < D.N; k++) { const a = D.lo[k], b = D.hi[k]; if (a < 0 || D.ticks[D.c.role[k]] === null) continue; if ((a >= lo && b <= hi) || (a <= lo && b >= hi)) { order.push(k); has.add(k); total += D.first[k + 1] - D.first[k]; } }
    const reach = new Int16Array(total * 4), turn = new Int16Array(total * 4), wr = new Float32Array(total * 2), wt = new Float32Array(total * 2), net = new Uint16Array(total); let o = 0;
    for (const k of order) { const r = D.c.role[k], a = D.first[k], b = D.first[k + 1]; reach.set(D.reach.subarray(4 * a, 4 * b), 4 * o); turn.set(D.turn.subarray(4 * a, 4 * b), 4 * o); wr.set(D.wayR.subarray(2 * a, 2 * b), 2 * o); wt.set(D.wayT.subarray(2 * a, 2 * b), 2 * o); net.fill(k, o, o + b - a); run[r] ||= [o, o]; o += b - a; run[r][1] = o; }
    return { lo, hi, run, has, reach: wires(reach, wr, net), turn: wires(turn, wt, net), free() { this.reach.free(); this.turn.free(); } };
  }
  function trace(p, alpha) { const w = Math.min(1.7, 1.05 * (S.view.s / 5) ** 0.25); D.roles.forEach((r, k) => { const q = p.run[k]; if (!q) return; const t = D.ticks[k]; pen(COL.lit, alpha * (t < 3 ? 1 : t < 10 ? 0.75 : 0.32) * Math.min(1, (900 / (q[1] - q[0])) ** 0.4), w); p.reach.draw(...q); p.turn.draw(...q); }); }

  // ------------------------------------------------------------------ the weights: those that wait in front of the ports, and those on the way to their gates
  const PITCH = 8.7, SIDE = 48.9, SLOTS = 7;                              // tiles from one line of weights to the next; where the first one ends; how many are drawn
  const brim = () => S.head - (S.head + 0.8) * Math.min(1, Math.max(0, S.view.s / S.fit.s - 1) / 0.4);      // where the signs begin: under the caption, or at the edge once the drawing is enlarged and the caption gone
  const shift = () => ease((S.T - now) / 0.42), place = (i, slot) => [SIDE - slot * PITCH - R.net.wait[i][1], R.net.wait[i][0]];
  function along(p, l, d) { let a = 0, b = l.length - 1; while (b - a > 1) { const m = (a + b) >> 1; if (l[m] <= d) a = m; else b = m; } const t = l[b] > l[a] ? Math.min(1, Math.max(0, (d - l[a]) / (l[b] - l[a]))) : 0; return [p[2 * a] + (p[2 * b] - p[2 * a]) * t, p[2 * a + 1] + (p[2 * b + 1] - p[2 * a + 1]) * t]; }
  // under the pointer the signs make room and grow
  function lens(X, Y) { const c = S.near; if (!c || c[2] < 0.01) return [X, Y, 1]; const dx = X - c[0], dy = Y - c[1], d = Math.hypot(dx, dy), k = d < 5 ? (1 - d / 5) ** 2 * c[2] : 0; return k ? [X + dx * k * 0.9, Y + dy * k * 0.9, 1 + 0.95 * k] : [X, Y, 1]; }
  const arrive = () => (S.again ? 1 : ease((S.grow - 0.66) / 0.34));
  function signs(time) {
    const edge = brim(), g = G.signs, f = S.T - now, sh = shift(), L = R.LINES, only = S.pin && S.pin.path, small = S.view.s < 6, size = small ? 0.8 : 0.66, on = S.sign, come = arrive(), show_ = S.appear * come, fall = (1 - come) * 34;      // at the start they fall into place
    for (let q = 1; q <= SLOTS; q++) {
      const n = now + q; if (n >= L) break; const slot = q - sh, head = n % 33 === 0;
      for (let i = 0; i < 256; i++) {
        const p = place(i, slot); p[0] -= fall; if (p[0] < edge) continue; let [X, Y] = XY(p[0], p[1]), k; [X, Y, k] = lens(X, Y); const v = R.take(n, i), new_ = !head && v !== R.was(n, i), is = on && on.n === n && on.i === i, out = only && (i < S.pin.path.lo || i > S.pin.path.hi);
        let up = v; const b = S.born.get(n * 256 + i); if (b !== undefined) { const t = (time - b) / 260; if (t >= 1) S.born.delete(n * 256 + i); else up = v ? ease(t) : 1 - ease(t); }
        const a = Math.min(1, Math.max(0, (p[0] - edge) / 8)) * show_ * (out ? 0.16 : head ? 0.42 : 0.86 + 0.14 * (k - 1));
        g.add(X, Y, (head ? 0.5 : size) * k, a, head ? 2 + v : up, head ? 0 : up, is ? 1 : new_ ? 0.6 : 0);
      }
    }
    for (let a = 0; a < 6 && S.flown > 0; a++) {                          // the line that is `a` wires away from its port
      const n = now - a; if (n < 0 || n >= L || n % 33 === 0) continue; const zoom = Math.min(1, Math.max(0, (S.view.s - 12) / 26)), calmly = S.soft + (0.92 - S.soft) * zoom, haze = S.haze + (0.6 - S.haze) * zoom, main = S.mark && S.mark.n === n && !S.pick, u = ease(f / 0.92), end = a === 5 ? 1 - Math.max(0, (f - 0.8) / 0.2) : 1, z = small ? 0.85 : 0.6;
      for (let i = 0; i < 256; i++) {
        const p = R.net.way[i][a], l = R.net.len[i][a], total = l[l.length - 1], out = only && (i < S.pin.path.lo || i > S.pin.path.hi); let x, y;
        if (a === 0) { const o = place(i, 0); o[0] -= fall; const pre = Math.hypot(p[0] - o[0], p[1] - o[1]), d = u * (pre + total); if (d < pre) { const t = d / pre; x = o[0] + (p[0] - o[0]) * t; y = o[1] + (p[1] - o[1]) * Math.min(1, t * 1.6); } else [x, y] = along(p, l, d - pre); } else [x, y] = along(p, l, u * total);
        const v = R.take(n, i), new_ = v !== R.was(n, i), [X, Y] = XY(x, y), strong = main || new_ || (only && !out); g.add(X, Y, z * (new_ ? 1.5 : 1), end * show_ * S.flown * (out ? 0 : strong ? 1 : S.pick ? 0.2 : calmly), v, v, new_ ? 0.8 : 0, strong ? 0.9 : haze);
      }
    }
    g.draw(small ? 0.22 : 0.17);
  }
  S.appear = 0; S.soft = 0.34; S.haze = 0.3; S.flown = calm.matches ? 1 : 0;      // flown: those on their way are there only while there are wires

  // ------------------------------------------------------------------ on top: ends of the wire that is pointed at, blocks at work, names and numbers from close by
  const LOOK = { ink: rgb(COL.ink), lit: rgb(COL.lit), paper: rgb(COL.paper, 0.92) }, font = getComputedStyle(root).getPropertyValue('--mono') || 'monospace'; let drawn = '';
  function top() {
    const { s, x: ox, y: oy } = S.view, at = S.over >= 0 ? S.over : S.pin ? S.pin.n : -1, f = S.T - now, mark = S.mark && !S.pick && !S.step && !(S.pin && S.pin.path) ? S.T - S.mark.n - 4 : -9, works = mark > 0.5 && mark < 1.6 || mark > 11 && mark < 19;
    const key = `${at}|${s}|${ox}|${oy}|${works ? S.T : s > 22 ? now : ''}|${S.w}`; if (key === drawn) return; drawn = key;
    const c = ink.getContext('2d'); c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, ink.width, ink.height); c.setTransform(S.dpr, 0, 0, S.dpr, 0, 0); const P2 = (x, y) => { const [X, Y] = XY(x, y); return [X * s + ox, Y * s + oy]; }, inside = (x, y, m = 40) => x > -m && y > -m && x < S.w + m && y < S.h + m;
    if (s > 46) {                                                          // the names of the tiles
      c.font = `400 ${Math.min(12, 7 + s / 18)}px ${font}`; c.fillStyle = rgb(COL.ink, Math.min(0.5, (s - 46) / 60)); c.textBaseline = 'top'; const [a, b] = CH(-ox / s, -oy / s), [d, e] = CH((S.w - ox) / s, (S.h - oy) / s);
      for (let ty = Math.max(0, Math.floor(Math.min(b, e))); ty <= Math.min(D.M.h - 1, Math.max(b, e) + 1); ty++) for (let tx = Math.max(0, Math.floor(Math.min(a, d))); tx <= Math.min(D.W - 1, Math.max(a, d) + 1); tx++) { const i = ty * D.W + tx, k = D.M.kinds[D.c.tk[i]]; if (!/^CLBL|^BRAM_[LR]$|^DSP_[LR]$/.test(k)) continue; const [px, py] = P2(tx, ty); c.fillText(`${s > 90 ? `${k}_` : ''}X${D.c.tX[i]}Y${D.c.tY[i]}`, px - 0.47 * s, py - 0.485 * s, 0.94 * s); }
    }
    if (works) for (const b of D.blocks) {
      const on = b.kind === 'mult' ? (b.role === 'acc' ? [11, 13] : [15, 18]) : b.role === 'xq' ? [0.55, 1.4] : null; if (!on || mark < on[0] || mark > on[1] + 0.8) continue; const [px, py] = P2(b.x, b.y), [hx, hy] = S.turn ? [b.hy, b.hx] : [b.hx, b.hy];
      c.fillStyle = rgb(COL.lit, 0.85 * Math.min(1, (mark - on[0]) / 0.25) * (mark > on[1] ? 1 - (mark - on[1]) / 0.8 : 1)); c.fillRect(px - hx * s, py - hy * s, 2 * hx * s, 2 * hy * s);
    }
    if (s > 22) {                                                          // what the gates and adders put out in this tick
      c.font = `500 ${Math.min(17, 7.5 + s / 7)}px ${font}`; c.textBaseline = 'middle'; c.textAlign = 'center'; c.lineJoin = 'round'; c.lineWidth = 4; c.strokeStyle = LOOK.paper;
      for (const [r, m] of [['xq', 256], ['g', 256], ['a', 128], ['b', 64], ['c', 32], ['d', 16], ['e', 8], ['f', 4], ['p', 2], ['s10', 2]]) { if (r === 'xq' && s < 34) continue; for (let j = 0; j < m; j++) { const [px, py] = P2(...bitsOf(r, j).at); if (!inside(px, py)) continue; const v = value(r, j, now), w = value(r, j, now, true), t = many(v); c.fillStyle = v !== w ? LOOK.lit : LOOK.ink; c.strokeText(t, px, py); c.fillText(t, px, py); } }
      c.textAlign = 'start';
    }
    if (at >= 0) {
      const r = Math.min(4.4, 2.2 + s / 40), dot = (x, y, big) => { const [px, py] = P2(x / 128, y / 128); c.beginPath(); c.arc(px, py, big ? r * 1.35 : r * 0.8, 0, 7); }; c.fillStyle = LOOK.lit; c.strokeStyle = LOOK.lit; c.lineWidth = 1.4;
      for (let i = D.first[at]; i < D.first[at + 1]; i++) { if (D.leaf[i] && D.first[at + 1] - D.first[at] < 4000) { dot(D.turn[4 * i + 2], D.turn[4 * i + 3]); c.fill(); } if (D.from[i] < 0) { dot(D.turn[4 * i], D.turn[4 * i + 1], true); c.save(); c.fillStyle = rgb(COL.paper); c.fill(); c.restore(); c.stroke(); } }
    }
  }

  // ------------------------------------------------------------------ one picture
  function frame(time) {
    raf = 0; const ms = Math.min(50, time - (before || time)); before = time; let more = false;
    if (S.grow < 1 && S.seen) { S.grow = Math.min(1, S.grow + ms / LOAD); S.fresh = true; more = true; if (S.grow === 1) loaded(); }
    if (S.move) {
      const m = S.move; m.t = Math.min(1, m.t + ms / m.ms); const e = 1 - (1 - m.t) ** 3, s = m.a.s * (m.b.s / m.a.s) ** e, k = Math.abs(m.b.s / m.a.s - 1) < 1e-4 ? e : (1 / m.a.s - 1 / s) / (1 / m.a.s - 1 / m.b.s), ax = (o, q) => { const p0 = (S[q] / 2 - m.a[o]) / m.a.s, p1 = (S[q] / 2 - m.b[o]) / m.b.s; return S[q] / 2 - (p0 + (p1 - p0) * k) * s; };
      if (m.t >= 1) { S.move = null; show(m.b); } else { show({ s, x: ax('x', 'w'), y: ax('y', 'h') }); more = true; }
    }
    if (S.pointer) { const p = S.pointer; S.pointer = null; point(p); }
    // the clock: it rests while a sign is pointed at, and goes on softly
    const go = (k, to, tau = 90) => { const v = S[k] + (to - S[k]) * (1 - Math.exp(-ms / tau)); if (Math.abs(to - v) < 0.004) S[k] = to; else { S[k] = v; more = true; } };
    const held = S.sign || S.paint || S.cur || S.busy || S.rush !== null || S.grow < 1; go('rate', S.run && !held ? 1 : 0, 70);
    if (S.rate > 0 && S.seen) { S.T += ms / MS * S.rate; more = true; } else if (S.until > S.T && !S.busy) { S.T = Math.min(S.until, S.T + ms / MS * 1.4); more = true; }
    if (S.rush !== null && !S.busy && S.grow >= 1) { const left = S.rush - S.T; if (left < 0.05) { S.rush = null; S.beat++; } else S.T += Math.min(14, left, Math.max(0.06, left / 9)) * Math.min(2, ms / 16.7 || 1); more = true; }      // hurrying to a row: every tick on the way is worked out
    while (S.T >= now + 1 && !S.busy) advance();
    if (S.near) { const to = S.sign ? 1 : 0; S.near[2] += (to - S.near[2]) * (1 - Math.exp(-ms / 70)); if (Math.abs(to - S.near[2]) > 0.01) more = true; else if (!to) S.near = null; }
    go('appear', S.busy && !S.stay ? 0 : 1, 160); go('flown', S.grow < 1 ? 0 : 1, 120); if (S.born.size) more = true;
    const quiet = S.over >= 0 || S.step; go('keep', S.step ? 0.36 : S.pin ? 0.42 : S.pick || S.trail ? 0.6 : S.over >= 0 ? 0.6 : 0.86); go('light', S.step || S.pin && !S.pin.path ? 0 : S.pick || S.trail ? 0.16 : 1); go('glowing', S.move || S.drag || time - S.rolled < 160 || S.step || S.pin || S.trail || S.busy || S.grow < 1 ? 0 : S.pick ? 0.4 : quiet ? 0.5 : 1);
    const moving = !!(S.move || S.drag || time - S.rolled < 160); if (moving && !S.move && !S.drag) more = true; if (S.fresh || !moving && G.fine < 1) { base(moving); G.shots[1].of = G.shots[2].of = -1; }
    if (S.glowing > 0 && !moving) { const [, a, b] = G.shots; for (const [q, t] of [[a, now - 1], [b, now]]) if (q.of !== t && kept(t)) { const o = q === a ? b : a; if (o.of === t) { [q.t, o.t] = [o.t, q.t]; [q.f, o.f] = [o.f, q.f]; [q.of, o.of] = [o.of, q.of]; } else shine(q, t); } }
    gl.viewport(0, 0, glc.width, glc.height); gl.disable(gl.BLEND); const u = use(P.copy); G.shots.forEach((q, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, q.t); }); gl.activeTexture(gl.TEXTURE0); gl.uniform1i(u.uPic, 0); gl.uniform1i(u.uOld, 1); gl.uniform1i(u.uNew, 2);
    gl.uniform1f(u.uKeep, S.keep); gl.uniform1f(u.uFine, G.fine); gl.uniform1f(u.uMix, ease((S.T - now) / 0.6)); gl.uniform1f(u.uGlow, S.glowing); gl.uniform3f(u.uPaper, ...COL.paper); gl.uniform3f(u.uLit, ...COL.lit); gl.bindVertexArray(blank); gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    if (S.step) group(S.step.key, 1); if (S.trail) trace(S.trail, 0.9); if (S.pin && S.pin.path) trace(S.pin.path, 0.5);
    if (S.mark && S.light > 0.01 && S.grow >= 1) wave(S.mark.n, S.light, S.pin && S.pin.path); if (S.pick) thread(1);
    for (const [n, v] of S.glow) { const lit = kept(now) && bitAt(n, now); pen(lit ? COL.lit : COL.ink, v * (lit ? 0.95 : 0.6), 1.5); both(D.first[n], D.first[n + 1]); const q = v * Math.exp(-ms / 520); if (q < 0.02) S.glow.delete(n); else S.glow.set(n, q); more = true; }
    const at = S.over >= 0 ? S.over : S.pin && !S.pin.path ? S.pin.n : -1; if (at >= 0) { pen(COL.lit, 1, Math.min(2.4, 1.7 * (S.view.s / 5) ** 0.15)); both(D.first[at], D.first[at + 1]); }
    if (S.again || S.grow > 0.66) signs(time); top(); tell(); if (S.gliding) rows(); if (more && S.seen) wake(); else before = 0;
  }
  // the circuit is loaded: at the start, and again when asked to. Whoever touches the drawing meanwhile has it at once
  function loaded() { S.grow = 1; S.fresh = true; root.classList.remove('is-loading'); S.beat++; wake(); }
  function load() { if (!R || calm.matches) return; if (S.cur) leave(); if (S.pin) press(-1); if (S.sign) { S.sign = null; aim(null); } S.pick = S.step = null; S.over = -1; S.glow.clear(); S.until = -1; S.again = true; S.grow = 0; S.fresh = true; root.classList.add('is-loading', 'is-again'); S.beat++; wake(); }
  // one tick of the clock
  function advance() {
    if (now + 1 >= R.LINES + 26) { restart(R.word); return; }
    R.go(); now++; if (S.T < now) S.T = now; remember(); marks(); rows();
  }
  // whose light is shown: the last 256 weights of a row, which lead to its result, one row at a time
  function marks() {
    if (S.mark && now - S.mark.n - 4 > 22) S.mark = null; if (!S.mark) { const n = now + 1, k = R.info(n); if (n < R.LINES && k.part === 15) S.mark = { n, row: k.row }; }
    if (S.pick) { const end = 33 * (S.pick.row >> 1) + 16 * (1 + (S.pick.row & 1)); if (now > end + 4 + 24) { S.pick = null; ever.fill(0); } }
    if (!S.pick) for (const k of S.mine) if (k >> 8 === now + 1) { S.pick = { n: k >> 8, i: k & 255, row: R.info(k >> 8).row }; break; }      // a weight that was changed before is followed again each time it comes
  }
  // a new job with one part of the question as its input, up to line `to` of the weights. The last ticks are kept, so that the light is right at once
  async function restart(word, to = START) {
    if (S.job) { S.want = [word, to]; return; } S.job = true; S.want = null; S.busy = true; S.rush = null; S.stay = to === now; const f = S.stay ? S.T - now : 0; R.word = word; S.mark = S.pick = S.sign = S.cur = null; aim(null); rows(true); wake();
    await R.begin(word, Math.max(-1, to - 40)); now = R.open; ring.fill(0); ever.fill(0); remember(); while (now < to) { R.go(); now++; remember(); marks(); }
    S.T = now + f; for (const q of G.shots) q.of = -1; S.busy = S.job = false; if (S.want && (S.want[0] !== word || S.want[1] !== to)) return restart(...S.want); S.want = null; marks(); rows(true); S.beat++; wake();
  }
  // to the beginning of a row: forward the circuit hurries there, backward the job starts again
  function jump(row) { const to = 33 * (row >> 1) + 16 * (row & 1) - 1; if (S.cur) leave(); if (S.pin) press(-1); if (to > now) { S.rush = to; S.goal = row; S.until = -1; S.beat++; wake(); } else restart(R.word, to); }

  // ------------------------------------------------------------------ words
  const TELL = {
    '-4': ['256 weights', 'leave the four memory ports, 64 from each. They are the last ones of their row.', 'ports'], '-3': ['256 weights', 'fill four queues, one for each port.', 'buffers'], '-2': ['256 weights', 'leave the queues together.', 'buffers'], '-1': ['256 weights', 'stand side by side, ready for their gates.', 'buffers'],
    0: ['256 inputs', 'are looked up in 32 memory blocks. One belongs to each weight.', 'store'], 1: ['256 inputs', 'meet their weights at the gates. A plus clears its input to zero, a minus lets it through.', 'gates'], 2: ['256 inputs', 'or what is left of them, go on to the adders.', 'gates'],
    3: ['128 sums', 'of two inputs each.', 'adders'], 4: ['64 sums', 'of four inputs.', 'adders'], 5: ['32 sums', 'of eight inputs.', 'adders'], 6: ['16 sums', 'of sixteen inputs.', 'adders'], 7: ['8 sums', 'of 32 inputs.', 'adders'], 8: ['4 sums', 'of 64 inputs.', 'adders'],
    9: ['2 sums', 'of 128 inputs: # and #.', 'adders'], 10: ['2 sums', 'Each is doubled and taken from the plain total of its inputs. That settles the signs: # and #.', 'mult'],
    11: ['4 products', 'Four multipliers apply the scale factors.', 'mult'], 12: ['4 products', 'Four multipliers apply the scale factors.', 'mult'], 13: ['4 products', 'join the running totals of the row.', 'mult'], 14: ['2 totals', 'Both halves of the row come together.', 'mult'],
    15: ['2 products', 'The last two multipliers apply the scale of the row.', 'mult'], 16: ['2 products', 'The last two multipliers apply the scale of the row.', 'mult'], 17: ['2 products', 'The last two multipliers apply the scale of the row.', 'mult'], 18: ['1 result', 'comes out of the last multiplier.', 'mult'],
  };
  const HALF = { a: 576, b: 320, c: 176, d: 96, e: 52, f: 28, p: 15, s10: 16, x9: 32, a10: 35 };
  // the name the wire has in the source of the circuit
  function register(r, i, auto, plain) {
    if (auto) return ''; if (plain) return plain; const h = (per) => `H[${Math.floor(i / per)}]`; if (SUM[r]) return r === 'p' ? `${h(15)}.p9[${i % 15}]` : `${h(HALF[r])}.t.${r}[${i % HALF[r]}]`;
    return { rdata: `r_data[${i}]`, din: `RD[${i >> 6}].f.din[${i & 63}]`, d1: `d1[${i}]`, w0: `w0[${i}]`, w1: `w1[${i}]`, addr: `k0[${i}]`, xq: `X[${i >> 8}].q[${i & 255}]`, g: `${h(1024)}.t.g[${i % 1024}]`, s10: `${h(16)}.s10[${i % 16}]`,
      x9: i % 32 < 16 ? `${h(32)}.X9[${i % 32}]` : `${h(32)}.a9[${i % 32 - 16}]`, a10: i % 35 < 16 ? `${h(35)}.a10[${i % 35}]` : `${h(35)}.ca10[${i % 35 - 16}]`, acc: `${i < 96 ? 'A' : 'B'}[${Math.floor((i % 96) / 48)}][${i % 48}]`, sum: i < 64 ? `As[${i}]` : `Bs[${i - 64}]`, row: i < 16 ? `base14[${i}]` : `step14[${i - 16}]`,
      y18: `y18[${i}]`, y19: `y19[${i}]`, ys: `ys[${i}]`, lo: `lo[${i}]`, wr: `wr_data[${i}]`, wq: `w0.q[${i}]`, wdata: `w0.wdata[${i}]` }[r] || '';
  }
  const REST = {
    read: ['Reading control', 'Asks the memory for the next weights, and says when they have come.'], fifo: ['Queue control', 'Keeps the place in one of the four queues.'], addr: ['Input address', 'Tells the 32 memory blocks which inputs are next.'], store: ['Storing control', 'Says where the arriving inputs are kept.'],
    scale: ['Scale factors', 'They come with the weights and wait here until the sums are ready.'], x9: ['Plain total', 'The sum of 128 inputs without any signs, and the scale of the group.'], a10: ['Scale of the group', 'Multiplied with the sum of the group.'], acc: ['Running total', 'Grows with every 256 weights of the row.'], sum: ['Both halves', 'The totals of the two groups of 128, added.'], row: ['Scale of the row', 'Goes into the last two multipliers.'],
    y18: ['Result', 'Out of the last multiplier, before it is cut to 32 bits.'], y19: ['Result', 'Ready 19 ticks after the last weights of its row.'], ys: ['Result', 'Two results are packed together.'], lo: ['Result', 'Two results are packed together.'], wr: ['Results', 'Two of them, on the way into the queue for memory port 0.'], wq: ['Results', 'Out of the queue. They go back to memory 32 at a time.'], wdata: ['Results', 'On the way to memory port 0. They go back 32 at a time.'], write: ['Writing control', 'Addresses and counters for the way back to memory.'],
    cable: ['Cable port', 'Takes in the data from the computer bit by bit, 64 at a time.'], load: ['Loader', 'Writes what comes over the cable into memory, through port 1.'], regs: ['Processor registers', 'Here the processor sets up each job and reads how it went.'], fsm: ['Control', 'Keeps count of the rows and starts the reading.'], check: ['Checksum', 'A running check of everything that is read, for the processor.'],
  };
  const real = (raw) => { const v = raw * R.unit(); return v.toFixed(v && Math.abs(v) < 0.001 ? 6 : 4).replace('-', '−'); }, nth = (k, i) => many(256 * k.part + i + 1);
  // what a wire carries right now
  function carries(n) {
    const r = D.roles[D.c.role[n]], i = D.index[n], auto = D.c.flag[n] & 1, t = D.ticks[D.c.role[n]], v = bitAt(n, now), line = t === null ? -1 : now - 4 - t, k = line >= 0 && line < R.LINES ? R.info(line) : null, dark = R.dark.has(n); let sw = 0; for (let h = D.first[n]; h < D.first[n + 1]; h++) sw += D.isSwitch(h);
    const ends = D.c.sink0[n] + D.c.sink1[n] * 256, small = `${register(r, i, auto, D.M.plain[n])}  ${many(sw)} switch${sw === 1 ? '' : 'es'}, ${many(ends)} end${ends === 1 ? '' : 's'}`.trim(), part = D.groups[D.c.role[n]], is = `, now ${v}.`;
    if (['rdata', 'din', 'dout', 'd1', 'w0', 'w1'].includes(r) && k) { if (k.part < 0) return ['Scale factor', `One bit of the scale factors for rows ${k.row + 1} and ${k.row + 2}${is}`, small, part]; return [v ? 'Plus' : 'Minus', `Weight ${nth(k, i)} of row ${k.row + 1}, ${{ rdata: `from memory port ${i >> 6} to its queue`, din: 'on the way into its queue', dout: 'out of its queue', d1: 'behind the queues', w0: 'on the way to its gate', w1: 'at its gate' }[r]}.`, small, part]; }
    if ((r === 'xq' || r === 'g' || SUM[r] || r === 's10') && k && !auto) {
      if (k.part < 0) return ['Pause', 'A line of scale factors is passing. There is nothing to add in this tick.', small, part];
      if (r === 'xq') return [many(value('xq', i >> 3, now)), `Input ${nth(k, i >> 3)}, on the way to its gate. This wire is bit ${i & 7} of it${is}`, small, part];
      if (r === 'g') return [many(value('g', i >> 3, now)), `Input ${nth(k, i >> 3)} behind its gate. ${R.take(line, i >> 3) ? 'Its weight is a plus, so it was cleared.' : 'Its weight is a minus, so it went through.'} This wire is bit ${i & 7} of it${is}`, small, part];
      if (r === 's10') return [many(value('s10', i >> 4, now)), `Sum of 128 inputs with their signs, for row ${k.row + 1}. This wire is bit ${i & 15} of it${is}`, small, part];
      const [w, , per] = SUM[r], each = Math.floor(per / w), j = Math.floor(i / per) * each + Math.floor((i % per) / w); return [many(value(r, j, now)), `Sum of inputs ${nth(k, D.lo[n])} to ${nth(k, D.hi[n])}, those with a minus, for row ${k.row + 1}. This wire is bit ${(i % per) % w} of it${is}`, small, part];
    }
    if (r === 'g' || SUM[r]) return ['Addition', `A step on the way from one sum to the next${is}`, small, part];
    if (r === 'clock') return ['Clock', D.M.plain[n] === 'tck' || D.M.plain[n] === 'tckr' ? 'The cable port has a clock of its own.' : 'With every tick, all registers take over their next value together.', small, part];
    const [a, b] = REST[r] || ['Wire', '']; return [a, dark ? b : `${b} This wire is now ${v}.`, small, part];
  }
  function words() {
    if (S.grow < 1) return [`${many(D.closed(read()))} switches`, 'are closed so far. A file sets the empty chip column by column, until it is this circuit.', '', null];
    const s = S.sign || S.cur; if (S.rush !== null) return [`To row ${S.goal + 1}`, 'The circuit hurries there. Every tick on the way is worked out.', '', 'ports'];
    if (S.rowOver >= 0) { const r = S.rowOver, y = R.out.get(r), mine = R.mine[r] !== R.plan[r]; return [real(R.mine[r]), `Result of row ${r + 1}${y ? '' : ', still to come'}.${mine ? ` It was ${real(R.plan[r])} before you changed its weights.` : ''} Press to go to its weights.`, '', 'result']; }
    if (s && S.busy) return ['', '', '', null];
    if (s && s.n % 33 === 0) return ['Scale factors', `A line of 256 bits for rows ${R.info(s.n).row + 1} and ${R.info(s.n).row + 2}. After it come their weights.`, '', 'ports'];
    if (s) {
      const k = R.info(s.n), x = R.x(k.part, s.i), v = R.take(s.n, s.i), new_ = v !== R.was(s.n, s.i), w = `Weight ${nth(k, s.i)} of row ${k.row + 1}.`; if (new_) return [v ? 'Now a plus' : 'Now a minus', x ? `${w} The row comes to ${real(R.mine[k.row])} instead of ${real(R.plan[k.row])}.` : `${w} Its input is 0, so its sign makes no difference.`, '', 'ports'];
      return [v ? 'Plus' : 'Minus', `${w} Its input is ${many(x)}, so it ${x ? `brings ${many(v ? x : -x)}` : 'brings nothing'}. Press to make it a ${v ? 'minus' : 'plus'}.`, '', 'ports'];
    }
    const at = S.over >= 0 ? S.over : S.pin ? S.pin.n : -1; if (at >= 0) return carries(at);
    if (S.step) { const b = steps.find((e) => e.dataset.step === S.step.key), q = D.sum[S.step.key]; return [b.textContent.trim(), `${b.dataset.say} ${many(q[0])} wires through ${many(q[1])} switches.`, '', S.step.key]; }
    if (S.pick) {
      const p = S.pick, k = R.info(p.n), t = now - p.n - 4, q = stage(t, p.i), end = p.n - k.part + 15, x = R.x(k.part, p.i), v = R.take(p.n, p.i), row = `Row ${p.row + 1}`, pair = q && [value(...q, now, true), value(...q, now)];
      if (t < -4) return [v ? 'Now a plus' : 'Now a minus', `Weight ${nth(k, p.i)}. ${row} comes to ${real(R.mine[p.row])} instead of ${real(R.plan[p.row])}.`, '', 'ports'];
      if (t < 1) return ['On its way', 'What lights up now carries something else because of your change.', '', t < -3 ? 'ports' : t < 0 ? 'buffers' : 'gates'];
      if (t === 1) return [`Input ${many(x)}`, 'meets your weight at the gate.', '', 'gates'];
      if (q) return [pair[0] === pair[1] ? many(pair[1]) : `${many(pair[0])} → ${many(pair[1])}`, t === 2 ? (v ? 'Your plus clears the input to zero.' : 'Your minus lets the input through.') : t === 10 ? 'Sum of 128 inputs with their signs.' : `Sum of ${2 ** (t - 2)} inputs.`, '', t === 2 ? 'gates' : t === 10 ? 'mult' : 'adders'];
      if (now < end + 4 + 19) return [row, now < end + 4 + 13 ? 'The difference stays in the running total until all weights of the row have come.' : 'The totals are scaled one last time.', '', 'mult']; const y = R.out.get(p.row); return y ? [`${real(y[1])} → ${real(y[0])}`, `${row} comes out different.`, '', 'result'] : [row, '', '', 'result'];
    }
    const m = S.mark, t = m ? now - m.n - 4 : 99; if (t >= -4 && t < 19) { const [a, b, part] = TELL[t]; let q = t === 9 ? ['p', 'p'] : ['s10', 's10'], h = 0; return [a, b.replace(/#/g, () => many(value(q[h], h++, now))), '', part]; }
    const last = [...R.out.keys()].pop(); return S.busy ? ['', '', '', null] : last === undefined ? ['4,096 weights', 'make up one row. They go in 256 at a time, and one number comes out.', '', 'ports'] : ['1 result', `Row ${last + 1} comes to ${real(R.out.get(last)[0])}. Once 32 rows are done, the results go back to memory.`, '', 'result'];
  }
  const big = one('.die-big'), say = one('.die-say'), code = one('.die-code'), live = one('.die-told'), num = one('.die-num'), lines = all('.die-line'), steps = all('[data-step]'), back = one('[data-back]'); let told = '';
  function tell() {
    const key = `${now}|${S.over}|${S.sign && S.sign.n * 256 + S.sign.i}|${S.cur && S.cur.n * 256 + S.cur.i}|${S.step && S.step.key}|${S.pin && S.pin.n}|${S.pick && S.pick.n * 256 + S.pick.i}|${S.rowOver}|${S.mine.size}|${S.busy}|${S.beat}|${S.grow}`;
    if (key !== told) {
      told = key; const [a, b, c, part] = words(); if (big.textContent !== a) big.textContent = a; if (say.textContent !== b) say.textContent = b; if (code.textContent !== c) code.textContent = c; if (S.cur) live.textContent = `${a}. ${b}`;
      if (part !== S.part) { S.part = part; const e = steps.find((q) => q.dataset.step === part), l = e && e.closest('ol'); if (l && l.scrollWidth > l.clientWidth + 2) l.scrollTo({ left: e.offsetLeft - l.offsetLeft - (l.clientWidth - e.offsetWidth) / 2, behavior: calm.matches ? 'auto' : 'smooth' }); }
      for (const e of steps) { e.classList.toggle('is-on', e.dataset.step === part); e.setAttribute('aria-pressed', String(!!S.step && S.step.held && S.step.key === e.dataset.step)); } back.hidden = !S.mine.size;
    }
    // the number at the light of a changed weight
    const { s, x: ox, y: oy } = S.view, q = S.pick && s < 22 ? stage(now - S.pick.n - 4, S.pick.i) : null, f = S.T - now; let html = ''; if (q) { const a = value(...q, now, true), b = value(...q, now); html = a === b ? many(b) : `${many(a)} → ${many(b)}`; const [X, Y] = XY(...bitsOf(...q).at); num.style.transform = `translate(${(X * s + ox).toFixed(1)}px,${(Y * s + oy).toFixed(1)}px)`; } if (num.textContent !== html) num.textContent = html; num.style.opacity = q ? Math.min(1, f / 0.25) : 0;
    // which rows the waiting weights belong to: a line beside them. That of the row whose turn it is goes on, as an arrow, to the edge of the circuit
    const sh = shift(), runs = [], edge = brim() + 1.4, under = zoomed() && 86.6 * s + ox > S.w - 390; for (let k = 1; k <= SLOTS; k++) { const n = now + k; if (n >= R.LINES || n % 33 === 0) continue; const r = R.info(n).row, u = runs[runs.length - 1]; if (u && u.r === r) u.b = k - sh; else runs.push({ r, a: k - sh, b: k - sh }); }
    lines.forEach((e, k) => { const u = runs[k]; if (!u || !S.turn || S.busy || under) { e.style.opacity = 0; return; } const y1 = k ? SIDE - u.a * PITCH : SIDE + 0.7, y0 = Math.max(edge, SIDE - u.b * PITCH - 8), t = `Row ${u.r + 1}\nof ${R.ROWS}`; e.style.opacity = y1 - y0 > Math.max(2.4, 36 / s) ? S.appear * arrive() : 0; e.style.transform = `translate(${(86.6 * s + ox).toFixed(1)}px,${(y0 * s + oy).toFixed(1)}px)`; e.style.height = `${((y1 - y0) * s).toFixed(1)}px`; if (e.firstChild.textContent !== t) e.firstChild.textContent = t; });
  }
  S.mine = new Set(); S.rowOver = -1; S.beat = 0;

  // ------------------------------------------------------------------ the results: one bar for each of the first 128 rows
  const strip = one('.die-rows'); let listed = '';
  function rows(anew) {
    if (!R || !strip) return; if (anew) { R.plan = Array.from({ length: R.ROWS }, (_, r) => R.sum(r, false)); R.mine = R.plan.slice(); for (const k of S.mine) { const r = R.info(k >> 8).row; R.mine[r] = R.sum(r); } R.top = Math.max(...R.plan.map(Math.abs)); listed = ''; }
    const line = now - 17, at = line >= 0 && line < R.LINES ? R.info(line) : null, key = `${now}|${S.rowOver}|${S.busy}|${S.beat}|${strip.clientWidth}`; if (key === listed && !S.gliding || !R.plan) return; listed = key;
    const W = strip.clientWidth, H = strip.clientHeight, d = Math.min(2.5, window.devicePixelRatio || 1); if (!W) return; if (strip.width !== Math.round(W * d) || strip.height !== Math.round(H * d)) { strip.width = Math.round(W * d); strip.height = Math.round(H * d); }
    const c = strip.getContext('2d'), p = H / R.ROWS, th = Math.max(1, p * 0.52), mid = W / 2, fast = calm.matches || !shown.length; c.setTransform(d, 0, 0, d, 0, 0); c.clearRect(0, 0, W, H); S.gliding = false;
    // two bars in a row: the result as it would be, and as it is with the changed weights
    const bar = (r, k, v, style) => { const to = Math.max(-1.25, Math.min(1.25, v / R.top)) * mid * 0.8, o = 2 * r + k; let l = shown[o]; if (fast || l === undefined || Math.abs(to - l) < 0.3) l = to; else { l += (to - l) * 0.2; S.gliding = true; } shown[o] = l; if (!style) return; c.fillStyle = style; c.fillRect(l < 0 ? mid + l : mid, r * p + (p - th) / 2, Math.max(0.75, Math.abs(l)), th); };
    for (let r = 0; r < R.ROWS; r++) {
      const y = S.busy ? null : R.out.get(r), new_ = R.mine[r] !== R.plan[r], over = S.rowOver === r;
      if (at && at.row === r && at.part >= 0 && !y && !S.busy) { bar(r, 0, R.plan[r], rgb(COL.ink, 0.13)); shown[2 * r + 1] = undefined; bar(r, 1, R.sum(r, true, at.part + 1), LOOK.lit); }
      else if (new_) { bar(r, 0, R.plan[r], rgb(COL.ink, y ? 0.45 : 0.16)); bar(r, 1, y ? y[0] : R.mine[r], rgb(COL.lit, y ? 1 : 0.6)); } else { bar(r, 0, y ? y[0] : R.plan[r], over ? LOOK.lit : rgb(COL.ink, y ? 0.82 : 0.16)); shown[2 * r + 1] = shown[2 * r]; }
    }
    if (S.gliding) wake();
  }
  const shown = [];

  // ------------------------------------------------------------------ finding what is under the pointer
  let bins = null;
  function sort() {
    const Z = 4, bw = Math.ceil(D.W / Z), bh = Math.ceil(D.M.h / Z), count = new Uint32Array(bw * bh + 1), each = (fn) => {
      for (let i = 0; i < D.H; i++) for (const [set, a] of [[0, D.reach], [1, D.turn]]) {
        const x0 = a[4 * i] / 128 + 0.5, y0 = a[4 * i + 1] / 128 + 0.5, x1 = a[4 * i + 2] / 128 + 0.5, y1 = a[4 * i + 3] / 128 + 0.5, n = Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) / 2) || 1; let last = -1;
        for (let k = 0; k <= n; k++) { const bx = Math.min(bw - 1, Math.max(0, Math.floor((x0 + (x1 - x0) * k / n) / Z))), by = Math.min(bh - 1, Math.max(0, Math.floor((y0 + (y1 - y0) * k / n) / Z))), b = by * bw + bx; if (b !== last) { fn(b, i * 2 + set); last = b; } }
      }
    };
    each((b) => { count[b + 1]++; }); for (let i = 0; i < bw * bh; i++) count[i + 1] += count[i]; const list = new Uint32Array(count[bw * bh]), fill = count.slice(); each((b, v) => { list[fill[b]++] = v; }); bins = { Z, bw, bh, count, list };
  }
  function nearest(px, py, radius, strum = false) {
    if (S.grow < 1) return -1;
    if (!bins) sort(); const { s, x: ox, y: oy } = S.view, [x, y] = CH((px - ox) / s, (py - oy) / s), r = radius / s, { Z, bw, bh, count, list } = bins, X = x * 128, Y = y * 128, only = S.step && S.step.held ? S.step.key : null, has = S.pin && S.pin.path && S.pin.path.has; let best = r * r, hit = -1;
    for (let by = Math.max(0, Math.floor((y + 0.5 - r) / Z)); by <= Math.min(bh - 1, Math.floor((y + 0.5 + r) / Z)); by++) for (let bx = Math.max(0, Math.floor((x + 0.5 - r) / Z)); bx <= Math.min(bw - 1, Math.floor((x + 0.5 + r) / Z)); bx++) for (let b = by * bw + bx, k = count[b]; k < count[b + 1]; k++) {
      const v = list[k], i = v >> 1, a = v & 1 ? D.turn : D.reach, ax = a[4 * i], ay = a[4 * i + 1], dx = a[4 * i + 2] - ax, dy = a[4 * i + 3] - ay, l = dx * dx + dy * dy, t = l ? Math.min(1, Math.max(0, ((X - ax) * dx + (Y - ay) * dy) / l)) : 0, ex = (ax + dx * t - X) / 128, ey = (ay + dy * t - Y) / 128, d = ex * ex + ey * ey;
      if (d < best) { const n = D.net[i], g = D.groups[D.c.role[n]]; if (only && g !== only || has && !has.has(n) || g === 'clock' && !only && (strum || d * 9 > best)) continue; best = d; hit = n; }
    } return hit;
  }
  function signAt(px, py, reach) {
    if (S.busy || S.grow < 1) return null; const { s, x: ox, y: oy } = S.view, [x, y] = CH((px - ox) / s, (py - oy) / s), sh = shift(); if (x > SIDE + 0.6 || x < brim() - 0.7 || y < 70 || y > 104) return null; let best = reach * reach, hit = null;
    for (let q = 1; q <= SLOTS; q++) { const n = now + q; if (n >= R.LINES) break; for (let i = 0; i < 256; i++) { const p = place(i, q - sh), d = (p[0] - x) ** 2 + (p[1] - y) ** 2; if (d < best) { best = d; hit = { n, i }; } } } return hit;
  }
  const same = (a, b) => (a ? a.n * 256 + a.i : -1) === (b ? b.n * 256 + b.i : -1); let last = null;
  // the whole way of the weight that is pointed at
  function aim(sg) { const i = sg && sg.n % 33 && !S.pin ? sg.i : -1; if ((S.trail ? S.trail.lo : -1) === i) return; if (S.trail) S.trail.free(); S.trail = i < 0 ? null : path(i, i); }
  function point({ x, y, touch }) {
    const sg = x === null || S.step && S.step.held ? null : signAt(x, y, 1);
    if (sg) { const { s, x: ox, y: oy } = S.view; S.near = [(x - ox) / s, (y - oy) / s, S.near ? S.near[2] : 0]; } if (!same(sg, S.sign)) { S.sign = sg; aim(sg); if (sg) S.cur = null; }
    const n = sg || x === null ? -1 : nearest(x, y, touch ? 14 : 7);
    if (!sg && x !== null && last && !touch && !S.step && !S.pin) { const d = Math.hypot(x - last[0], y - last[1]), m = Math.min(60, Math.ceil(d / 5)); for (let k = 1; k <= m; k++) { const h = nearest(last[0] + (x - last[0]) * k / m, last[1] + (y - last[1]) * k / m, 5, true); if (h >= 0) S.glow.set(h, 1); } }      // a stroke over the wires: they answer like strings
    last = x === null ? null : [x, y]; S.over = n; root.classList.toggle('is-over', n >= 0); root.classList.toggle('is-sign', !!sg); wake();
  }

  // ------------------------------------------------------------------ changing weights
  function flip(sg, v) {
    if (!sg || sg.n % 33 === 0 || !R.set(sg.n, sg.i, v)) return; const key = sg.n * 256 + sg.i, new_ = v !== R.was(sg.n, sg.i), row = R.info(sg.n).row; S.born.set(key, performance.now()); if (new_) S.mine.add(key); else S.mine.delete(key);
    R.mine[row] = R.sum(row); ever.fill(0); S.pick = new_ ? { n: sg.n, i: sg.i, row } : S.pick && S.pick.n * 256 + S.pick.i === key ? null : S.pick; S.beat++; rows(); wake();
  }
  function undo() { let read = false; for (const k of S.mine) if (k >> 8 > R.open) S.born.set(k, performance.now()); else read = true; R.reset(); S.pick = null; S.mine.clear(); R.mine = R.plan.slice(); S.beat++; rows(); if (read) restart(R.word, now); wake(); }      // if the circuit has already read some of them, the job runs again up to here
  // following a wire: only the weights and numbers it has to do with stay lit
  function press(n) {
    if (S.pin && S.pin.path) S.pin.path.free(); const off = n < 0 || S.pin && S.pin.n === n; S.pin = off ? null : { n, path: D.lo[n] >= 0 ? path(D.lo[n], D.hi[n]) : null }; if (S.pin) { S.step = null; aim(null); S.sign = null; const m = now + 1; S.mark = m < R.LINES ? { n: m % 33 ? m : m + 1, row: R.info(m).row } : null; } S.beat++; wake();
  }

  // ------------------------------------------------------------------ hands
  const spot = (e) => { const r = map.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }, down = new Map();
  glc.addEventListener('pointerdown', (e) => {
    if (e.button || !R) return; if (S.grow < 1) loaded(); const [x, y] = spot(e); down.set(e.pointerId, [x, y]); const touch = e.pointerType === 'touch';
    if (down.size === 1) { const sg = touch ? null : signAt(x, y, 1); if (sg && sg.n % 33) { S.paint = { v: 1 - R.take(sg.n, sg.i) }; S.sign = sg; aim(sg); flip(sg, S.paint.v); glc.setPointerCapture(e.pointerId); S.grab = null; return; } S.grab = { x, y, vx: S.view.x, vy: S.view.y, moved: false, touch }; }
    else { const [a, b] = [...down.values()]; S.grab = { pinch: Math.hypot(a[0] - b[0], a[1] - b[1]), mx: (a[0] + b[0]) / 2, my: (a[1] + b[1]) / 2, s: S.view.s, vx: S.view.x, vy: S.view.y, moved: true }; }
    if (zoomed() || down.size > 1) glc.setPointerCapture(e.pointerId);
  });
  glc.addEventListener('pointermove', (e) => {
    clearTimeout(letGo); const [x, y] = spot(e); if (!down.has(e.pointerId)) { if (e.pointerType !== 'touch') { S.pointer = { x, y }; wake(); } return; } down.set(e.pointerId, [x, y]);
    if (S.paint) { const sg = signAt(x, y, 1); if (sg) { const { s, x: ox, y: oy } = S.view; S.near = [(x - ox) / s, (y - oy) / s, S.near ? S.near[2] : 0]; if (!same(sg, S.sign)) { S.sign = sg; aim(sg); flip(sg, S.paint.v); wake(); } } return; }
    const g = S.grab; if (!g) return; if (g.pinch && down.size > 1) { const [a, b] = [...down.values()], s = Math.min(170, Math.max(S.fit.s, g.s * Math.hypot(a[0] - b[0], a[1] - b[1]) / g.pinch)), q = s / g.s; S.move = null; S.drag = true; show(hold({ s, x: (a[0] + b[0]) / 2 - (g.mx - g.vx) * q, y: (a[1] + b[1]) / 2 - (g.my - g.vy) * q })); return; }
    if (!g.moved && Math.hypot(x - g.x, y - g.y) > 5) { g.moved = true; S.pointer = { x: null }; } if (g.moved && zoomed() && !g.pinch) { S.move = null; S.drag = true; root.classList.add('is-drag'); show(hold({ s: S.view.s, x: g.vx + x - g.x, y: g.vy + y - g.y })); }
  });
  let letGo = 0;                                                          // after a press the stream goes on by itself, unless the hand moves on
  const lift = (e) => {
    const g = S.grab; down.delete(e.pointerId); if (S.paint) { S.paint = null; if (e.type === 'pointercancel') { S.sign = null; aim(null); } else if (S.run) letGo = setTimeout(() => { if (!S.paint && !S.cur) { S.sign = null; aim(null); wake(); } }, 1100); wake(); return; }
    if (down.size) { const [p] = [...down.values()]; S.grab = { x: p[0], y: p[1], vx: S.view.x, vy: S.view.y, moved: true }; return; } S.grab = null; S.drag = false; root.classList.remove('is-drag'); wake(); if (e.type === 'pointercancel' || !g || g.moved) return; const [x, y] = spot(e);
    if (g.touch) { const sg = signAt(x, y, Math.max(1, 12 / S.view.s)); if (sg && sg.n % 33) { flip(sg, 1 - R.take(sg.n, sg.i)); return; } }
    const n = nearest(x, y, g.touch ? 14 : 7); if (n < 0 && S.step) S.step = null; clearTimeout(lift.wait); lift.wait = setTimeout(() => press(n), g.touch ? 0 : 230);      // a double click zooms instead
  };
  glc.addEventListener('pointerup', lift); glc.addEventListener('pointercancel', lift); glc.addEventListener('pointerleave', () => { if (!down.size) { S.pointer = { x: null }; wake(); } });
  glc.addEventListener('dblclick', (e) => { e.preventDefault(); clearTimeout(lift.wait); if (S.sign && !zoomed()) return; zoomAt(...spot(e), e.shiftKey ? 1 / 2.4 : 2.4); });
  map.addEventListener('wheel', (e) => { if (!(e.ctrlKey || e.metaKey) || !R) return; e.preventDefault(); S.rolled = performance.now(); zoomAt(...spot(e), Math.exp(-Math.max(-60, Math.min(60, e.deltaY * (e.deltaMode ? 16 : 1))) * (e.ctrlKey ? 0.011 : 0.004)), false); }, { passive: false });
  // with the keyboard: arrows walk over the waiting signs, or move the drawing once it is enlarged; Enter changes the sign
  function walk(dx, dy) {
    const g = R.net.grid, c = S.cur || { col: 16, dep: 3 }; if (S.cur) { c.col = Math.max(0, Math.min(g.length - 1, c.col + dx)); c.dep = Math.max(0, Math.min(8 * Math.floor((SIDE - brim()) / PITCH + 1) - 1, c.dep + dy)); } let n = now + 1 + (c.dep >> 3) + (shift() < 1 ? 0 : 0); if (n >= R.LINES) return;
    S.cur = { ...c, n, i: g[c.col][Math.min(g[c.col].length - 1, c.dep & 7)] }; const p = place(S.cur.i, n - now - shift()), [X, Y] = XY(p[0], p[1]); S.sign = S.cur; S.near = [X, Y, S.near ? S.near[2] : 0]; aim(S.cur); wake();
  }
  const leave = () => { S.cur = null; S.sign = null; aim(null); wake(); };
  glc.addEventListener('keydown', (e) => {
    if (!R || S.busy) return; if (S.grow < 1 && !/^(Tab|Shift|Control|Alt|Meta)$/.test(e.key)) loaded(); const k = e.key, m = S.w / 6, mv = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[k];
    if (mv && zoomed()) glide({ s: S.view.s, x: S.view.x + mv[0] * m, y: S.view.y + mv[1] * m }, 260); else if (mv) S.turn ? walk(mv[0], mv[1]) : walk(-mv[1], mv[0]);
    else if (k === 'Enter' && S.cur) flip(S.cur, 1 - R.take(S.cur.n, S.cur.i)); else if (k === '+' || k === '=') zoomAt(S.w / 2, S.h / 2, 1.8); else if (k === '-') zoomAt(S.w / 2, S.h / 2, 1 / 1.8); else if (k === '0') glide({ ...S.fit }); else if (k === ' ') setRun(!S.run); else if (k === '.') tick();
    else if (k === 'Escape') { if (S.cur) leave(); else if (S.pin || S.step) { S.step = null; press(-1); } else glide({ ...S.fit }); } else return; e.preventDefault();
  });
  glc.addEventListener('blur', () => { if (S.cur) leave(); });
  const play = one('[data-run]'); function setRun(on) { S.run = on; S.until = -1; play.setAttribute('aria-pressed', String(!on)); play.querySelector('span').textContent = on ? 'Pause' : 'Play'; wake(); }
  function tick() { if (S.grow < 1) loaded(); if (S.run) setRun(false); if (S.cur) leave(); const from = Math.max(S.T, S.until); let to = Math.floor(from - 0.9 + 1e-6) + 1.9; if (to - from < 0.35) to++; if (calm.matches) { while (now < Math.floor(to)) advance(); S.T = to; } else S.until = to; wake(); }
  play.addEventListener('click', () => setRun(!S.run)); one('[data-tick]').addEventListener('click', tick); back.addEventListener('click', undo);
  for (const b of all('[data-in]')) b.addEventListener('click', () => { const r = map.getBoundingClientRect(), mid = Math.min(S.h, Math.max(0, innerHeight / 2 - r.top)); if (zoomed()) zoomAt(S.w / 2, mid, 2); else { const [X, Y] = XY(66, 84), v = S.view; zoomAt(X * v.s + v.x, Y * v.s + v.y, Math.max(2.6, 25 / v.s)); } }); for (const b of all('[data-out]')) b.addEventListener('click', () => (S.view.s < S.fit.s * 3 ? glide({ ...S.fit }) : zoomAt(S.w / 2, S.h / 2, 0.5)));
  for (const b of steps) {
    const on = () => { if (S.step && S.step.held || S.pin || S.grow < 1) return; S.step = { key: b.dataset.step }; S.beat++; wake(); }, off = () => { if (S.step && !S.step.held && S.step.key === b.dataset.step) { S.step = null; S.beat++; wake(); } };
    b.addEventListener('pointerenter', (e) => { if (e.pointerType !== 'touch') on(); }); b.addEventListener('pointerleave', off); b.addEventListener('focus', () => { if (b.matches(':focus-visible')) on(); }); b.addEventListener('blur', off);
    b.addEventListener('click', () => { if (S.grow < 1) loaded(); const same = S.step && S.step.held && S.step.key === b.dataset.step; if (S.pin) press(-1); S.step = same ? null : { key: b.dataset.step, held: true }; S.beat++; wake(); });
  }
  for (const b of all('[data-load]')) b.addEventListener('click', load);
  const asks = all('[data-word]'); for (const b of asks) b.addEventListener('click', () => { for (const e of asks) e.setAttribute('aria-pressed', String(e === b)); restart(Number(b.dataset.word), now); });
  strip.addEventListener('pointermove', (e) => { const r = strip.getBoundingClientRect(); S.rowOver = R ? Math.max(0, Math.min(R.ROWS - 1, Math.floor((e.clientY - r.top) / r.height * R.ROWS))) : -1; rows(); wake(); }); strip.addEventListener('pointerleave', () => { S.rowOver = -1; rows(); wake(); }); strip.addEventListener('click', () => { if (R && S.rowOver >= 0) jump(S.rowOver); });

  // the part of the chip that stays empty goes on under the text: its tiles, drawn once
  const field = document.querySelector('[data-chip-field]');
  function ground() {
    if (!field || !D) return; field.hidden = !S.turn; if (!S.turn) return; const s = S.fit.s, h = Math.round((D.W + 0.5) * s) - S.h, d = Math.min(2, window.devicePixelRatio || 1); field.style.height = `${h}px`; field.width = Math.round(S.w * d); field.height = Math.round(h * d); const c = field.getContext('2d'); c.setTransform(d, 0, 0, d, 0, -S.h * d);
    const box_ = (x, y, hx, hy, a) => { const [X, Y] = XY(x, y); c.fillStyle = rgb(COL.ink, 0.07 * a); c.fillRect((X - hy) * s + s, (Y - hx) * s + s, 2 * hy * s, 2 * hx * s); };
    for (let x = 107; x < D.W; x++) for (let y = 0; y < D.M.h; y++) { const k = D.ground[y * D.W + x]; if (k === 1) { box_(x - 0.23, y, 0.19, 0.44, 0.55); box_(x + 0.23, y, 0.19, 0.44, 0.55); } else if (k === 2) box_(x, y, 0.46, 0.46, 0.2); else if (k === 3) box_(x, y, 0.4, 0.5, 0.72); else if (k === 4) box_(x, y, 0.4, 0.5, 0.62); else if (k === 5) box_(x, y, 0.5, 0.46, 0.8); else if (k === 6) box_(x, y, 0.4, 0.5, 0.5); }
  }

  // ------------------------------------------------------------------ start
  const times = [], log = (k) => times.push(`${k} ${performance.now().toFixed(0)}`); log('script');
  (async () => {
    const [bw, bc, br] = await Promise.all([get(root.dataset.wiring), get(root.dataset.circuit), get(root.dataset.rows)]), [M, cells] = parts(bc, true); log('loaded');
    D = wiring(bw, new Uint16Array(cells.cell.buffer)); D.closed = closed(D); log('wiring'); await breathe(); R = machine(bc, br); log('machine'); R.dark = new Set(M.dark); R.net = routes(); log('routes'); upload(); log('buffers'); resize(); log('size'); setRun(S.run); root.classList.add('is-live'); wake(); await restart(0); log('begin'); (window.requestIdleCallback || setTimeout)(() => { if (!bins) sort(); });
    if (calm.matches) { while (now < START + 14) advance(); S.T = now + 0.9; wake(); }
    new ResizeObserver(resize).observe(map); new IntersectionObserver((e) => { S.seen = e[e.length - 1].isIntersecting; if (S.seen) wake(); }).observe(map); if (document.fonts) document.fonts.ready.then(() => { drawn = ''; crown(); wake(); });
  })().catch((err) => { still(); console.error('chip', err); });
  glc.addEventListener('webglcontextlost', (e) => { e.preventDefault(); D = null; }); glc.addEventListener('webglcontextrestored', () => location.reload());
  // for the tests and the still picture
  root.chip = { S, G, times, get D() { return D; }, get R() { return R; }, get now() { return now; }, wake, advance, flip, press, value, bitAt, signAt, nearest, place, XY, bitsOf, undo, restart, jump, setRun, load, loaded, read, show: (v) => show(hold(v)), at(t) { S.run = false; S.rate = 0; loaded(); S.appear = 1; S.fresh = true; while (now < Math.floor(t)) advance(); S.T = t; wake(); } };
})();
