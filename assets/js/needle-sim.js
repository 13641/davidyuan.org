// A compass needle in a turning field, and five ways of moving it.
//
// The needle is the magnetic pendulum of the project's own model (coil/physics/helmholtz_physics.py, needle_sim):
//     th'' = w0^2 * sin(phi - th) - 2 * zeta * w0 * th'
// phi: the direction of the coils' field, th: the needle, both in degrees clockwise from the board's 12 o'clock mark.
// Its two numbers, w0 and zeta, are not guessed: _src/tools/recompass/needle.mjs fits them to the stepping
// recording of 27 November 2026 and writes them to _src/figures/recompass/needle.json; the page hands them over.
//
// The five motions (hold, move, spin, hover, oscillate) say what the needle should do. Each is given here as the
// direction the field is turned to, a plain function of time that repeats every PERIOD seconds, so the whole
// figure can run for ever and be drawn the same way by the build (for the still picture) and by the page (live).
//
// Used twice: the build requires it (Node), the page loads it (window.NeedleSim).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.NeedleSim = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var RAD = Math.PI / 180;
  var WINDOW = 4;            // seconds across one plot, as in the figure these motions come from
  var PERIOD = 8;            // after two plots everything is where it began
  var DT = 1 / 480;          // the integrator's step

  // raised cosine: 0 → 1 over 0..1 with no jerk at either end
  function ease(u) { return u <= 0 ? 0 : u >= 1 ? 1 : (1 - Math.cos(Math.PI * u)) / 2; }

  var MOVE_AT = 0.5;         // seconds into each plot at which a move begins
  var MOVE_TAKES = 1.0;      // seconds the field takes over a quarter turn (eased): about one swing of the needle, which leaves it a small swing past
  var SPIN_RATE = 180;       // degrees a second: two turns across one plot
  var HOVER_AT = 225, HOVER_BAND = 20;      // the needle idles around this direction, inside this half-width
  var OSC_AT = 90, OSC_SWING = 30, OSC_HZ = 1;   // the needle swings this far either side, this often

  // the direction the field is given, in degrees (not wrapped: spin keeps counting), t in seconds
  var FIELD = {
    hold: function () { return 0; },
    move: function (t) {     // a quarter turn there in one plot, back in the next
      var n = Math.floor(t / WINDOW), u = (t - n * WINDOW - MOVE_AT) / MOVE_TAKES;
      return (n % 2 === 0) ? 90 * ease(u) : 90 - 90 * ease(u);
    },
    spin: null,              // needs the needle's numbers: see primitives()
    hover: function (t) {    // three slow waves that never line up within a plot, all repeating every PERIOD
      var w = 2 * Math.PI / PERIOD;
      return HOVER_AT + 8 * Math.sin(w * t + 0.4) + 5 * Math.sin(3 * w * t + 2.1) + 3 * Math.sin(5 * w * t + 4.4);
    },
    oscillate: null,         // needs the needle's numbers: see primitives()
  };

  function step(s, phi, dt, w0, zeta) {      // semi-implicit Euler; s = { th, om } in degrees and degrees a second
    var acc = w0 * w0 * Math.sin((phi - s.th) * RAD) / RAD - 2 * zeta * w0 * s.om;
    s.om += acc * dt; s.th += s.om * dt;
  }

  // how far the field has to swing for the needle to swing `want` degrees at `hz` (the needle answers a rhythm near
  // its own more widely than it is pushed): found by trying, once
  function fieldSwingFor(want, hz, w0, zeta) {
    var lo = 1, hi = 90;
    for (var k = 0; k < 28; k++) {
      var a = (lo + hi) / 2, s = { th: 0, om: 0 }, peak = 0;
      for (var i = 0, n = Math.round(12 / DT); i < n; i++) {
        var t = i * DT; step(s, a * Math.sin(2 * Math.PI * hz * t), DT, w0, zeta);
        if (t > 8 && Math.abs(s.th) > peak) peak = Math.abs(s.th);
      }
      if (peak > want) hi = a; else lo = a;
    }
    return Math.round((lo + hi) / 2 * 10) / 10;
  }

  // the five motions for a needle with these numbers
  function primitives(w0, zeta) {
    var swing = fieldSwingFor(OSC_SWING, OSC_HZ, w0, zeta);
    var osc = function (t) { return OSC_AT + swing * Math.sin(2 * Math.PI * OSC_HZ * t); };
    // a needle turned steadily runs behind the field by the angle at which the field's pull balances its drag;
    // the field is started that far ahead, so that the needle itself passes 12 o'clock as each plot begins
    var lag = Math.asin(Math.min(1, 2 * zeta * SPIN_RATE * RAD / w0)) / RAD;
    var spin = function (t) { return SPIN_RATE * t + lag; };
    return [
      { id: 'hold', name: 'Hold', field: FIELD.hold, says: 'The field stays where it is, and so does the needle.' },
      { id: 'move', name: 'Move', field: FIELD.move, from: 0, to: 90, at: MOVE_AT, takes: MOVE_TAKES, says: 'The field turns a quarter turn, eased, and the needle follows and settles.' },
      { id: 'spin', name: 'Spin', field: spin, rate: SPIN_RATE, lag: Math.round(lag * 10) / 10, says: 'The field turns steadily, twice round in four seconds; the needle runs a little behind it.' },
      { id: 'hover', name: 'Hover', field: FIELD.hover, centre: HOVER_AT, band: HOVER_BAND, says: 'The field idles around one direction and the needle drifts with it, inside a band.' },
      { id: 'oscillate', name: 'Oscillate', field: osc, centre: OSC_AT, swing: OSC_SWING, fieldSwing: swing, hz: OSC_HZ, says: 'The field swings to and fro once a second and the needle swings with it.' },
    ];
  }

  // The motion once it has settled into its rhythm: one PERIOD sampled `hz` times a second.
  // Returns { th, phi, om } (arrays, th and phi unwrapped) with th[0] the needle at t = 0.
  function settled(prim, w0, zeta, hz) {
    var per = Math.round(PERIOD / DT), every = Math.round(1 / (hz * DT)), n = Math.round(PERIOD * hz), LAPS = 3;
    var s = { th: prim.field(0), om: 0 };
    var th = new Array(n + 1), phi = new Array(n + 1), om = new Array(n + 1);
    var turns = prim.field(LAPS * PERIOD) - prim.field(0);   // spin has gone round a few times by the lap that is kept
    for (var i = 0; i <= (LAPS + 1) * per; i++) {            // three laps to forget the start, the fourth is kept
      var t = i * DT, kept = i - LAPS * per;
      if (kept >= 0 && kept % every === 0) { var k = kept / every; th[k] = s.th - turns; phi[k] = prim.field(t) - turns; om[k] = s.om; }
      step(s, prim.field(t), DT, w0, zeta);
    }
    return { th: th, phi: phi, om: om, hz: hz, n: n };
  }

  // ---- drawing a direction against time, the same way in the build and in the page
  // The plot is 1000 wide and 300 high; it shows Y0..Y1 degrees so that lines at 0 and 360 are not cut off.
  var Y0 = -24, Y1 = 384;
  function mod(d) { return ((d % 360) + 360) % 360; }
  function yOf(v) { return 300 - (v - Y0) / (Y1 - Y0) * 300; }
  // xs: positions across the plot, 0..1; vs: degrees. wrap: go round at 360 (the line breaks where it passes 12 o'clock)
  function pathOf(xs, vs, wrap) {
    var runs = [], run = null, prev = null;
    for (var i = 0; i < xs.length; i++) {
      var v = wrap ? mod(vs[i]) : vs[i];
      if (prev === null || (wrap && Math.abs(v - prev) > 180)) { run = []; runs.push(run); }
      run.push((xs[i] * 1000).toFixed(1) + ',' + yOf(v).toFixed(1));
      prev = v;
    }
    var d = '';
    for (var k = 0; k < runs.length; k++) if (runs[k].length > 1 || runs.length === 1) d += 'M' + runs[k].join('L');   // a lone point at a turn-over is not drawn
    return d;
  }
  // which of the five are drawn going round (only the one that keeps turning)
  function wraps(prim) { return prim.id === 'spin'; }

  // how far the needle's shadow lies from the needle, down and a little to the right, in parts of the shadow's own box (22 by 64)
  var CAST = 'translate(2.2727%, 1.875%)';

  return { CAST: CAST, WINDOW: WINDOW, PERIOD: PERIOD, DT: DT, Y0: Y0, Y1: Y1, step: step, ease: ease, mod: mod, yOf: yOf, pathOf: pathOf, wraps: wraps, primitives: primitives, settled: settled, fieldSwingFor: fieldSwingFor };
}));
