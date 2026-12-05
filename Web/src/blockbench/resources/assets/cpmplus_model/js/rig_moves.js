/*
 * CPM Plugin+ beta44: what the CPM+ IK window does with ALL the controls at once.
 *   Animar   - 'Corpo inteiro': a whole pose at the playhead (hands on the hips, guard, crouch, sitting...), and ready
 *              cycles through the whole animation (walk, run, idle, jump, squat, wave, punch, kick, cheer, dance) for
 *              a model with the player's arms and legs on IK. Sizes come from the model's own reach.
 *   Avançado - the pose of the controls: copy / paste / paste mirrored, a key on every control, poses saved by name
 *              (kept in reaches, so a pose saved on one model fits another); the chosen control's keys later or
 *              earlier round the loop, bigger or smaller, held still for a while; left and right swapped; and
 *              'Conferir IK': what is wrong with the rig or with this animation, each with its fix.
 * The body going down (crouch, the bob of a walk) is a position key on every body part: the feet's controls stay on
 * the ground and the knees bend by themselves; the hands go down with the shoulders.
 * L = the art core helpers; U / the window pieces = rig_plus; lang: cpmplus.moves.*
 */
(function (L) {
  'use strict';
  var G = L.G, M = L.core.modules.model, R = L.core.modules.rig_plus, U = R.u;
  var api = {}, RAD = Math.PI / 180, PI2 = Math.PI * 2;
  function T(k) { var a = [].slice.call(arguments); a[0] = 'cpmplus.moves.' + k; return L.t.apply(null, a); }
  function ease(u) { return u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u); }
  /** 0 before a, 1 after b, eased between */
  function ramp(u, a, b) { return ease((u - a) / (b - a)); }
  function mix(a, b, f) { return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f]; }
  function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
  function roots() { return ((G.Outliner && G.Outliner.root) || []).filter(function (g) { return g instanceof G.Group; }); }
  function preview() { try { G.Animator.preview(); } catch (e) { } U.later(); }
  /** the player's limb controls that exist: {hr, hl, fr, fl} (hand / foot, right / left) */
  function limbs() {
    var out = {};
    R.controls().forEach(function (c) {
      var li = R.limbOf(c);
      if (li) out[(li.kind === 'hand' ? 'h' : 'f') + (/left/i.test(li.src.name) ? 'l' : /right/i.test(li.src.name) ? 'r' : li.s > 0 ? 'r' : 'l')] = c;
    });
    return out;
  }
  /** a rotation / position key of a folder at the playhead */
  function gkey(anim, g, ch, v) {
    var ba = anim.getBoneAnimator(g), time = G.Timeline.time, kf = (ba[ch] || []).filter(function (k) { return Math.abs(k.time - time) < 1e-4; })[0];
    if (kf) ['x', 'y', 'z'].forEach(function (ax, i) { kf.set(ax, U.r4(v[i])); });
    else { kf = ba.createKeyframe({ x: U.r4(v[0]), y: U.r4(v[1]), z: U.r4(v[2]) }, time, ch, false, false); if (kf) kf.interpolation = 'linear'; }
    if (ba.addToTimeline) ba.addToTimeline();
  }
  function hasCh(anim, g, ch) { var ba = anim.animators && anim.animators[g.uuid]; return !!(ba && ba[ch] && ba[ch].length); }
  /** a place of a limb: a pose name of the window, or [out, up, front] px from where it rests (out = away from the body) */
  function place(c, spec) {
    var li = R.limbOf(c), pole = U.node(c.ik_pole), rest = pole ? pole.position.slice() : null;
    var S = li.kind === 'hand' ? li.src.origin : null;
    if (Array.isArray(spec)) return { tip: [c.position[0] + li.s * spec[0], c.position[1] + spec[1], c.position[2] - spec[2]], pole: rest, S: S };
    var p = R.poseOf(c, spec) || R.poseOf(c, 'rest');
    return { tip: p.tip.slice(), pole: p.pole ? p.pole.slice() : rest, abs: !!p.abs, S: S };
  }
  /**
   * from a to b round the point S: the direction turns, the distance changes evenly. A hand going from its side to
   * above the head in a straight line would pass through the shoulder, where no arm can fold to. Opposite directions
   * (down -> up) go by the front.
   */
  function arc(S, a, b, f) {
    var V = G.THREE.Vector3, o = new V().fromArray(S), da = new V().fromArray(a).sub(o), db = new V().fromArray(b).sub(o), la = da.length(), lb = db.length();
    if (la < 1e-4 || lb < 1e-4) return mix(a, b, f);
    da.divideScalar(la); db.divideScalar(lb);
    var ax = da.clone().cross(db), sn = ax.length(), ang = Math.atan2(sn, da.dot(db));
    if (sn < 0.05) { if (ang < 1) return mix(a, b, f); ax.set(1, 0, 0); if (da.clone().applyAxisAngle(ax, Math.PI / 2).z > 0) ax.negate(); } else ax.divideScalar(sn);
    return da.applyAxisAngle(ax, ang * f).multiplyScalar(la + (lb - la) * f).add(o).toArray();
  }
  function mixP(a, b, f) { return { tip: a.S ? arc(a.S, a.tip, b.tip, f) : mix(a.tip, b.tip, f), pole: a.pole && b.pole ? mix(a.pole, b.pole, f) : a.pole || b.pole, S: a.S }; }

  // =================================================================== a whole pose at the playhead
  /* h / f = both hands / feet, hr hl fr fl = one of them; dy = how far the body goes down (px); head = its turn */
  var BODY = {
    rest: {},
    hips: { h: 'hip', f: 'wide' },
    cheer: { h: 'up', f: 'wide' },
    tpose: { h: 'side' },
    guard: { h: 'guard', fl: [0.4, 0, 3], fr: [0.6, 0, -2.5], dy: 1 },
    think: { hr: 'chin', hl: 'belly' },
    salute: { hr: 'head' },
    wave: { hr: 'wave' },
    point: { hr: 'front' },
    cover: { h: 'face', dy: 0.8 },
    crouch: { h: 'knee', f: [0.8, 0, 0], dy: 3.6 },
    run: { hl: 'guard', hr: 'back', fr: 'knee', fl: [0, 1.2, -4], dy: 0.6 },
    kneel: { fl: [0.3, 0, 4], fr: [0.2, 1.2, -5.5], hl: 'knee', dy: 5 },
    sit: { f: [0.4, 1.6, 10.5], dy: 10 }
  };
  var BODIES = Object.keys(BODY);
  /** o = {pose}: a key at the playhead on every limb control (and the body's height) = that pose */
  api.body = function (o) {
    o = o || {};
    var anim = U.needAnim(), B = BODY[o.pose], lb = limbs();
    if (!anim) return U.fail(U.animWhy());
    if (!B) return U.fail(T('err.pose', o.pose));
    if (!Object.keys(lb).length) return U.fail(T('err.limbs'));
    var dy = -(B.dy || 0), jobs = Object.keys(lb).map(function (key) {
      var c = lb[key], li = R.limbOf(c), S = li.src.origin, p = place(c, B[key] || B[key.charAt(0)] || 'rest');
      var tip = p.tip.slice(), pole = p.pole && p.pole.slice();
      if (li.kind === 'hand' && !p.abs) { tip[1] += dy; if (pole) pole[1] += dy; }
      return { c: c, pole: pole, tip: U.within(tip, { x: S[0], y: S[1] + dy, z: S[2] }, R.reachOf(c), li.kind === 'foot' ? c.position[1] : null) };
    });
    M.edit(T('body.undo', T('b.' + o.pose)), { animations: [anim] }, function () {
      roots().forEach(function (g) { if (dy || hasCh(anim, g, 'position')) gkey(anim, g, 'position', [0, dy, 0]); });
      jobs.forEach(function (j) {
        U.keyAt(anim, j.c, j.tip);
        var pn = U.node(j.c.ik_pole);
        if (pn && j.pole) U.keyAt(anim, pn, j.pole);
      });
    });
    preview();
    return { pose: o.pose, controls: jobs.length, dy: dy };
  };

  // =================================================================== ready cycles
  /* K: A(limb, pose) = a place, S(limb) = where the limb starts, r(limb) = its reach. u = 0..1 through the animation.
     A cycle returns {hr, hl, fr, fl: {tip, pole}, dy}: what it leaves out rests. */
  function step(K, key, p, a, h) {   // one foot of a walk: 0 = touches the ground in front
    var r = K.A(key, 'rest'), q;
    p -= Math.floor(p);
    if (p < 0.5) return { tip: [r.tip[0], r.tip[1], r.tip[2] - a + 4 * a * p], pole: r.pole };   // on the ground, going back
    q = (p - 0.5) / 0.5;
    return { tip: [r.tip[0], r.tip[1] + h * Math.sin(Math.PI * q), r.tip[2] + a - 2 * a * ease(q)], pole: r.pole };
  }
  function swing(K, key, p, deg, bend) {   // an arm of a walk; p = its own side's foot: the arm is behind when the foot is in front
    var r = K.A(key, 'rest'), S = K.S(key), rr = K.r(key) * (1 - bend), th = deg * RAD * Math.cos(PI2 * p);
    return { tip: [r.tip[0], S[1] - rr * Math.cos(th), S[2] + rr * Math.sin(th)], pole: [r.tip[0], S[1] - rr * 0.5, S[2] + 12] };   // (the elbow points back)
  }
  /**
   * a = half a stride in leg reaches. A leg that is straight at rest only reaches a foot that far in front when the
   * hip comes down: the body is lowest when a foot touches the ground (by what the stride needs, + bob) and back up
   * when the foot passes under it.
   */
  function gait(a, h, deg, bend, bob) {
    return function (u, K) {
      var r = K.r('fr'), st = a * r, low = r - Math.sqrt(r * r - st * st) + bob;
      return { fr: step(K, 'fr', u, st, h), fl: step(K, 'fl', u + 0.5, st, h), hr: swing(K, 'hr', u, deg, bend), hl: swing(K, 'hl', u + 0.5, deg, bend), dy: -low * (0.5 + 0.5 * Math.cos(2 * PI2 * u)) };
    };
  }
  function lift(p, y) { var t = p.tip.slice(); t[1] += y; return { tip: t, pole: p.pole, S: p.S }; }
  var CYCLES = {
    walk: { len: 1, fn: gait(0.4, 2.4, 26, 0.03, 0.15) },
    run: { len: 0.6, fn: gait(0.5, 4.6, 52, 0.22, 0.4) },
    idle: { len: 3, fn: function (u, K) { var w = 0.5 - 0.5 * Math.cos(PI2 * u); return { dy: -0.3 * w, hr: mixP(K.A('hr', 'rest'), K.A('hr', 'hip'), 0.03 * w), hl: mixP(K.A('hl', 'rest'), K.A('hl', 'hip'), 0.03 * w) }; } },
    squat: { len: 1.6, fn: function (u, K) { var w = 0.5 - 0.5 * Math.cos(PI2 * u); return { dy: -3.6 * w, hr: mixP(K.A('hr', 'rest'), K.A('hr', 'front'), w), hl: mixP(K.A('hl', 'rest'), K.A('hl', 'front'), w) }; } },
    jump: { len: 1.2, fn: function (u, K) {
      var q = (u - 0.4) / 0.35, air = q > 0 && q < 1 ? 7 * 4 * q * (1 - q) : 0;
      var dy = u < 0.25 ? -3 * ease(u / 0.25) : u < 0.4 ? -3 + 3 * ease((u - 0.25) / 0.15) : u < 0.75 ? air : u < 0.87 ? -2.5 * ease((u - 0.75) / 0.12) : -2.5 * (1 - ease((u - 0.87) / 0.13));
      var w = ramp(u, 0.2, 0.42) * (1 - ramp(u, 0.62, 0.88)), tuck = air > 0 ? air + 1.5 * Math.sin(Math.PI * q) : 0;
      return { dy: dy, hr: mixP(K.A('hr', 'rest'), K.A('hr', 'up'), w), hl: mixP(K.A('hl', 'rest'), K.A('hl', 'up'), w), fr: lift(K.A('fr', 'rest'), tuck), fl: lift(K.A('fl', 'rest'), tuck) };
    } },
    wave: { len: 2, fn: function (u, K) {
      var w = ramp(u, 0, 0.2) * (1 - ramp(u, 0.8, 1)), p = mixP(K.A('hr', 'rest'), K.A('hr', 'wave'), w);
      p.tip[0] += 2.2 * w * Math.sin(PI2 * 3 * (u - 0.2) / 0.6);
      return { hr: p };
    } },
    punch: { len: 1, fn: function (u, K) {
      var w = ramp(u, 0, 0.18) * (1 - ramp(u, 0.82, 1)), hit = ramp(u, 0.36, 0.48) * (1 - ramp(u, 0.52, 0.72));
      return { dy: -1 * w, hl: mixP(K.A('hl', 'rest'), K.A('hl', 'guard'), w), hr: mixP(mixP(K.A('hr', 'rest'), K.A('hr', 'guard'), w), K.A('hr', 'front'), hit),
        fl: mixP(K.A('fl', 'rest'), place(K.c('fl'), [0.4, 0, 3]), w), fr: mixP(K.A('fr', 'rest'), place(K.c('fr'), [0.6, 0, -2.5]), w) };
    } },
    kick: { len: 1.2, fn: function (u, K) {
      var w = ramp(u, 0, 0.18) * (1 - ramp(u, 0.82, 1)), back = ramp(u, 0.2, 0.38) * (1 - ramp(u, 0.4, 0.52)), hit = ramp(u, 0.4, 0.52) * (1 - ramp(u, 0.56, 0.8));
      return { hl: mixP(K.A('hl', 'rest'), K.A('hl', 'guard'), w), hr: mixP(K.A('hr', 'rest'), K.A('hr', 'guard'), w),
        fr: mixP(mixP(K.A('fr', 'rest'), K.A('fr', 'behind'), back), K.A('fr', 'kick'), hit) };
    } },
    cheer: { len: 1.6, fn: function (u, K) {
      var w = ramp(u, 0, 0.15) * (1 - ramp(u, 0.85, 1)), pump = -1.4 * w * (0.5 - 0.5 * Math.cos(PI2 * 4 * u)), hop = 1.6 * w * Math.abs(Math.sin(PI2 * 2 * u));
      return { dy: hop, hr: lift(mixP(K.A('hr', 'rest'), K.A('hr', 'up'), w), pump), hl: lift(mixP(K.A('hl', 'rest'), K.A('hl', 'up'), w), pump), fr: lift(K.A('fr', 'rest'), hop), fl: lift(K.A('fl', 'rest'), hop) };
    } },
    dance: { len: 1.6, fn: function (u, K) {
      var sn = Math.sin(PI2 * u), a = 0.5 + 0.5 * sn;
      return { dy: -1.2 * (0.5 - 0.5 * Math.cos(2 * PI2 * u)), hr: mixP(K.A('hr', 'hip'), K.A('hr', 'up'), a), hl: mixP(K.A('hl', 'hip'), K.A('hl', 'up'), 1 - a),
        fr: mixP(K.A('fr', 'rest'), K.A('fr', 'apart'), Math.max(0, sn)), fl: mixP(K.A('fl', 'rest'), K.A('fl', 'apart'), Math.max(0, -sn)) };
    } }
  };
  var CYCLE_IDS = Object.keys(CYCLES);
  /**
   * o = {id}: the cycle through the whole selected animation, on the controls of the arms and legs and on the body's
   * height. Replaces their position keys in this animation (one undo). An animation with no length gets the cycle's.
   */
  api.cycle = function (o) {
    o = o || {};
    var C = CYCLES[o.id], anim = U.needAnim(), lb = limbs();
    if (!anim) return U.fail(U.animWhy());
    if (!C) return U.fail(T('err.cycle', o.id));
    if (!Object.keys(lb).length) return U.fail(T('err.limbs'));
    var len = anim.length || 0, grow = !(len > 0), fps = Math.max(1, anim.snapping || 20), times = [], cache = {};
    if (grow) len = C.len;
    for (var i = 0, n = Math.max(2, Math.round(len * fps)); i <= n; i++) times.push(Math.min(len, i / fps));
    // (a limb that is not on IK reads its twin's numbers, or any limb's, so the rest of the cycle still works; it gets no keys)
    var twin = { hr: 'hl', hl: 'hr', fr: 'fl', fl: 'fr' }, any = lb.hr || lb.hl || lb.fr || lb.fl;
    var pick = function (key) { return lb[key] || lb[twin[key]] || any; };
    var K = { c: pick, A: function (key, id) { return cache[key + id] || (cache[key + id] = place(pick(key), id)); },
      S: function (key) { return R.limbOf(pick(key)).src.origin; }, r: function (key) { return R.reachOf(pick(key)); } };
    var real = lb, frames = times.map(function (t) { return C.fn(len > 0 ? t / len : 0, K); }), tracks = [];
    Object.keys(real).forEach(function (key) {
      var c = real[key], li = R.limbOf(c), S = li.src.origin, reach = R.reachOf(c), pole = U.node(c.ik_pole), tv = [], pv = [];
      frames.forEach(function (f) {
        var p = f[key] || K.A(key, 'rest'), dy = f.dy || 0, tip = p.tip.slice(), pl = (p.pole || (pole ? pole.position : [0, 0, 0])).slice();
        if (li.kind === 'hand') { tip[1] += dy; pl[1] += dy; }
        tv.push(sub(U.within(tip, { x: S[0], y: S[1] + dy, z: S[2] }, reach, li.kind === 'foot' ? c.position[1] : null), c.position));
        if (pole) pv.push(sub(pl, pole.position));
      });
      tracks.push({ n: c, vals: tv });
      if (pole) tracks.push({ n: pole, vals: pv });
    });
    var dys = frames.map(function (f) { return [0, f.dy || 0, 0]; }), anyDy = dys.some(function (v) { return Math.abs(v[1]) > 1e-4; }), keys = 0;
    M.edit(T('cycle.undo', T('c.' + o.id)), { animations: [anim] }, function () {
      if (grow) anim.length = len;
      tracks.forEach(function (tr) { keys += U.setKeys(anim, tr.n, 'position', times, tr.vals, U.thin(times, tr.vals, 0.04)); });
      roots().forEach(function (g) {
        if (anyDy) keys += U.setKeys(anim, g, 'position', times, dys, U.thin(times, dys, 0.03));
        else if (hasCh(anim, g, 'position')) anim.animators[g.uuid].position.slice().forEach(function (kf) { kf.remove(); });
      });
    });
    preview();
    return { cycle: o.id, controls: Object.keys(real).length, keys: keys, length: len, message: U.quick(T('cycle.done', T('c.' + o.id), keys, U.num(len))) };
  };

  // =================================================================== any rig: a walk for any number of feet, ready moves of a control
  function frac(u) { return u - Math.floor(u); }
  function pickedControls() { var cs = R.controls(); return ((G.Outliner && G.Outliner.selected) || []).filter(function (n) { return cs.indexOf(n) >= 0; }); }
  /** where a control's chain starts, at rest */
  function startOf(c) { var g = R.chainOf(c)[0]; return g ? { x: g.origin[0], y: g.origin[1], z: g.origin[2] } : null; }
  /** the controls that look like feet: on a limb or a chain that hangs down, and not a hand of the player */
  function feet() {
    return R.controls().filter(function (c) {
      var li = R.limbOf(c), from = startOf(c);
      return R.modeOf(c) !== 'aim' && !(li && li.kind === 'hand') && from && c.position[1] < from.y - R.reachOf(c) / 3;
    });
  }
  var gn = { pattern: 'alt', stride: 6, lift: 2, dur: 1, shape: 'side', amp: 3, sdur: 2 };
  function frames(anim, dur) {
    var fps = Math.max(1, anim.snapping || 20), len = anim.length || 0, grow = !(len > 0), out = [];
    if (grow) len = Math.max(2 / fps, Math.round(dur * fps) / fps);
    for (var i = 0, n = Math.max(2, Math.round(len * fps)); i <= n; i++) out.push(Math.min(len, i / fps));
    return { times: out, len: len, grow: grow };
  }
  function putTracks(name, anim, fr, tracks) {
    var keys = 0;
    M.edit(name, { animations: [anim] }, function () {
      if (fr.grow) anim.length = fr.len;
      tracks.forEach(function (tr) { keys += U.setKeys(anim, tr.n, 'position', fr.times, tr.vals, U.thin(fr.times, tr.vals, 0.04)); });
    });
    preview();
    return keys;
  }
  /**
   * o = {controls, pattern, stride, lift, dur}: a walk on the spot for ANY number of feet (a dog, a spider, a dragon,
   * a robot). Each foot control goes back on the ground and comes forward through the air, each at its own moment.
   * The feet are read in rows from the front to the back (the model looks to -Z), left and right in each row:
   *   alt  - neighbours never move together: two legs alternate, four trot in diagonals, six go in two tripods
   *   pair - the two feet of a row together, one row after the other (a hop, a gallop)
   *   wave - one foot at a time, the others on the ground (slow and heavy)
   * Controls: the picked ones, else every control that looks like a foot. Fills the whole animation (an empty one
   * gets `dur` seconds); a foot never goes further than its leg reaches nor below where it rests.
   */
  api.gaitN = function (o) {
    o = o || {};
    var anim = U.needAnim();
    if (!anim) return U.fail(U.animWhy());
    var cs = o.controls || pickedControls();
    if (!cs.length) cs = feet();
    if (!cs.length) return U.fail(T('gn.err.feet'));
    var pat = o.pattern || gn.pattern, stride = o.stride != null ? o.stride : gn.stride, lift = o.lift != null ? o.lift : gn.lift, fr = frames(anim, o.dur || gn.dur);
    var order = cs.slice().sort(function (a, b) { return a.position[2] - b.position[2] || a.position[0] - b.position[0]; }), rows = [], tracks = [];
    order.forEach(function (c) { var r = rows[rows.length - 1]; if (r && Math.abs(r[0].position[2] - c.position[2]) < 1.5) r.push(c); else rows.push([c]); });
    var N = order.length, duty = pat === 'wave' ? Math.max(0.5, 1 - 1 / N) : 0.5;
    rows.forEach(function (row, ri) {
      row.forEach(function (c, si) {
        var ph = pat === 'pair' ? (ri % 2) * 0.5 : pat === 'wave' ? order.indexOf(c) / N : ((ri + si) % 2) * 0.5, from = startOf(c), reach = R.reachOf(c);
        tracks.push({ n: c, vals: fr.times.map(function (t) {
          var p = frac(t / fr.len + ph), v = (p - duty) / (1 - duty);
          var off = p < duty ? [0, 0, (p / duty - 0.5) * stride] : [0, lift * Math.sin(Math.PI * v), 0.5 * Math.cos(Math.PI * v) * stride];   // on the ground going back; in the air coming forward
          var place = [c.position[0], c.position[1] + off[1], c.position[2] + off[2]];
          return sub(from && reach ? U.within(place, from, reach, c.position[1]) : place, c.position);
        }) });
      });
    });
    var keys = putTracks(T('gn.undo'), anim, fr, tracks);
    return { feet: N, rows: rows.length, pattern: pat, keys: keys, length: fr.len, message: U.quick(T('gn.done', N, rows.length, keys)) };
  };
  // a ready move of a control, round where it rests: u counts turns, the result is in 'tamanho' units
  var SHAPES = {
    side: function (u) { return [Math.sin(PI2 * u), 0, 0]; },
    updown: function (u) { return [0, Math.sin(PI2 * u), 0]; },
    front: function (u) { return [0, 0, Math.sin(PI2 * u)]; },
    circle: function (u) { return [Math.sin(PI2 * u), Math.cos(PI2 * u), 0]; },
    eight: function (u) { return [Math.sin(PI2 * u), 0.5 * Math.sin(PI2 * 2 * u), 0]; },
    wag: function (u) { return [Math.sin(PI2 * u), 0.25 * (1 - Math.cos(PI2 * 2 * u)), 0]; }
  };
  var SHAPE_IDS = Object.keys(SHAPES);
  /**
   * o = {controls, shape, amp, dur}: the control goes round its resting place in that shape (a tail wags, a tentacle
   * sways, the point a head looks at walks around), `dur` seconds a turn, whole turns in the animation so it closes.
   * Controls: the picked ones, else the one chosen in the window. A chain's tip never goes further than it reaches.
   */
  api.sway = function (o) {
    o = o || {};
    var anim = U.needAnim(), cur = U.current();
    if (!anim) return U.fail(U.animWhy());
    var cs = o.controls || pickedControls();
    if (!cs.length && cur) cs = [cur];
    if (!cs.length) return U.fail(T('err.control'));
    var shape = SHAPES[o.shape || gn.shape] || SHAPES.side, amp = o.amp != null ? o.amp : gn.amp, dur = Math.max(0.1, o.dur || gn.sdur), fr = frames(anim, dur), cyc = Math.max(1, Math.round(fr.len / dur));
    var tracks = cs.map(function (c) {
      var from = R.modeOf(c) === 'aim' ? null : startOf(c), reach = from ? R.reachOf(c) : 0;
      return { n: c, vals: fr.times.map(function (t) {
        var s = shape(t / fr.len * cyc), place = [c.position[0] + s[0] * amp, c.position[1] + s[1] * amp, c.position[2] + s[2] * amp];
        return sub(from && reach ? U.within(place, from, reach) : place, c.position);
      }) };
    });
    var keys = putTracks(T('sw.undo', T('sw.' + (o.shape || gn.shape))), anim, fr, tracks);
    return { controls: cs.length, shape: o.shape || gn.shape, cycles: cyc, keys: keys, length: fr.len, message: U.quick(T('sw.done', T('sw.' + (o.shape || gn.shape)), cs.length, keys)) };
  };

  // =================================================================== the pose of the controls
  var clip = null, LIB = 'cpmplus.moves.poses';
  function lib() { try { return JSON.parse(localStorage.getItem(LIB)) || {}; } catch (e) { return {}; } }
  function legReach() { var lb = limbs(), c = lb.fr || lb.fl; return c ? R.reachOf(c) : 0; }
  /** the pose as drawn now: per control name, the tip and the pole from the start of the chain, in reaches */
  function grab() {
    var out = { v: 1, c: {}, dy: 0, leg: legReach() }, n = 0, g = roots()[0];
    R.controls().forEach(function (c) {
      var from = U.placeOf(U.node(c.ik_source)), r = R.reachOf(c) || 1, pole = U.node(c.ik_pole);
      var rel = function (x) { var p = U.placeOf(x); return [U.r4((p.x - from.x) / r), U.r4((p.y - from.y) / r), U.r4((p.z - from.z) / r)]; };
      out.c[c.name] = { t: rel(c), p: pole ? rel(pole) : null }; n++;
    });
    if (g && g.mesh.fix_position) out.dy = U.r4(g.mesh.position.y - g.mesh.fix_position.y);
    return n ? out : null;
  }
  /** keys at the playhead: the controls where the pose has them (mirror: each one takes its other side's, x flipped) */
  function put(pose, mirror, name) {
    var anim = U.needAnim(), n = 0;
    if (!anim) return U.fail(U.animWhy());
    if (!pose || !pose.c) return U.fail(T('pose.err.none'));
    var leg = legReach(), dy = pose.dy && pose.leg > 0 && leg > 0 ? pose.dy * leg / pose.leg : pose.dy || 0;
    M.edit(T('pose.undo'), { animations: [anim] }, function () {
      roots().forEach(function (g) { if (Math.abs(dy) > 1e-4 || hasCh(anim, g, 'position')) gkey(anim, g, 'position', [0, dy, 0]); });
      try { G.Animator.preview(); } catch (e) { }   // (the chains start from where the body is now)
      R.controls().forEach(function (c) {
        var e = pose.c[(mirror ? R.twinOf(c) || c : c).name];
        if (!e) return;
        var from = U.placeOf(U.node(c.ik_source)), r = R.reachOf(c) || 1, sx = mirror ? -1 : 1, pole = U.node(c.ik_pole);
        var abs = function (v) { return [from.x + v[0] * r * sx, from.y + v[1] * r, from.z + v[2] * r]; };
        U.keyAt(anim, c, abs(e.t)); n++;
        if (pole && e.p) U.keyAt(anim, pole, abs(e.p));
      });
    });
    preview();
    return { controls: n, message: U.quick(n ? T('pose.done', n) : T('pose.err.match')) };
  }
  api.copyPose = function () { clip = grab(); return clip ? { controls: Object.keys(clip.c).length, message: U.quick(T('pose.copied', Object.keys(clip.c).length)) } : U.fail(T('err.controls')); };
  api.pastePose = function (o) { return clip ? put(clip, !!(o && o.mirror)) : U.fail(T('pose.err.none')); };
  api.savePose = function (name) {
    name = String(name || '').trim();
    var p = grab(), all = lib();
    if (!name) return U.fail(T('pose.err.name'));
    if (!p) return U.fail(T('err.controls'));
    all[name] = p;
    try { localStorage.setItem(LIB, JSON.stringify(all)); } catch (e) { return U.fail(String(e)); }
    U.later();
    return { name: name, message: U.quick(T('pose.saved', name)) };
  };
  api.applyPose = function (name, mirror) { return put(lib()[name], !!mirror); };
  api.deletePose = function (name) { var all = lib(); delete all[name]; try { localStorage.setItem(LIB, JSON.stringify(all)); } catch (e) { } U.later(); return Object.keys(all); };
  api.savedPoses = function () { return Object.keys(lib()).sort(); };
  /** a key at the playhead on every control and 'lado da dobra', where it is drawn now (the pose is held from here) */
  api.keyAll = function () {
    var anim = U.needAnim(), cs = R.controls(), n = 0;
    if (!anim) return U.fail(U.animWhy());
    if (!cs.length) return U.fail(T('err.controls'));
    var at = []; cs.forEach(function (c) { at.push(c); var p = U.node(c.ik_pole); if (p) at.push(p); });
    var places = at.map(function (x) { return U.placeOf(x).toArray(); });
    M.edit(T('keyall.undo'), { animations: [anim] }, function () { at.forEach(function (x, i) { U.keyAt(anim, x, places[i]); n++; }); });
    preview();
    return { keys: n, message: U.quick(T('keyall.done', n)) };
  };

  // =================================================================== the motion of a control
  function putList(anim, n, keys, fn) {
    var ba = anim.getBoneAnimator(n);
    (ba.position || []).slice().forEach(function (kf) { kf.remove(); });
    keys.forEach(function (k) {
      var v = fn(k.v), kf = ba.createKeyframe({ x: U.r4(v[0]), y: U.r4(v[1]), z: U.r4(v[2]) }, k.time, 'position', false, false);
      if (kf) kf.interpolation = k.interpolation || 'linear';
    });
    if (ba.addToTimeline) ba.addToTimeline();
    return keys.length;
  }
  function withPole(c) { var p = U.node(c.ik_pole); return p ? [c, p] : [c]; }
  function one(o, fn) {
    var anim = U.needAnim(), c = (o && o.control) || U.current();
    if (!anim) return U.fail(U.animWhy());
    if (!c) return U.fail(T('err.control'));
    if (!U.hasKeys(anim, c)) return U.fail(T('err.nokeys', U.label(c)));
    return fn(anim, c);
  }
  /** o = {control, by}: its keys `by` seconds later (negative = earlier), round the end of the animation */
  api.shift = function (o) {
    return one(o, function (anim, c) {
      var n = 0;
      M.edit(T('shift.undo', U.label(c)), { animations: [anim] }, function () { withPole(c).forEach(function (x) { if (U.hasKeys(anim, x)) n += U.copyKeys(anim, x, x, 'position', o.by, function (v) { return v; }); }); });
      preview();
      return { keys: n, message: U.quick(T('shift.done', U.label(c), U.num(o.by))) };
    });
  };
  /** o = {control, pct}: its motion that much bigger or smaller, around the middle of its keys */
  api.amplify = function (o) {
    return one(o, function (anim, c) {
      var keys = U.keysOf(anim, c), f = o.pct / 100, m = [0, 0, 0];
      keys.forEach(function (k) { for (var d = 0; d < 3; d++) m[d] += k.v[d] / keys.length; });
      M.edit(T('amp.undo', U.label(c)), { animations: [anim] }, function () { putList(anim, c, keys, function (v) { return [m[0] + (v[0] - m[0]) * f, m[1] + (v[1] - m[1]) * f, m[2] + (v[2] - m[2]) * f]; }); });
      preview();
      return { keys: keys.length, message: U.quick(T('amp.done', U.label(c), Math.round(o.pct))) };
    });
  };
  /** o = {control, dur}: it stays where it is drawn now from the playhead for `dur` seconds (a foot that does not slide) */
  api.plant = function (o) {
    var anim = U.needAnim(), c = (o && o.control) || U.current();
    if (!anim) return U.fail(U.animWhy());
    if (!c) return U.fail(T('err.control'));
    var a = G.Timeline.time, b = Math.min(anim.length || a + o.dur, a + o.dur), at = U.placeOf(c).toArray();
    M.edit(T('plant.undo', U.label(c)), { animations: [anim] }, function () {
      ((anim.getBoneAnimator(c).position) || []).slice().forEach(function (kf) { if (kf.time > a + 1e-4 && kf.time < b - 1e-4) kf.remove(); });
      U.keyAt(anim, c, at, a); U.keyAt(anim, c, at, b);
    });
    preview();
    return { from: a, to: b, message: U.quick(T('plant.done', U.label(c), U.num(b - a))) };
  };
  /** every control takes the keys of its other side, mirrored (a walk that starts on the other foot) */
  api.swapSides = function () {
    var anim = U.needAnim(), done = {}, n = 0, flip = function (v) { return [-v[0], v[1], v[2]]; };
    if (!anim) return U.fail(U.animWhy());
    var jobs = [];
    R.controls().forEach(function (c) {
      if (done[c.uuid]) return;
      var tw = R.twinOf(c);
      if (tw) { done[tw.uuid] = 1; [[c, tw], [U.node(c.ik_pole), U.node(tw.ik_pole)]].forEach(function (pr) { if (pr[0] && pr[1]) jobs.push([pr[0], U.keysOf(anim, pr[1])], [pr[1], U.keysOf(anim, pr[0])]); }); }
      else if (Math.abs(c.position[0]) < 0.01) withPole(c).forEach(function (x) { jobs.push([x, U.keysOf(anim, x)]); });
    });
    if (!jobs.length) return U.fail(T('err.controls'));
    M.edit(T('swap.undo'), { animations: [anim] }, function () { jobs.forEach(function (j) { n += putList(anim, j[0], j[1], flip); }); });
    preview();
    return { keys: n, message: U.quick(T('swap.done', n)) };
  };

  // =================================================================== Conferir IK
  /** what is wrong with the rig and with the selected animation: [{level: 'bad' | 'warn' | 'ok', text, fixName, fix}] */
  api.check = function () {
    var anim = U.needAnim(), cs = R.controls(), out = [], V = G.THREE.Vector3;
    var item = function (level, text, fixName, fix) { out.push({ level: level, text: text, fixName: fixName || '', fix: fix || null }); };
    // ---- controls that lost their piece
    ((G.NullObject && G.NullObject.all) || []).forEach(function (n) {
      if (n.ik_target && (cs.indexOf(n) < 0 || !R.chainOf(n).length)) item('bad', T('chk.broken', n.name), T('chk.broken.fix'), function () {
        M.edit(T('chk.broken.fix'), { elements: [n], outliner: true }, function () { n.remove(); });
      });
    });
    cs = cs.filter(function (c) { return R.chainOf(c).length; });
    // ---- two controls on the same piece
    var owner = {};
    cs.forEach(function (c) { R.chainOf(c).forEach(function (g) { if (owner[g.uuid] && owner[g.uuid] !== c) item('warn', T('chk.shared', g.name, U.label(owner[g.uuid]), U.label(c))); else owner[g.uuid] = c; }); });
    // ---- a 'lado da dobra' on the limb's own line says nothing
    var rest = U.sampled(null, function (at) { at(0); return cs.map(function (c) { return U.placeOf(U.node(c.ik_source)); }); });
    cs.forEach(function (c, i) {
      var p = U.node(c.ik_pole);
      if (!p) return;
      var a = rest[i], ab = new V().fromArray(c.position).sub(a), ap = new V().fromArray(p.position).sub(a), len = ab.length();
      if (len > 1e-3 && ap.clone().cross(ab).length() / len < 0.75) item('warn', T('chk.pole', p.name, U.label(c)));
    });
    if (anim) {
      var keyed = cs.filter(function (c) { return U.hasKeys(anim, c); }), len = anim.length || 0;
      // ---- a control with no key here does nothing in this animation
      if (keyed.length) cs.forEach(function (c) {
        if (!U.hasKeys(anim, c)) item('warn', T('chk.nokey', U.label(c)), T('chk.nokey.fix'), function () { M.edit(T('chk.nokey.fix'), { animations: [anim] }, function () { U.keyAt(anim, c, c.position, 0); }); });
      });
      // ---- keys the limb cannot reach
      var far = 0;
      U.sampled(anim, function (at) {
        keyed.forEach(function (c) { if (R.modeOf(c) !== 'aim') U.keysOf(anim, c).forEach(function (k) { at(k.time); if (R.stretchNow(c) > 1.01) far++; }); });
      });
      if (far) item('warn', T('chk.far', far), T('chk.far.fix'), function () { R.fitReach({}); });
      // ---- rotation keys on a piece the IK turns: ignored (or fighting it)
      keyed.forEach(function (c) {
        var fk = R.chainOf(c).filter(function (g) { return hasCh(anim, g, 'rotation') && !(R.modeOf(c) !== 'aim' && g === U.node(c.ik_target)); });
        if (fk.length) item('warn', T('chk.fk', U.label(c), fk.map(function (g) { return g.name; }).join(', ')), T('chk.fk.fix'), function () {
          M.edit(T('chk.fk.fix'), { animations: [anim] }, function () { fk.forEach(function (g) { anim.animators[g.uuid].rotation.slice().forEach(function (kf) { kf.remove(); }); }); });
        });
      });
      // ---- a loop whose end is not its start
      if (anim.loop === 'loop' && len > 0) keyed.forEach(function (c) {
        var ks = U.keysOf(anim, c), a = ks[0].v, b = ks[ks.length - 1].v;
        if (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) > 0.05) item('warn', T('chk.loop', U.label(c)), T('chk.loop.fix'), function () {
          M.edit(T('chk.loop.fix'), { animations: [anim] }, function () { U.keyAt(anim, c, [c.position[0] + a[0], c.position[1] + a[1], c.position[2] + a[2]], len); });
        });
      });
    }
    if (!out.length) item('ok', anim ? T('chk.ok', cs.length) : T('chk.ok.rig', cs.length));
    return out;
  };

  // =================================================================== the window
  var found = null, adv = { by: 0.1, pct: 120, dur: 0.3 }, poseName = '', del = false, mirrored = false;
  api.bodyTab = function (body, ui, anim) {
    var lb = limbs(), why = !anim ? U.animWhy() : '', box;
    if (Object.keys(lb).length) {   // player-body poses and cycles: only on a model with arms / legs
      box = ui.sec(body, 'body', T('sec.body'));
      ui.chips(box, BODIES.map(function (id) { return ui.chip(T('b.' + id), false, function () { api.body({ pose: id }); }, T('body.tip'), why); }));
      box = ui.sec(body, 'cycle', T('sec.cycle'));
      box.appendChild(ui.h('p', 'cr_hint', T('cycle.hint')));
      ui.chips(box, CYCLE_IDS.map(function (id) { return ui.chip(T('c.' + id), false, function () { api.cycle({ id: id }); }, T('cycle.tip'), why); }));
    }
    // ---- any rig: the walk for any number of feet, the ready moves of a control
    var awhy = !anim ? U.animWhy() : '', set = function (k) { return function (v) { gn[k] = v; }; }, cur = U.current(), pc = pickedControls();
    box = ui.sec(body, 'sway', T('sec.sway'));
    box.appendChild(ui.h('p', 'cr_hint', T('sw.hint', pc.length > 1 ? T('gn.picked', pc.length) : cur ? U.label(cur) : '-')));
    ui.chips(box, SHAPE_IDS.map(function (id) { return ui.chip(T('sw.' + id), false, function () { api.sway({ shape: id }); }, T('sw.tip'), awhy || (pc.length || cur ? '' : T('err.control'))); }));
    box.appendChild(ui.line(T('sw.amp'), [ui.numIn(gn.amp, 0.1, 64, 0.5, set('amp'), T('f.size')), ui.numIn(gn.sdur, 0.1, 60, 0.1, set('sdur'), T('sw.dur'))], T('sw.amp.tip'), T('sw.note')));
    if (feet().length || pc.length > 1) {   // the walk for creatures: only where there are feet
      box = ui.sec(body, 'anyrig', T('sec.gait'));
      box.appendChild(ui.h('p', 'cr_hint', T('gn.hint', pc.length ? T('gn.picked', pc.length) : T('gn.auto', feet().length))));
      ui.chips(box, ['alt', 'pair', 'wave'].map(function (id) { return ui.chip(T('gn.' + id), gn.pattern === id, function () { gn.pattern = id; U.later(); }, T('gn.' + id + '.tip')); }));
      box.appendChild(ui.line(T('gn.stride'), [ui.numIn(gn.stride, 0, 64, 0.5, set('stride'), T('f.size')), ui.numIn(gn.lift, 0, 32, 0.5, set('lift'), T('gn.lift')), ui.chip(T('gn.go'), false, function () { api.gaitN({}); }, T('gn.tip'), awhy)], T('gn.tip'), T('gn.note')));
    }
  };
  api.advTab = function (body, ui, anim, cur) {
    var h = ui.h, cs = R.controls(), box, why = !anim ? U.animWhy() : !cs.length ? T('err.controls') : '';
    box = ui.sec(body, 'poses', T('sec.poses'), true, T('sec.poses.sub'));
    ui.chips(box, [
      ui.chip(T('pose.copy'), false, function () { api.copyPose(); }, T('pose.copy.tip'), cs.length ? '' : T('err.controls')),
      ui.chip(T('pose.paste'), false, function () { api.pastePose({}); }, T('pose.paste.tip'), why || (clip ? '' : T('pose.err.none'))),
      ui.chip(T('pose.pasteMirror'), false, function () { api.pastePose({ mirror: true }); }, T('pose.pasteMirror.tip'), why || (clip ? '' : T('pose.err.none'))),
      ui.chip(T('keyall'), false, function () { api.keyAll(); }, T('keyall.tip'), why)]);
    var name = h('input', 'cr_txt'); name.type = 'text'; name.placeholder = T('pose.name'); name.value = poseName;
    name.oninput = function () { poseName = name.value; }; name.onkeydown = function (e) { e.stopPropagation(); };
    box.appendChild(ui.line(T('pose.save'), [name, ui.chip(T('pose.save.go'), false, function () { if (api.savePose(poseName)) poseName = ''; }, T('pose.save.tip'), cs.length ? '' : T('err.controls'))]));
    var saved = api.savedPoses();
    if (saved.length) {
      ui.chips(box, saved.map(function (nm) {
        return ui.chip(del ? nm + ' ×' : nm, false, function () { if (del) api.deletePose(nm); else api.applyPose(nm, mirrored); }, del ? T('pose.del.tip') : T('pose.apply.tip'), del ? '' : why);
      }).concat([ui.chip(T('pose.mirrored'), mirrored, function () { mirrored = !mirrored; }, T('pose.mirrored.tip')), ui.chip(T('pose.del'), del, function () { del = !del; }, T('pose.del.tip'))]));
    }
    box = ui.sec(body, 'time', T('sec.time'), true, T('sec.time.sub'));
    var cwhy = why || (!cur ? T('err.control') : !U.hasKeys(anim, cur) ? T('err.nokeys', U.label(cur)) : '');
    var go = function (fn, w) { return ui.chip(T('go'), false, fn, '', w); };
    box.appendChild(ui.line(T('shift'), [ui.numIn(adv.by, -30, 30, 0.05, function (v) { adv.by = v; }, T('f.sec')), go(function () { api.shift({ control: cur, by: adv.by }); }, cwhy)], T('shift.tip')));
    box.appendChild(ui.line(T('amp'), [ui.numIn(adv.pct, 0, 400, 10, function (v) { adv.pct = v; }, T('f.pct')), go(function () { api.amplify({ control: cur, pct: adv.pct }); }, cwhy)], T('amp.tip'), T('amp.note')));
    box.appendChild(ui.line(T('plant'), [ui.numIn(adv.dur, 0.05, 30, 0.05, function (v) { adv.dur = v; }, T('f.sec')), go(function () { api.plant({ control: cur, dur: adv.dur }); }, why || (!cur ? T('err.control') : ''))], T('plant.tip')));
    ui.rows(box, [{ icon: 'swap_horiz', name: T('swap'), desc: T('swap.desc'), ready: !why, why: why, run: function () { api.swapSides(); } }]);
    box = ui.sec(body, 'check', T('sec.check'), true, T('sec.check.sub'));
    ui.rows(box, [{ icon: 'fact_check', name: T('chk'), desc: T('chk.desc'), ready: !!cs.length || !!((G.NullObject && G.NullObject.all) || []).length, why: T('err.controls'), run: function () { found = api.check(); } }]);
    (found || []).forEach(function (f) {
      var it = h('div', 'cr_item ' + f.level);
      it.appendChild(ui.icon(f.level === 'ok' ? 'check_circle' : f.level === 'bad' ? 'error' : 'warning'));
      it.appendChild(h('span', '', f.text));
      if (f.fix) it.appendChild(ui.chip(f.fixName, false, function () { f.fix(); preview(); found = api.check(); }));
      box.appendChild(it);
    });
  };
  api.bodies = function () { return BODIES.slice(); };
  api.cycles = function () { return CYCLE_IDS.slice(); };
  api.limbs = limbs; api.feet = feet; api.shapes = function () { return SHAPE_IDS.slice(); };
  function forget() { found = null; }
  api.install = function () { G.Blockbench.on('select_project', forget); G.Blockbench.on('select_animation', forget); };
  api.uninstall = function () { try { G.Blockbench.removeListener('select_project', forget); G.Blockbench.removeListener('select_animation', forget); } catch (e) { } };
  return api;
})
