/*
 * CPM Plugin+ beta44: the 'Peças' tab of the CPM+ IK window: ready motions and mechanisms for ANY piece. Not for the
 * player's limbs only: a book, a lantern, a door, a gear, a wing, a tail, a piece of a custom rig, the things that end
 * up inside a CPM toggle or gesture. Pick the folders, click a motion.
 *   loops     - fill the whole animation and close (the last frame = the first): pulse, hover, spin, swing, wobble,
 *               tick, flame, bounce, orbit...
 *   one-shots - start at the playhead and last 'duração': open, close, page flip, pop in, vanish, shake, drop...
 *               They start from where the piece is at that time, so they chain (open at 0 s, close at 2 s).
 *   options   - axis (auto: the hinge is read from the piece's shape and pivot), size, duration, 'em cascata' (each
 *               next picked piece starts that much later)
 *   attach    - the piece follows another one from the playhead on (the lantern goes to the hand), or stays where
 *               it is in the world while its own parent moves away (put down). Baked: CPM has no such link in game.
 *   link      - the other picked pieces repeat the first one's keys, times a factor (-1 = a gear turning against it)
 * Everything is plain keys (straight lines between them, on the animation's grid): what the CPM export writes as is.
 * Scale keys do not exist on the player's own body parts in CPM: there the scale part of a motion is left out.
 * L = the art core helpers; U / the window pieces = rig_plus; lang: cpmplus.kit.*
 */
(function (L) {
  'use strict';
  var G = L.G, M = L.core.modules.model, R = L.core.modules.rig_plus, U = R.u;
  var api = {}, PI2 = Math.PI * 2, RAD = Math.PI / 180, CH = ['rotation', 'position', 'scale'];
  var TOL = { rotation: 0.2, position: 0.02, scale: 0.004 };   // what a straight line between kept keys may miss
  function T(k) { var a = [].slice.call(arguments); a[0] = 'cpmplus.kit.' + k; return L.t.apply(null, a); }
  var OK = 'cpmplus.kit.opt', opt = { axis: '', size: 100, inv: false, dur: 1, gap: 0, factor: 1, vary: 0 };
  try { var sv = JSON.parse(localStorage.getItem(OK)) || {}; Object.keys(opt).forEach(function (k) { if (typeof sv[k] === typeof opt[k]) opt[k] = sv[k]; }); } catch (e) { }
  function setOpt(k, v) { opt[k] = v; try { localStorage.setItem(OK, JSON.stringify(opt)); } catch (e) { } U.later(); }

  // =================================================================== curves
  function ease(u) { return u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u); }
  /** passes the end a little and settles on it */
  function backOut(u) { var c = 1.70158; u = Math.min(1, Math.max(0, u)) - 1; return 1 + (c + 1) * u * u * u + c * u * u; }
  /** falls and bounces three times: 0 -> 1 */
  function bounceOut(u) {
    var n = 7.5625, d = 2.75;
    if (u < 1 / d) return n * u * u;
    if (u < 2 / d) { u -= 1.5 / d; return n * u * u + 0.75; }
    if (u < 2.5 / d) { u -= 2.25 / d; return n * u * u + 0.9375; }
    u -= 2.625 / d; return n * u * u + 0.984375;
  }
  function frac(u) { return u - Math.floor(u); }
  /** the same 'random' number (0..1) every time for piece i, use k: a recipe run twice gives the same result */
  function rnd(i, k) { var x = Math.sin((i + 1) * 127.1 + k * 311.7) * 43758.5453; return x - Math.floor(x); }
  var inEdit = false;
  /** one undo step; a function called from inside another one's step (a recipe) joins it */
  function edit(name, anim, fn) { if (inEdit) return fn(); inEdit = true; try { return M.edit(name, { animations: [anim] }, fn); } finally { inEdit = false; } }
  function say(msg) { return inEdit ? msg : U.quick(msg); }
  function add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
  function mul(a, f) { return [a[0] * f, a[1] * f, a[2] * f]; }

  // =================================================================== the motions
  /*
   * c = { k: axis index, v(x): x on the chosen axis (already with its sign), z: size (1 = normal), from: the piece's
   * values where the motion starts, o1 / o2: the two other axes }. A loop's u counts cycles (0..n), a one-shot's u
   * goes 0..1. Every function returns the key value itself.
   */
  var PRESETS = {
    // ---- loops
    pulse: { loop: 1, make: function (c) { return { scale: function (u) { var s = 1 + 0.12 * c.z * (0.5 - 0.5 * Math.cos(PI2 * u)); return [s, s, s]; } }; } },
    hover: { loop: 1, ax: 'y', make: function (c) { return { position: function (u) { return c.v(1.2 * c.z * Math.sin(PI2 * u)); } }; } },
    spin: { loop: 1, ax: 'axle', make: function (c) { return { rotation: function (u) { return c.v(360 * u); } }; } },
    hoverspin: { loop: 1, ax: 'y', make: function (c) { return { position: function (u) { return c.v(1.2 * c.z * Math.sin(PI2 * u)); }, rotation: function (u) { return c.v(360 * u); } }; } },
    swing: { loop: 1, ax: 'z', make: function (c) { return { rotation: function (u) { return c.v(14 * c.z * Math.sin(PI2 * u)); } }; } },
    sway: { loop: 1, ax: 'z', make: function (c) { return { rotation: function (u) { return c.v(c.z * (6 * Math.sin(PI2 * u) + 2.5 * Math.sin(PI2 * 3 * u + 1))); } }; } },
    wobble: { loop: 1, ax: 'y', make: function (c) { return { rotation: function (u) { var a = [0, 0, 0]; a[c.o1] = 6 * c.z * Math.sin(PI2 * u); a[c.o2] = 6 * c.z * Math.cos(PI2 * u); return a; } }; } },
    tick: { loop: 1, ax: 'z', make: function (c) { return { rotation: function (u) { var p = frac(u), q = p < 0.5 ? -1 + 2 * ease(p / 0.1) : 1 - 2 * ease((p - 0.5) / 0.1); return c.v(12 * c.z * q); } }; } },
    flame: { loop: 1, ax: 'z', make: function (c) {
      var n = function (u) { return 0.5 * Math.sin(PI2 * 2 * u) + 0.3 * Math.sin(PI2 * 5 * u + 1.3) + 0.2 * Math.sin(PI2 * 9 * u + 0.7); };
      return { scale: function (u) { var w = n(u); return [1 - 0.07 * c.z * w, 1 + 0.18 * c.z * w, 1 - 0.07 * c.z * w]; }, rotation: function (u) { return c.v(3 * c.z * Math.sin(PI2 * 3 * u + 0.4)); } };
    } },
    bounce: { loop: 1, ax: 'y', make: function (c) { return { position: function (u) { var p = frac(u); return c.v(3 * c.z * 4 * p * (1 - p)); } }; } },
    orbit: { loop: 1, ax: 'y', make: function (c) { return { position: function (u) { var a = [0, 0, 0]; a[c.o1] = 3 * c.z * Math.cos(PI2 * u); a[c.o2] = 3 * c.z * Math.sin(PI2 * u) * c.s; return a; } }; } },
    breathe: { loop: 1, ax: 'y', make: function (c) { return { scale: function (u) { var w = 0.5 - 0.5 * Math.cos(PI2 * u), a = [1 + 0.03 * c.z * w, 1 + 0.03 * c.z * w, 1 + 0.03 * c.z * w]; a[c.k] = 1 + 0.015 * c.z * w; return a; }, position: function (u) { return c.v(0.25 * c.z * (0.5 - 0.5 * Math.cos(PI2 * u))); } }; } },
    nod: { loop: 1, ax: 'x', make: function (c) { return { rotation: function (u) { return c.v(c.z * (7 * Math.sin(PI2 * u) + 1.5 * Math.sin(PI2 * 2 * u))); } }; } },
    flap: { loop: 1, ax: 'z', make: function (c) { return { rotation: function (u) { var p = frac(u); return c.v(c.z * (p < 0.35 ? 28 - 56 * ease(p / 0.35) : -28 + 56 * ease((p - 0.35) / 0.65))); } }; } },   // (down fast, up slow)
    rock: { loop: 1, ax: 'z', make: function (c) { return { rotation: function (u) { return c.v(5 * c.z * Math.sin(PI2 * u)); }, position: function (u) { return [0, 0.5 * c.z * Math.sin(PI2 * 2 * u + 1), 0]; } }; } },
    heartbeat: { loop: 1, make: function (c) { return { scale: function (u) { var p = frac(u), b = function (x) { return x > 0 && x < 1 ? Math.sin(Math.PI * x) : 0; }, s = 1 + c.z * (0.14 * b(p / 0.14) + 0.09 * b((p - 0.2) / 0.14)); return [s, s, s]; } }; } },
    shiver: { loop: 1, ax: 'z', make: function (c) { return { rotation: function (u) { var a = [0, 0, 0]; a[c.k] = 1.6 * c.z * Math.sin(PI2 * 9 * u); a[c.o1] = 1.1 * c.z * Math.sin(PI2 * 7 * u + 1); return a; } }; } },
    float8: { loop: 1, ax: 'y', make: function (c) { return { position: function (u) { var a = [0, 0, 0]; a[c.k] = 0.9 * c.z * Math.sin(PI2 * 2 * u) * c.s; a[c.o1] = 1.8 * c.z * Math.sin(PI2 * u); return a; } }; } },
    // ---- one-shots
    open: { ax: 'hinge', make: function (c) { return { rotation: function (u) { return add(c.from.rotation, c.v(90 * c.z * backOut(u))); } }; } },
    close: { ax: 'hinge', make: function (c) { return { rotation: function (u) { return mul(c.from.rotation, 1 - bounceOut(u)); } }; } },
    openclose: { ax: 'hinge', make: function (c) { return { rotation: function (u) { var w = u < 0.35 ? ease(u / 0.35) : u > 0.65 ? 1 - ease((u - 0.65) / 0.35) : 1; return add(c.from.rotation, c.v(90 * c.z * w)); } }; } },
    flip: { ax: 'hinge', make: function (c) { return { rotation: function (u) { return add(c.from.rotation, c.v(178 * c.z * ease(u))); } }; } },
    popin: { make: function (c) { return { scale: function (u) { var s = Math.max(0, backOut(u)); return [s, s, s]; } }; } },
    vanish: { make: function (c) { return { scale: function (u) { return mul(c.from.scale, u < 0.25 ? 1 + 0.12 * ease(u / 0.25) : 1.12 * (1 - ease((u - 0.25) / 0.75))); } }; } },
    shake: { ax: 'z', make: function (c) { return { rotation: function (u) { return add(c.from.rotation, c.v(14 * c.z * Math.exp(-4 * u) * Math.sin(PI2 * 5 * u) * (1 - u))); } }; } },
    drop: { ax: 'y', make: function (c) { return { position: function (u) { return add(c.from.position, c.v(8 * c.z * (1 - bounceOut(u)))); } }; } },
    slide: { ax: 'z', sign: -1, make: function (c) { return { position: function (u) { return add(c.from.position, c.v(4 * c.z * ease(u))); } }; } },
    turn: { ax: 'y', make: function (c) { return { rotation: function (u) { return add(c.from.rotation, c.v(360 * ease(u))); } }; } },
    strike: { ax: 'hinge', make: function (c) { return { rotation: function (u) {
      var a = u < 0.3 ? -18 * ease(u / 0.3) : u < 0.5 ? -18 + 88 * ease((u - 0.3) / 0.2) : 70 * (1 - ease((u - 0.5) / 0.5));
      return add(c.from.rotation, c.v(a * c.z));
    } }; } },
    jump: { ax: 'y', make: function (c) { return {
      position: function (u) { var p = (u - 0.2) / 0.6; return add(c.from.position, c.v(p > 0 && p < 1 ? 6 * c.z * 4 * p * (1 - p) : 0)); },
      scale: function (u) { var q = u < 0.2 ? Math.sin(Math.PI * u / 0.2) : u > 0.8 ? Math.sin(Math.PI * (u - 0.8) / 0.2) : 0, a = [1 + 0.08 * q, 1 + 0.08 * q, 1 + 0.08 * q]; a[c.k] = 1 - 0.16 * q; return a; }
    }; } },
    press: { ax: 'y', sign: -1, make: function (c) { return { position: function (u) { return add(c.from.position, c.v(1 * c.z * Math.sin(Math.PI * u))); } }; } },
    blink: { ax: 'y', make: function (c) { return { scale: function (u) { var a = c.from.scale.slice(); a[c.k] = c.from.scale[c.k] * (1 - 0.95 * Math.sin(Math.PI * u)); return a; } }; } },
    // (c.dir: from the middle of all the picked pieces to this one, a little up: the pieces of one thing fly apart)
    scatter: { make: function (c) { return {
      position: function (u) { var w = 1 - (1 - u) * (1 - u); return add(c.from.position, [c.dir[0] * 9 * c.z * w, c.dir[1] * 9 * c.z * w - 6 * c.z * u * u, c.dir[2] * 9 * c.z * w]); },
      rotation: function (u) { return add(c.from.rotation, [c.r[0] * 220 * u, c.r[1] * 220 * u, c.r[2] * 220 * u]); }
    }; } },
    gather: { make: function (c) { return {
      position: function (u) { var w = 1 - backOut(u); return add(c.from.position, mul(c.dir, 9 * c.z * w)); },
      rotation: function (u) { var w = 1 - ease(u); return add(c.from.rotation, [c.r[0] * 160 * w, c.r[1] * 160 * w, c.r[2] * 160 * w]); }
    }; } },
    rise: { ax: 'y', make: function (c) { return { position: function (u) { return add(c.from.position, c.v(-8 * c.z * (1 - backOut(u)))); } }; } },
    sink: { ax: 'y', make: function (c) { return { position: function (u) { return add(c.from.position, c.v(-8 * c.z * u * u)); } }; } },
    recoil: { ax: 'z', make: function (c) { return {
      position: function (u) { return add(c.from.position, c.v(2.5 * c.z * (u < 0.12 ? ease(u / 0.12) : 1 - ease((u - 0.12) / 0.88)))); },
      rotation: function (u) { var a = [0, 0, 0]; a[c.o1] = -9 * c.z * (u < 0.12 ? ease(u / 0.12) : 1 - ease((u - 0.12) / 0.88)); return add(c.from.rotation, a); }
    }; } },
    nudge: { ax: 'z', make: function (c) { return { rotation: function (u) { return add(c.from.rotation, c.v(10 * c.z * Math.sin(Math.PI * Math.min(1, u * 1.6)) * (1 - u))); } }; } },
    windup: { ax: 'y', make: function (c) { return { rotation: function (u) { return add(c.from.rotation, c.v(c.z * (u < 0.3 ? -40 * ease(u / 0.3) : -40 + 400 * ease((u - 0.3) / 0.7)))); } }; } },
    stretch: { ax: 'y', make: function (c) { return { scale: function (u) {
      var q = Math.exp(-3 * u) * Math.sin(PI2 * 2.5 * u), a = [c.from.scale[0] * (1 - 0.12 * c.z * q), c.from.scale[1] * (1 - 0.12 * c.z * q), c.from.scale[2] * (1 - 0.12 * c.z * q)];
      a[c.k] = c.from.scale[c.k] * (1 + 0.25 * c.z * q); return a;
    } }; } }
  };
  var LOOPS = Object.keys(PRESETS).filter(function (id) { return PRESETS[id].loop; }), SHOTS = Object.keys(PRESETS).filter(function (id) { return !PRESETS[id].loop; });

  // =================================================================== the pieces
  /** what Blockbench itself has picked: the folders (a picked cube = its folder), without the IK's empty tips */
  function pickedNow() {
    var top = M.selGroups(), out = top.slice();
    M.selCubes().forEach(function (c) {
      var p = c.parent;   // (picking a folder marks every cube under it: those are not other pieces, or a motion asked for a body would also go to each leg)
      if (p && p !== 'root' && out.indexOf(p) < 0 && !top.some(function (g) { return U.isUnder(c, g); })) out.push(p);
    });
    return out.filter(function (g) { return !U.isEff(g); });
  }
  /**
   * ONE folder picked for an item made of several pieces: the folders right inside it, in the list's order (a book,
   * a box of gears, a shield of plates), or the chain under it (a tail, a bell with its clapper)
   */
  function spread(g) {
    var kids = function (x) { return (x.children || []).filter(function (c) { return c instanceof G.Group && !U.isEff(c); }); }, k = kids(g), out = [g];
    if (k.length !== 1) return k.length ? k : out;
    while (k.length === 1) { out.push(k[0]); k = kids(k[0]); }
    return out;
  }
  function forItem(id, gs) { return gs.length === 1 && RECIPES[id] && RECIPES[id].need > 1 ? spread(gs[0]) : gs; }
  /*
   * In animation mode Blockbench picks ONE folder at a time (its Group.select ignores Ctrl and Shift there), and the
   * items and the key tools need several, in order. So the list is kept here: a folder clicked with Ctrl or Shift
   * held (or with 'ir juntando' on in the tab) joins the ones picked before it; a plain click starts over.
   * Only a click on ANOTHER folder counts: tools redo the selection of the same one all the time.
   */
  var list = [], lastOne = null, held = false, join = false, MOUSE = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click'];
  function onMouse(e) { held = !!(e.ctrlKey || e.metaKey || e.shiftKey); }
  function onKey() { held = false; }   // (Ctrl+Z is not a click with Ctrl)
  function onSelect() {
    var cur = pickedNow(), g = cur.length === 1 ? cur[0] : null;
    if (!G.Modes.animate || !g) list = cur;
    else if (g !== lastOne) { if (held || join) { if (list.indexOf(g) < 0) list.push(g); } else list = [g]; }
    lastOne = g;
    if (G.Modes.animate && list.length > 1) M.cubesOf(list).forEach(function (c) { if (c.mesh && c.mesh.outline) c.mesh.outline.visible = true; });   // (seen on the model too)
  }
  /** the picked folders, in the order they were picked */
  function pieces() {
    var cur = pickedNow();
    if (G.Modes.animate && cur.length === 1 && list.length > 1 && list.indexOf(cur[0]) >= 0) return list.filter(function (g) { return G.Group.all.indexOf(g) >= 0 && !U.isEff(g); });
    return cur;
  }
  function unpick() { list = []; lastOne = null; try { G.unselectAllElements(); G.updateSelection(); } catch (e) { } U.later(); }
  /**
   * the axis a piece opens around, and the side it opens to. A plate turns around one of its own edges: the one its
   * pivot sits on (a pivot on a corner or in the middle: the longer edge, as a door or the spine of a book). A stick
   * tips over: front / back when it stands, up / down when it lies. A lid opens up, a door and a lever to the front,
   * the cover of a book away from the side of the spine it is on.
   * ponytail: read in the piece's own frame at rest (cube boxes, cube turns ignored); 'Inverter' is the way out.
   */
  /** the axis a piece spins around: a flat one (a wheel, a gear, a propeller) around its axle, anything else upright (y) */
  function axleOf(g) {
    var lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9], n = 0;
    M.cubesOf([g]).forEach(function (c) { n++; for (var d = 0; d < 3; d++) { lo[d] = Math.min(lo[d], c.from[d], c.to[d]); hi[d] = Math.max(hi[d], c.from[d], c.to[d]); } });
    if (!n) return 1;
    var size = [0, 1, 2].map(function (i) { return hi[i] - lo[i]; }), by = [0, 1, 2].sort(function (a, b) { return size[a] - size[b]; });
    return size[by[0]] <= size[by[1]] * 0.5 ? by[0] : 1;
  }
  function hingeOf(g) {
    var lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9], n = 0, d;
    M.cubesOf([g]).forEach(function (c) { n++; for (d = 0; d < 3; d++) { lo[d] = Math.min(lo[d], c.from[d], c.to[d]); hi[d] = Math.max(hi[d], c.from[d], c.to[d]); } });
    if (!n) return { k: 1, s: 1 };
    var size = [0, 1, 2].map(function (i) { return Math.max(1e-3, hi[i] - lo[i]); }), c = [0, 1, 2].map(function (i) { return (lo[i] + hi[i]) / 2 - g.origin[i]; });
    var least = Math.min.apply(null, size), thin = [1, 2, 0].filter(function (i) { return size[i] <= least * 1.1; })[0];   // (a stick: y before z before x)
    var p = (thin + 1) % 3, q = (thin + 2) % 3, fp = Math.abs(c[p]) / (size[p] / 2), fq = Math.abs(c[q]) / (size[q] / 2);
    var k = fp > 0.6 && fq <= 0.6 ? q : fq > 0.6 && fp <= 0.6 ? p : size[p] >= size[q] ? p : q;
    var a = [0, 0, 0]; a[k] = 1;
    var mv = [a[1] * c[2] - a[2] * c[1], a[2] * c[0] - a[0] * c[2], a[0] * c[1] - a[1] * c[0]];   // where a positive turn takes the middle
    var s;
    if (k !== 1) s = Math.abs(mv[1]) > 1e-3 ? (mv[1] > 0 ? 1 : -1) : (mv[2] <= 0 ? 1 : -1);
    else if (Math.abs(mv[2]) >= Math.abs(mv[0]) * 0.5) s = mv[2] <= 0 ? 1 : -1;       // a door: to the front
    else {   // a cover that points to the front or the back (a book): away from the side it is on
      var side = Math.abs(c[0]) > 0.02 ? c[0] : g.origin[0] - (g.parent && g.parent !== 'root' ? g.parent.origin[0] : 0);
      s = !side || (mv[0] > 0) === (side > 0) ? 1 : -1;
    }
    return { k: k, s: s };
  }
  function grid(anim, a, b) {
    var fps = Math.max(1, anim.snapping || 20), out = [a];
    for (var i = Math.floor(a * fps + 1e-6) + 1; i / fps < b - 1e-6; i++) out.push(i / fps);
    if (b > a + 1e-6) out.push(b);
    return out;
  }
  /** the keys of one channel between the first and the last time (or all of them) become these samples, thinned */
  function write(anim, g, ch, times, vals, whole, every) {
    var ba = anim.getBoneAnimator(g), a = times[0], b = times[times.length - 1];
    (ba[ch] || []).slice().forEach(function (kf) { if (whole || (kf.time > a - 1e-4 && kf.time < b + 1e-4)) kf.remove(); });
    var keep = every ? times.map(function (t, i) { return i; }).filter(function (i) { return i % every === 0 || i === times.length - 1; }) : U.thin(times, vals, TOL[ch]);
    keep.forEach(function (i) {
      var kf = ba.createKeyframe({ x: U.r4(vals[i][0]), y: U.r4(vals[i][1]), z: U.r4(vals[i][2]) }, times[i], ch, false, false);
      if (kf) { kf.interpolation = 'linear'; if (ch === 'scale') kf.uniform = false; }   // (a straight key whatever the user's default curve type is: these values were worked out for straight lines)
    });
    if (ba.addToTimeline) ba.addToTimeline();
    return keep.length;
  }
  function names(gs) { return gs.slice(0, 4).map(function (g) { return g.name; }).join(', ') + (gs.length > 4 ? ' +' + (gs.length - 4) : ''); }
  function preview() { try { G.Animator.preview(); } catch (e) { } U.later(); }

  /**
   * o = {id, pieces, axis, size, inv, dur, gap}: the motion on every picked piece of the selected animation. What is
   * not given comes from the tab's options. A loop takes the whole animation ('dur' = about one cycle: whole cycles
   * fit, so it closes), a one-shot goes from the playhead for 'dur' seconds (the animation grows when it ends later).
   */
  api.preset = function (o) {
    o = o || {};
    var P = PRESETS[o.id], anim = U.needAnim();
    if (!P) return U.fail(T('err.preset', o.id));
    if (!anim) return U.fail(T('err.anim'));
    var gs = o.pieces || pieces();
    if (!gs.length) return U.fail(T('err.pick'));
    var size = (o.size != null ? o.size : opt.size) / 100, inv = o.inv != null ? o.inv : opt.inv, axis = o.axis != null ? o.axis : opt.axis;
    var dur = Math.max(0.05, o.dur != null ? o.dur : opt.dur), gap = Math.max(0, o.gap != null ? o.gap : opt.gap);
    var fps = Math.max(1, anim.snapping || 20), snap = function (t) { return Math.round(t * fps) / fps; };
    var len = anim.length || 0, t0 = P.loop ? 0 : snap(o.at != null ? o.at : G.Timeline.time), vr = Math.max(0, o.vary != null ? o.vary : opt.vary) / 100;
    var end = P.loop ? (len > 0 ? len : Math.max(1 / fps, snap(dur))) : Math.max(len, snap(t0 + dur + gap * (gs.length - 1)));
    var cyc = P.loop ? Math.max(1, Math.round(end / dur)) : 1, noScale = [], used = [];
    var jobs = [], mid = [0, 0, 0];
    gs.forEach(function (g) { for (var d = 0; d < 3; d++) mid[d] += g.origin[d] / gs.length; });
    gs.forEach(function (g, i) {
      var k, s;
      if (axis) { k = 'xyz'.indexOf(axis); s = 1; } else if (P.ax === 'hinge') { var hg = hingeOf(g); k = hg.k; s = hg.s; } else if (P.ax === 'axle') { k = axleOf(g); s = 1; } else { k = 'xyz'.indexOf(P.ax || 'y'); s = P.sign || 1; }
      if (inv) s = -s;
      var a = P.loop ? 0 : snap(t0 + gap * i), from = {};
      CH.forEach(function (ch) { var ks = U.keysOf(anim, g, ch); from[ch] = ks.length ? U.valueAt(ks, a) : ch === 'scale' ? [1, 1, 1] : [0, 0, 0]; });
      var dir = [g.origin[0] - mid[0], g.origin[1] - mid[1] + 0.5, g.origin[2] - mid[2]], dl = Math.sqrt(dir[0] * dir[0] + dir[1] * dir[1] + dir[2] * dir[2]);
      if (dl < 0.3) { dir = [rnd(i, 7) - 0.5, 0.6, rnd(i, 8) - 0.5]; dl = Math.sqrt(dir[0] * dir[0] + dir[1] * dir[1] + dir[2] * dir[2]); }
      var z = size * (1 + vr * (2 * rnd(i, 1) - 1)), ph = P.loop ? vr * rnd(i, 2) : 0;   // 'variar': each piece its own size and (a loop) its own moment
      var tr = P.make({ k: k, s: s, z: z, o1: (k + 1) % 3, o2: (k + 2) % 3, from: from, dir: mul(dir, 1 / dl), r: [2 * rnd(i, 3) - 1, 2 * rnd(i, 4) - 1, 2 * rnd(i, 5) - 1], v: function (x) { var q = [0, 0, 0]; q[k] = x * s; return q; } });
      var times = P.loop ? grid(anim, 0, end) : grid(anim, a, snap(a + dur));
      used.push('xyz'.charAt(k));
      Object.keys(tr).forEach(function (ch) {
        if (ch === 'scale' && g.parent === 'root') { noScale.push(g); return; }
        jobs.push({ g: g, ch: ch, times: times, vals: times.map(function (t) { return tr[ch](P.loop ? (t - gap * i) * cyc / end + ph : (t - a) / dur); }) });
      });
    });
    if (!jobs.length) return U.fail(T('err.rootScale', names(noScale)));
    var keys = 0;
    edit(T('undo', T('p.' + o.id)), anim, function () {
      if (end > len + 1e-6) anim.length = end;
      jobs.forEach(function (j) { keys += write(anim, j.g, j.ch, j.times, j.vals, !!P.loop); });
    });
    preview();
    var msg = T('done', T('p.' + o.id), gs.length, keys);
    if (noScale.length) msg += '\n' + T('note.rootScale', names(noScale));
    if (!P.loop && anim.loop === 'loop') msg += '\n' + T('note.loops');
    return { preset: o.id, pieces: gs.length, keys: keys, end: end, cycles: cyc, axes: used, noScale: noScale.length, message: say(msg) };
  };
  /** every rotation / position / scale key of the picked pieces in this animation goes */
  api.clear = function (o) {
    var anim = U.needAnim(), gs = (o && o.pieces) || pieces(), n = 0;
    if (!anim) return U.fail(T('err.anim'));
    if (!gs.length) return U.fail(T('err.pick'));
    M.edit(T('clear.undo'), { animations: [anim] }, function () {
      gs.forEach(function (g) { var ba = anim.animators && anim.animators[g.uuid]; if (ba) CH.forEach(function (ch) { (ba[ch] || []).slice().forEach(function (kf) { kf.remove(); n++; }); }); });
    });
    preview();
    return { keys: n, message: U.quick(T('clear.done', n, gs.length)) };
  };
  /** what the animation does when it ends: 'loop' (again), 'once' (back to normal), 'hold' (stays on the last frame) */
  api.loopMode = function (mode) {
    var anim = U.needAnim();
    if (!anim) return U.fail(T('err.anim'));
    if (['loop', 'once', 'hold'].indexOf(mode) < 0 || anim.loop === mode) return anim.loop;
    M.edit(T('end.undo'), { animations: [anim] }, function () { anim.loop = mode; });
    U.later();
    return anim.loop;
  };

  // =================================================================== mechanisms
  /**
   * o = {from, to: [pieces], factor, gap}: the other pieces repeat the first one's keys times `factor` (-1 = against
   * it: a gear, the other cover of a book), each `gap` seconds after the one before. In a loop the delay goes round
   * the end; in an animation that plays once the piece waits at the start and the late end is cut.
   */
  api.link = function (o) {
    o = o || {};
    var anim = U.needAnim(), sel = pieces(), src = o.from || sel[0], to = o.to || sel.slice(1);
    if (!anim) return U.fail(T('err.anim'));
    if (!src || !to.length) return U.fail(T('link.err.pick'));
    var f = o.factor != null ? o.factor : opt.factor, gap = Math.max(0, o.gap != null ? o.gap : opt.gap), len = anim.length || 0, loop = anim.loop === 'loop', keys = 0;
    var chans = CH.filter(function (ch) { return U.keysOf(anim, src, ch).length; });
    if (!chans.length) return U.fail(T('link.err.keys', src.name));
    var noScale = [];
    edit(T('link.undo', src.name), anim, function () {
      to.forEach(function (g, i) {
        var shift = gap * (i + 1);
        chans.forEach(function (ch) {
          if (ch === 'scale' && g.parent === 'root') { noScale.push(g); return; }
          var fn = ch === 'scale' ? function (v) { return v.map(function (x) { return 1 + (x - 1) * f; }); } : function (v) { return mul(v, f); };
          if (loop || !shift) { keys += U.copyKeys(anim, src, g, ch, loop ? shift : 0, fn); return; }
          var src_keys = U.keysOf(anim, src, ch), times = grid(anim, 0, len);
          keys += write(anim, g, ch, times, times.map(function (t) { return fn(U.valueAt(src_keys, Math.max(0, t - shift))); }), true);
        });
      });
    });
    preview();
    return { from: src.name, pieces: to.length, keys: keys, message: say(T('link.done', to.length, src.name, keys) + (noScale.length ? '\n' + T('note.rootScale', names(noScale)) : '')) };
  };
  /**
   * o = {piece, target, from, to}: from `from` (the playhead) to `to` (the end of the animation) the piece keeps the
   * place it has at `from` RELATIVE TO THE TARGET, whatever its own parent does; target null = relative to the world
   * (it stays where it is: put down). Rotation and position keys on the piece, one per frame, thinned.
   * ponytail: the size of scaled parents is not carried over (a piece's own scale keys stay as they are).
   */
  api.attach = function (o) {
    o = o || {};
    var anim = U.needAnim(), sel = pieces(), g = o.piece || sel[0], tg = o.target !== undefined ? o.target : sel[1] || null;
    if (!anim) return U.fail(T('err.anim'));
    if (!g) return U.fail(T('err.pick'));
    if (tg && (tg === g || U.isUnder(tg, g))) return U.fail(T('attach.err.inside', g.name));
    var fps = Math.max(1, anim.snapping || 20), a = Math.round((o.from != null ? o.from : G.Timeline.time) * fps) / fps, b = o.to != null ? o.to : anim.length || 0;
    if (b < a + 0.5 / fps) return U.fail(T('attach.err.end'));
    var THREE = G.THREE, times = grid(anim, a, b), rot = [], pos = [];
    var world = function (m) { m.updateWorldMatrix(true, false); return m.matrixWorld.clone(); };
    U.sampled(anim, function (at) {
      at(a);
      var keep = world(g.mesh);
      if (tg) keep.premultiply(world(tg.mesh).invert());   // the piece in the target's frame, at the start
      var fix = g.mesh.fix_rotation, fp = g.mesh.fix_position, p = new THREE.Vector3(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), e = new THREE.Euler();
      times.forEach(function (t) {
        at(t);
        var want = tg ? world(tg.mesh).multiply(keep) : keep.clone();
        world(g.mesh.parent).invert().multiply(want).decompose(p, q, sc);
        e.setFromQuaternion(q, fix.order);
        rot.push([(e.x - fix.x) / RAD, (e.y - fix.y) / RAD, (e.z - fix.z) / RAD]);
        pos.push([p.x - fp.x, p.y - fp.y, p.z - fp.z]);
      });
    });
    U.unwrap(rot);
    var keys = 0;
    edit(T('attach.undo', g.name), anim, function () { keys = write(anim, g, 'rotation', times, rot) + write(anim, g, 'position', times, pos); });
    preview();
    return { piece: g.name, target: tg ? tg.name : null, from: a, to: b, keys: keys, message: U.quick(tg ? T('attach.done', g.name, tg.name, keys) : T('attach.world.done', g.name, keys)) };
  };

  /**
   * o = {piece, from, to, as}: 'manter de pé'. From `from` (the playhead) on the piece keeps one turn IN THE WORLD
   * while it still goes where its parent goes: a lantern hanging from a hand that swings, a cup on a tray, a pendant,
   * a bag. Which turn: the one it was modelled with (as: 'rest', the default: a lantern hangs straight even when the
   * arm is never at rest in the cycle) or the one it has at the playhead (as: 'now'). Rotation keys on the piece, one
   * per frame, thinned; its position keys are left alone. In a loop there is no 'from here on': the whole cycle.
   */
  api.upright = function (o) {
    o = o || {};
    var anim = U.needAnim(), g = o.piece || pieces()[0];
    if (!anim) return U.fail(T('err.anim'));
    if (!g) return U.fail(T('err.pick'));
    var fps = Math.max(1, anim.snapping || 20), ref = Math.round((o.from != null ? o.from : G.Timeline.time) * fps) / fps, b = o.to != null ? o.to : anim.length || 0;
    var a = o.from == null && anim.loop === 'loop' ? 0 : ref;
    if (b < a + 0.5 / fps) return U.fail(T('attach.err.end'));
    var THREE = G.THREE, times = grid(anim, a, b), rot = [], fix = g.mesh.fix_rotation, e = new THREE.Euler();
    U.sampled(anim, function (at) {
      if (o.as === 'now') at(ref); else G.Animator.showDefaultPose(true);
      var keep = g.mesh.getWorldQuaternion(new THREE.Quaternion());
      times.forEach(function (t) {
        at(t);
        e.setFromQuaternion(g.mesh.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(keep), fix.order);
        rot.push([(e.x - fix.x) / RAD, (e.y - fix.y) / RAD, (e.z - fix.z) / RAD]);
      });
    });
    U.unwrap(rot);
    var keys = 0;
    edit(T('up.undo', g.name), anim, function () { keys = write(anim, g, 'rotation', times, rot); });
    preview();
    return { piece: g.name, from: a, to: b, keys: keys, message: say(T('up.done', g.name, keys)) };
  };

  // =================================================================== whole items in one click
  /*
   * A recipe = the ready motions above put together for one kind of thing. The ORDER the pieces are picked in says
   * what each one is (the tip of every recipe says it). need = the fewest pieces. P(id, pieces, options) = api.preset
   * (options not given = the tab's); t = where the playhead is; d = the tab's duration.
   */
  var RECIPES = {
    book: { need: 2, run: function (g, P, t, d) {   // front cover, back cover, pages (any order: the one farthest from the back cover is on top and turns first)
      // each cover opens the way its own shape says (away from the other); with an axis given: front one way, back the other.
      // The pages go with the back cover and then turn over to the front one.
      var pages = g.slice(2), ax = opt.axis, hf = hingeOf(g[0]), hb = hingeOf(g[1]), kf = ax || 'xyz'.charAt(hf.k), kb = ax || 'xyz'.charAt(hb.k), sf = ax ? 1 : hf.s, sb = ax ? -1 : hb.s;
      if (kf === kb && sf === sb) sb = -sf;
      var far = function (x) { var o = g[1].origin; return Math.hypot(x.origin[0] - o[0], x.origin[1] - o[1], x.origin[2] - o[2]); };
      pages.sort(function (x, y) { return far(y) - far(x); });
      P('open', [g[0]], { at: t, axis: kf, inv: (sf < 0) !== opt.inv, gap: 0 }); P('open', [g[1]].concat(pages), { at: t, axis: kb, inv: (sb < 0) !== opt.inv, gap: 0 });
      if (pages.length) P('flip', pages, { at: t + d + 0.2, axis: kb, inv: (sb > 0) !== opt.inv, size: 95, dur: Math.max(0.3, d * 0.7), gap: opt.gap || 0.3 });
    } },
    chest: { need: 1, run: function (g, P, t, d) {   // the lid, then what comes out of it
      P('open', [g[0]], { at: t, gap: 0 });
      if (g.length > 1) { P('rise', g.slice(1), { at: t + d * 0.5, size: 60, gap: opt.gap || 0.1 }); }
    } },
    doors: { need: 2, run: function (g, P, t) { g.forEach(function (x, i) { P('open', [x], { at: t, inv: opt.axis && i % 2 ? !opt.inv : opt.inv, gap: 0 }); }); } },   // (by itself each leaf's own hinge says the side: both to the front)
    drawer: { need: 1, run: function (g, P, t, d) { P('slide', g, { at: t }); P('slide', g, { at: t + d + 0.6 + (opt.gap || 0) * (g.length - 1), inv: !opt.inv }); } },
    lever: { need: 2, run: function (g, P, t, d) { P('strike', [g[0]], { at: t, gap: 0 }); P('open', g.slice(1), { at: t + d * 0.45, gap: opt.gap }); } },
    lantern: { need: 1, run: function (g, P) { P('swing', [g[0]], { gap: 0 }); if (g.length > 1) P('flame', g.slice(1), { dur: Math.min(opt.dur, 0.5), gap: 0, vary: Math.max(opt.vary, 30) }); } },
    gears: { need: 2, run: function (g, P) { g.forEach(function (x, i) { P('spin', [x], { inv: i % 2 ? !opt.inv : opt.inv, gap: 0 }); }); } },
    wave: { need: 2, run: function (g, P) { P('sway', g, { axis: opt.axis || 'y', gap: opt.gap || opt.dur / (g.length * 2) }); } },   // base first: a flag, a tail, a cape, hair
    wings: { need: 2, run: function (g, P) { g.forEach(function (x, i) { P('flap', [x], { inv: i % 2 ? !opt.inv : opt.inv, gap: 0 }); }); } },   // right, left (, right, left...)
    bell: { need: 2, run: function (g, P) { P('swing', [g[0]], { gap: 0 }); api.link({ from: g[0], to: g.slice(1), factor: -1.6, gap: opt.gap || 0.15 }); } },
    clock: { need: 1, run: function (g, P) { P('tick', [g[0]], { gap: 0 }); if (g.length > 1) P('spin', g.slice(1), { axis: opt.axis || 'z', gap: 0 }); } },
    gem: { need: 1, run: function (g, P) { P('hoverspin', g, {}); P('pulse', g.filter(function (x) { return x.parent !== 'root'; }), {}); } },
    eyes: { need: 1, run: function (g, P, t) { P('blink', g, { at: t, dur: 0.15, gap: 0 }); P('blink', g, { at: t + 0.3, dur: 0.15, gap: 0 }); } },
    assemble: { need: 2, run: function (g, P, t) { P('gather', g, { at: t, gap: opt.gap || 0.05 }); } },
    shatter: { need: 2, run: function (g, P, t) { P('scatter', g, { at: t, gap: 0 }); } }
  };
  var RECIPE_IDS = Object.keys(RECIPES);
  /** o = {id, pieces}: the whole thing, one undo step */
  api.recipe = function (o) {
    o = o || {};
    var rc = RECIPES[o.id], anim = U.needAnim(), gs = o.pieces || forItem(o.id, pieces());
    if (!rc) return U.fail(T('err.preset', o.id));
    if (!anim) return U.fail(T('err.anim'));
    if (gs.length < rc.need) return U.fail(T('r.err.pick', T('r.' + o.id), rc.need) + '\n' + T('r.' + o.id + '.tip'));
    var fps = Math.max(1, anim.snapping || 20), t = Math.round(G.Timeline.time * fps) / fps, steps = [], bad = null;
    var P = function (id, list, extra) { if (!list.length || bad) return; var x = { id: id, pieces: list }; Object.keys(extra || {}).forEach(function (k) { x[k] = extra[k]; }); var r = api.preset(x); if (r) steps.push(r); else bad = id; };
    edit(T('r.undo', T('r.' + o.id)), anim, function () { rc.run(gs, P, t, Math.max(0.05, opt.dur)); });
    preview();
    if (!steps.length) return null;
    var keys = steps.reduce(function (n, r) { return n + r.keys; }, 0), msg = T('r.done', T('r.' + o.id), gs.length, keys);
    if (anim.loop === 'loop' && steps.some(function (r) { return !PRESETS[r.preset].loop; })) msg += '\n' + T('note.loops');
    return { recipe: o.id, pieces: gs.length, steps: steps.map(function (r) { return r.preset; }), keys: keys, message: say(msg) };
  };

  // =================================================================== the tab
  api.tab = function (body, ui, anim) {
    var h = ui.h, gs = pieces(), box, why = !anim ? T('err.anim') : !gs.length ? T('err.pick') : '';
    body.appendChild(h('p', 'cr_hint', T('hint')));
    if (!G.Modes.animate) ui.rows(body, [{ icon: 'movie', name: T('go.animate'), desc: T('go.animate.desc'), ready: true, run: function () { G.Modes.options.animate.select(); } }]);
    else if (!anim) ui.rows(body, ['add_animation', 'cpmplus_w3animtools_recipe']);
    box = ui.sec(body, 'pick', T('sec.pick'));
    box.appendChild(h('p', 'cr_hint', gs.length ? T('picked', gs.length, gs.length > 1 ? gs.map(function (g, i) { return (i + 1) + '. ' + g.name; }).join('   ') : gs[0].name) : T('picked.none')));
    if (G.Modes.animate) {   // (in the other modes Blockbench's own Ctrl / Shift does it)
      box.appendChild(h('p', 'cr_hint', T('pick.how')));
      ui.chips(box, [ui.chip(T('pick.join'), join, function () { join = !join; U.later(); }, T('pick.join.tip')), ui.chip(T('pick.clear'), false, unpick, T('pick.clear.tip'))]);
    }
    box = ui.sec(body, 'opt', T('sec.opt'));
    ui.chips(box, [ui.chip(T('axis.auto'), !opt.axis, function () { setOpt('axis', ''); }, T('axis.tip'))].concat(['x', 'y', 'z'].map(function (k) {
      return ui.chip(T('axis', k.toUpperCase()), opt.axis === k, function () { setOpt('axis', k); }, T('axis.tip'));
    }), [ui.chip(T('inv'), opt.inv, function () { setOpt('inv', !opt.inv); }, T('inv.tip'))]));
    box.appendChild(ui.line(T('size'), ui.numIn(opt.size, 10, 400, 10, function (v) { setOpt('size', v); }), T('size.tip')));
    box.appendChild(ui.line(T('dur'), ui.numIn(opt.dur, 0.05, 60, 0.05, function (v) { setOpt('dur', v); }), T('dur.tip'), T('dur.note')));
    box.appendChild(ui.line(T('gap'), ui.numIn(opt.gap, 0, 10, 0.05, function (v) { setOpt('gap', v); }), T('gap.tip'), T('gap.note')));
    box.appendChild(ui.line(T('vary'), ui.numIn(opt.vary, 0, 100, 5, function (v) { setOpt('vary', v); }), T('vary.tip'), T('vary.note')));
    box = ui.sec(body, 'recipes', T('sec.recipes'));
    box.appendChild(h('p', 'cr_hint', T('r.hint')));
    ui.chips(box, RECIPE_IDS.map(function (id) { return ui.chip(T('r.' + id), false, function () { api.recipe({ id: id }); }, T('r.' + id + '.tip'), !anim ? T('err.anim') : forItem(id, gs).length < RECIPES[id].need ? T('r.err.pick', T('r.' + id), RECIPES[id].need) + ' ' + T('r.' + id + '.tip') : ''); }));
    var presetChips = function (ids) { return ids.map(function (id) { return ui.chip(T('p.' + id), false, function () { api.preset({ id: id }); }, T('p.' + id + '.tip'), why); }); };
    box = ui.sec(body, 'loops', T('sec.loops'));
    ui.chips(box, presetChips(LOOPS));
    box = ui.sec(body, 'shots', T('sec.shots'));
    ui.chips(box, presetChips(SHOTS));
    if (anim) {
      box.appendChild(h('p', 'cr_hint', T('end')));
      ui.chips(box, ['loop', 'hold', 'once'].map(function (m) { return ui.chip(T('end.' + m), anim.loop === m, function () { api.loopMode(m); }, T('end.' + m + '.tip')); }));
    }
    box = ui.sec(body, 'mech', T('sec.mech'));
    var g = gs[0], tg = gs[1], awhy = !anim ? T('err.anim') : !g ? T('err.pick') : '';
    ui.rows(box, [
      { icon: 'back_hand', name: g && tg ? T('attach.to', g.name, tg.name) : T('attach'), desc: T('attach.desc'), ready: !awhy && !!tg, why: awhy || T('attach.err.two'), run: function () { api.attach({ piece: g, target: tg }); } },
      { icon: 'pin_drop', name: g ? T('attach.world.one', g.name) : T('attach.world'), desc: T('attach.world.desc'), ready: !awhy, why: awhy, run: function () { api.attach({ piece: g, target: null }); } },
      { icon: 'vertical_align_center', name: g ? T('up.one', g.name) : T('up'), desc: T('up.desc'), ready: !awhy, why: awhy, run: function () { api.upright({ piece: g }); } },
      { icon: 'screen_rotation_alt', name: g ? T('up.now.one', g.name) : T('up.now'), desc: T('up.now.desc'), ready: !awhy, why: awhy, run: function () { api.upright({ piece: g, as: 'now' }); } },
      { icon: 'settings', name: g && tg ? T('link.to', g.name, gs.length - 1) : T('link'), desc: T('link.desc'), ready: !awhy && !!tg, why: awhy || T('link.err.pick'), run: function () { api.link({}); } }
    ]);
    box.appendChild(ui.line(T('factor'), ui.numIn(opt.factor, -10, 10, 0.25, function (v) { setOpt('factor', v); }), T('factor.tip'), T('factor.note')));
    ui.rows(box, [{ icon: 'backspace', name: T('clear'), desc: T('clear.desc'), ready: !why, why: why, run: function () { api.clear({}); } }]);
    box = ui.sec(body, 'more', T('sec.more'));
    ui.rows(box, ['cpmplus_w3animgen_motion', 'cpmplus_w3animtools_physics', 'cpmplus_w4anim2_wave', 'cpmplus_w34proa_curl', 'cpmplus_w3animtools_squash', 'cpmplus_w3animtools_pivot',
      'cpmplus_w4anim2_mirror', 'cpmplus_w5vis_showhide', 'cpmplus_w3animtools_gait']);
  };
  api.presets = function () { return { loops: LOOPS.slice(), shots: SHOTS.slice() }; };
  api.recipes = function () { return RECIPE_IDS.slice(); };
  /** for the Avançado tab's key tools (anim_pro.js) */
  api.install = function () { G.Blockbench.on('update_selection', onSelect); MOUSE.forEach(function (t) { document.addEventListener(t, onMouse, true); }); document.addEventListener('keydown', onKey, true); };
  api.uninstall = function () { try { G.Blockbench.removeListener('update_selection', onSelect); } catch (e) { } MOUSE.forEach(function (t) { document.removeEventListener(t, onMouse, true); }); document.removeEventListener('keydown', onKey, true); };
  api.k = { pieces: pieces, spread: spread, grid: grid, write: write, ease: ease, backOut: backOut, bounceOut: bounceOut, rnd: rnd, names: names };
  api.pieces = pieces; api.hingeOf = hingeOf; api.options = function () { return opt; };
  return api;
})
