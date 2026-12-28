// The finished circuit, running: every look-up table, flip-flop, carry chain, memory and multiplier of the chip, one clock tick at a time.
// The file is made by _src/tools/fpga/circuit.py from the routed design. circuit.v holds the 0 or 1 of every signal; the first
// `wires` of them are the wires of the drawing, in the same order.
//   settle()  lets the logic work out its values from the registers and the pins,  edge() is the next clock tick
// Chip.memory() plays the part of the processor block: it puts data on the four memory ports and takes the results back.
globalThis.Chip = (() => {
  function open(b) {                                                     // the unpacked bytes of the file
    const n = new DataView(b.buffer, b.byteOffset).getUint32(0, true), M = JSON.parse(new TextDecoder().decode(b.subarray(4, 4 + n))), c = {};
    let o = 4 + n; for (const [k, len] of M.columns) { c[k] = b.slice(o, o + len); o += len + (len & 1); }
    const u16 = (k) => new Uint16Array(c[k].buffer), arg = u16('arg'), tab = c.tab, ff = u16('ff'), mem = u16('mem'), srl = u16('srl'), bram = u16('bram'), dsp = u16('dsp');
    const v = new Uint8Array(65536); v[M.one] = 1;                       // signal 65535 = nothing connected
    const NONE = 65535, nff = M.ffs, nsr = srl.length / 4, nbr = bram.length / 164, nmem = M.mems;

    // ---- the logic, in an order in which every input is known before it is needed
    const P = []; let a = 0, t = 0, m = 0;
    for (const k of c.kind) {
      if (k <= 6) {                                                      // look-up table with k inputs
        const len = Math.max(1, (1 << k) >> 3); let lo = 0, hi = 0; for (let i = 0; i < len; i++) if (i < 4) lo |= tab[t + i] << (8 * i); else hi |= tab[t + i] << (8 * (i - 4)); t += len;
        P.push(k, ...arg.subarray(a, a + k + 1), lo, hi); a += k + 1;
      } else if (k === 8) { P.push(8, ...arg.subarray(a, a + 18)); a += 18; }      // carry chain, four places
      else { const w = k - 4; P.push(k, m++, ...arg.subarray(a, a + w + 1)); a += w + 1; }     // small memory with 5 or 6 address bits, being read
    }
    const prog = new Int32Array(P), end = prog.length, small = new Uint32Array(nmem * 2);
    function settle() {
      let p = 0;
      while (p < end) {
        switch (prog[p]) {
          case 1: v[prog[p + 2]] = prog[p + 3] >>> v[prog[p + 1]] & 1; p += 5; break;
          case 2: v[prog[p + 3]] = prog[p + 4] >>> (v[prog[p + 1]] | v[prog[p + 2]] << 1) & 1; p += 6; break;
          case 3: v[prog[p + 4]] = prog[p + 5] >>> (v[prog[p + 1]] | v[prog[p + 2]] << 1 | v[prog[p + 3]] << 2) & 1; p += 7; break;
          case 4: v[prog[p + 5]] = prog[p + 6] >>> (v[prog[p + 1]] | v[prog[p + 2]] << 1 | v[prog[p + 3]] << 2 | v[prog[p + 4]] << 3) & 1; p += 8; break;
          case 5: v[prog[p + 6]] = prog[p + 7] >>> (v[prog[p + 1]] | v[prog[p + 2]] << 1 | v[prog[p + 3]] << 2 | v[prog[p + 4]] << 3 | v[prog[p + 5]] << 4) & 1; p += 9; break;
          case 6: v[prog[p + 7]] = prog[p + 8 + v[prog[p + 6]]] >>> (v[prog[p + 1]] | v[prog[p + 2]] << 1 | v[prog[p + 3]] << 2 | v[prog[p + 4]] << 3 | v[prog[p + 5]] << 4) & 1; p += 10; break;
          case 8: {
            let q = v[prog[p + 9]] | v[prog[p + 10]];
            for (let i = 1; i < 5; i++) { const s = v[prog[p + i]], o = prog[p + 10 + i], r = prog[p + 14 + i]; if (o !== NONE) v[o] = s ^ q; q = s ? q : v[prog[p + 4 + i]]; if (r !== NONE) v[r] = q; }
            p += 19; break;
          }
          case 9: v[prog[p + 7]] = small[2 * prog[p + 1]] >>> (v[prog[p + 2]] | v[prog[p + 3]] << 1 | v[prog[p + 4]] << 2 | v[prog[p + 5]] << 3 | v[prog[p + 6]] << 4) & 1; p += 8; break;
          default: v[prog[p + 8]] = small[2 * prog[p + 1] + v[prog[p + 7]]] >>> (v[prog[p + 2]] | v[prog[p + 3]] << 1 | v[prog[p + 4]] << 2 | v[prog[p + 5]] << 3 | v[prog[p + 6]] << 4) & 1; p += 9;
        }
      }
      v[NONE] = 0;
    }

    // ---- what keeps its value from one tick to the next
    const nq = new Uint8Array(nff), chain = new Uint32Array(nsr), block = Array.from({ length: nbr }, () => new Uint8Array(512 * 72)), out = new Uint8Array(nbr * 72);
    const wr = []; for (let i = 0; i < mem.length;) { const w = mem[i]; wr.push([w, mem[i + 1], mem[i + 2], mem.subarray(i + 3, i + 3 + w)]); i += 3 + w; }
    const D = Array.from({ length: 6 }, (_, i) => ({ a: dsp.subarray(93 * i, 93 * i + 25), b: dsp.subarray(93 * i + 25, 93 * i + 43), ce: dsp[93 * i + 43], add: dsp[93 * i + 44], p: dsp.subarray(93 * i + 45, 93 * i + 93), a1: 0, b1: 0, a2: 0, b2: 0, m: 0, P: 0, keep: 0 }));
    const T48 = 2 ** 48, T47 = 2 ** 47, wrap = (x) => { x %= T48; return x >= T47 ? x - T48 : x < -T47 ? x + T48 : x; };
    const num = (s, n) => { let x = 0; for (let i = 0; i < n - 1; i++) x += v[s[i]] * 2 ** i; return x - v[s[n - 1]] * 2 ** (n - 1); };
    const put = (s, x) => { if (x < 0) x += T48; let lo = x % 16777216, hi = Math.floor(x / 16777216); for (let i = 0; i < 24; i++) { v[s[i]] = lo >> i & 1; v[s[i + 24]] = hi >> i & 1; } };
    function edge() {
      for (let i = 0, j = 0; i < nff; i++, j += 4) nq[i] = v[ff[j + 2]] ? c.fset[i] : v[ff[j + 1]] ? v[ff[j]] : v[ff[j + 3]];
      for (let i = 0; i < nsr; i++) if (v[srl[4 * i + 2]]) chain[i] = chain[i] << 1 | v[srl[4 * i + 1]];
      for (let i = 0; i < nmem; i++) { const w = wr[i]; if (!v[w[2]]) continue; let ad = 0; for (let k = 0; k < w[0]; k++) ad |= v[w[3][k]] << k; const q = 2 * i + (ad >> 5), bit = 1 << (ad & 31); if (v[w[1]]) small[q] |= bit; else small[q] &= ~bit; }
      for (let i = 0; i < nbr; i++) {
        const s = 164 * i, B = block[i]; let ra = 0, wa = 0; for (let k = 0; k < 9; k++) { ra |= v[bram[s + k]] << k; wa |= v[bram[s + 9 + k]] << k; }
        if (v[bram[s + 19]]) out.set(B.subarray(72 * ra, 72 * ra + 72), 72 * i);            // reads what was there before this tick's writing
        if (v[bram[s + 18]]) for (let k = 0; k < 72; k++) B[72 * wa + k] = v[bram[s + 20 + k]];
      }
      const p0 = D[4].P;
      for (let i = 0; i < 6; i++) {
        const d = D[i], a = num(d.a, 25), b = num(d.b, 18), prod = i < 5 ? d.a1 * d.b1 : d.a2 * d.b2;
        if (i < 4) { if (v[d.ce]) d.P = wrap((d.keep ? d.P : 0) + d.m); d.keep = v[d.add]; } else d.P = i === 4 ? d.m : wrap(p0 + d.m);
        d.m = prod; if (i === 5) { d.a2 = d.a1; d.b2 = d.b1; } d.a1 = a; d.b1 = b;
      }
      for (let i = 0, j = 3; i < nff; i++, j += 4) v[ff[j]] = nq[i];
      for (let i = 0; i < nsr; i++) v[srl[4 * i + 3]] = chain[i] >>> srl[4 * i] & 1;
      for (let i = 0; i < nbr; i++) { const s = 164 * i + 92, o = 72 * i; for (let k = 0; k < 72; k++) v[bram[s + k]] = out[o + k]; }
      for (const d of D) put(d.p, d.P);
      v[NONE] = 0; v[M.zero] = 0; v[M.one] = 1;
    }
    // everything that is remembered, for going back to an earlier moment
    const keep = () => ({ v: v.slice(0, M.signals), chain: chain.slice(), small: small.slice(), block: block.map((B) => B.slice()), out: out.slice(), D: D.map((d) => [d.a1, d.b1, d.a2, d.b2, d.m, d.P, d.keep]) });
    function back(s) { v.set(s.v); chain.set(s.chain); small.set(s.small); s.block.forEach((B, i) => block[i].set(B)); out.set(s.out); s.D.forEach((x, i) => { [D[i].a1, D[i].b1, D[i].a2, D[i].b2, D[i].m, D[i].P, D[i].keep] = x; }); }
    return { M, v, settle, edge, keep, back, pins: M.pins };
  }

  // The processor block's side of the wires. mem: the bytes of the memory, wait: ticks from the request to the first data
  function memory(C, mem, { wait = 24 } = {}) {
    const { v, pins } = C, set = (name, x) => { const p = pins[name]; for (let i = 0; i < p.length; i++) if (p[i] >= 0) v[p[i]] = Math.floor(x / 2 ** i) & 1; };
    const get = (name) => { const p = pins[name]; let x = 0; for (let i = 0; i < p.length; i++) if (p[i] >= 0) x += v[p[i]] * 2 ** i; return x; };
    const port = Array.from({ length: 4 }, () => ({ line: [], on: false })), W = { ad: [], b: 0, at: 0 }, todo = [], log = []; let now = 0, reset = 12, gp = 0, held = null;
    const bits = (p, at) => { for (let i = 0; i < 64; i++) v[p[i]] = at < 0 ? 0 : mem[at + (i >> 3)] >> (i & 7) & 1; };
    const B = { now: () => now, writes: log, gate: null, write(reg, value) { todo.push([0x40000000 + 4 * reg, value]); }, idle: () => !todo.length && !gp };
    set('FCLKRESETN0', 0); for (let i = 0; i < 4; i++) { set(`SAXIHP${i}_ARREADY`, 1); } set('SAXIHP0_AWREADY', 1); set('SAXIHP0_WREADY', 1); set('SAXIHP1_AWREADY', 1); set('SAXIHP1_WREADY', 1); set('MAXIGP0_BREADY', 1); set('MAXIGP0_RREADY', 1);
    // call with the values settled; advances the clock and then changes the pins, as the processor block does
    B.tick = () => {
      const ask = port.map((q, i) => (v[pins[`SAXIHP${i}_ARVALID`][0]] ? get(`SAXIHP${i}_ARADDR`) : -1)), ready = port.map((q, i) => v[pins[`SAXIHP${i}_RREADY`][0]]);
      const aw = v[pins.SAXIHP0_AWVALID[0]] ? [get('SAXIHP0_AWADDR'), get('SAXIHP0_AWLEN') + 1] : null, w = v[pins.SAXIHP0_WVALID[0]], last = w && v[pins.SAXIHP0_WLAST[0]], word = w ? pins.SAXIHP0_WDATA.map((s) => v[s]) : null;
      const awr = v[pins.MAXIGP0_AWREADY[0]], wre = v[pins.MAXIGP0_WREADY[0]], bv = v[pins.MAXIGP0_BVALID[0]];
      C.edge(); now++; if (now === reset) set('FCLKRESETN0', 1);
      for (let i = 0; i < 4; i++) {
        const q = port[i]; if (q.on && ready[i]) { q.line.shift(); q.on = false; }
        if (ask[i] >= 0) for (let k = 0; k < 16; k++) q.line.push([ask[i] + 8 * k, now + wait]);
        const go = q.line.length && q.line[0][1] <= now && (q.on || !B.gate || B.gate(q.line[0][0]));
        if (go && !q.on) { bits(pins[`SAXIHP${i}_RDATA`], q.line[0][0]); q.on = true; } v[pins[`SAXIHP${i}_RVALID`][0]] = q.on ? 1 : 0;
      }
      if (aw) W.ad.push(aw); if (w) { let lo = 0, hi = 0; for (let i = 0; i < 32; i++) { lo |= word[i] << i; hi |= word[i + 32] << i; } log.push([now, W.ad[0][0] + 8 * W.at, lo | 0, hi | 0]); W.at++; if (last) { W.ad.shift(); W.at = 0; W.b++; } }
      v[pins.SAXIHP0_BVALID[0]] = W.b ? (W.b--, 1) : 0;
      if (gp === 1 && awr) { gp = 2; v[pins.MAXIGP0_AWVALID[0]] = 0; set('MAXIGP0_WDATA', held[1]); set('MAXIGP0_WSTRB', 15); v[pins.MAXIGP0_WLAST[0]] = 1; v[pins.MAXIGP0_WVALID[0]] = 1; }
      else if (gp === 2 && wre) { gp = 3; v[pins.MAXIGP0_WVALID[0]] = 0; v[pins.MAXIGP0_WLAST[0]] = 0; } else if (gp === 3 && bv) gp = 0;
      else if (!gp && todo.length && now > reset + 8) { held = todo.shift(); set('MAXIGP0_AWADDR', held[0]); set('MAXIGP0_AWLEN', 0); set('MAXIGP0_AWID', 0); v[pins.MAXIGP0_AWVALID[0]] = 1; gp = 1; }
      C.settle();
    };
    // starts a job the way the program on the processor does: addresses, lengths, rows, then "go"
    B.job = ({ x, w, y, xb, wb, rows, wide = false }) => { B.write(4, x); B.write(5, w); B.write(6, y); B.write(7, xb); B.write(8, wb); B.write(9, rows); B.write(1, 1 | (wide ? 16 : 0) | 1 << 8); };
    C.settle(); return B;
  }
  return { open, memory };
})();
