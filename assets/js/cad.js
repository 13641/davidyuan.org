// 3D viewer for the CAD models: a line drawing you can turn.
// Markup:  <div class="cad" data-cad="…/model.bin" data-yaw="-45" data-pitch="35"> <canvas> <img class="cad-still"> </div>
// The model file comes from _src/tools/cad_pack.js: the mesh Fusion draws, its true surface
// normals and its sharp edges. Drawn here as a softly shaded solid with ink outlines, in the
// page's own colors; with data-style="wire" as a wireframe instead: no surfaces, every edge
// drawn, the ones behind a surface fainter. Drag to turn, double-click to reset. Needs WebGL2;
// without it the still picture underneath stays.
// With data-parts="Name|Name|…" (one name per body) the bodies can be selected in the drawing itself:
// pointing at one lights it up, pressing it keeps it lit, and its name shows in the corner. Bodies with the same name go together.
// With data-colors="#c9bdae|…" every body is drawn in its own color, with lines in a darker tone of it. With data-apart="x,y,z|…"
// (millimetres) the model can be pulled apart: data-open says how far (0 together, 1 apart), and <input type="range"
// data-cad-open="name"> moves it. data-when="0,0.5|…" gives every body its own part of that way, so that they leave one after another.
// data-turn="yaw,pitch" is the view when it is apart; the model turns there as it opens, unless somebody has turned it.
// data-hide="31,…" leaves bodies out. A body without surfaces is a faint line drawing that fades as the model comes apart.
// The element gets --open (0 to 1), so that a label on the closed model can fade too, and is-apart once it is more than half open.
// data-box="x0,y0,z0,x1,y1,z1" and data-box-apart frame the model closely, together and apart (data-sphere is the simpler way: a ball).
// The style variable --aside is the share of the width kept free at the right when it is apart, for a list of the parts. The file may be packed with gzip.
(() => {
  const hosts = [...document.querySelectorAll('[data-cad]')];
  if (!hosts.length) return;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const RAD = Math.PI / 180;

  const VS_SOLID = `#version 300 es
    layout(location=0) in vec3 aPos;
    layout(location=1) in vec4 aNrm;      // surface normal (bytes); w = which body
    layout(location=2) in vec3 aSmooth;   // normal averaged over the corner, for the outline
    uniform mat4 uView; uniform mat3 uRot; uniform vec3 uOrigin; uniform float uStep;
    uniform float uOutline; uniform vec2 uPixel;
    uniform vec3 uMove;                   // how far this body is moved from its place
    uniform vec4 uCrop;                   // centre and half size of the part of the view to draw; (0, 0, 1, 1) = all of it
    out vec3 vN; flat out float vPart;
    void main() {
      vec4 c = uView * vec4(uOrigin + aPos * uStep + uMove, 1.0);
      if (uOutline > 0.0) {
        vec2 d = (uRot * normalize(aSmooth)).xy;
        c.xy += d / max(length(d), 0.25) * uOutline * uPixel;
      }
      c.xy = (c.xy - uCrop.xy) / uCrop.zw;
      vN = uRot * (aNrm.xyz / 127.0); vPart = aNrm.w;
      gl_Position = c;
    }`;
  const FS_SOLID = `#version 300 es
    precision highp float;
    in vec3 vN; flat in float vPart;
    uniform vec3 uLight; uniform vec3 uShade; uniform vec3 uInk; uniform vec3 uAccent;
    uniform float uOutline; uniform float uHot; uniform float uPick;
    uniform vec4 uTint;                   // the body's own color; a = 0: the page's colors
    out vec4 color;
    void main() {
      if (uPick > 0.0) { color = vec4((vPart + 1.0) / 255.0, 0.0, 0.0, 1.0); return; }   // which body is here, as a number
      if (uOutline > 0.0) { color = vec4(uInk, 1.0); return; }
      vec3 n = normalize(vN); if (!gl_FrontFacing) n = -n;
      float lit = max(dot(n, normalize(vec3(-0.45, 0.7, 0.55))), 0.0);
      float t = 0.22 + 0.78 * lit;
      // a colored body: a soft light from above, so that its color stays the one it was given
      float day = 0.66 + 0.14 * (0.5 + 0.5 * n.y) + 0.26 * max(dot(n, normalize(vec3(-0.2, 0.6, 0.75))), 0.0);
      vec3 base = uTint.a > 0.0 ? uTint.rgb * day : mix(uShade, uLight, t);
      if (uHot >= 0.0 && abs(vPart - uHot) < 0.5) base = mix(base, uAccent, 0.72);
      color = vec4(base, 1.0);
    }`;
  const VS_EDGE = `#version 300 es
    layout(location=0) in vec2 aCorner;   // x: 0 at one end, 1 at the other; y: side
    layout(location=1) in vec3 aA;
    layout(location=2) in vec3 aB;
    uniform mat4 uView; uniform vec3 uOrigin; uniform float uStep; uniform vec2 uHalf; uniform float uWidth; uniform float uLift; uniform vec3 uMove;
    void main() {
      vec4 a = uView * vec4(uOrigin + aA * uStep + uMove, 1.0);
      vec4 b = uView * vec4(uOrigin + aB * uStep + uMove, 1.0);
      vec2 dir = (b.xy - a.xy) * uHalf;
      dir /= max(length(dir), 1e-4);
      vec4 p = mix(a, b, aCorner.x);
      p.xy += (vec2(-dir.y, dir.x) * aCorner.y + dir * (aCorner.x * 2.0 - 1.0)) * uWidth * 0.5 / uHalf;
      p.z -= uLift;                        // sit just in front of the surface the edge lies on
      gl_Position = p;
    }`;
  const FS_EDGE = `#version 300 es
    precision highp float;
    uniform vec3 uInk; uniform float uAlpha; out vec4 color;
    void main() { color = vec4(uInk * uAlpha, uAlpha); }`;

  function program(gl, vs, fs) {
    const p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {};
    for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) { const name = gl.getActiveUniform(p, i).name; u[name] = gl.getUniformLocation(p, name); }
    return { p, u };
  }

  // resolve a CSS color (a variable, color-mix …) to [r, g, b] in 0..1
  function cssColor(el, value) {
    const probe = document.createElement('span');
    probe.style.cssText = `position:absolute;visibility:hidden;color:${value}`;
    el.appendChild(probe);
    const c = document.createElement('canvas').getContext('2d');
    c.fillStyle = getComputedStyle(probe).color; c.fillRect(0, 0, 1, 1);
    probe.remove();
    const d = c.getImageData(0, 0, 1, 1).data;
    return [d[0] / 255, d[1] / 255, d[2] / 255];
  }

  const viewers = [];

  class Viewer {
    constructor(host) {
      this.host = host;
      this.canvas = host.querySelector('canvas');
      this.home = { yaw: Number(host.dataset.yaw || -45), pitch: Number(host.dataset.pitch || 35.26) };
      this.yaw = this.home.yaw; this.pitch = this.home.pitch;
      this.hot = -1; this.visible = false; this.dirty = true; this.touched = false; this.hover = false;
      this.turned = false;                               // somebody has turned it: from then on the view is theirs
      // numbered dots pinned to points on the model:  <span class="hot" data-at="x,y,z" data-n="0,0,1">1</span>  (millimetres)
      this.dots = [...host.querySelectorAll('[data-at]')].map((el) => ({ el, at: el.dataset.at.split(',').map(Number), n: el.dataset.n ? el.dataset.n.split(',').map(Number) : null }));
      this.spin = !reduced.matches && host.dataset.spin !== 'off';
      this.wire = host.dataset.style === 'wire';
      // bodies that can be selected in the drawing. lit: pointed at in the list; over: pointed at in the drawing; sel: pressed
      this.names = host.dataset.parts ? host.dataset.parts.split('|') : null;
      this.tag = host.querySelector('.cad-pick');
      this.rows = [...document.querySelectorAll(`[data-cad-for="${host.dataset.name}"][data-cad-part]`)];
      this.lit = -1; this.over = -1; this.sel = -1;
      const list = (name) => (host.dataset[name] ? host.dataset[name].split('|') : null);
      this.tints = list('colors') && list('colors').map((c) => [1, 3, 5].map((k) => parseInt(c.slice(k, k + 2), 16) / 255));
      this.tones = this.tints && this.tints.map((t) => {              // the lines on a body: its color, darker; on a dark body, lighter
        const l = 0.3 * t[0] + 0.59 * t[1] + 0.11 * t[2];
        return t.map((v) => (l > 0.3 ? v * 0.42 : v + (1 - v) * 0.22));
      });
      this.moves = list('apart') && list('apart').map((c) => c.split(',').map(Number));
      this.when = list('when') && list('when').map((c) => c.split(',').map(Number));
      const turn = (host.dataset.turn || '').split(',').map(Number);
      this.turn = turn.length === 2 && turn.every(Number.isFinite) ? turn : null;
      this.hidden = new Set((host.dataset.hide || '').split(',').filter(Boolean).map(Number));
      this.open = Number(host.dataset.open || 0);
      this.slider = document.querySelector(`input[data-cad-open="${host.dataset.name}"]`);
      this.opens = this.moves && this.open > 0 && !reduced.matches ? this.open : 0;      // it comes apart once, when it is first seen
      if (this.opens) { this.open = 0; host.classList.add('is-waiting'); }                // while it loads, the picture .cad-first shows it closed
    }

    // how far this body is from its place now (0 to 1), and by how many millimetres
    way(k) {
      if (!this.when) return this.open;
      const [a, b] = this.when[k], t = Math.max(0, Math.min(1, (this.open - a) / (b - a || 1)));
      return t * t * (3 - 2 * t);
    }

    move(k) { const w = this.way(k); return this.moves[k].map((v) => v * w); }

    // two bodies that carry the same name are one part
    same(a, b) { return a === b || (a >= 0 && b >= 0 && !!this.names && this.names[a] === this.names[b]); }

    // the solids: all in one go, or body by body when they have colors or places of their own.
    // Of the outline, a body without edges (lettering, pins) has none.
    solids(S, outline = false) {
      const gl = this.gl;
      if (!this.tints && !this.moves) { gl.drawElements(gl.TRIANGLES, this.nI, this.indexType, 0); return; }
      const bytes = this.indexType === gl.UNSIGNED_INT ? 4 : 2;
      this.ranges.forEach(([first, count, , edges], k) => {
        if (!count || this.hidden.has(k) || (outline && this.tints && !edges)) return;
        if (this.moves) gl.uniform3fv(S.u.uMove, this.move(k));
        if (this.tints) { gl.uniform4f(S.u.uTint, ...this.tints[k], 1); gl.uniform3fv(S.u.uInk, this.tones[k]); }
        gl.uniform1f(S.u.uHot, this.hot >= 0 && this.same(k, this.hot) ? k : -1);
        gl.drawElements(gl.TRIANGLES, count, this.indexType, first * bytes);
      });
    }

    // the edges, in the same two ways
    lines(E) {
      const gl = this.gl;
      if (!this.tints && !this.moves) { gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.nE); return; }
      gl.bindBuffer(gl.ARRAY_BUFFER, this.edgeBuffer);
      this.ranges.forEach(([, solid, first, count], k) => {
        if (!count || this.hidden.has(k)) return;
        const faint = solid ? 1 : 0.6 * Math.max(0, 1 - this.open * 4);
        if (!faint) return;
        if (this.moves) gl.uniform3fv(E.u.uMove, this.move(k));
        if (this.tints) gl.uniform3fv(E.u.uInk, solid ? this.tones[k] : this.ink);
        gl.vertexAttribPointer(1, 3, gl.UNSIGNED_SHORT, false, 12, first * 12);
        gl.vertexAttribPointer(2, 3, gl.UNSIGNED_SHORT, false, 12, first * 12 + 6);
        if (!solid) { gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.uniform1f(E.u.uAlpha, faint); }
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
        if (!solid) { gl.disable(gl.BLEND); gl.uniform1f(E.u.uAlpha, 1); }
      });
    }

    // which body is lit now, in the drawing, in the list beside it and in the name in the corner
    show() {
      const hot = this.lit >= 0 ? this.lit : this.over >= 0 ? this.over : this.sel;
      if (hot !== this.hot) { this.hot = hot; this.dirty = true; }
      for (const el of this.rows) {
        const k = Number(el.dataset.cadPart);
        el.classList.toggle('is-on', this.same(k, hot));
        if (el.hasAttribute('aria-pressed')) el.setAttribute('aria-pressed', String(this.same(k, this.sel)));
      }
      if (this.tag) this.tag.textContent = (hot >= 0 && this.names && this.names[hot]) || '';
      this.host.classList.toggle('is-over', this.over >= 0);
    }

    // which body is drawn at this point of the canvas (CSS pixels from its top left corner); -1 for none.
    // The few pixels around the point are drawn once more with each body's number as its color.
    // A point just beside a body still counts (reach, in CSS pixels), so that thin parts are not hard to hit.
    pick(x, y, reach = 6) {
      const gl = this.gl; if (!gl || !this.ready || !this.view) return -1;
      const w = this.canvas.width, h = this.canvas.height;
      const MAX = 49;                                    // the pick picture is at most 49 pixels on a side
      const r = Math.min((MAX - 1) / 2, Math.round(reach * this.dpr)), n = 2 * r + 1;
      if (!this.pickFbo) {
        this.pickFbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, this.pickFbo);
        const color = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, color); gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, MAX, MAX);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, color);
        const depth = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, depth); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, MAX, MAX);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
        this.pickPx = new Uint8Array(MAX * MAX * 4);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.pickFbo);
      gl.viewport(0, 0, n, n);
      gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
      gl.clearColor(0, 0, 0, 0); gl.clearDepth(1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const S = this.solid; gl.useProgram(S.p); gl.bindVertexArray(this.vaoSolid);
      gl.uniformMatrix4fv(S.u.uView, false, this.view); gl.uniformMatrix3fv(S.u.uRot, false, this.rot);
      gl.uniform3fv(S.u.uOrigin, this.origin); gl.uniform1f(S.u.uStep, this.step);
      gl.uniform1f(S.u.uOutline, 0); gl.uniform1f(S.u.uPick, 1);
      const cw = this.canvas.clientWidth || 1, ch = this.canvas.clientHeight || 1;
      gl.uniform4f(S.u.uCrop, (x / cw) * 2 - 1, 1 - (y / ch) * 2, n / w, n / h);
      this.solids(S);
      gl.readPixels(0, 0, n, n, gl.RGBA, gl.UNSIGNED_BYTE, this.pickPx);
      gl.uniform1f(S.u.uPick, 0); gl.uniform4f(S.u.uCrop, 0, 0, 1, 1);
      gl.bindVertexArray(null); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      const px = this.pickPx;
      if (px[(r * n + r) * 4]) return px[(r * n + r) * 4] - 1;          // right under the point
      let best = -1, near = r * r + 1;
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const v = px[(j * n + i) * 4]; if (!v) continue;
        const d = (i - r) * (i - r) + (j - r) * (j - r);
        if (d < near) { near = d; best = v - 1; }
      }
      return best;
    }

    async start() {
      const gl = this.canvas.getContext('webgl2', { antialias: true, alpha: true });
      if (!gl) { this.host.classList.remove('is-waiting'); return; }                      // the still picture stays
      let buf = await (await fetch(this.host.dataset.cad)).arrayBuffer();
      const magic = new Uint8Array(buf, 0, 2);
      if (magic[0] === 0x1f && magic[1] === 0x8b) {      // packed with gzip
        if (!window.DecompressionStream) { this.host.classList.remove('is-waiting'); return; }
        buf = await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
      }
      const dv = new DataView(buf);
      if (String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3)) !== 'CAD1') return;
      const nV = dv.getUint32(4, true), nI = dv.getUint32(8, true), nE = dv.getUint32(12, true), nParts = dv.getUint32(16, true);
      const f = (k) => dv.getFloat32(20 + k * 4, true);
      const min = [f(0), f(1), f(2)], max = [f(3), f(4), f(5)], span = f(6);
      // for every body: its first index, how many, its first edge, how many
      this.ranges = Array.from({ length: nParts }, (_, k) => [0, 4, 8, 12].map((b) => dv.getUint32(48 + k * 16 + b, true)));
      let o = 48 + nParts * 16;
      const pos = new Uint16Array(buf, o, nV * 3); o += nV * 6; o += (4 - (o % 4)) % 4;
      const nrm = new Int8Array(buf, o, nV * 4); o += nV * 4;
      const wide = nV > 65535;
      const idx = wide ? new Uint32Array(buf, o, nI) : new Uint16Array(buf, o, nI); o += nI * (wide ? 4 : 2);
      const edges = new Uint16Array(buf, o, nE * 6);

      // for the outline: one averaged normal per corner, so the outline has no gaps at sharp edges
      const sums = new Map(); const keys = new Float64Array(nV);
      for (let v = 0; v < nV; v++) {
        const k = pos[v * 3] + pos[v * 3 + 1] * 65536 + pos[v * 3 + 2] * 4294967296; keys[v] = k;
        let s = sums.get(k); if (!s) { s = [0, 0, 0]; sums.set(k, s); }
        s[0] += nrm[v * 4]; s[1] += nrm[v * 4 + 1]; s[2] += nrm[v * 4 + 2];
      }
      const smooth = new Float32Array(nV * 3);
      for (let v = 0; v < nV; v++) { const s = sums.get(keys[v]); const l = Math.hypot(s[0], s[1], s[2]) || 1; smooth[v * 3] = s[0] / l; smooth[v * 3 + 1] = s[1] / l; smooth[v * 3 + 2] = s[2] / l; }

      this.gl = gl; this.nI = nI; this.nE = nE; this.indexType = wide ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
      this.step = span / 65535; this.origin = min;
      this.centre = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
      this.radius = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2;
      // data-sphere="x,y,z,r": a closer sphere around the model than the one around its bounding box, worked out when the model was packed
      const list = (value, n) => { const v = (value || '').split(',').map(Number); return v.length === n && v.every(Number.isFinite) ? v : null; };
      const sphere = (value) => { const v = list(value, 4); return v && v[3] > 0 ? v : null; };
      const box = (value) => { const v = list(value, 6); return v && [0, 1, 2].map((i) => (v[i] + v[i + 3]) / 2).concat([0, 1, 2].map((i) => (v[i + 3] - v[i]) / 2)); };
      const data = this.host.dataset;
      this.near = box(data.box) || sphere(data.sphere) || [...this.centre, this.radius];
      this.far = (this.near.length === 6 ? box(data.boxApart) : sphere(data.sphereApart)) || this.near;       // the same around the model when it is pulled apart

      this.solid = program(gl, VS_SOLID, FS_SOLID);
      this.edge = program(gl, VS_EDGE, FS_EDGE);
      const buffer = (target, data) => { const b = gl.createBuffer(); gl.bindBuffer(target, b); gl.bufferData(target, data, gl.STATIC_DRAW); return b; };

      this.vaoSolid = gl.createVertexArray(); gl.bindVertexArray(this.vaoSolid);
      buffer(gl.ARRAY_BUFFER, pos); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.UNSIGNED_SHORT, false, 0, 0);
      buffer(gl.ARRAY_BUFFER, nrm); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.BYTE, false, 0, 0);
      buffer(gl.ARRAY_BUFFER, smooth); gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 3, gl.FLOAT, false, 0, 0);
      buffer(gl.ELEMENT_ARRAY_BUFFER, idx);

      this.vaoEdge = gl.createVertexArray(); gl.bindVertexArray(this.vaoEdge);
      buffer(gl.ARRAY_BUFFER, new Float32Array([0, -1, 0, 1, 1, -1, 1, 1])); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      this.edgeBuffer = buffer(gl.ARRAY_BUFFER, edges);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.UNSIGNED_SHORT, false, 12, 0); gl.vertexAttribDivisor(1, 1);
      gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 3, gl.UNSIGNED_SHORT, false, 12, 6); gl.vertexAttribDivisor(2, 1);
      gl.bindVertexArray(null);

      this.colors();
      this.listen();
      this.resize();
      this.ready = true;
      this.draw();
      this.host.classList.add('is-live');
    }

    colors() {
      const bg = cssColor(this.host, 'var(--fig-bg)');
      const dark = (bg[0] + bg[1] + bg[2]) / 3 < 0.4;
      this.ink = cssColor(this.host, 'var(--fg)');
      this.accent = cssColor(this.host, 'var(--accent)');
      const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
      this.light = dark ? mix(bg, [1, 1, 1], 0.2) : mix(bg, [1, 1, 1], 0.72);
      this.shade = dark ? mix(bg, [0, 0, 0], 0.35) : mix(bg, this.ink, 0.22);
    }

    resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(2, Math.round(this.canvas.clientWidth * dpr)), h = Math.max(2, Math.round(this.canvas.clientHeight * dpr));
      if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
      this.dpr = dpr; this.dirty = true;
      this.aside = parseFloat(getComputedStyle(this.host).getPropertyValue('--aside')) || 0;
    }

    draw() {
      const gl = this.gl; if (!gl || !this.ready) return;
      this.dirty = false;
      const w = this.canvas.width, h = this.canvas.height;
      const frame = this.near.map((v, i) => v + (this.far[i] - v) * this.open), box = frame.length === 6;
      this.centre = frame.slice(0, 3); this.radius = box ? Math.hypot(...frame.slice(3)) * 1.2 : frame[3];
      if (this.moves) { this.host.style.setProperty('--open', this.open.toFixed(3)); this.host.classList.toggle('is-apart', this.open > 0.5); }
      const home = [this.home.yaw, this.home.pitch], first = this.turn ? home.map((v, i) => v + (this.turn[i] - v) * this.open) : home;
      if (this.turn && !this.turned) [this.yaw, this.pitch] = first;
      // rows: screen right, screen up, towards the viewer (z is up in the model)
      const look = (yaw, pitch) => {
        const cy = Math.cos(yaw * RAD), sy = Math.sin(yaw * RAD), cp = Math.cos(pitch * RAD), sp = Math.sin(pitch * RAD);
        return [-sy, cy, 0, -sp * cy, -sp * sy, cp, cp * cy, cp * sy, sp];
      };
      const R = look(this.yaw, this.pitch);
      // as large as fits; a box is measured in this view and in the first one, so that turning it never makes it larger
      const free = this.aside * this.open;               // kept free at the right
      const fit = (Q) => {
        const half = (row) => (box ? [0, 1, 2].reduce((sum, i) => sum + Math.abs(Q[row * 3 + i]) * frame[3 + i], 0) : this.radius);
        return Math.min((w * (1 - free)) / half(0), h / half(1));
      };
      const s = 0.94 * (box ? Math.min(fit(R), fit(look(...first))) : fit(R)), sx = s / w, sz = -1 / (this.radius * 1.05), sY = s / h;
      const fine = this.tints ? Math.max(0.55, Math.min(1, s / 2 / this.dpr)) : 1;       // many small parts, drawn small: thinner lines
      const c = this.centre;
      const t = [0, 1, 2].map((row) => -(R[row * 3] * c[0] + R[row * 3 + 1] * c[1] + R[row * 3 + 2] * c[2]));
      const view = new Float32Array([
        R[0] * sx, R[3] * sY, R[6] * sz, 0,
        R[1] * sx, R[4] * sY, R[7] * sz, 0,
        R[2] * sx, R[5] * sY, R[8] * sz, 0,
        t[0] * sx - free, t[1] * sY, t[2] * sz, 1,
      ]);
      const rot = new Float32Array([R[0], R[3], R[6], R[1], R[4], R[7], R[2], R[5], R[8]]);
      this.view = view; this.rot = rot;                  // pick() looks through the same view

      gl.viewport(0, 0, w, h);
      gl.clearColor(0, 0, 0, 0); gl.clearDepth(1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);

      const S = this.solid; gl.useProgram(S.p); gl.bindVertexArray(this.vaoSolid);
      gl.uniformMatrix4fv(S.u.uView, false, view); gl.uniformMatrix3fv(S.u.uRot, false, rot);
      gl.uniform3fv(S.u.uOrigin, this.origin); gl.uniform1f(S.u.uStep, this.step);
      gl.uniform2f(S.u.uPixel, 2 / w, 2 / h);
      gl.uniform3fv(S.u.uLight, this.light); gl.uniform3fv(S.u.uShade, this.shade); gl.uniform3fv(S.u.uInk, this.ink); gl.uniform3fv(S.u.uAccent, this.accent);
      gl.uniform1f(S.u.uHot, this.hot); gl.uniform1f(S.u.uPick, 0); gl.uniform4f(S.u.uCrop, 0, 0, 1, 1);
      // the solid, pushed back a touch so the edges drawn on it stay clear.
      // As a wireframe it is not painted at all: it only records which lines lie behind a surface.
      if (this.wire) gl.colorMask(false, false, false, false);
      gl.disable(gl.CULL_FACE); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1, 1);
      gl.uniform1f(S.u.uOutline, 0);
      this.solids(S);
      gl.disable(gl.POLYGON_OFFSET_FILL);
      gl.colorMask(true, true, true, true);
      // the outline: the far side of the solid, swollen by a line's width
      gl.enable(gl.CULL_FACE); gl.cullFace(gl.FRONT);
      gl.uniform1f(S.u.uOutline, (this.wire ? 1.0 : 1.35 * fine) * this.dpr);
      if (this.tints) { gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.4, 2); }     // behind the body's own far side, so that it never shows through a hairline gap
      this.solids(S, true);
      gl.disable(gl.CULL_FACE); gl.disable(gl.POLYGON_OFFSET_FILL);

      const E = this.edge; gl.useProgram(E.p); gl.bindVertexArray(this.vaoEdge);
      gl.uniformMatrix4fv(E.u.uView, false, view);
      gl.uniform3fv(E.u.uOrigin, this.origin); gl.uniform1f(E.u.uStep, this.step);
      gl.uniform2f(E.u.uHalf, w / 2, h / 2); gl.uniform3fv(E.u.uInk, this.ink); gl.uniform1f(E.u.uLift, box ? 0.35 / (this.radius * 1.05) : 0.004);      // 0.35 mm: screw holes that end 1 mm under a surface stay hidden
      if (this.wire) {
        // every edge, faintly and through the surfaces: the ones that are hidden stay like this
        gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.uniform1f(E.u.uWidth, 0.85 * this.dpr); gl.uniform1f(E.u.uAlpha, 0.2);
        this.lines(E);
        gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST);
      }
      // the edges in view, at full strength
      gl.uniform1f(E.u.uWidth, (this.wire ? 1.0 : 1.15 * fine) * this.dpr); gl.uniform1f(E.u.uAlpha, 1);
      this.lines(E);
      gl.bindVertexArray(null);

      // keep the numbered dots on their points; a dot whose surface faces away is dimmed
      for (const d of this.dots) {
        const p = [d.at[0] - c[0], d.at[1] - c[1], d.at[2] - c[2]];
        const x = (R[0] * p[0] + R[1] * p[1] + R[2] * p[2]) * sx - free, y = (R[3] * p[0] + R[4] * p[1] + R[5] * p[2]) * sY;
        d.el.style.setProperty('--x', `${((x * 0.5 + 0.5) * 100).toFixed(2)}%`);
        d.el.style.setProperty('--y', `${((0.5 - y * 0.5) * 100).toFixed(2)}%`);
        if (d.n) d.el.classList.toggle('is-back', R[6] * d.n[0] + R[7] * d.n[1] + R[8] * d.n[2] < 0.05);
      }
    }

    listen() {
      const cv = this.canvas;
      let last = null, from = null, moved = false;
      const at = (e) => { const q = cv.getBoundingClientRect(); return this.pick(e.clientX - q.left, e.clientY - q.top, e.pointerType === 'touch' ? 12 : 6); };   // a finger is less exact
      cv.addEventListener('pointerdown', (e) => { last = from = [e.clientX, e.clientY]; moved = false; cv.setPointerCapture(e.pointerId); this.touched = true; });
      cv.addEventListener('pointermove', (e) => {
        if (!last || !cv.hasPointerCapture(e.pointerId)) {
          // only pointing: light the body under the pointer
          if (this.names && e.pointerType !== 'touch') { const k = at(e); if (k !== this.over) { this.over = k; this.show(); } }
          return;
        }
        if (!moved && Math.hypot(e.clientX - from[0], e.clientY - from[1]) > 4) { moved = true; if (this.over >= 0) { this.over = -1; this.show(); } }
        if (this.names && !moved) return;                // a press that wobbles a little is still a press: it must not nudge the model
        this.turned = true; this.yaw -= (e.clientX - last[0]) * 0.45;
        this.pitch = Math.max(-89, Math.min(89, this.pitch + (e.clientY - last[1]) * 0.45));
        last = [e.clientX, e.clientY]; this.dirty = true;
      });
      cv.addEventListener('pointerup', (e) => {
        const press = last && !moved; last = null;
        if (!this.names) return;
        if (this.dirty) this.draw();                     // look through the view as it is now
        const k = at(e);
        if (press) this.sel = k >= 0 && !this.same(k, this.sel) ? k : -1;       // a press, not a drag: select the body, or let go of it
        this.over = e.pointerType === 'touch' ? -1 : k;
        this.show();
      });
      cv.addEventListener('pointercancel', () => { last = null; });
      cv.addEventListener('pointerenter', () => { this.hover = true; });
      cv.addEventListener('pointerleave', () => { this.hover = false; if (this.over >= 0) { this.over = -1; this.show(); } });
      const reset = () => { this.yaw = this.home.yaw; this.pitch = this.home.pitch; this.turned = false; this.dirty = true; };
      cv.addEventListener('dblclick', reset);
      cv.addEventListener('keydown', (e) => {
        const step = { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, 10], ArrowDown: [0, -10] }[e.key];
        if (e.key === 'Home') reset(); else if (!step) return;
        else { this.turned = true; this.yaw += step[0]; this.pitch = Math.max(-89, Math.min(89, this.pitch + step[1])); }
        e.preventDefault(); this.touched = true; this.dirty = true;
      });
      cv.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.ready = false; this.host.classList.remove('is-live'); });
      new ResizeObserver(() => this.resize()).observe(cv);
      // a legend entry lights up its body:  <li data-cad-part="1" data-cad-for="enclosure1">
      // As a button (<button data-cad-part … aria-pressed="false">) pressing it also selects the body.
      for (const el of this.rows) {
        const k = Number(el.dataset.cadPart);
        const button = el.hasAttribute('aria-pressed');
        const on = () => { this.lit = k; this.show(); };
        const off = () => { if (this.lit === k) { this.lit = -1; this.show(); } };
        el.addEventListener('pointerenter', on); el.addEventListener('pointerleave', off);
        // a button that was pressed keeps the focus; only focus reached from the keyboard lights its body
        el.addEventListener('focus', () => { if (!button || el.matches(':focus-visible')) on(); });
        el.addEventListener('blur', off);
        if (button) el.addEventListener('click', () => { this.sel = this.same(this.sel, k) ? -1 : k; this.show(); });
      }
      if (this.slider) {
        this.slider.value = String(Math.round(this.open * 100));
        this.slider.addEventListener('input', () => { this.opens = 0; this.open = Number(this.slider.value) / 100; this.dirty = true; });
      }
    }
  }

  let before = 0;
  function frame(now) {
    const dt = Math.min(0.1, (now - before) / 1000 || 0); before = now;
    for (const v of viewers) {
      if (!v.ready || !v.visible) continue;
      if (v.spin && !v.touched && !v.hover) { v.yaw += dt * 7; v.dirty = true; }   // a slow turn until someone takes hold of it
      if (v.opens) {                                     // coming apart, once half of it is on the screen
        const q = v.host.getBoundingClientRect();
        if (v.clock || (q.top + q.height / 2 < window.innerHeight && q.bottom > 0)) {
          // one part after another takes longer, after a moment to see it whole
          v.clock = Math.min(1, (v.clock || (v.when ? -0.3 : 0)) + dt / (v.when ? 2.8 : 1.8)); const t = Math.max(0, v.clock);
          v.open = v.opens * (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2); v.dirty = true;
          if (v.slider) v.slider.value = String(Math.round(v.open * 100));
          if (t === 1) v.opens = 0;
        }
      }
      if (v.dirty) v.draw();
    }
    requestAnimationFrame(frame);
  }

  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const v = viewers.find((x) => x.host === e.target);
      v.visible = e.isIntersecting;
      if (e.isIntersecting && !v.started) { v.started = true; v.start().catch((err) => { v.host.classList.remove('is-waiting'); console.warn('CAD viewer:', err.message); }); }
      if (e.isIntersecting) v.dirty = true;
    }
  }, { rootMargin: '300px 0px' });
  for (const host of hosts) { const v = new Viewer(host); viewers.push(v); io.observe(host); }
  requestAnimationFrame(frame);
  window.__cad = viewers;   // for the automated checks
})();
