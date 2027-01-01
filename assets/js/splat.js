// Gaussian-splat viewer (WebGL2), written for the Atlas of the Unseen page.
// A scan is a cloud of soft ellipsoids ("splats"): each has a centre, a 3D shape (a covariance),
// a colour and an opacity. Every frame the splats are sorted far-to-near in a worker and drawn as
// screen-facing quads whose footprint is the ellipsoid's projection, blended over one another.
// That is the method of Kerbl et al., "3D Gaussian Splatting for Real-Time Radiance Field
// Rendering" (2023), without its view-dependent colour: colours are fixed when the files are made.
//
//   const view = new SplatView(canvas);          // throws if WebGL2 is missing
//   const scan = await view.read(arrayBuffer);   // a scan file, read in the worker; view.forget(scan) lets go of it again
//   view.setScan(scan);
//   view.setSplats({ pos, cov, col });           // or the arrays themselves: Float32Array 3n, Float32Array 6n (xx xy xz yy yz zz), Uint8Array 4n (rgb + opacity)
//   view.setCamera({ position, right, up, forward, fovX });   // fovX in degrees, across the width
//   view.draw();   or   await view.settle();     // settle = sorted for this camera, then drawn
//
// The order of the splats depends on where the camera looks, hardly on where it stands. So while it moves they are only sorted
// again after a turn of half a degree or a way of a metre, and exactly once it has come to rest (view.rest()).
// Scan files are written by _src/tools/atlas/pack.mjs, which documents the format; SplatView.decode(arrayBuffer) reads one at once.
(() => {
  'use strict';
  const TEX_W = 2048;                    // splat data sits in textures this wide

  const VS = `#version 300 es
    precision highp float; precision highp int; precision highp sampler2D;
    layout(location=0) in vec2 aCorner;   // corner of the quad, -1..1
    layout(location=1) in uint aIndex;    // which splat; the list is sorted far to near
    uniform sampler2D uPos;               // centre
    uniform sampler2D uCovA;              // covariance xx, xy, xz
    uniform sampler2D uCovB;              // covariance yy, yz, zz
    uniform sampler2D uCol;               // colour and opacity
    uniform mat4 uView;                   // world to camera; the camera looks along +z, x right, y up
    uniform vec2 uFocal;                  // focal length in pixels
    uniform vec2 uViewport;               // size of the drawing in pixels
    uniform float uNear;
    uniform float uGrow;                  // 0..1: splats swell to full size when a scan arrives
    out vec4 vCol; out vec2 vP;
    void main() {
      ivec2 uv = ivec2(int(aIndex % ${TEX_W}u), int(aIndex / ${TEX_W}u));
      vec3 t = (uView * vec4(texelFetch(uPos, uv, 0).xyz, 1.0)).xyz;
      gl_Position = vec4(0.0, 0.0, 2.0, 1.0);            // outside the view unless set below
      if (t.z < uNear) return;
      vec3 a = texelFetch(uCovA, uv, 0).xyz, b = texelFetch(uCovB, uv, 0).xyz;
      mat3 S = mat3(a.x, a.y, a.z, a.y, b.x, b.y, a.z, b.y, b.z);
      vec2 lim = 1.3 * 0.5 * uViewport / uFocal;         // keeps the projection sane at the edge of view
      vec2 txy = clamp(t.xy / t.z, -lim, lim) * t.z;
      mat3 J = mat3(uFocal.x / t.z, 0.0, 0.0,
                    0.0, uFocal.y / t.z, 0.0,
                    -uFocal.x * txy.x / (t.z * t.z), -uFocal.y * txy.y / (t.z * t.z), 0.0);
      mat3 T = J * mat3(uView);
      mat3 C = T * S * transpose(T);                     // the ellipsoid's footprint on the screen
      float A = C[0][0] + 0.3, B = C[0][1], D = C[1][1] + 0.3;   // + 0.3: never thinner than a pixel
      float mid = 0.5 * (A + D), rad = length(vec2(0.5 * (A - D), B));
      float l1 = mid + rad, l2 = mid - rad;
      if (l2 <= 0.0) return;
      vec2 v1 = abs(B) < 1e-6 ? (A >= D ? vec2(1.0, 0.0) : vec2(0.0, 1.0)) : normalize(vec2(B, l1 - A));
      vec2 v2 = vec2(-v1.y, v1.x);
      float g = uGrow;
      vec2 off = aCorner.x * min(3.0 * sqrt(l1), 2048.0) * g * v1 + aCorner.y * min(3.0 * sqrt(l2), 2048.0) * g * v2;
      vec2 centre = uFocal * t.xy / t.z;
      vCol = texelFetch(uCol, uv, 0);
      vP = aCorner * 3.0;
      gl_Position = vec4((centre + off) * 2.0 / uViewport, 0.0, 1.0);
    }`;
  const FS = `#version 300 es
    precision highp float;
    in vec4 vCol; in vec2 vP;
    out vec4 color;
    void main() {
      float e = dot(vP, vP);
      if (e > 9.0) discard;
      float alpha = vCol.a * exp(-0.5 * e);
      if (alpha < 0.00392) discard;
      color = vec4(vCol.rgb * alpha, alpha);
    }`;

  // Reads a scan file written by _src/tools/atlas/pack.mjs ("GSP1"; the layout is described there)
  // into the arrays setSplats() takes, plus the file's own notes (meta).
  function decode(ab) {
    const dv = new DataView(ab);
    if (ab.byteLength < 8 || String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3)) !== 'GSP1') throw new Error('not a scan file');
    const L = dv.getUint32(4, true);
    const meta = JSON.parse(new TextDecoder().decode(new Uint8Array(ab, 8, L)));
    const n = meta.n; let o = 8 + L;
    const plane = (Type, count) => { o += (4 - (o % 4)) % 4; const a = new Type(ab, o, count); o += a.byteLength; return a; };
    const P = plane(Uint16Array, n * 3), S = plane(Uint8Array, n * 3), R = plane(Uint32Array, n), C = plane(Uint8Array, n * 4);
    const pos = new Float32Array(n * 3), cov = new Float32Array(n * 6), col = new Uint8Array(C);
    const lmin = meta.logScale[0], lk = (meta.logScale[1] - lmin) / 255;
    const cx = meta.centre[0], cy = meta.centre[1], cz = meta.centre[2], r0 = meta.r0;
    const radius = new Float32Array(256); for (let k = 0; k < 256; k++) radius[k] = Math.exp(lmin + k * lk);
    const q = [0, 0, 0, 0];
    for (let i = 0; i < n; i++) {
      // position: stored inside a ball of radius 2; beyond radius 1 the distance was folded as 2 - 1/r
      let x = P[i * 3] / 65535 * 4 - 2, y = P[i * 3 + 1] / 65535 * 4 - 2, z = P[i * 3 + 2] / 65535 * 4 - 2;
      const r = Math.hypot(x, y, z);
      if (r > 1) { const k = 1 / (Math.max(2 - r, 1e-4) * r); x *= k; y *= k; z *= k; }
      pos[i * 3] = cx + x * r0; pos[i * 3 + 1] = cy + y * r0; pos[i * 3 + 2] = cz + z * r0;
      // orientation: three of the quaternion's four numbers; the largest is worked out from them
      let w = R[i]; const big = w >>> 30; let sum = 0;
      for (let k = 3; k >= 0; k--) if (k !== big) { const v = ((w & 1023) / 1023 - 0.5) * Math.SQRT2; q[k] = v; sum += v * v; w >>>= 10; }
      q[big] = Math.sqrt(Math.max(0, 1 - sum));
      const qw = q[0], qx = q[1], qy = q[2], qz = q[3];
      const s0 = radius[S[i * 3]], s1 = radius[S[i * 3 + 1]], s2 = radius[S[i * 3 + 2]];
      // the ellipsoid's three axes, each scaled by its radius; the covariance is their outer products added up
      const a0 = (1 - 2 * (qy * qy + qz * qz)) * s0, a1 = 2 * (qx * qy - qw * qz) * s1, a2 = 2 * (qx * qz + qw * qy) * s2;
      const b0 = 2 * (qx * qy + qw * qz) * s0, b1 = (1 - 2 * (qx * qx + qz * qz)) * s1, b2 = 2 * (qy * qz - qw * qx) * s2;
      const c0 = 2 * (qx * qz - qw * qy) * s0, c1 = 2 * (qy * qz + qw * qx) * s1, c2 = (1 - 2 * (qx * qx + qy * qy)) * s2;
      const t = i * 6;
      cov[t] = a0 * a0 + a1 * a1 + a2 * a2; cov[t + 1] = a0 * b0 + a1 * b1 + a2 * b2; cov[t + 2] = a0 * c0 + a1 * c1 + a2 * c2;
      cov[t + 3] = b0 * b0 + b1 * b1 + b2 * b2; cov[t + 4] = b0 * c0 + b1 * c1 + b2 * c2; cov[t + 5] = c0 * c0 + c1 * c1 + c2 * c2;
    }
    return { n, pos, cov, col, meta };
  }

  // The same arrays laid out as the four textures the shader reads: centres, the two halves of the covariance, colours.
  function sheets({ pos, cov, col }, wide) {
    const n = pos.length / 3, rows = Math.max(1, Math.ceil(n / wide)), cells = rows * wide;
    const P = new Float32Array(cells * 3), A = new Float32Array(cells * 3), B = new Float32Array(cells * 3), C = new Uint8Array(cells * 4);
    P.set(pos); C.set(col);
    for (let i = 0, j = 0, k = 0; i < n; i++, j += 3, k += 6) { A[j] = cov[k]; A[j + 1] = cov[k + 1]; A[j + 2] = cov[k + 2]; B[j] = cov[k + 3]; B[j + 1] = cov[k + 4]; B[j + 2] = cov[k + 5]; }
    return { n, rows, P, A, B, C };
  }

  // Runs in a worker, so that the page goes on scrolling meanwhile: reads scan files, keeps the centres of each, and orders the
  // splats of the one in use far to near along the camera's line of sight.
  function helper() {
    const kept = new Map(); let pos = null; let n = 0; let depth = null; let keys = null;
    const counts = new Uint32Array(65536);
    self.onmessage = (e) => {
      const m = e.data;
      if (m.read) {
        try {
          const s = decode(m.read), t = sheets(s, m.wide); kept.set(m.key, s.pos);
          self.postMessage({ key: m.key, scan: { key: m.key, meta: s.meta, ...t } }, [t.P.buffer, t.A.buffer, t.B.buffer, t.C.buffer]);
        } catch (err) { self.postMessage({ key: m.key, error: String(err.message || err) }); }
        return;
      }
      if (m.drop) { kept.delete(m.drop); return; }
      if (m.use) {
        if (m.pos) kept.set(m.use, m.pos);
        pos = kept.get(m.use) || null; n = pos ? pos.length / 3 : 0;
        if (!depth || depth.length < n) { depth = new Float32Array(n); keys = new Uint16Array(n); }
        return;
      }
      if (!pos) { self.postMessage({ id: m.id, order: new Uint32Array(0) }); return; }
      const [a, b, c, d] = m.row; const near = m.near;
      let min = Infinity; let max = -Infinity; let seen = 0;
      for (let i = 0, j = 0; i < n; i++, j += 3) {
        const z = a * pos[j] + b * pos[j + 1] + c * pos[j + 2] + d;
        depth[i] = z;
        if (z > near) { seen++; if (z < min) min = z; if (z > max) max = z; }
      }
      const order = new Uint32Array(seen);
      if (seen) {
        const k = 65535 / Math.max(max - min, 1e-9);
        counts.fill(0);
        for (let i = 0; i < n; i++) { const z = depth[i]; if (z > near) { const q = ((max - z) * k) | 0; keys[i] = q; counts[q]++; } }
        let sum = 0;
        for (let q = 0; q < 65536; q++) { const cnt = counts[q]; counts[q] = sum; sum += cnt; }
        for (let i = 0; i < n; i++) if (depth[i] > near) order[counts[keys[i]]++] = i;
      }
      self.postMessage({ id: m.id, order }, [order.buffer]);
    };
  }

  const RAD = Math.PI / 180;
  const REACH = 100;                     // centimetres the camera may go back before splats behind it could be missing

  class SplatView {
    constructor(canvas, { maxPixels = 1600 * 1000, near = 0.05 } = {}) {
      this.canvas = canvas; this.near = near; this.maxPixels = maxPixels;
      const gl = canvas.getContext('webgl2', { antialias: false, alpha: true, premultipliedAlpha: true, depth: false, stencil: false, powerPreference: 'high-performance' });
      if (!gl) throw new Error('WebGL2 is not available');
      this.gl = gl;
      this.n = 0; this.count = 0;
      this.grow = 1;
      this.cam = null; this.sortedFor = null; this.askedFor = null; this.asked = 0; this.busy = false; this.waiters = []; this.reading = new Map();
      this.onframe = null;
      this.lost = false;
      canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.lost = true; });
      canvas.addEventListener('webglcontextrestored', () => { this.lost = false; this.build(); if (this.data) this.upload(); this.need(); });
      this.worker = new Worker(URL.createObjectURL(new Blob([`${decode}\n${sheets}\n(${helper})()`], { type: 'text/javascript' })));
      this.worker.onmessage = ({ data: m }) => {
        if (!m.key) { this.sorted(m); return; }
        const [give, fail] = this.reading.get(m.key); this.reading.delete(m.key);
        if (m.scan) give(m.scan); else fail(new Error(m.error));
      };
      this.box = null;                      // how large it is shown; measured when that changes, not with every picture
      if (window.ResizeObserver) new ResizeObserver(() => { this.box = null; this.need(); }).observe(canvas);
      window.addEventListener('resize', () => { this.box = null; });
      this.build();
    }

    build() {
      const gl = this.gl;
      // handed over now and asked about at the first drawing (linked()): the browser compiles meanwhile, and the page does not wait for it
      const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
      const prog = gl.createProgram();
      gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(prog);
      this.prog = prog; this.u = null;
      this.vao = gl.createVertexArray(); gl.bindVertexArray(this.vao);
      const quad = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, quad);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      this.indexBuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.indexBuf);
      gl.enableVertexAttribArray(1); gl.vertexAttribIPointer(1, 1, gl.UNSIGNED_INT, 0, 0); gl.vertexAttribDivisor(1, 1);
      gl.bindVertexArray(null);
      this.tex = {};
      for (const k of ['pos', 'covA', 'covB', 'col']) {
        const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
        for (const [p, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, p, v);
        this.tex[k] = t;
      }
      this.indexCap = 0;
    }

    linked() {
      if (this.u) return;
      const gl = this.gl, prog = this.prog;
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { this.lost = true; throw new Error(gl.getAttachedShaders(prog).map((s) => gl.getShaderInfoLog(s)).join('') || gl.getProgramInfoLog(prog)); }
      this.u = {};
      for (const k of ['uPos', 'uCovA', 'uCovB', 'uCol', 'uView', 'uFocal', 'uViewport', 'uNear', 'uGrow']) this.u[k] = gl.getUniformLocation(prog, k);
    }

    // a scan file (the buffer goes to the worker and is gone here)
    read(buffer) {
      const key = ++SplatView.keys;
      return new Promise((give, fail) => { this.reading.set(key, [give, fail]); this.worker.postMessage({ read: buffer, key, wide: TEX_W }, [buffer]); });
    }

    forget(scan) { if (scan && scan !== this.data) this.worker.postMessage({ drop: scan.key }); }

    setScan(scan, pos) {
      this.data = scan; this.n = scan.n;
      this.count = 0; this.sortedFor = this.askedFor = null; this.epoch = (this.epoch || 0) + 1;
      this.upload();
      this.worker.postMessage({ use: scan.key, pos });
      this.need();
    }

    // pos: 3 floats per splat; cov: 6 (xx xy xz yy yz zz); col: 4 bytes (r g b opacity)
    setSplats({ pos, cov, col }) {
      const n = pos.length / 3;
      if (cov.length !== n * 6 || col.length !== n * 4) throw new Error('splat arrays do not match');
      this.setScan({ key: ++SplatView.keys, ...sheets({ pos, cov, col }, TEX_W) }, pos.slice());
    }

    upload() {
      const gl = this.gl; const { rows, P, A, B, C } = this.data;
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      const put = (t, internal, format, type, data) => { gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, internal, TEX_W, rows, 0, format, type, data); };
      put(this.tex.pos, gl.RGB32F, gl.RGB, gl.FLOAT, P);
      put(this.tex.covA, gl.RGB32F, gl.RGB, gl.FLOAT, A);
      put(this.tex.covB, gl.RGB32F, gl.RGB, gl.FLOAT, B);
      put(this.tex.col, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, C);
    }

    // position, and the camera's own axes in world space (unit vectors, right-handed or not: they are used as given)
    setCamera({ position, right, up, forward, fovX }) {
      this.cam = { position: [...position], right: [...right], up: [...up], forward: [...forward], fovX };
      this.need();
    }

    viewMatrix() {
      const { position: p, right: r, up: u, forward: f } = this.cam;
      const d = (a) => -(a[0] * p[0] + a[1] * p[1] + a[2] * p[2]);
      return new Float32Array([r[0], u[0], f[0], 0, r[1], u[1], f[1], 0, r[2], u[2], f[2], 0, d(r), d(u), d(f), 1]);   // column-major
    }

    resize() {
      const c = this.canvas; const box = this.box || (this.box = c.getBoundingClientRect());
      if (!box.width || !box.height) return false;
      let dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (this.fixed) { if (c.width !== this.fixed[0] || c.height !== this.fixed[1]) { c.width = this.fixed[0]; c.height = this.fixed[1]; } return true; }
      const px = box.width * box.height * dpr * dpr;
      if (px > this.maxPixels) dpr *= Math.sqrt(this.maxPixels / px);
      const w = Math.max(2, Math.round(box.width * dpr)), h = Math.max(2, Math.round(box.height * dpr));
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
      return true;
    }

    need() { if (this.raf || this.lost) return; this.raf = requestAnimationFrame(() => { this.raf = 0; this.draw(); }); }

    // is this order good enough for where the camera is now?
    serves(s, row, exact) { return !!s && Math.abs(row[3] - s[3]) < REACH && row[0] * s[0] + row[1] * s[1] + row[2] * s[2] > (exact ? 1 - 5e-9 : 0.99996); }

    askSort(exact = this.waiters.length > 0) {
      if (!this.cam || !this.n) return;
      const { position: p, forward: f } = this.cam;
      const row = [f[0], f[1], f[2], -(f[0] * p[0] + f[1] * p[1] + f[2] * p[2])];
      if (this.serves(this.askedFor || this.sortedFor, row, exact)) return;
      if (this.busy) { this.pending = true; this.precise = this.precise || exact; return; }
      this.busy = true; this.pending = false; this.askedFor = row; this.askedEpoch = this.epoch;
      this.worker.postMessage({ id: ++this.asked, row, near: this.near - REACH });      // the shader leaves out what is nearer than `near`
    }

    // the camera has stopped: once more in exact order
    rest() { this.askSort(true); }

    sorted({ order }) {
      this.busy = false;
      if (this.askedEpoch === this.epoch) {
        const gl = this.gl;
        gl.bindBuffer(gl.ARRAY_BUFFER, this.indexBuf);
        if (order.length > this.indexCap) { this.indexCap = Math.max(order.length, this.n); gl.bufferData(gl.ARRAY_BUFFER, this.indexCap * 4, gl.DYNAMIC_DRAW); }
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, order);
        this.count = order.length; this.sortedFor = this.askedFor;
      }
      this.askedFor = null;
      if (this.waiters.length) this.draw(); else this.need();
      if (this.pending) { const exact = this.precise || this.waiters.length > 0; this.pending = this.precise = false; this.askSort(exact); }
      if (!this.busy && this.sortedFor) { const w = this.waiters; this.waiters = []; w.forEach((fn) => fn()); }
    }

    // resolves once the splats are sorted for the present camera and drawn
    settle() {
      return new Promise((res) => {
        this.askSort(true);
        if (!this.busy && !this.pending) { this.draw(); res(); return; }
        this.waiters.push(() => { if (this.busy || this.pending) this.settle().then(res); else { this.draw(); res(); } });
      });
    }

    draw() {
      if (this.lost) return;
      const gl = this.gl;
      if (!this.resize()) return;
      this.linked();
      const w = this.canvas.width, h = this.canvas.height;
      gl.viewport(0, 0, w, h);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      if (!this.cam || !this.n) return;
      this.askSort();
      if (this.count) {
        const focal = (w / 2) / Math.tan(this.cam.fovX * RAD / 2);
        gl.useProgram(this.prog);
        gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        const bind = (unit, tex, loc) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(loc, unit); };
        bind(0, this.tex.pos, this.u.uPos); bind(1, this.tex.covA, this.u.uCovA); bind(2, this.tex.covB, this.u.uCovB); bind(3, this.tex.col, this.u.uCol);
        gl.uniformMatrix4fv(this.u.uView, false, this.viewMatrix());
        gl.uniform2f(this.u.uFocal, focal, focal); gl.uniform2f(this.u.uViewport, w, h);
        gl.uniform1f(this.u.uNear, this.near); gl.uniform1f(this.u.uGrow, this.grow);
        gl.bindVertexArray(this.vao);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.count);
        gl.bindVertexArray(null);
      }
      if (this.onframe) this.onframe();
    }

    destroy() { this.worker.terminate(); const ext = this.gl.getExtension('WEBGL_lose_context'); if (ext) ext.loseContext(); }
  }

  SplatView.decode = decode;
  SplatView.keys = 0;                    // every scan gets a number, by which the worker knows it

  window.SplatView = SplatView;
})();
