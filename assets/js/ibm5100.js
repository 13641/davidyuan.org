// SPDX-License-Identifier: BSD-3-Clause
// IBM5100 pico: the firmware of the replica in JavaScript. fig-ibm5100.js loads it when a visitor switches the machine to the IBM.
//
//   ibm5100(rom, reel)   the processor with its storage, keyboard and tape unit. It follows core/ibm5100.c and core/tape.c of the firmware line
//                        by line; those are a port of MAME's palm.cpp, ibm5100.cpp and ibm5100_kbd.cpp (copyright Patrick Mackinlay; the text of
//                        the license is in ibm5100-LICENSE.txt)
//   picture(…)           the characters on the screen, like video.c of the firmware
//   KEY, TEXT            which key makes a character, and which character a code on the screen is
//
// Nothing of IBM is in this file: the read-only storage comes from outside. _src/tools/ibm5100/firmware/check.mjs runs this file and the C
// source side by side and compares the whole machine and its picture.

const IPL = 0x80, MSS = 0x40, IE = 0x08, IR3 = 4, IR2 = 2;                      // flip-flops of the processor
const RS = 3, PS = 4, ODD = 8, BASIC = 1, APL = 2;                              // of the reader for the read-only storage
const KIE = 1, KI = 8, OFF = 0x10;                                              // keyboard, and the display switched off
const LEVEL = [0, 1, 2, 2, 3, 3, 3, 3];
const STEP = [1, 2, 3, 4, -1, -2, -3, -4, 0, 0, 0, 0, 0, 0, 0, 0];
const COST = [26, 17, 28, 28, 31, 31, 31, 31, 17, 23, 23, 23, 29, 31, 31, 23];  // clock pulses of the sixteen kinds of instruction
const SLOW = COST.reduce((s, n) => { s[n] = n + Math.floor((n * 18 + 50) / 100); return s; }, []);      // while the display takes storage cycles
export const CLOCK = 15091200;

const TRUE = [
  (d, m) => (d & 255) <= m, (d, m) => (d & 255) < m, (d, m) => (d & 255) === m, (d) => !(d & 255), (d) => (d & 255) === 255,
  (d, m) => (d & m) === m, (d, m) => !(d & m), (d, m) => (d >> 8 & m) === m,
];

// rom: { ros, basic, apl, font }, reel: 64 blocks of 4096 bytes, saved(block): something was written there
export function ibm5100({ ros, basic, apl }, reel, saved = () => {}) {
  const R = new Uint16Array(64), S = new Uint8Array(0x10000);                   // the registers of four levels (also bytes 0 to 127 of the storage); the storage
  let il = 0, ff = 0, own = false, bus = 0;                                     // own: level 0 takes its program from the read/write storage
  let nx = 0, at = 0, bio = 0, lang = 0, scan = 0, repeats = false, held = null, count = 0;
  let timer = 471, owed = 0, rest = 0;

  // ---------------------------------------------------------------- storage
  const get = (a) => (a < 128 ? (a & 1 ? R[a >> 1] & 255 : R[a >> 1] >> 8) : S[a]);
  const get2 = (a) => (a < 128 ? R[a >> 1] : S[a & 0xfffe] << 8 | S[a | 1]);
  const put = (a, d) => { if (a > 127) S[a] = d; else R[a >> 1] = a & 1 ? R[a >> 1] & 0xff00 | d & 255 : R[a >> 1] & 255 | d << 8; };
  const put2 = (a, d) => { if (a < 128) R[a >> 1] = d; else { S[a & 0xfffe] = d >> 8; S[a | 1] = d; } };
  const irq = (bit, on) => { ff = on ? ff | bit : ff & ~bit; };

  // ---------------------------------------------------------------- the read-only storage that is read like a device
  function nxRead() {
    const b = !(nx & RS & APL), a = (b ? at & 0xfffe : at * 2) + (nx & ODD ? 1 : 0), d = (b ? basic : apl)[a];
    if (b || nx & ODD) at = at + 1 & 0xffff;
    nx ^= ODD;
    return d;
  }
  function nxWrite(d) {
    at = at << 8 & 0xff00 | d;
    if (nx & PS) nx = !(nx & APL) && at & 1 ? nx | ODD : nx & ~ODD;
    nx ^= PS;
  }

  // ---------------------------------------------------------------- devices: 1 the reader, 4 the keyboard, 14 the tape
  function status(da) {
    if (da === 1) { const d = nx & PS ? at & 255 : at >> 8; nx ^= PS; return d; }
    if (da === 4) {
      if (bus === 0x40) { bio &= ~KI; return scan; }
      return bus === 0x80 ? lang | bio & KI : 255;
    }
    return da === 14 ? bus & 0x40 ? tapeStatus() : bus & 0x80 ? latch : 0 : 0;
  }
  function order(da, d) {
    if (da === 0) bio = d & 0x10 ? bio & ~OFF : bio | OFF;
    else if (da === 1) { nx &= ~(ODD | PS | RS); if (d & 8) nx |= BASIC; else if (d & 4) nx |= APL; at = 0; }
    else if (da === 4) {
      if (!(d & 0x40)) { bio &= ~KIE; irq(IR3, false); }
      repeats = (d & 2) !== 0;
      bio = d & 1 ? bio & ~KIE : bio | KIE;
    } else if (da === 15) {
      if (d & 0x20) { bio &= ~(KI | KIE); irq(IR3, false); }
      if (d & 8) bio &= ~OFF;
      if (d & 0x40) { control = 255; select = 1; end = begin = started = false; irq(IR2, false); }
    } else if (da === 14) tapeOrder(d);
  }
  const read = (da) => (da === 1 ? nxRead() : da === 4 ? scan : da === 14 ? tapeAnswer() : 255);
  function write(da, d) {
    if (da === 1) nxWrite(d);
    else if (da === 14) { out = d & 1; bitwise = (d & 0x20) !== 0; bits = 8; }  // for writing the next bit; for reading an interrupt for every bit or byte
  }

  // ---------------------------------------------------------------- the processor: one instruction
  function step() {
    if (ff & IE) il = LEVEL[ff & 7];
    const b = il << 4, pc = R[b] & 0xfffe;
    const op = il || !own ? ros[pc] << 8 | ros[pc + 1] : pc < 128 ? 0 : S[pc] << 8 | S[pc + 1];
    R[b] += 2;
    const kind = op >> 12, da = op >> 8 & 15, x = b | da, y = b | op >> 4 & 15, n = op & 15, imm = op & 255;
    let c = COST[kind], v;
    switch (kind) {
      case 0:
        if (n < 5) c = 23;
        v = R[y] & 255;
        switch (n) {
          case 0: R[x] = R[y] - 2; break;
          case 1: R[x] = R[y] - 1; break;
          case 2: R[x] = R[y] + 1; break;
          case 3: R[x] = R[y] + 2; break;
          case 4: R[x] = R[y]; break;
          case 5: R[x] &= 0xff00 | v; break;
          case 6: R[x] |= v; break;
          case 7: R[x] ^= v; break;
          case 8: R[x] += v; break;
          case 9: R[x] -= v; break;
          case 10: R[x] = v + (R[x] >> 8); break;
          case 11: R[x] = v + (R[x] >> 8) - 256; break;
          case 12: R[x] = R[x] & 0xff00 | R[y] >> 8; break;
          case 13: R[x] = R[x] & 255 | R[y] << 8; break;
          case 14: R[y] = R[y] & 0xff00 | read(da); break;
          default: R[y] += (7 - Math.clz32(~(read(da) << 24))) * 2;             // the number of ones at the left
        }
        break;
      case 1:
        if (!da) {
          if (!(imm & 0x40)) ff &= ~IE; else if (!(imm & 0x20)) ff |= IE;
          if (!(imm & 4)) { ff = ff & ~IPL ^ MSS; own = (ff & MSS) !== 0; }
        }
        order(da, imm);
        break;
      case 2: R[x] = get2(imm * 2); break;
      case 3: put2(imm * 2, R[x]); break;
      case 4: write(da, get(R[y])); R[y] += STEP[n]; break;
      case 5: put2(R[y], R[x]); R[y] += STEP[n]; break;
      case 6: R[x] = get(R[y]); if (x === y) R[y] += STEP[n]; else R[y] += STEP[n]; break;
      case 7: put(R[y], R[x] & 255); R[y] += STEP[n]; break;
      case 8: R[x] = R[x] & 0xff00 | imm; break;
      case 9: R[x] &= ~imm; break;
      case 10: R[x] += imm + 1; break;
      case 11: R[x] |= imm; break;
      case 12: if (TRUE[n & 7](R[x], R[y] & 255) !== n > 7) R[b] += 2; else R[b | 1] = R[b] + 2; break;
      case 13: R[x] = get2(R[y]); R[y] += STEP[n]; break;
      case 14:
        if (n < 12) { put(R[y], read(da)); R[y] += STEP[n]; break; }
        c = 26; v = R[y] & 255;
        if (da) { bus = v; R[y] = R[y] & 0xff00 | status(da); }
        else R[y] = R[y] & 0xff00 | (n === 12 ? R[y] >> 1 : n === 13 ? v << 7 | v >> 1 : n === 14 ? v << 5 | v >> 3 : v << 4 | v >> 4) & 255;
        break;
      default: R[x] -= imm + 1;
    }
    count++;
    c = bio & OFF ? c : SLOW[c];
    if ((timer -= c) <= 0) tapeTick();
    return c;
  }

  // ---------------------------------------------------------------- the keyboard: column 0 to 17, row 0 to 3; shift 1, command 2
  function code(col, row, mods) {
    let d = (col & 16) << 3 | (row & 1) << 6 | (row & 2) << 4 | col & 31;       // the bits 4 5 6 4 3 2 1 0
    if (col < 16) return mods & 1 ? d | 0x80 : mods & 2 ? d | 0x10 : d;
    d |= 2;                                                                     // here shift is active low
    return mods & 1 ? d & ~2 : mods & 2 ? d | 4 : d;
  }
  const strobe = (c) => { scan = c; if (bio & KIE) irq(IR3, true); };
  const REPEATING = new Set([15, 16, 52, 65, 69]);                              // space bar and arrows, as column * 4 + row

  // ---------------------------------------------------------------- the tape unit: a cartridge at 40 inches a second, bit by bit
  // A block has 3264 places of one byte, and then 2 bits for each of them: 3 nothing, 1 written on the format track, 2 on the data track.
  const PLACES = 3264, BLOCK = 4096, LENGTH = reel.length / BLOCK * PLACES, FULL = 6400;
  let place = -1800, bit = 0, speed = 0, way = 0, control = 255, drive = 0, select = 0;         // place 0: just behind the hole of the load point
  let bitwise = false, started = false, end = false, begin = false, gone = true, shift = 0, latch = 0, bits = 0, part = 0, out = 0, quiet = 0, dirty = -1;
  const moving = () => select === 0 && drive === 0x80 && !(control & 0x80) && !end;
  const flush = () => { if (dirty >= 0) saved(dirty); dirty = -1; };
  const here = () => place >= 0 && place < LENGTH;
  const byteAt = () => Math.floor(place / PLACES) * BLOCK + place % PLACES;
  const markAt = () => Math.floor(place / PLACES) * BLOCK + PLACES + (place % PLACES >> 2);
  const mark = () => reel[markAt()] >> (place % PLACES & 3) * 2 & 3;
  function touch() { const b = Math.floor(place / PLACES); if (dirty !== b) flush(); dirty = b; }
  function setMark(w) { const i = markAt(), s = (place % PLACES & 3) * 2; reel[i] = reel[i] & ~(3 << s) | w << s; touch(); }
  // 1: the lamp for the beginning sees a hole, 2: the one for the end. In front of the load point are three double holes, behind the end a single one and three more
  function hole() {
    if (here()) return 0;
    let p = place < 0 ? -1 - place : place - LENGTH;
    if (p < 5) return 1;
    p -= 3600;
    return p < 0 || p > 2405 || p % 1200 >= 5 ? 0 : place < 0 ? 3 : 2;
  }
  function advance(back) {
    if (back) { if (--bit < 0) { bit = 7; place--; } } else if (++bit > 7) { bit = 0; place++; }
  }
  function erase() {
    if ((control & 12) === 12 || !here()) return;
    const w = mark();
    if (w === 1 && !(control & 8) || w === 2 && !(control & 4)) setMark(3);
  }
  function oneBit(back) {
    let call = false;
    if (control & 0x80) advance(back);                                          // rolling out
    else if (!(control & 0x10)) {                                               // writing: record the bit that waits and ask for the next one
      if (!started && bit && !back) { bit = 0; place++; }
      started = true;
      if (!bit) erase();
      if (here()) {
        if (!bit) { reel[byteAt()] = 0; setMark(control & 0x20 ? 1 : 2); }
        reel[byteAt()] |= out << 7 - bit; touch();
      }
      call = true; advance(back);
    } else {
      if (back) advance(true);
      if (here() && mark() === (control & 0x20 ? 2 : 1)) {                      // on blank tape there is no clock
        shift = shift << 1 & 255 | reel[byteAt()] >> 7 - bit & 1;
        if (bitwise || --bits === 0) { latch = shift; bits = 8; call = true; }
      }
      erase();
      if (!back) advance(false);
    }
    const h = hole();
    if (h & 1) begin = true;
    if (h & 2) end = true;
    if (call && !(control & 1)) irq(IR2, true);
  }
  function tapeTick() {                                                         // every 31.25 microseconds, which are 471.6 clock pulses
    part += 3; timer += 471 + Math.floor(part / 5); part %= 5;
    const want = moving() ? control & 0x40 ? -FULL : FULL : 0, most = speed && want * speed <= 0 ? 5 : 8;
    speed += Math.max(-most, Math.min(most, want - speed));
    if (!speed) { if (dirty >= 0 && ++quiet > 4000) flush(); return; }
    quiet = 0; way += speed;
    if (way >= FULL) { way -= FULL; oneBit(false); } else if (way <= -FULL) { way += FULL; oneBit(true); }
    if (place < -7200 || place > LENGTH + 7200) end = true;
  }
  function tapeStatus() {
    if (drive !== 0x80) return 0x40;
    if (hole() & 1) begin = true;
    const m = moving();
    return 4 | (end ? 0x80 : 0) | (m ? 0x20 : 0) | (gone ? 0 : 0x10) | (m && (control & 12) !== 12 ? 8 : 0) | (begin ? 0 : 1);
  }
  function tapeAnswer() {                                                       // the program has seen the interrupt
    irq(IR2, false); begin = false; gone = false;
    if (select !== 2) return 0;
    select = 0;
    return drive === 0x80 ? 0x7f : 255;
  }
  function tapeOrder(d) {
    if (select === 1) { drive = d; select = 2; return; }
    select = 0;
    if (!(d & 0x10) && control & 0x90) started = false;                         // the next bit is the first one of a record
    control = d;
    if (d & 0x81) irq(IR2, false);
  }

  // ---------------------------------------------------------------- from outside
  return {
    R, S,
    // switch on: 0 APL, 0x40 BASIC, as the language switch says
    power(language) {
      R.fill(0); S.fill(0); lang = language; nx = bio = at = bus = scan = il = count = 0; repeats = own = false; held = null;
      ff = IPL | MSS; R[0] = ros[0] << 8 | ros[1];
    },
    // run for a time in microseconds, as fast as the real machine
    run(us) {
      const n = us * CLOCK + rest;
      rest = n % 1e6; owed += Math.floor(n / 1e6);
      while (owed > 0) owed -= step();
    },
    down(key, mods) { strobe(code(key >> 2, key & 3, mods)); if (REPEATING.has(key)) held = { key, ms: 700 }; },
    up(key) { if (held && held.key === key) held = null; scan = 0; },
    release() { scan = 0; held = null; },
    tick(ms, mods) {
      if (!held) return;
      if (held.ms > ms) { held.ms -= ms; return; }
      held.ms = 100;
      if (repeats) strobe(code(held.key >> 2, held.key & 3, mods));
    },
    get waiting() { return R[0] > 0x535b && R[0] < 0x5376; },                   // IBM's program goes round in this loop while it waits for a key, in BASIC and in APL
    get dark() { return (bio & OFF) !== 0; },                                   // the display is off: the lamp IN PROCESS
    get winding() { return moving(); },
    flush,
    state: () => [il, ff, own, bus, nx, bio, at, scan, repeats, timer, owed, rest, place, bit, speed, way, control, select, latch, end, begin, moving(), count],     // for the tests
  };
}

// ---------------------------------------------------------------- the picture: 16 rows of 64 characters on the panel of 800 x 480
// A row of dots is two or three lines high, 29 lines for the 12 rows of a character, and every dot is two pixels wide. Around white letters
// lies a glow, one pixel wide. disp: 1 white on black, 4 the left 32 characters, 12 the right ones, with gaps between them.
const TALL = [2, 3, 3, 2, 3, 3, 2, 2, 2, 2, 2, 3];
export function picture(S, font, disp, px, [dark, lit, glow]) {
  const W = 642, dot = new Uint8Array(194 * W), black = !(disp & 1), half = disp & 4, from = disp & 8 ? 32 : 0;
  for (let row = 0; row < 192; row++) {
    const cell = row % 12, line = 0x200 + (row - cell) / 12 * 64;
    for (let x = 0; x < 64; x += half ? 2 : 1) {
      const c = S[line + (half ? from + x / 2 : x)];
      for (let b = font[(c & 127) * 16 + cell + (cell > 7 && c & 128 ? 4 : 0)], i = (row + 1) * W + 1 + x * 10; b; b = b << 1 & 255, i++) if (b & 128) dot[i] = dot[i + 1] = 1;
    }
  }
  px.fill(dark);
  if (black) {                                                                  // the lit surface, with round corners
    for (let n = 0, y = 0; n < 200; n++) {
      const h = n < 6 || n > 197 ? 2 : TALL[(n - 6) % 12], mid = y + h / 2, d = 36 - Math.min(mid - 4, 476 - mid);
      const cut = d <= 0 ? 0 : d >= 36 ? 344 : Math.floor(36.5 - Math.sqrt(1296 - d * d));
      for (const end = y + h; y < end; y++) px.fill(lit, y * 800 + 56 + cut, y * 800 + 744 - cut);
    }
  }
  for (let row = 0, y = 10; row < 194; row++) {                                 // the empty rows above and below still catch some glow
    for (let i = 0, h = TALL[(row + 11) % 12 * (row > 0)]; i < h; i++, y++) {
      const a = row * W, up = i ? a : a - W, down = i < h - 1 ? a : a + W;
      for (let x = 0, p = y * 800 + 79; x < W; x++, p++) {
        if (dot[a + x]) px[p] = black ? dark : lit;
        else if (!black && (dot[a + x - 1] | dot[a + x + 1] | dot[up + x - 1] | dot[up + x] | dot[up + x + 1] | dot[down + x - 1] | dot[down + x] | dot[down + x + 1])) px[p] = glow;
      }
    }
  }
}

// ---------------------------------------------------------------- characters
// Every key: its character, the one with shift, and its place in the matrix (column * 4 + row, hexadecimal)
export const KEY = {};
for (const [, a, b, n] of '1¨352¯3c3<304≤285=2c6≥207>248≠049∨000∧38+−0c×÷08Q?3dW⍵31E∊29R⍴2dT~21Y↑25U↓05I⍳01O○39P*0d←→09= 46A⍺3eS⌈32D⌊2aF_2eG∇22H∆26J∘06K\'02L⎕3a[(0e])0a#@47Z⊂3fX⊃33C∩2bV∪2fB⊥23N⊤27M|07,;03.:3b/\\0b&$36'.matchAll(/(.)(.)(..)/gu)) {
  KEY[a] = [parseInt(n, 16), 0]; KEY[b] ||= [parseInt(n, 16), 1];
}
Object.assign(KEY, { ' ': [15, 0], '-': [26, 0], '^': KEY['↑'], '"': KEY["'"], '’': KEY["'"], '‘': KEY["'"], '”': KEY["'"], '“': KEY["'"] });
export const TEXT = " ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789/+×←[],.⍺⊥∩⌊∊ ∇∆⍳∘'⎕|⊤○*?⍴⌈~↓∪⍵⊃↑⊂∧¨¯<≤=≥>≠∨\\−÷→();:                      &@#$";
