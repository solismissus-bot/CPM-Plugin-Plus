/*
 * CPM Plugin+ beta44: the key tools of the 'Avançado' tab of the CPM+ IK window, for whoever animates by hand.
 * They work on what is picked (folders, IK controls, 'lado da dobra' / 'alvo' points) or on everything the animation
 * moves, on the channels switched on, between 'início' and 'fim' (nothing set = the whole animation).
 *   time     - reverse, there and back, shift (with a step per piece: follow-through), speed, stretch the whole
 *              animation, open / cut time at the playhead
 *   values   - exaggerate, add, mirror, freeze, swap axes, round, limit
 *   finish   - smooth, life (a tremor that closes with the loop), stop-motion, close the loop, each piece out of
 *              step, a key every N frames, the stretch redone with a curve (overshoot, anticipation, bounce, spring)
 *   formula  - a Molang expression per axis (t, u, i, n, x), written as keys
 *   check    - what the CPM export would lose or what plays wrong, each with its fix
 * They are for ANY animation, not only what this plugin's presets made: every tool reads the motion frame by frame
 * the way Blockbench plays it (smooth, bezier and step keys, Molang in a key), changes it and writes plain keys back,
 * thinned. The four that only move or scale values (add, exaggerate, mirror, swap axes) on a whole animation keep the
 * keys themselves: their times, their curve type, their handles. One undo step each.
 * L = the art core helpers; U / the window pieces = rig_plus; grid / write = anim_kit; lang: cpmplus.pro.*
 */
(function (L) {
  'use strict';
  var G = L.G, M = L.core.modules.model, R = L.core.modules.rig_plus, U = R.u;
  var api = {}, CH = ['rotation', 'position', 'scale'], PI2 = Math.PI * 2;
  function T(k) { var a = [].slice.call(arguments); a[0] = 'cpmplus.pro.' + k; return L.t.apply(null, a); }
  function kit() { return L.core.modules.anim_kit.k; }
  function preview() { try { G.Animator.preview(); } catch (e) { } U.later(); }
  function isNull(n) { return !!(G.NullObject && n instanceof G.NullObject); }
  // what the tools use when the caller gives nothing: the numbers in the tab
  var st = { rotation: true, position: true, scale: true, all: false, a: null, b: null, by: 0.1, per: 0, f: 2, f2: 2, hold: 0.25, pct: 150, x: 0, y: 0, z: 0,
    step: 5, lo: -45, hi: 45, n: 2, amp: 2, sp: 1, every: 2, frames: 2, blend: 0.25, vt: 0.2, vp: 20, curve: 'inout', axes: 'xz', fx: 'math.sin(t*360)*20', fch: 'rotation', fax: 'y' };

  // =================================================================== what, where
  function picked() {
    var out = kit().pieces();   // (several folders in animation mode: the list the Peças tab keeps)
    ((G.Outliner && G.Outliner.selected) || []).forEach(function (n) { if (isNull(n) && out.indexOf(n) < 0) out.push(n); });
    return out;
  }
  /** everything this animation has keys on (folders and controls) */
  function animated(anim) {
    return Object.keys(anim.animators || {}).map(U.node).filter(function (n) {
      return n && (n instanceof G.Group || isNull(n)) && CH.some(function (ch) { var ba = anim.animators[n.uuid]; return ba[ch] && ba[ch].length; });
    });
  }
  function targets(anim) { return st.all ? animated(anim) : picked(); }
  function span(anim, from, to) {
    var len = anim.length || 0, fps = Math.max(1, anim.snapping || 20), on = function (t) { return Math.min(len, Math.round(t * fps) / fps); };   // (on a frame)
    var a = from != null ? on(Math.max(0, from)) : 0, b = to != null ? on(Math.max(0, to)) : len;
    return b > a + 1e-6 ? [a, b] : [0, len];
  }
  function ease(u) { return u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u); }
  /** the motion at any time of the stretch: round the loop, or held at its two ends */
  function at(vals, c, t) {
    var n = vals.length - 1, f = (t - c.a) / (c.b - c.a) * n;
    f = c.loop ? ((f % n) + n) % n : Math.max(0, Math.min(n, f));
    var i = Math.min(n - 1, Math.floor(f)), u = f - i;
    return vals[i].map(function (v, d) { return v + (vals[i + 1][d] - v) * u; });
  }
  /** a key whose value is Molang text, not a number */
  function hasExpr(kf) { return (kf.data_points || []).some(function (dp) { return ['x', 'y', 'z'].some(function (ax) { return typeof dp[ax] === 'string' && dp[ax].trim() !== '' && isNaN(+dp[ax]); }); }); }
  function plain(list) { return (list || []).every(function (kf) { return (!kf.interpolation || kf.interpolation === 'linear') && !hasExpr(kf); }); }
  /** channel `ch` of `n` at each of `times` as Blockbench plays it (not as straight lines between the keys); null = no key */
  function played(anim, n, ch, times) {
    var ba = anim.animators && anim.animators[n.uuid], TL = G.Timeline, save = TL.time, rest = ch === 'scale' ? 1 : 0;
    if (!ba || !ba[ch] || !ba[ch].length) return null;
    try { return times.map(function (t) { TL.time = t; var v = ba.interpolate(ch, false); return [0, 1, 2].map(function (d) { var x = v ? +v[d] : NaN; return isFinite(x) ? x : rest; }); }); }
    finally { TL.time = save; }
  }
  /** every key of the channel through v' = s * v[perm] + c, in place: times, curve types and handles stay */
  function mapKeys(list, ch, m) {
    var AX = ['x', 'y', 'z'], same = m.perm.join() === '0,1,2' && m.s[0] === m.s[1] && m.s[1] === m.s[2] && m.c[0] === m.c[1] && m.c[1] === m.c[2];
    list.forEach(function (kf) {
      var uni = ch === 'scale' && kf.uniform;
      if (ch === 'scale' && !same) kf.uniform = false;   // (first: on a 'uniform' key Blockbench's set() writes the three axes at once)
      kf.data_points.forEach(function (dp, i) { var v = AX.map(function (ax) { return +kf.calc(uni ? 'x' : ax, i) || 0; }); AX.forEach(function (ax, d) { kf.set(ax, U.r4(m.s[d] * v[m.perm[d]] + m.c[d]), i); }); });
      ['bezier_left_value', 'bezier_right_value', 'bezier_left_time', 'bezier_right_time'].forEach(function (f) {
        var hnd = kf[f]; if (!hnd || hnd.length !== 3) return;
        var w = hnd.slice(); for (var d = 0; d < 3; d++) hnd[d] = /value/.test(f) ? m.s[d] * w[m.perm[d]] : w[m.perm[d]];
      });
    });
    return list.length;
  }
  function mean(vals) { var m = [0, 0, 0]; vals.forEach(function (v) { for (var d = 0; d < 3; d++) m[d] += v[d] / vals.length; }); return m; }

  /**
   * fn(vals, c) -> the new values (one [x, y, z] per frame of the stretch) or null (leave this channel), for every
   * channel with keys of every target. c = {ch, node, i, n, times, a, b, loop, full, rest, fps}.
   * flags = {nodes, a, b (the stretch), whole (the whole animation, whatever the stretch), chans, make (a channel without keys too),
   * dense (keep every n-th frame instead of thinning)}.
   */
  function run(id, fn, flags) {
    flags = flags || {};
    var anim = U.needAnim();
    if (!anim) return U.fail(U.animWhy());
    var ns = flags.nodes || targets(anim);
    if (!ns.length) return U.fail(T('err.pick'));
    var len = anim.length || 0, sp = flags.whole ? [0, len] : span(anim, flags.a, flags.b), times = kit().grid(anim, sp[0], sp[1]);
    if (times.length < 2) return U.fail(T('err.len'));
    var full = sp[0] < 1e-6 && sp[1] > len - 1e-6, fps = Math.max(1, anim.snapping || 20), jobs = [];
    var chans = flags.chans || CH.filter(function (ch) { return st[ch]; });
    // a part of the animation: the frame before it and the frame after it keep what they had, so nothing outside moves
    var pins = full ? [] : [sp[0] - 1 / fps, sp[1] + 1 / fps].filter(function (t) { return t > -1e-6 && t < len + 1e-6; }).map(function (t) { return Math.round(t * fps) / fps; });
    ns.forEach(function (n, i) {
      chans.forEach(function (ch) {
        if (ch !== 'position' && isNull(n)) return;              // a control has a place only
        if (ch === 'scale' && n.parent === 'root') return;        // CPM: no scale on the player's own parts
        var rest = ch === 'scale' ? 1 : 0, list = (anim.animators[n.uuid] || {})[ch] || [];
        if (!list.length && flags.make !== true && flags.make !== ch) return;
        var vals = played(anim, n, ch, times) || times.map(function () { return [rest, rest, rest]; });
        var c = { ch: ch, node: n, i: i, n: ns.length, times: times, a: sp[0], b: sp[1], loop: anim.loop === 'loop' && full, full: full, rest: rest, fps: fps };
        // only moves or scales the values, on the whole animation, no Molang in a key: the keys themselves, as they are
        if (flags.aff && full && list.length && !list.some(hasExpr)) { var m = flags.aff(vals, c); if (m) jobs.push({ n: n, ch: ch, map: m, list: list.slice() }); return; }
        var out = fn(vals, c);
        if (!out) return;
        if (!full && list.length && !plain(list)) {
          // a part of a channel with curved keys: the keys left outside would bend differently next to the new ones,
          // so the whole channel is written, the rest of it as it played
          var wt = kit().grid(anim, 0, Math.max(len, sp[1])), wv = played(anim, n, ch, wt);
          wt.forEach(function (t, k) { var q = Math.round((t - sp[0]) * fps); if (t > sp[0] - 1e-6 && t < sp[1] + 1e-6 && out[q]) wv[k] = out[q]; });
          jobs.push({ n: n, ch: ch, vals: wv, times: wt, whole: true, pins: [] });
        } else jobs.push({ n: n, ch: ch, vals: out, pins: list.length ? (played(anim, n, ch, pins) || []).map(function (v, k) { return [pins[k], v]; }) : [] });
      });
    });
    if (!jobs.length) return U.fail(T('err.keys'));
    var keys = 0;
    M.edit(T('undo', T('t.' + id)), { animations: [anim] }, function () {
      jobs.forEach(function (j) {
        if (j.map) { keys += mapKeys(j.list, j.ch, j.map); return; }
        keys += kit().write(anim, j.n, j.ch, j.times || times, j.vals, !!j.whole, flags.dense);
        var ba = anim.getBoneAnimator(j.n);
        j.pins.forEach(function (p) {
          if ((ba[j.ch] || []).some(function (kf) { return Math.abs(kf.time - p[0]) < 1e-4; })) return;
          putKey(ba, j.ch, p[0], p[1]);
        });
      });
    });
    preview();
    return { tool: id, nodes: ns.length, channels: jobs.length, keys: keys, from: sp[0], to: sp[1], message: U.quick(T('done', T('t.' + id), jobs.length, keys)) };
  }

  // =================================================================== the tools that change values
  var c1 = 1.70158, c2 = c1 * 1.525;
  var CURVES = {
    linear: function (u) { return u; },
    inout: ease,
    'in': function (u) { return u * u; },
    out: function (u) { return 1 - (1 - u) * (1 - u); },
    back: function (u) { return kit().backOut(u); },
    anticipate: function (u) { return (c1 + 1) * u * u * u - c1 * u * u; },
    both: function (u) { return u < 0.5 ? Math.pow(2 * u, 2) * ((c2 + 1) * 2 * u - c2) / 2 : (Math.pow(2 * u - 2, 2) * ((c2 + 1) * (u * 2 - 2) + c2) + 2) / 2; },
    bounce: function (u) { return kit().bounceOut(u); },
    spring: function (u) { return u <= 0 ? 0 : u >= 1 ? 1 : Math.pow(2, -10 * u) * Math.sin((u * 10 - 0.75) * (PI2 / 3)) + 1; }
  };
  var CURVE_IDS = Object.keys(CURVES);
  /*
   * The tools that only move or scale the values: (vals, c) -> {perm, s, c}, new = s * old[perm] + c per axis (null =
   * leave this channel). Written once: on the frames (viaAff) or on the keys themselves (mapKeys).
   */
  var ID = [0, 1, 2];
  var AFF = {
    amplify: function (o) { return function (v) { var m = mean(v), f = o.pct / 100; return { perm: ID, s: [f, f, f], c: m.map(function (q) { return q * (1 - f); }) }; }; },
    offset: function (o) { return function () { return { perm: ID, s: [1, 1, 1], c: [o.x, o.y, o.z] }; }; },
    flip: function () { return function (v, c) { return c.ch === 'scale' ? null : { perm: ID, s: c.ch === 'rotation' ? [1, -1, -1] : [-1, 1, 1], c: [0, 0, 0] }; }; },
    swap: function (o) { var a = 'xyz'.indexOf(o.axes.charAt(0)), b = 'xyz'.indexOf(o.axes.charAt(1)), p = ID.slice(); p[a] = b; p[b] = a; return function () { return { perm: p, s: [1, 1, 1], c: [0, 0, 0] }; }; }
  };
  function viaAff(aff) { return function (v, c) { var m = aff(v, c); return m && v.map(function (x) { return ID.map(function (d) { return m.s[d] * x[m.perm[d]] + m.c[d]; }); }); }; }
  var TOOLS = {
    reverse: function () { return function (v) { return v.slice().reverse(); }; },
    roll: function (o) { return function (v, c) { return c.times.map(function (t) { return at(v, c, t - o.by - o.per * c.i); }); }; },
    speed: function (o) { return function (v, c) { return c.times.map(function (t) { return at(v, c, c.a + (t - c.a) * o.f); }); }; },
    amplify: function (o) { return viaAff(AFF.amplify(o)); },
    offset: function (o) { return viaAff(AFF.offset(o)); },
    flip: function (o) { return viaAff(AFF.flip(o)); },
    freeze: function () { return function (v) { return v.map(function () { return v[0].slice(); }); }; },
    swap: function (o) { return viaAff(AFF.swap(o)); },
    round: function (o) { var s = Math.max(1e-3, o.step); return function (v) { return v.map(function (x) { return x.map(function (q) { return Math.round(q / s) * s; }); }); }; },
    clamp: function (o) { var lo = Math.min(o.lo, o.hi), hi = Math.max(o.lo, o.hi); return function (v) { return v.map(function (x) { return x.map(function (q) { return Math.max(lo, Math.min(hi, q)); }); }); }; },
    smooth: function (o) { return function (v, c) {
      var n = v.length - 1, cur = v;
      for (var p = 0; p < o.n; p++) cur = (function (src) {
        return src.map(function (x, i) {
          if (!c.loop && (i === 0 || i === n)) return x;           // the two ends stay where they are (a loop: they average round)
          var a = src[i === 0 ? n - 1 : i - 1], b = src[i === n ? 1 : i + 1];
          return x.map(function (q, d) { return (a[d] + 2 * q + b[d]) / 4; });
        });
      })(cur);
      return cur;
    }; },
    steps: function (o) { var k = Math.max(2, Math.round(o.frames)); return function (v) { return v.map(function (x, i) { return v[Math.floor(i / k) * k].slice(); }); }; },
    /** a tremor made of three waves with whole numbers of turns: it ends where it starts, so a loop still closes */
    noise: function (o) { return function (v, c) {
      var n = v.length - 1, amp = o.amp * (c.ch === 'rotation' ? 1 : c.ch === 'position' ? 0.15 : 0.01), cyc = Math.max(1, Math.round(o.sp * (c.b - c.a))), rnd = kit().rnd;
      return v.map(function (x, i) {
        var u = i / n, env = c.full ? 1 : Math.sin(Math.PI * u);   // a part of the animation: fades in and out, no jump at its ends
        return x.map(function (q, d) {
          var s = c.i * 9 + d * 3 + CH.indexOf(c.ch) * 31, w = 0.55 * Math.sin(PI2 * (cyc * u + rnd(s, 1))) + 0.3 * Math.sin(PI2 * (2 * cyc * u + rnd(s, 2))) + 0.15 * Math.sin(PI2 * (3 * cyc * u + rnd(s, 3)));
          return q + amp * env * w;
        });
      });
    }; },
    /** the end comes back to the start over the last `blend` seconds (a whole turn of a rotation counts as closed) */
    close: function (o) { return function (v, c) {
      var n = v.length - 1, bl = Math.max(1, Math.min(n, Math.round(o.blend * c.fps)));
      var d = [0, 1, 2].map(function (k) { var x = v[n][k] - v[0][k]; if (c.ch === 'rotation') x -= 360 * Math.round(x / 360); return x; });
      if (!d.some(function (x) { return Math.abs(x) > 1e-4; })) return null;
      return v.map(function (x, i) { var w = ease((i - (n - bl)) / bl); return x.map(function (q, k) { return q - d[k] * w; }); });
    }; },
    /** from the pose at the start of the stretch to the pose at its end, the way in between redone with a curve */
    curve: function (o) { var f = CURVES[o.curve] || ease; return function (v) { var n = v.length - 1; return v.map(function (x, i) { var w = f(i / n); return x.map(function (q, d) { return v[0][d] + (v[n][d] - v[0][d]) * w; }); }); }; },
    desync: function (o) { return function (v, c) {
      var rnd = kit().rnd, m = mean(v), by = (2 * rnd(c.i, 5) - 1) * o.vt, k = 1 + (2 * rnd(c.i, 6) - 1) * o.vp / 100;
      return c.times.map(function (t) { return at(v, c, t - by).map(function (q, d) { return m[d] + (q - m[d]) * k; }); });
    }; },
    bake: function () { return function (v) { return v; }; },
    formula: function (o) {
      var P = new G.Animator.MolangParser.constructor(), vars = {}, ax = Math.max(0, 'xyz'.indexOf(o.fax));
      P.variableHandler = function (name) { return vars[String(name).replace(/^(variable|v|query|q)\./, '')] || 0; };
      var src = String(o.fx).replace(/(^|[^\w.])(t|u|i|n|x)\b(?!\s*\()/g, '$1v.$2');   // 't' may be written bare
      return function (v, c) {
        return v.map(function (x, k) {
          vars = { t: c.times[k], u: (c.times[k] - c.a) / (c.b - c.a), i: c.i, n: c.n, x: x[ax] };
          var r = +P.parse(src), y = x.slice();
          y[ax] = r === r && isFinite(r) ? r : x[ax];
          return y;
        });
      };
    }
  };
  var TOOL_IDS = Object.keys(TOOLS);
  /** api.tool('smooth', {n: 3}): what is not given comes from the tab's numbers */
  api.tool = function (id, o) {
    if (!TOOLS[id]) return U.fail(T('err.tool', id));
    var p = {}; Object.keys(st).forEach(function (k) { p[k] = st[k]; }); Object.keys(o || {}).forEach(function (k) { p[k] = o[k]; });
    if (id === 'formula' && !String(p.fx).trim()) return U.fail(T('fx.err.empty'));
    return run(id, TOOLS[id](p), { nodes: p.nodes, a: p.a, b: p.b, aff: AFF[id] && AFF[id](p), whole: id === 'close', dense: id === 'bake' ? Math.max(1, Math.round(p.every)) : 0, make: id === 'formula' || (id === 'noise' && 'rotation'), chans: id === 'formula' ? [p.fch] : p.chans });
  };

  // =================================================================== the tools that change time (the whole animation)
  function everyKey(anim, fn) {
    Object.keys(anim.animators || {}).forEach(function (id) {
      var ba = anim.animators[id];
      Object.keys(ba.channels || { rotation: 1, position: 1, scale: 1 }).forEach(function (ch) { (ba[ch] || []).slice().forEach(function (kf) { fn(kf, ba, ch); }); });
    });
  }
  /** two keys on the same frame of the same channel: the one moved there last stays */
  function dedupe(anim) {
    var seen = {}, drop = [];
    everyKey(anim, function (kf, ba, ch) { var k = ba.uuid + ch + Math.round(kf.time * 1e4); if (seen[k]) drop.push(seen[k]); seen[k] = kf; });
    drop.forEach(function (kf) { try { kf.remove(); } catch (e) { } });
  }
  /**
   * What a time tool cannot move key by key becomes plain keys first, as it played: Molang in a key (it runs on the
   * animation's clock, not on the key's time); with `curved`, every key that is not a straight line too (a smooth key
   * bends differently when a new key lands next to it, bezier and step keys do not mirror).
   */
  function bake(anim, curved) {
    var times = kit().grid(anim, 0, anim.length || 0);
    if (times.length < 2) return;
    Object.keys(anim.animators || {}).forEach(function (id) {
      var n = U.node(id), ba = anim.animators[id];
      if (n) CH.forEach(function (ch) {
        if (curved ? !plain(ba[ch]) : (ba[ch] || []).some(hasExpr)) kit().write(anim, n, ch, times, played(anim, n, ch, times), true);
      });
    });
  }
  /** a key at `t` on every channel whose keys go from before it to after it, with what plays there; -> [{ba, ch, v}] */
  function pin(anim, t) {
    var made = [];
    Object.keys(anim.animators || {}).forEach(function (id) {
      var n = U.node(id), ba = anim.animators[id];
      if (n) CH.forEach(function (ch) {
        var list = ba[ch] || [];
        if (!list.some(function (kf) { return kf.time < t - 1e-4; }) || !list.some(function (kf) { return kf.time > t + 1e-4; })) return;
        var v = played(anim, n, ch, [t])[0];
        if (!list.some(function (kf) { return Math.abs(kf.time - t) < 1e-4; })) putKey(ba, ch, t, v);
        made.push({ ba: ba, ch: ch, v: v });
      });
    });
    return made;
  }
  /** a straight key, whatever the user's default curve type is */
  function putKey(ba, ch, t, v) { var kf = ba.createKeyframe({ x: U.r4(v[0]), y: U.r4(v[1]), z: U.r4(v[2]) }, t, ch, false, false); if (kf) { kf.interpolation = 'linear'; if (ch === 'scale') kf.uniform = false; } return kf; }
  function timeEdit(id, fn) {
    var anim = U.needAnim();
    if (!anim) return U.fail(U.animWhy());
    var fps = Math.max(1, anim.snapping || 20), snap = function (t) { return Math.round(t * fps) / fps; }, before = anim.length || 0, n = 0;
    everyKey(anim, function () { n++; });
    if (!n) return U.fail(T('err.keys'));
    var bad = null;
    M.edit(T('undo', T('t.' + id)), { animations: [anim] }, function () { bake(anim, id !== 'stretch'); bad = fn(anim, snap, snap(G.Timeline.time)) || null; if (!bad) dedupe(anim); });
    if (bad) { try { G.Undo.undo(); } catch (e) { } return U.fail(bad); }
    try { if (G.Timeline.time > anim.length) G.Timeline.setTime(anim.length); } catch (e) { }
    preview();
    return { tool: id, before: before, length: anim.length, keys: n, message: U.quick(T('time.done', T('t.' + id), R.u.num(before), R.u.num(anim.length))) };
  }
  /** o = {f2}: the whole animation that many times LONGER (2 = half the speed, 0.5 = twice as fast) */
  api.stretch = function (o) {
    var f = Math.max(0.05, (o && o.f2) || st.f2);
    return timeEdit('stretch', function (anim, snap) { everyKey(anim, function (kf) { kf.time = snap(kf.time * f); ['bezier_left_time', 'bezier_right_time'].forEach(function (h) { if (kf[h] && kf[h].length === 3) kf[h] = kf[h].map(function (q) { return q * f; }); }); }); anim.length = Math.max(1 / Math.max(1, anim.snapping || 20), snap((anim.length || 0) * f)); });
  };
  /** o = {hold}: everything after the playhead goes that much later; before it nothing changes, through the gap the pose at the playhead waits */
  api.insertTime = function (o) {
    var d = Math.max(0, (o && o.hold) || st.hold);
    return timeEdit('insert', function (anim, snap, p) {
      var cut = pin(anim, p), len = anim.length || 0;   // (a new key after the end makes Blockbench lengthen the animation by itself)
      everyKey(anim, function (kf) { if (kf.time > p + 1e-4) kf.time = snap(kf.time + d); });
      if (d > 1e-4) cut.forEach(function (c) { putKey(c.ba, c.ch, snap(p + d), c.v); });
      anim.length = snap(len + d);
    });
  };
  /** o = {hold}: that much time after the playhead goes away, with its keys; what comes after it comes earlier */
  api.cutTime = function (o) {
    var d = Math.max(0, (o && o.hold) || st.hold);
    return timeEdit('cut', function (anim, snap, p) {
      if (p + d > (anim.length || 0) + 1e-4) return T('cut.err.end');
      // what plays before the playhead stays (a key one frame before it), what plays after the cut starts as it was there
      var fr = 1 / Math.max(1, anim.snapping || 20);
      if (p > fr - 1e-6) pin(anim, snap(p - fr));
      pin(anim, snap(p + d));
      everyKey(anim, function (kf) { if (kf.time > p + 1e-4 && kf.time < p + d - 1e-4) kf.remove(); else if (kf.time >= p + d - 1e-4) kf.time = snap(kf.time - d); });
      anim.length = snap(anim.length - d);
    });
  };
  /** the animation plays to its end and comes back the same way: twice as long */
  api.pingpong = function () {
    return timeEdit('pingpong', function (anim, snap) {
      var len = anim.length || 0;
      everyKey(anim, function (kf, ba, ch) {
        if (CH.indexOf(ch) < 0 || kf.time > len - 1e-4) return;
        var cp = ba.createKeyframe({ x: kf.get('x'), y: kf.get('y'), z: kf.get('z') }, snap(2 * len - kf.time), ch, false, false);
        if (cp) { cp.interpolation = kf.interpolation; if (ch === 'scale') cp.uniform = kf.uniform; }
      });
      anim.length = snap(2 * len);
    });
  };

  // =================================================================== check (any animation, not the IK only)
  function namesOf(ns) { return ns.slice(0, 4).map(function (n) { return n.name; }).join(', ') + (ns.length > 4 ? ' +' + (ns.length - 4) : ''); }
  var SEAM = { rotation: 0.5, position: 0.05, scale: 0.01 };
  /** -> [{level: 'ok' | 'warn' | 'bad', text, fixName, fix}] */
  api.check = function () {
    var anim = U.needAnim(), out = [];
    if (!anim) return [{ level: 'bad', text: U.animWhy() }];
    var fps = Math.max(1, anim.snapping || 20), len = anim.length || 0, ns = animated(anim), snap = function (t) { return Math.round(t * fps) / fps; };
    var fixed = function (name, fn) { return function () { M.edit(T('chk.undo', name), { animations: [anim] }, fn); preview(); }; };
    var parts = ns.filter(function (n) { return n instanceof G.Group; });
    if (!ns.length) return [{ level: 'warn', text: T('chk.empty') }];
    // the format writes the number of parts of an animation in one byte
    if (parts.length > 255) out.push({ level: 'bad', text: T('chk.parts', parts.length) });
    var rs = parts.filter(function (n) { return n.parent === 'root' && U.keysOf(anim, n, 'scale').length; });
    if (rs.length) out.push({ level: 'warn', text: T('chk.rootScale', namesOf(rs)), fixName: T('chk.fix.remove'), fix: fixed(T('chk.fix.remove'), function () { rs.forEach(function (n) { anim.animators[n.uuid].scale.slice().forEach(function (kf) { kf.remove(); }); }); }) });
    var late = 0, off = 0, last = 0;
    everyKey(anim, function (kf) { last = Math.max(last, kf.time); if (kf.time > len + 1e-4) late++; if (Math.abs(kf.time * fps - Math.round(kf.time * fps)) > 1e-3) off++; });
    if (late) out.push({ level: 'warn', text: T('chk.late', late), fixName: T('chk.fix.extend'), fix: fixed(T('chk.fix.extend'), function () { anim.length = snap(last); }) });
    if (off) out.push({ level: 'warn', text: T('chk.off', off), fixName: T('chk.fix.snap'), fix: fixed(T('chk.fix.snap'), function () { everyKey(anim, function (kf) { kf.time = snap(kf.time); }); dedupe(anim); }) });
    if (anim.loop === 'loop' && len > 0) {
      var open = ns.filter(function (n) {
        return CH.some(function (ch) {
          var pl = played(anim, n, ch, [0, len]);
          if (!pl) return false;
          var a = pl[0], b = pl[1];
          return a.some(function (q, d) { var x = Math.abs(q - b[d]); if (ch === 'rotation') x = Math.abs(x - 360 * Math.round(x / 360)); return x > SEAM[ch]; });
        });
      });
      if (open.length) out.push({ level: 'warn', text: T('chk.seam', open.length, namesOf(open)), fixName: T('chk.fix.close'), fix: function () { api.tool('close', { nodes: open, chans: CH }); } });
    }
    // more than half a turn between two keys, and not whole turns (0 -> 360 is a spin somebody asked for)
    var wrapped = function (dv) { return Math.abs(dv) > 180 && Math.abs(dv - 360 * Math.round(dv / 360)) > 0.5; };
    var jump = parts.filter(function (n) {
      var ks = U.keysOf(anim, n, 'rotation');
      if (!plain(anim.animators[n.uuid].rotation)) return false;   // (curved keys or Molang: the fix would have to redo the curve; left to the animator)
      for (var i = 1; i < ks.length; i++) for (var d = 0; d < 3; d++) if (wrapped(ks[i].v[d] - ks[i - 1].v[d])) return true;
      return false;
    });
    if (jump.length) out.push({ level: 'warn', text: T('chk.jump', jump.length, namesOf(jump)), fixName: T('chk.fix.short'), fix: fixed(T('chk.fix.short'), function () {
      jump.forEach(function (n) {
        var ks = U.keysOf(anim, n, 'rotation'), tm = ks.map(function (k) { return k.time; }), vals = ks.map(function (k) { return k.v.slice(); });
        for (var i = 1; i < vals.length; i++) for (var d = 0; d < 3; d++) {
          var dv = vals[i][d] - vals[i - 1][d];
          if (wrapped(dv)) for (var turn = 360 * Math.round(dv / 360), j = i; j < vals.length; j++) vals[j][d] -= turn;
        }
        kit().write(anim, n, 'rotation', tm, vals, true, 1);
      });
    }) });
    var still = parts.filter(function (n) {   // (a control's key at rest is wanted: it says the control is used here)
      return !CH.some(function (ch) { return (anim.animators[n.uuid][ch] || []).some(hasExpr); }) && CH.every(function (ch) { var ks = U.keysOf(anim, n, ch); return ks.every(function (k) { return k.v.every(function (q, d) { return Math.abs(q - ks[0].v[d]) < 1e-4; }); }); }) &&
        CH.every(function (ch) { var ks = U.keysOf(anim, n, ch), r = ch === 'scale' ? 1 : 0; return !ks.length || ks[0].v.every(function (q) { return Math.abs(q - r) < 1e-4; }); });
    });
    if (still.length) out.push({ level: 'warn', text: T('chk.still', still.length, namesOf(still)), fixName: T('chk.fix.remove'), fix: fixed(T('chk.fix.remove'), function () {
      still.forEach(function (n) { var ba = anim.animators[n.uuid]; CH.forEach(function (ch) { (ba[ch] || []).slice().forEach(function (kf) { kf.remove(); }); }); });
    }) });
    if (!out.length) out.push({ level: 'ok', text: T('chk.ok', parts.length, ns.length - parts.length) });
    return out;
  };

  // =================================================================== the tab
  var found = null;
  api.advTab = function (body, ui, anim) {
    var h = ui.h, ns = anim ? targets(anim) : picked(), box, why = !anim ? U.animWhy() : !ns.length ? T('err.pick') : '', awhy = !anim ? U.animWhy() : '';
    var set = function (k) { return function (v) { st[k] = v; }; }, redo = function (k, v) { return function () { st[k] = v; U.later(); }; };
    var go = function (id, w) { return ui.chip(T('go'), false, function () { api.tool(id); }, '', w == null ? why : w); };
    var act = function (fn) { return ui.chip(T('go'), false, fn, '', awhy); };
    var num = function (k, min, max, step, tip) { return ui.numIn(st[k], min, max, step, set(k), tip); };
    var on = st.all ? T('on.all', ns.length) : ns.length ? T('on.picked', ns.length, namesOf(ns)) : T('on.none');
    var sp = anim ? span(anim, st.a, st.b) : null, whole = st.a == null && st.b == null;
    var where = !anim ? '' : whole ? T('span.whole', U.num(anim.length || 0)) : T('span.part', U.num(sp[0]), U.num(sp[1]));
    // ---- where the tools apply: one card, always in sight above the bands of tools
    box = h('div', 'cr_card'); box.title = T('where.tip'); body.appendChild(box);
    box.appendChild(h('b', '', T('where')));
    box.appendChild(h('p', 'cr_hint', T('hint')));
    box.appendChild(h('p', 'cr_hint', on));
    ui.chips(box, CH.map(function (ch) { return ui.chip(T('ch.' + ch), st[ch], redo(ch, !st[ch]), T('ch.tip')); }).concat([ui.chip(T('all'), st.all, redo('all', !st.all), T('all.tip'))]));
    if (anim) {
      box.appendChild(h('p', 'cr_hint', where));
      ui.chips(box, [
        ui.chip(T('span.a'), false, function () { st.a = G.Timeline.time; U.later(); }, T('span.a.tip')),
        ui.chip(T('span.b'), false, function () { st.b = G.Timeline.time; U.later(); }, T('span.b.tip')),
        ui.chip(T('span.all'), whole, function () { st.a = st.b = null; U.later(); }, T('span.all.tip'))]);
    }
    var band = function (id, key) { return ui.sec(body, id, T(key), true, T(key + '.sub')); };
    box = band('ktime', 'sec.time');
    box.appendChild(ui.line(T('t.reverse'), [go('reverse')], T('t.reverse.tip')));
    box.appendChild(ui.line(T('t.pingpong'), [act(function () { api.pingpong(); })], T('t.pingpong.tip')));
    box.appendChild(ui.line(T('t.roll'), [num('by', -30, 30, 0.05, T('roll.by')), num('per', -5, 5, 0.05, T('roll.per')), go('roll')], T('t.roll.tip')));
    box.appendChild(ui.line(T('t.speed'), [num('f', 0.1, 10, 0.25, T('f.times')), go('speed')], T('t.speed.tip'), T('speed.note')));
    box.appendChild(ui.line(T('t.stretch'), [num('f2', 0.1, 10, 0.25, T('f.times')), act(function () { api.stretch(); })], T('t.stretch.tip')));
    box.appendChild(ui.line(T('time.at'), [num('hold', 0.05, 30, 0.05, T('f.sec')), ui.chip(T('t.insert'), false, function () { api.insertTime(); }, T('t.insert.tip'), awhy), ui.chip(T('t.cut'), false, function () { api.cutTime(); }, T('t.cut.tip'), awhy)], T('time.at.tip')));
    box = band('kval', 'sec.values');
    box.appendChild(ui.line(T('t.amplify'), [num('pct', 0, 500, 10, T('f.pct')), go('amplify')], T('t.amplify.tip'), T('amplify.note')));
    box.appendChild(ui.line(T('t.offset'), [num('x', -4096, 4096, 0.5, 'X'), num('y', -4096, 4096, 0.5, 'Y'), num('z', -4096, 4096, 0.5, 'Z'), go('offset')], T('t.offset.tip')));
    box.appendChild(ui.line(T('t.round'), [num('step', 0.01, 180, 0.5, T('f.step')), go('round')], T('t.round.tip')));
    box.appendChild(ui.line(T('t.clamp'), [num('lo', -4096, 4096, 1, T('f.lo')), num('hi', -4096, 4096, 1, T('f.hi')), go('clamp')], T('t.clamp.tip')));
    box.appendChild(ui.line(T('t.flip'), [go('flip')], T('t.flip.tip')));
    box.appendChild(ui.line(T('t.freeze'), [go('freeze')], T('t.freeze.tip')));
    box.appendChild(ui.line(T('t.swap'), ['xy', 'xz', 'yz'].map(function (ax) {
      return ui.chip(T('swap.ax', ax.charAt(0).toUpperCase(), ax.charAt(1).toUpperCase()), false, function () { api.tool('swap', { axes: ax }); }, T('t.swap.tip'), why);
    }), T('t.swap.tip')));
    box = band('kfin', 'sec.finish');
    box.appendChild(ui.line(T('t.smooth'), [num('n', 1, 20, 1, T('f.force')), go('smooth')], T('t.smooth.tip')));
    box.appendChild(ui.line(T('t.noise'), [num('amp', 0.1, 90, 0.5, T('noise.amp')), num('sp', 0.25, 20, 0.25, T('noise.sp')), go('noise')], T('t.noise.tip')));
    box.appendChild(ui.line(T('t.steps'), [num('frames', 2, 20, 1, T('f.frames')), go('steps')], T('t.steps.tip')));
    box.appendChild(ui.line(T('t.close'), [num('blend', 0.05, 10, 0.05, T('f.sec')), go('close')], T('t.close.tip'), T('close.note')));
    box.appendChild(ui.line(T('t.desync'), [num('vt', 0, 10, 0.05, T('desync.vt')), num('vp', 0, 100, 5, T('desync.vp')), go('desync')], T('t.desync.tip'), T('desync.note')));
    box.appendChild(ui.line(T('t.bake'), [num('every', 1, 20, 1, T('f.frames')), go('bake')], T('t.bake.tip')));
    box.appendChild(ui.line(T('t.curve'), CURVE_IDS.map(function (id) { return ui.chip(T('cv.' + id), false, function () { api.tool('curve', { curve: id }); }, T('t.curve.tip'), why); }), T('t.curve.tip')));
    box = band('kfx', 'sec.formula');
    box.appendChild(h('p', 'cr_hint', T('fx.hint')));
    ui.chips(box, CH.map(function (ch) { return ui.chip(T('ch.' + ch), st.fch === ch, redo('fch', ch)); }).concat(['x', 'y', 'z'].map(function (ax) { return ui.chip(ax.toUpperCase(), st.fax === ax, redo('fax', ax)); })));
    var fx = h('input', 'cr_txt'); fx.type = 'text'; fx.value = st.fx; fx.spellcheck = false;
    fx.oninput = function () { st.fx = fx.value; }; fx.onkeydown = function (e) { e.stopPropagation(); };
    box.appendChild(ui.line(T('t.formula'), [fx, go('formula')], T('t.formula.tip')));
    box = ui.sec(body, 'kcheck', T('sec.check'), true, T('sec.check.sub'));
    ui.rows(box, [{ icon: 'rule', name: T('chk'), desc: T('chk.desc'), ready: !!anim, why: U.animWhy(), run: function () { found = api.check(); } }]);
    (found || []).forEach(function (f) {
      var it = h('div', 'cr_item ' + f.level);
      it.appendChild(ui.icon(f.level === 'ok' ? 'check_circle' : f.level === 'bad' ? 'error' : 'warning'));
      it.appendChild(h('span', '', f.text));
      if (f.fix) it.appendChild(ui.chip(f.fixName, false, function () { f.fix(); preview(); found = api.check(); }));
      box.appendChild(it);
    });
  };
  api.tools = function () { return TOOL_IDS.slice(); };
  api.curves = function () { return CURVE_IDS.slice(); };
  api.state = function () { return st; };
  function forget() { found = null; }
  api.install = function () { G.Blockbench.on('select_project', forget); G.Blockbench.on('select_animation', forget); };
  api.uninstall = function () { try { G.Blockbench.removeListener('select_project', forget); G.Blockbench.removeListener('select_animation', forget); } catch (e) { } };
  return api;
})
