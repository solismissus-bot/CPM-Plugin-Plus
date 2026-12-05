/*
 * CPM Plugin+ beta44: "CPM+ IK", the plugin's own window for the IK, and the IK functions that work on a control that
 * already exists (the setup itself is IkTools.java: puxar pela ponta, pés no chão, corpo inteiro, converter para IK).
 *   Montar - every setup function as a row with its name and what it is for (greyed out with the reason when it
 *            cannot run now), the controls of the model as chips, and taking the IK away keeping the motion.
 *   Animar - on the chosen control, in the selected animation:
 *       reach   - how far the tip is from where the limb ends (live), and 'arrumar': keys the limb cannot reach are
 *                 pulled back to where it can, feet below the ground are lifted
 *       poses   - 'levar a mão / o pé para': a key at the playhead with the tip on the hip, the head, forward...
 *       bend    - which way the elbow / knee points (a key on the pole); 'nos dois lados' = the other side too
 *       trail   - switches the plugin's 'Rastro das pontas' on for the tip (the line it draws through the animation)
 *       follow  - the tip follows another piece through the animation (second hand on the weapon, hand on the head)
 *       mirror  - its motion goes to the control of the other side, mirrored, at the same time or half a cycle later
 *   Ver no jogo - one click shows the model standing / walking / running / crouching / riding as the game poses it,
 *            with her own animations of that pose playing along (GamePosePreview reads window.__cpmplusPosePreview).
 *            Nothing in the project changes: the mode, the playhead and what was playing come back on 'Parar'.
 * Arms and legs are solved by this file's own solver (limbIK: a real hinge at the elbow / knee, never bends backwards,
 * the joint looks at the pole), every other chain by Blockbench's.
 * The window is plain DOM (not a Blockbench dialog or panel): it floats over the viewport, is dragged by its title,
 * remembers where it was, and follows the theme through Blockbench's CSS variables.
 * L = the art core helpers; lang: cpmplus.rig.* (the animation tools' lang file).
 */
(function (L) {
  'use strict';
  var G = L.G, M = L.core.modules.model;
  var api = {}, cleanups = [];
  var WIN = 'cpmplus_rig_win', STYLE = 'cpmplus_rig_style', POS = 'cpmplus.rig.win';
  var status = '';
  function T(k) { var a = [].slice.call(arguments); a[0] = 'cpmplus.rig.' + k; return L.t.apply(null, a); }
  function node(uuid) { return uuid ? G.OutlinerNode.uuids[uuid] : null; }
  function isUnder(n, anc) { for (var p = n && n.parent; p && p !== 'root'; p = p.parent) if (p === anc) return true; return false; }
  function quick(msg) { try { G.Blockbench.showQuickMessage(msg, 5000); } catch (e) { } status = msg; later(); return msg; }
  function fail(msg) { status = msg; later(); try { G.Blockbench.showMessageBox({ title: T('title'), message: msg }); } catch (e) { } return null; }
  /** why a function that writes keys cannot run now: the exact thing that is missing (the mode, or the animation) */
  function animWhy() { return T(G.Modes.animate ? 'err.noanim' : 'err.mode'); }
  var flash = 0;
  /** a function that is off was clicked: say why; when the reason is the mode / the animation, light up the bar that fixes it */
  function offClick(why) { if (!why) return; if (why === animWhy()) flash = Date.now(); quick(why); }
  /** a key value: 4 decimals. A float like -2.5e-9 written to a key is read back by Molang as '-2.5 * e - 9' = -9 */
  function r4(v) { return Math.round(v * 1e4) / 1e4 || 0; }
  function num(v) { return (Math.round(v * 10) / 10).toString().replace('.', T('decimal') === ',' ? ',' : '.'); }

  // =================================================================== the controls
  function controls() { return ((G.NullObject && G.NullObject.all) || []).filter(function (n) { return n.ik_target && node(n.ik_target) && node(n.ik_source); }); }
  /** the folders a control turns, from its source down to its target */
  function chainOf(ctl) {
    var src = node(ctl.ik_source), out = [];
    for (var n = node(ctl.ik_target); n && n !== 'root'; n = n.parent) { out.unshift(n); if (n === src) return out; }
    return [];
  }
  /** the control a picked thing means: the control, its pole, or a folder of its chain */
  function controlFor(n) {
    if (!n) return null;
    var all = controls();
    if (G.NullObject && n instanceof G.NullObject) return n.ik_target ? n : all.filter(function (c) { return c.ik_pole === n.uuid; })[0] || null;
    return all.filter(function (c) { return chainOf(c).indexOf(n) >= 0; })[0] || null;
  }
  function selection() { return [].concat((G.Outliner && G.Outliner.selected) || [], M.selGroups()); }
  function hasKeys(anim, n) { var ba = anim && n && anim.animators && anim.animators[n.uuid]; return !!(ba && ba.position && ba.position.length); }
  var chosen = null;   // the control picked in the window (uuid)
  /** the control the next function works on: what the selection means, else the one picked in the window */
  function current() {
    var s = selection(), c;
    for (var i = 0; i < s.length; i++) { c = controlFor(s[i]); if (c) { chosen = c.uuid; return c; } }
    c = node(chosen);
    return c && controls().indexOf(c) >= 0 ? c : null;
  }
  /** an arm or a leg of the player: {kind: 'hand' | 'foot', s: +1 / -1 (its side in x), src} */
  function limbOf(ctl) {
    var src = node(ctl.ik_source);
    if (!src || src.parent !== 'root') return null;
    var kind = /arm/i.test(src.name) ? 'hand' : /leg/i.test(src.name) ? 'foot' : null;
    if (!kind) return null;
    var x = src.origin[0];
    return { kind: kind, s: x > 0.01 ? 1 : x < -0.01 ? -1 : (/right/i.test(src.name) ? 1 : -1), src: src };
  }
  function needAnim() { return G.Modes.animate && G.Animation.selected ? G.Animation.selected : null; }

  // =================================================================== each control's own settings
  var CFG = 'cpm_ik_cfg', cfgCache = {};
  /**
   * What the control is and how it is solved: {mode: 'limb' | 'limit' | 'aim', axis: 'x' | 'y' | 'z', flip, max (degrees),
   * soft (% of the reach), bias (-100..100), fwd ([x, y, z] of the piece that looks at an 'aim' control), amount (%)}.
   * One JSON string property on the control: saved with the project, undone with it.
   */
  function cfg(ctl) {
    var s = ctl && ctl[CFG];
    if (!s) return {};
    if (!cfgCache[s]) { try { cfgCache[s] = JSON.parse(s) || {}; } catch (e) { cfgCache[s] = {}; } }
    return cfgCache[s];
  }
  function writeCfg(ctl, patch) {
    var c = {}, old = cfg(ctl), k;
    for (k in old) c[k] = old[k];
    for (k in patch) { if (patch[k] == null || patch[k] === '' || patch[k] === false || patch[k] !== patch[k]) delete c[k]; else c[k] = patch[k]; }
    ctl[CFG] = Object.keys(c).length ? JSON.stringify(c) : '';
  }
  /** o = a patch of the settings above (null / '' / false = back to the default); one undo step */
  api.setCfg = function (ctl, patch) {
    if (!ctl) return fail(T('err.control'));
    M.edit(T('cfg.undo', label(ctl)), { elements: [ctl] }, function () { writeCfg(ctl, patch); });
    reachCache = {};
    try { if (G.Modes.animate) G.Animator.preview(); } catch (e) { }
    later();
    return cfg(ctl);
  };
  /**
   * How a control is solved: 'limb' = two bones on a hinge (the player's arms and legs by themselves, any other chain
   * of two bones when asked), 'limit' = a chain whose joints have a most they bend, 'aim' = one piece that looks at
   * the control, 'native' = Blockbench's chain.
   */
  function modeOf(ctl) {
    var c = cfg(ctl), n = chainOf(ctl).length;
    if (c.mode === 'aim') return n ? 'aim' : 'native';
    if (n === 3 && (c.mode === 'limb' || (!c.mode && limbOf(ctl)))) return 'limb';
    if (c.mode === 'limit' && n >= 2) return 'limit';
    return 'native';
  }

  // =================================================================== the solvers
  var NO = {}, RAD = Math.PI / 180, origIK = null, nativeIK = false, idleIK = false;
  /** the turn `q` put on top of a bone's rest, as Blockbench's IK sample of that bone */
  function sample(out, bone, q) {
    var e = new G.THREE.Euler().setFromQuaternion(q, G.Format.euler_order);
    out[bone.uuid] = { euler: e, array: [e.x / RAD, e.y / RAD, e.z / RAD] };
  }
  /**
   * The hinge of a two-bone chain, in the upper bone's frame: {a: its axis, sg0: the way it closes when the chain is
   * straight at rest, open: it may open until the three pivots are in line}.
   * The player's arm / leg: the joint folder's own X ('dobrar membro' puts the pivot at the back of the elbow / the front
   * of the knee, so further open than at rest would be bending backwards). Any other chain: the axis asked for, else the
   * one its rest pose shows (bent at rest: across the bend; straight: the joint's own axis that is most across the bone).
   */
  function hingeOf(ctl, li, e0, t1, qF) {
    var V = G.THREE.Vector3, c = cfg(ctl), AX = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }, a;
    if (AX[c.axis]) a = new V().fromArray(AX[c.axis]).applyQuaternion(qF);
    else if (li) a = new V(1, 0, 0).applyQuaternion(qF);
    else {
      a = new V().crossVectors(e0, t1);
      if (a.length() > 0.05 * e0.length() * t1.length()) a.normalize();
      else {
        var d = t1.clone().normalize(), best = 2;
        ['x', 'y', 'z'].forEach(function (k) { var v = new V().fromArray(AX[k]).applyQuaternion(qF), dot = Math.abs(v.dot(d)); if (dot < best - 0.05) { best = dot; a = v; } });
      }
    }
    return { a: a, sg0: li && li.kind === 'foot' ? -1 : 1, open: !li };
  }
  /**
   * Two bones on a HINGE. Blockbench's solver only places the three pivots and turns each bone the shortest way to its
   * new direction: the lower bone twists on the hinge, and a limb pulled further than its rest length opens past
   * straight (bends backwards). Same contract as NullObject's displayIK (the bones are turned on top of their rest, the
   * samples are that turn):
   *   1. the hinge angle from the distance start -> control ('soft': the last part of the reach is eased, no snap);
   *   2. the whole limb is aimed so the tip is on the control;
   *   3. it is rolled about the line start -> control until the joint looks at the pole.
   * Out of reach the limb stays straight and still aims at the control (no jump).
   */
  function limbIK(get, ctl, chain) {
    var THREE = G.THREE, V = THREE.Vector3, Qn = THREE.Quaternion, c = cfg(ctl), li = limbOf(ctl), out = {};
    var U = chain[0], F = chain[1], P = chain[2], um = U.mesh, fm = F.mesh, pm = P.mesh, par = um.parent;
    var lock = ctl.lock_ik_target_rotation ? pm.getWorldQuaternion(new Qn()) : null;
    [um, fm, pm].forEach(function (m) { if (m.fix_rotation) m.rotation.copy(m.fix_rotation); });
    par.updateWorldMatrix(true, false);
    var T = par.worldToLocal(ctl.mesh.getWorldPosition(new V())).sub(um.position), D = T.length();
    var qU = um.quaternion.clone(), qF = fm.quaternion.clone();
    // (every frame gives a sample of the same bones: the export reads them as rows of one table)
    if (D < 1e-6) { if (get) { sample(out, U, new Qn()); sample(out, F, new Qn()); } return get ? out : undefined; }
    // in the upper bone's frame: the joint, the tip from the joint, the hinge axis
    var e0 = fm.position.clone(), t1 = pm.position.clone().applyQuaternion(qF), H = hingeOf(ctl, li, e0, t1, qF), a = H.a;
    var ea = e0.dot(a), ta = t1.dot(a), ep = e0.clone().addScaledVector(a, -ea), tp = t1.clone().addScaledVector(a, -ta);
    // distance^2 = A + B cos(phi0 + angle): phi0 = how the joint sits off the line at rest
    var phi0 = Math.atan2(new V().crossVectors(ep, tp).dot(a), ep.dot(tp));
    var A = (ea + ta) * (ea + ta) + ep.lengthSq() + tp.lengthSq(), B = 2 * ep.length() * tp.length();
    // the way it closes: away from the side the hinge is on (a joint on the line: an arm forwards, a knee backwards)
    var sg = (Math.abs(Math.sin(phi0)) > 0.02 ? (Math.sin(phi0) > 0 ? 1 : -1) : H.sg0) * (c.flip ? -1 : 1);
    var Dm = Math.sqrt(Math.max(0, A + B * (H.open ? 1 : Math.cos(phi0)))), soft = Math.min(0.5, Math.max(0, (+c.soft || 0) / 100));
    if (soft > 0 && Dm > 1e-6) { var da = Dm * (1 - soft); if (D > da) D = da + (Dm - da) * (1 - Math.exp(-(D - da) / (Dm - da))); }
    var psi = sg * Math.acos(Math.max(-1, Math.min(1, B > 1e-9 ? (D * D - A) / B : 1))), max = (c.max > 0 ? +c.max : 150) * RAD, th;
    if (H.open) { if (Math.abs(psi) > max) psi = sg * max; th = psi - phi0; th = Math.atan2(Math.sin(th), Math.cos(th)); }
    else { th = psi - phi0; th = Math.atan2(Math.sin(th), Math.cos(th)); if (sg * th < 0) th = 0; else if (sg * th > max) th = sg * max; }
    var qdF = new Qn().setFromAxisAngle(a, th);
    // the tip and the joint from the start, the upper bone still at rest (its parent's space)
    var v = e0.clone().add(t1.clone().applyQuaternion(qdF)).applyQuaternion(qU), w = T.clone().normalize();
    var Q = new Qn().setFromUnitVectors(v.clone().normalize(), w);
    var pole = node(ctl.ik_pole);
    if (pole) {
      var g = par.worldToLocal(pole.mesh.getWorldPosition(new V())).sub(um.position), h = e0.clone().applyQuaternion(qU).applyQuaternion(Q);
      h.addScaledVector(w, -h.dot(w)); g.addScaledVector(w, -g.dot(w));
      if (h.lengthSq() > 1e-6 && g.lengthSq() > 1e-6) Q.premultiply(new Qn().setFromAxisAngle(w, Math.atan2(new V().crossVectors(h, g).dot(w), h.dot(g))));
    }
    um.quaternion.premultiply(Q); fm.quaternion.premultiply(qdF);
    um.updateMatrixWorld();
    if (get) { sample(out, U, Q); sample(out, F, qdF); }
    if (lock) {   // the foot keeps the way it faces (as Blockbench does it)
      var r = new THREE.Euler().copy(pm.rotation);
      pm.quaternion.copy(lock).premultiply(pm.parent.getWorldQuaternion(new Qn()).invert());
      pm.updateMatrixWorld();
      r.x = pm.rotation.x - r.x; r.y = pm.rotation.y - r.y; r.z = pm.rotation.z - r.z;
      if (get) out[P.uuid] = { euler: r, array: [r.x / RAD, r.y / RAD, r.z / RAD] };
    }
    return get ? out : undefined;
  }
  /**
   * 'Olhar para': ONE piece turns (the shortest way from its rest) until the side of it called `fwd` points at the
   * control. amount = how much of that turn it does (a head that only half follows), max = the most it turns.
   */
  function aimIK(get, ctl, bone) {
    var THREE = G.THREE, V = THREE.Vector3, Qn = THREE.Quaternion, c = cfg(ctl), m = bone.mesh, par = m.parent, out = {}, Q = new Qn();
    if (m.fix_rotation) m.rotation.copy(m.fix_rotation);
    par.updateWorldMatrix(true, false);
    var d = par.worldToLocal(ctl.mesh.getWorldPosition(new V())).sub(m.position);
    if (d.lengthSq() > 1e-8) {
      var f = new V().fromArray(c.fwd || [0, 0, -1]).applyQuaternion(m.quaternion).normalize();
      Q.setFromUnitVectors(f, d.normalize());
      var ang = 2 * Math.acos(Math.min(1, Math.abs(Q.w))), k = c.amount == null ? 1 : Math.max(0, Math.min(1, c.amount / 100));
      if (c.max > 0 && ang * k > c.max * RAD) k = c.max * RAD / ang;
      if (k < 1) Q = new Qn().slerp(Q, k);
      m.quaternion.premultiply(Q); m.updateMatrixWorld();
    }
    if (get) sample(out, bone, Q);
    return get ? out : undefined;
  }
  /**
   * A chain (tail, tentacle, neck, a leg of three bones) whose joints each have a MOST they bend from their rest
   * (max, 45 degrees when not given), so it curls instead of folding on itself. bias: which end gives first
   * (+ = the tip bends more and the base stays, - = the base swings and the tip stays stiff).
   * Cyclic coordinate descent on the chain's own numbers (no scene updates while it iterates).
   */
  function limitIK(get, ctl, chain) {
    var THREE = G.THREE, V = THREE.Vector3, Qn = THREE.Quaternion, c = cfg(ctl), k = chain.length - 1, out = {};
    var lock = ctl.lock_ik_target_rotation ? chain[k].mesh.getWorldQuaternion(new Qn()) : null;
    chain.forEach(function (b) { if (b.mesh.fix_rotation) b.mesh.rotation.copy(b.mesh.fix_rotation); });
    var root = chain[0].mesh, par = root.parent;
    par.updateWorldMatrix(true, false);
    var T = par.worldToLocal(ctl.mesh.getWorldPosition(new V()));
    var p = chain.map(function (b) { return b.mesh.position.clone(); }), q0 = [], q = [], j;
    for (j = 0; j < k; j++) { q0.push(chain[j].mesh.quaternion.clone()); q.push(q0[j].clone()); }
    var lim = (c.max > 0 ? +c.max : 45) * RAD, bias = Math.max(-1, Math.min(1, (+c.bias || 0) / 100));
    var wt = q.map(function (_, i) { return k > 1 ? Math.max(0.12, Math.min(1, 1 + bias * (2 * i / (k - 1) - 1))) : 1; });
    var P = [], Qa = [], E = new V();
    var fk = function () {   // the pivots and the tip in the space the chain hangs in
      for (var i = 0; i < k; i++) {
        P[i] = i ? P[i - 1].clone().add(p[i].clone().applyQuaternion(Qa[i - 1])) : p[0].clone();
        Qa[i] = i ? Qa[i - 1].clone().multiply(q[i]) : q[0].clone();
      }
      E.copy(P[k - 1]).add(p[k].clone().applyQuaternion(Qa[k - 1]));
    };
    fk();
    for (var it = 0; it < 30 && E.distanceToSquared(T) > 2.5e-5; it++) {
      for (j = k - 1; j >= 0; j--) {
        var av = E.clone().sub(P[j]), bv = T.clone().sub(P[j]);
        if (av.lengthSq() < 1e-10 || bv.lengthSq() < 1e-10) continue;
        var R = new Qn().setFromUnitVectors(av.normalize(), bv.normalize());
        if (wt[j] < 1) R = new Qn().slerp(R, wt[j]);
        // the turn in the joint's own parent space, then never further from its rest than the limit
        var up = j ? Qa[j - 1] : new Qn(), rel = up.clone().invert().multiply(R).multiply(up).multiply(q[j]).multiply(q0[j].clone().invert());
        var ang = 2 * Math.acos(Math.min(1, Math.abs(rel.w)));
        if (ang > lim) rel = new Qn().slerp(rel, lim / ang);
        q[j] = rel.multiply(q0[j]).normalize();
        fk();
      }
    }
    for (j = 0; j < k; j++) {
      chain[j].mesh.quaternion.copy(q[j]);
      if (get) sample(out, chain[j], q[j].clone().multiply(q0[j].clone().invert()));
    }
    root.updateMatrixWorld();
    if (lock) {
      var pm = chain[k].mesh, r = new THREE.Euler().copy(pm.rotation);
      pm.quaternion.copy(lock).premultiply(pm.parent.getWorldQuaternion(new Qn()).invert());
      pm.updateMatrixWorld();
      r.x = pm.rotation.x - r.x; r.y = pm.rotation.y - r.y; r.z = pm.rotation.z - r.z;
      if (get) out[chain[k].uuid] = { euler: r, array: [r.x / RAD, r.y / RAD, r.z / RAD] };
    }
    return get ? out : undefined;
  }
  /** this file's solver for the control of an animator, or NO = Blockbench's own */
  function solve(an, get) {
    var ctl = an.getElement ? an.getElement() : null;
    if (!ctl || !ctl.ik_target || !an.keyframes.length || !M.isCpm()) return NO;
    var md = modeOf(ctl), chain = chainOf(ctl);
    if (md === 'aim') return aimIK(get, ctl, chain[chain.length - 1]);
    if (nativeIK) return NO;
    return md === 'limb' ? limbIK(get, ctl, chain) : md === 'limit' ? limitIK(get, ctl, chain) : NO;
  }
  function patchIK() {
    var proto = G.NullObject && G.NullObject.animator && G.NullObject.animator.prototype;
    if (!proto || !proto.displayIK || origIK) return;
    origIK = proto.displayIK;
    proto.displayIK = function (get) {
      if (idleIK) return get ? {} : undefined;
      var r = NO;
      try { r = solve(this, get); } catch (e) { L.warn('ik', e); }
      return r === NO ? origIK.apply(this, arguments) : r;
    };
    cleanups.push(function () { proto.displayIK = origIK; origIK = null; });
    // the settings of a control travel with it (project file, undo, copy)
    if (G.Property && G.NullObject && !(G.NullObject.properties && G.NullObject.properties[CFG])) {
      var prop = new G.Property(G.NullObject, 'string', CFG, { 'default': '' });
      cleanups.push(function () { try { prop['delete'](); } catch (e) { } });
    }
  }

  // =================================================================== reading an animation
  /** runs fn(at) with the animation alone on screen (at(time) poses it), then puts the preview back */
  function sampled(anim, fn) {
    var TL = G.Timeline, A = G.Animator, save = TL.time;
    G.__cpmplusNoStepped = true;   // no stepped preview, no game pose on top (the tools that measure an animation)
    try { return fn(function (time) { TL.time = time; A.showDefaultPose(true); if (anim) A.stackAnimations([anim], false); }); }
    finally {
      G.__cpmplusNoStepped = false; TL.time = save;
      if (A.resetLastValues) A.resetLastValues();
      try { if (G.Modes.animate && A.preview) A.preview(); else G.Canvas.updateAllBones(); } catch (e) { }
    }
  }
  /** where a node's pivot is drawn now, in the model's space */
  function placeOf(n) { n.mesh.updateWorldMatrix(true, false); return G.Project.model_3d.worldToLocal(n.mesh.getWorldPosition(new G.THREE.Vector3())); }
  function frameTimes(anim) {
    var fps = Math.max(1, anim.snapping || 20), len = anim.length || 0, n = Math.max(1, Math.round(len * fps)), out = [];
    for (var k = 0; k <= n; k++) out.push(Math.min(len, k / fps));
    return out;
  }
  /** the samples a straight line between kept keys reproduces within tol: the indices to keep */
  function thin(times, vals, tol) {
    var keep = [0], a = 0, n = times.length;
    while (a < n - 1) {
      var b = a + 1;
      for (var c = a + 2; c < n; c++) {
        var ok = true;
        for (var i = a + 1; i < c && ok; i++) {
          var f = (times[i] - times[a]) / (times[c] - times[a]);
          for (var d = 0; d < 3; d++) if (Math.abs(vals[a][d] + (vals[c][d] - vals[a][d]) * f - vals[i][d]) > tol) { ok = false; break; }
        }
        if (!ok) break;
        b = c;
      }
      keep.push(b); a = b;
    }
    return keep;
  }
  function setKeys(anim, n, channel, times, vals, keep) {
    var ba = anim.getBoneAnimator(n);
    (ba[channel] || []).slice().forEach(function (kf) { kf.remove(); });
    keep.forEach(function (i) { var kf = ba.createKeyframe({ x: r4(vals[i][0]), y: r4(vals[i][1]), z: r4(vals[i][2]) }, times[i], channel, false, false); if (kf) kf.interpolation = 'linear'; });   // (a straight key whatever the user's default curve type is: these values were worked out for straight lines)
    if (ba.addToTimeline) ba.addToTimeline();
    return keep.length;
  }
  /** the position key of n at the playhead (or at `when`) becomes `place` (model space); made when there is none */
  function keyAt(anim, n, place, when) {
    var ba = anim.getBoneAnimator(n), time = when != null ? when : G.Timeline.time, v = { x: r4(place[0] - n.position[0]), y: r4(place[1] - n.position[1]), z: r4(place[2] - n.position[2]) };
    var kf = (ba.position || []).filter(function (k) { return Math.abs(k.time - time) < 1e-4; })[0];
    if (kf) ['x', 'y', 'z'].forEach(function (ax) { kf.set(ax, v[ax]); });
    else { kf = ba.createKeyframe(v, time, 'position', false, false); if (kf) kf.interpolation = 'linear'; }
    if (ba.addToTimeline) ba.addToTimeline();
  }

  // =================================================================== reach
  var reachCache = {};
  /**
   * How far the tip can be from the start of its chain. An arm or a leg of the player is modelled straight, with the
   * joint a hinge at the back of the elbow / the front of the knee: further than it is at rest, it would bend the
   * wrong way. Any other chain: the lengths of its links added up, less a hair (dead straight, the pole has no say).
   */
  function reachOf(ctl) {
    var chain = chainOf(ctl), id = chain.map(function (g) { return g.uuid + g.origin.join(','); }).join('|') + (ctl[CFG] || '');
    if (reachCache[ctl.uuid] && reachCache[ctl.uuid].id === id) return reachCache[ctl.uuid].r;
    var r = sampled(null, function (at) {
      at(0);
      var pts = chain.map(placeOf), sum = 0, md = modeOf(ctl);
      if (md === 'aim') return 0;   // (a piece that looks at its control: no reach)
      if (md === 'limb' && limbOf(ctl)) return pts[0].distanceTo(pts[pts.length - 1]);
      for (var i = 1; i < pts.length; i++) sum += pts[i].distanceTo(pts[i - 1]);
      return md === 'limb' ? sum : sum * 0.985;
    });
    reachCache[ctl.uuid] = { id: id, r: r };
    return r;
  }
  /** the tip's distance from the start of its chain as drawn now, over what the chain reaches (1 = fully stretched) */
  function stretchNow(ctl) {
    var src = node(ctl.ik_source), r = reachOf(ctl);
    return r > 1e-6 ? placeOf(ctl).distanceTo(placeOf(src)) / r : 0;
  }
  /** `place` (model space) pulled back to where the chain reaches from `from`; feet not below `floor` */
  function within(place, from, r, floor) {
    var p = place.slice();
    if (floor != null && p[1] < floor) p[1] = floor;
    var d = [p[0] - from.x, p[1] - from.y, p[2] - from.z], len = Math.sqrt(d[0] * d[0] + d[1] * d[1] + d[2] * d[2]);
    if (len > r && len > 1e-6) { var k = r / len; p = [from.x + d[0] * k, from.y + d[1] * k, from.z + d[2] * k]; if (floor != null && p[1] < floor) p[1] = floor; }
    return p;
  }
  /**
   * Every key of every control (or o.control) in the selected animation: a key the limb cannot reach is pulled back to
   * where it can (the limb locks straight and the tip jumps when it comes back otherwise), a foot below the ground it
   * stands on at rest is lifted. {keys: changed, worst: px the furthest key was out}
   */
  api.fitReach = function (o) {
    o = o || {};
    var anim = needAnim();
    if (!anim) return fail(animWhy());
    var list = (o.control ? [o.control] : controls()).filter(function (c) { return hasKeys(anim, c); });
    if (!list.length) return fail(T('reach.err.none'));
    var jobs = [], worst = 0;
    list.forEach(function (c) {
      var r = reachOf(c), src = node(c.ik_source), li = limbOf(c), floor = li && li.kind === 'foot' ? c.position[1] : null;
      var keys = anim.animators[c.uuid].position.slice();
      sampled(anim, function (at) {
        keys.forEach(function (kf) {
          at(kf.time);
          var from = placeOf(src), was = ['x', 'y', 'z'].map(function (ax, i) { return c.position[i] + (+kf.calc(ax) || 0); }), now = within(was, from, r, floor);
          var moved = Math.sqrt(Math.pow(now[0] - was[0], 2) + Math.pow(now[1] - was[1], 2) + Math.pow(now[2] - was[2], 2));
          if (moved > 0.01) { jobs.push({ kf: kf, c: c, v: now }); worst = Math.max(worst, moved); }
        });
      });
    });
    if (jobs.length) M.edit(T('reach.undo'), { animations: [anim] }, function () {
      jobs.forEach(function (j) { ['x', 'y', 'z'].forEach(function (ax, i) { j.kf.set(ax, r4(j.v[i] - j.c.position[i])); }); });
    });
    try { G.Animator.preview(); } catch (e) { }
    return { keys: jobs.length, worst: worst, message: quick(jobs.length ? T('reach.done', jobs.length, num(worst)) : T('reach.ok')) };
  };

  // =================================================================== poses: the tip goes to...
  function rootNamed(n) { return (G.Group.all || []).filter(function (g) { return g.parent === 'root' && g.name === n; })[0]; }
  var HAND = ['rest', 'hip', 'chest', 'belly', 'shoulder', 'chin', 'face', 'head', 'guard', 'front', 'up', 'wave', 'side', 'back', 'knee'];
  var FOOT = ['rest', 'step', 'knee', 'kick', 'behind', 'apart', 'wide', 'cross'];
  var BEND = { hand: ['out', 'back', 'down', 'front'], foot: ['front', 'out', 'in'] };
  /** where the tip (and the elbow's side) go for a pose, in the model's space at rest; null = not an arm / leg */
  function poseOf(ctl, id) {
    var li = limbOf(ctl);
    if (!li) return null;
    var s = li.s, S = li.src.origin, R = reachOf(ctl), rest = ctl.position, head = rootNamed('head'), hy = head ? head.origin[1] : S[1] + 2;
    var ax = Math.abs(S[0]);
    if (li.kind === 'hand') return {
      rest: { tip: rest.slice() },
      hip: { tip: [s * (ax - 0.2), S[1] - 9.3, -0.6], pole: [s * (ax + 12), S[1] - 4, 7] },
      chest: { tip: [-s * 0.6, S[1] - 3.2, -3.4], pole: [s * (ax + 7), S[1] - 12, 3] },
      chin: { tip: [s * 0.8, hy - 0.2, -4.4], pole: [s * (ax + 3), S[1] - 14, -1] },
      head: { tip: [s * 3.4, hy + 6.2, -4.2], pole: [s * (ax + 12), S[1] + 1, 1] },
      front: { tip: [S[0] + s, S[1] - 1, -R], pole: [S[0] + s, S[1] - 14, -5] },
      up: { tip: [S[0] + s * 1.5, S[1] + R, -0.5], pole: [S[0] + s * 2, S[1] + 6, 12] },
      side: { tip: [S[0] + s * R, S[1] - 0.5, 0], pole: [S[0] + s * 6, S[1], 12] },
      back: { tip: [s * 1.6, S[1] - 9, 3.6], pole: [s * (ax + 12), S[1] - 5, 5] },
      belly: { tip: [-s * 1.2, S[1] - 7.6, -3.2], pole: [s * (ax + 9), S[1] - 9, 3] },
      shoulder: { tip: [-s * (ax - 0.6), S[1] - 0.6, -2.8], pole: [s * (ax + 5), S[1] - 12, -3] },
      face: { tip: [s * 1.7, hy + 3.4, -5.2], pole: [s * (ax + 7), S[1] - 9, -2] },
      guard: { tip: [s * 2.4, hy - 1.6, -5.6], pole: [s * (ax + 8), S[1] - 12, 0] },
      wave: { tip: [S[0] + s * 5, S[1] + R * 0.72, -1], pole: [S[0] + s * 12, S[1] - 2, 2] },
      // (on the knee: a place of the legs, it does not go down with the body)
      knee: { tip: [s * 2.2, S[1] - 14.4, -3.4], pole: [s * (ax + 10), S[1] - 6, 4], abs: true }
    }[id] || null;
    return {
      rest: { tip: rest.slice() },
      step: { tip: [rest[0], rest[1], -5] },
      knee: { tip: [rest[0], rest[1] + 6, -4.5] },
      kick: { tip: [rest[0], rest[1] + 5, -R] },
      behind: { tip: [rest[0], rest[1] + 3, 5] },
      apart: { tip: [rest[0] + s * 4, rest[1] + 0.5, 0] },
      wide: { tip: [rest[0] + s * 2.2, rest[1], 0] },
      cross: { tip: [rest[0] - s * 3.4, rest[1], -1.6] }
    }[id] || null;
  }
  /** where the pole goes so the elbow / knee points that way */
  function bendOf(ctl, id) {
    var li = limbOf(ctl), pole = node(ctl.ik_pole);
    if (!li || !pole) return null;
    var s = li.s, S = li.src.origin, y = (S[1] + ctl.position[1]) / 2;
    return (li.kind === 'hand' ? { out: [S[0] + s * 12, y, 0], back: [S[0], y, 12], down: [S[0], S[1] - 18, 2], front: [S[0], y, -12] }
      : { front: [S[0], y, -10], out: [S[0] + s * 10, y, -4], 'in': [S[0] - s * 8, y, -4] })[id] || null;
  }
  /** the control and, with both, the one of the other side */
  function sides(ctl, both) { var tw = both && twinOf(ctl); return tw ? [ctl, tw] : [ctl]; }
  /** o = {control, pose, both}: a key at the playhead with the tip there (never further than the limb reaches) */
  api.pose = function (o) {
    o = o || {};
    var anim = needAnim();
    if (!anim) return fail(animWhy());
    var ctl = o.control || current();
    if (!ctl) return fail(T('err.control'));
    var li = limbOf(ctl);
    if (!li || !poseOf(ctl, o.pose)) return fail(T('pose.err.limb'));
    var jobs = sides(ctl, o.both).map(function (c) {
      var p = poseOf(c, o.pose), src = node(c.ik_source);
      var from = sampled(anim, function (at) { at(G.Timeline.time); return placeOf(src); });
      return { c: c, p: p, pole: node(c.ik_pole), tip: o.pose === 'rest' ? p.tip : within(p.tip, from, reachOf(c), li.kind === 'foot' ? c.position[1] : null) };
    });
    M.edit(T('pose.undo', T('pose.' + li.kind + '.' + o.pose)), { animations: [anim] }, function () {
      jobs.forEach(function (j) {
        keyAt(anim, j.c, j.tip);
        if (j.pole && (j.p.pole || o.pose === 'rest')) keyAt(anim, j.pole, j.p.pole || j.pole.position);
      });
    });
    try { G.Animator.preview(); } catch (e) { }
    later();
    return { control: ctl.name, tip: jobs[0].tip, controls: jobs.length };
  };
  /** o = {control, side, both}: a key at the playhead on the pole, the elbow / knee points that way */
  api.bend = function (o) {
    o = o || {};
    var anim = needAnim();
    if (!anim) return fail(animWhy());
    var ctl = o.control || current();
    if (!ctl) return fail(T('err.control'));
    if (!bendOf(ctl, o.side)) return fail(T('pose.err.limb'));
    var jobs = sides(ctl, o.both).map(function (c) { return { c: c, pole: node(c.ik_pole), place: bendOf(c, o.side) }; }).filter(function (j) { return j.place; });
    M.edit(T('bend.undo'), { animations: [anim] }, function () {
      jobs.forEach(function (j) {
        keyAt(anim, j.pole, j.place);
        // the IK runs only where the control itself has a key: one where the tip is now
        if (!hasKeys(anim, j.c)) keyAt(anim, j.c, j.c.position);
      });
    });
    try { G.Animator.preview(); } catch (e) { }
    later();
    return { pole: jobs[0].pole.name, place: jobs[0].place, controls: jobs.length };
  };
  var both = false;
  /** the plugin's 'Rastro das pontas' (TipTrail.java): with an IK control selected it follows the tip that control pulls */
  function trailItem() { return G.BarItems && G.BarItems.cpmplus_w3animtools_tiptrail; }

  // =================================================================== the tip follows another piece
  /**
   * The control keeps the place it has NOW relative to `target`, through the whole selected animation: one position
   * key per frame where the piece is, thinned to the keys a straight line cannot replace (0.02 px).
   * o = {control, target} or the selection (a control or a folder of its chain + the piece to follow).
   */
  api.follow = function (o) {
    o = o || {};
    var anim = needAnim();
    if (!anim) return fail(animWhy());
    var ctl = o.control || current();
    if (!ctl) return fail(T('err.control'));
    var chain = chainOf(ctl), src = node(ctl.ik_source);
    var target = o.target || M.selGroups().filter(function (g) { return chain.indexOf(g) < 0; })[0];
    if (!target) return fail(T('follow.err.target'));
    if (target === src || isUnder(target, src) || chain.indexOf(target) >= 0) return fail(T('follow.err.chain', target.name));
    var root = G.Project.model_3d, V = G.THREE.Vector3, times = frameTimes(anim), T0 = G.Timeline.time;
    var vals = sampled(anim, function (at) {
      at(T0);
      ctl.mesh.updateWorldMatrix(true, false); target.mesh.updateWorldMatrix(true, false);
      var off = target.mesh.worldToLocal(ctl.mesh.getWorldPosition(new V()));
      return times.map(function (time) {
        at(time);
        target.mesh.updateWorldMatrix(true, false);
        var p = root.worldToLocal(off.clone().applyMatrix4(target.mesh.matrixWorld));
        return [p.x - ctl.position[0], p.y - ctl.position[1], p.z - ctl.position[2]];
      });
    });
    var n = 0;
    M.edit(T('follow.undo', ctl.name, target.name), { animations: [anim] }, function () { n = setKeys(anim, ctl, 'position', times, vals, thin(times, vals, 0.02)); });
    try { G.Animator.preview(); } catch (e) { }
    return { control: ctl.name, target: target.name, keys: n, message: quick(T('follow.done', ctl.name, target.name, anim.name, n)) };
  };

  // =================================================================== mirror to the other side
  var SIDES = [['right', 'left'], ['Right', 'Left'], ['RIGHT', 'LEFT'], ['direita', 'esquerda'], ['direito', 'esquerdo'], ['Direita', 'Esquerda'], ['Direito', 'Esquerdo'], ['dir', 'esq'], ['Dir', 'Esq'], ['DIR', 'ESQ']];
  function swapSide(name) {
    for (var i = 0; i < SIDES.length; i++) for (var j = 0; j < 2; j++) {
      var a = SIDES[i][j], k = name.indexOf(a);
      // 'dir' only as a word of its own ('manto_dir' yes, 'direto' no): the long names are tried first
      if (k >= 0 && (a.length > 3 || (!/[a-z]/.test(name.charAt(k + a.length)) && !/[a-zA-Z]/.test(name.charAt(k - 1))))) return name.slice(0, k) + SIDES[i][1 - j] + name.slice(k + a.length);
    }
    var m = /^(.*[_. -])([rRlL])$/.exec(name);
    return m ? m[1] + { r: 'l', l: 'r', R: 'L', L: 'R' }[m[2]] : name;
  }
  /** names from the body part down to the tip: what tells one side's chain from the other's */
  function pathOf(ctl) { var out = []; for (var n = node(ctl.ik_target); n && n !== 'root'; n = n.parent) out.unshift(n.name); return out; }
  function twinOf(ctl) {
    var want = pathOf(ctl).map(swapSide).join('/');
    if (want === pathOf(ctl).join('/')) return null;
    return controls().filter(function (c) { return c !== ctl && pathOf(c).join('/') === want; })[0] || null;
  }
  function keysOf(anim, n, ch) {
    var ba = anim.animators && anim.animators[n.uuid], list = ba && ba[ch || 'position'];
    return (list ? list.slice() : []).sort(function (a, b) { return a.time - b.time; }).map(function (k) {
      return { time: k.time, v: ['x', 'y', 'z'].map(function (ax) { return +k.calc(ax) || 0; }), interpolation: k.interpolation };
    });
  }
  function valueAt(keys, time) {
    if (time <= keys[0].time) return keys[0].v.slice();
    for (var i = 0; i < keys.length - 1; i++) if (time <= keys[i + 1].time) {
      var f = (time - keys[i].time) / Math.max(1e-9, keys[i + 1].time - keys[i].time);
      return keys[i].v.map(function (v, d) { return v + (keys[i + 1].v[d] - v) * f; });
    }
    return keys[keys.length - 1].v.slice();
  }
  /** the keys of channel `ch` of `from` on `to`, each value through fn, `shift` seconds later round the loop */
  function copyKeys(anim, from, to, ch, shift, fn) {
    var keys = keysOf(anim, from, ch), len = anim.length || 0, out = {};
    if (!keys.length) return 0;
    var put = function (time, v, ip) { out[(Math.round(time * 1e4) / 1e4).toFixed(4)] = { time: time, v: fn(v).map(r4), interpolation: ip || 'linear' }; };
    if (len > 0) shift = ((shift % len) + len) % len; else shift = 0;
    keys.forEach(function (k) { var tm = k.time + shift; if (shift && tm > len + 1e-6) tm -= len; put(tm, k.v, k.interpolation); });
    if (shift) { var w = valueAt(keys, len - shift); put(0, w); put(len, w); }   // the loop closes: both ends = the source that far away
    var ba = anim.getBoneAnimator(to);
    (ba[ch] || []).slice().forEach(function (kf) { kf.remove(); });
    Object.keys(out).forEach(function (id) {
      var k = out[id], kf = ba.createKeyframe({ x: k.v[0], y: k.v[1], z: k.v[2] }, k.time, ch, false, false);
      if (kf) kf.interpolation = k.interpolation || 'linear';
    });
    if (ba.addToTimeline) ba.addToTimeline();
    return Object.keys(out).length;
  }
  /** the keys of `from` on `to`, mirrored across the body (x) */
  function mirrorKeys(anim, from, to, shift) { return copyKeys(anim, from, to, 'position', shift, function (v) { return [-v[0], v[1], v[2]]; }); }
  /** o = {control, half}: half = the other side does the same half a cycle later (a walk: animate one leg) */
  api.mirror = function (o) {
    o = o || {};
    var anim = needAnim();
    if (!anim) return fail(animWhy());
    var ctl = o.control || current();
    if (!ctl) return fail(T('err.control'));
    var twin = twinOf(ctl);
    if (!twin) return fail(T('mirror.err.twin', ctl.name));
    if (!hasKeys(anim, ctl)) return fail(T('mirror.err.keys', ctl.name));
    var n = 0, shift = o.half ? (anim.length || 0) / 2 : 0;
    M.edit(T('mirror.undo', ctl.name), { animations: [anim] }, function () {
      n = mirrorKeys(anim, ctl, twin, shift);
      var p = node(ctl.ik_pole), q = node(twin.ik_pole);
      if (p && q && hasKeys(anim, p)) mirrorKeys(anim, p, q, shift);
    });
    try { G.Animator.preview(); } catch (e) { }
    return { from: ctl.name, to: twin.name, keys: n, message: quick(T('mirror.done', twin.name, ctl.name, n)) };
  };

  // =================================================================== take the IK away, the motion stays
  /** Blockbench's IK sample of one bone as key degrees (the same correction as its 'Bake IK' for a bone with a rest turn) */
  function keyDegrees(bone, smp) {
    var v = smp.array.slice(), fix = bone.scene_object && bone.scene_object.fix_rotation, r = bone.rotation;
    if (fix && r && (r[0] || r[1] || r[2])) {
      var q = new G.THREE.Quaternion().setFromEuler(fix).premultiply(new G.THREE.Quaternion().setFromEuler(smp.euler));
      var e = new G.THREE.Euler().setFromQuaternion(q, fix.order);
      v = [(e.x - fix.x) * 180 / Math.PI, (e.y - fix.y) * 180 / Math.PI, (e.z - fix.z) * 180 / Math.PI];
    }
    return v;
  }
  /** no 360 degree jumps between neighbour samples (the keys are joined by straight lines) */
  function unwrap(vals) {
    for (var i = 1; i < vals.length; i++) for (var d = 0; d < 3; d++) { while (vals[i][d] - vals[i - 1][d] > 180) vals[i][d] -= 360; while (vals[i][d] - vals[i - 1][d] < -180) vals[i][d] += 360; }
    return vals;
  }
  /**
   * o = {control} or {all: true}: in every animation where the control has keys, what the IK does becomes rotation
   * keys on its chain (Blockbench's own sampler, thinned to 0.15 degrees), then the control, its pole and its empty
   * '_ponta' go. One undo step.
   */
  api.unrig = function (o) {
    o = o || {};
    var list = o.all ? controls() : [o.control || current()].filter(Boolean);
    if (!list.length) return fail(T('err.control'));
    var bones = [], extra = [], effs = [];
    list.forEach(function (c) {
      chainOf(c).forEach(function (b) { if (bones.indexOf(b) < 0) bones.push(b); });
      var pole = node(c.ik_pole), eff = node(c.ik_target);
      if (pole) extra.push(pole);
      if (isEff(eff)) effs.push(eff);
    });
    // a control left behind still needs its own pole
    var kept = controls().filter(function (c) { return list.indexOf(c) < 0; });
    extra = extra.filter(function (p) { return !kept.some(function (c) { return c.ik_pole === p.uuid; }); });
    var keys = 0, gone = list.concat(extra), selA = G.Animation.selected;
    var anims = (G.Animation.all || []).filter(function (a) { return list.some(function (c) { return hasKeys(a, c); }); });
    // (undo: every animation that holds anything of what goes)
    var touched = (G.Animation.all || []).filter(function (a) { return a.animators && gone.some(function (n) { return a.animators[n.uuid]; }); });
    M.edit(T('remove.undo'), { outliner: true, elements: gone, groups: effs, animations: touched }, function () {
      // nothing of what goes may stay selected: Blockbench redraws its motion trail for the selection half way through
      try { G.unselectAllElements(); } catch (e) { }
      anims.forEach(function (a) {
        var fps = Math.max(1, a.snapping || 20), smp;
        try { G.Animation.selected = a; smp = a.sampleIK(fps); } finally { G.Animation.selected = selA; }
        Object.keys(smp || {}).forEach(function (uuid) {
          var bone = node(uuid);
          if (!bone || bones.indexOf(bone) < 0) return;
          var vals = unwrap(smp[uuid].map(function (s) { return keyDegrees(bone, s); })), times = vals.map(function (_, i) { return Math.min(a.length || 0, i / fps); });
          keys += setKeys(a, bone, 'rotation', times, vals, thin(times, vals, 0.15));
        });
      });
      // (Blockbench's own remove takes the control's keys out of every animation and out of the timeline)
      gone.forEach(function (n) { n.remove(); });
      effs.forEach(function (g) { g.remove(false); });
    }, function () { return { outliner: true, elements: [], groups: [], animations: touched }; });
    chosen = null; reachCache = {};
    M.refresh();
    try { if (G.Modes.animate) G.Animator.preview(); } catch (e) { }
    return { controls: list.length, keys: keys, animations: anims.length, message: quick(T('remove.done', list.length, keys, anims.length)) };
  };

  // =================================================================== controls for any model (not only the player)
  function isEff(g) { return g instanceof G.Group && g['export'] === false && !g.children.length && /_ponta/.test(g.name); }
  /** the middle of the boxes a folder holds, from its pivot (its own axes, at rest); null = no box in it */
  function massDir(g) {
    var lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9], any = false;
    (function walk(n) {
      (n.children || []).forEach(function (ch) {
        if (ch instanceof G.Cube) { any = true; for (var i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], ch.from[i], ch.to[i]); hi[i] = Math.max(hi[i], ch.from[i], ch.to[i]); } }
        else if (ch instanceof G.Group) walk(ch);
      });
    })(g);
    return any ? [0, 1, 2].map(function (i) { return (lo[i] + hi[i]) / 2 - g.origin[i]; }) : null;
  }
  function restPlace(n) { return sampled(null, function (at) { at(0); return placeOf(n); }); }
  /**
   * The empty '_ponta' at the far end of `tip`, the control on it and (pole: [x, y, z] in the model's space) its
   * 'lado da dobra'. Called inside an edit; returns {eff, ctl, pole}.
   */
  function build(source, tip, name, opt) {
    opt = opt || {};
    var d = massDir(tip) || [0, -2, 0];
    var eff = new G.Group({ name: tip.name + '_ponta', origin: opt.origin || [tip.origin[0] + 2 * d[0], tip.origin[1] + 2 * d[1], tip.origin[2] + 2 * d[2]] }).addTo(tip).init();
    eff['export'] = false;
    if (opt.effName) eff.name = opt.effName; else if (eff.createUniqueName) eff.createUniqueName();
    try { G.Canvas.updateAllBones(); } catch (e) { }
    var rest = opt.pos || restPlace(eff).toArray();
    var ctl = new G.NullObject({ name: name, position: rest }).addTo().init();
    ctl.ik_target = eff.uuid; ctl.ik_source = source.uuid;
    if (!opt.keepName && ctl.createUniqueName) ctl.createUniqueName();
    var pole = null;
    if (opt.pole) { pole = new G.NullObject({ name: opt.poleName || T('pole.name', tip.name), position: opt.pole }).addTo().init(); ctl.ik_pole = pole.uuid; }
    return { eff: eff, ctl: ctl, pole: pole };
  }
  function madeAspects(anim, made) {
    return function () {
      var els = [], groups = [];
      made.forEach(function (m) { els.push(m.ctl); if (m.pole) els.push(m.pole); if (m.eff) groups.push(m.eff); });
      var o = { outliner: true, elements: els, groups: groups };
      if (anim) o.animations = [anim];
      return o;
    };
  }
  function finishMade(anim, made, msg) {
    reachCache = {};
    M.refresh();
    if (made.length) { chosen = made[0].ctl.uuid; try { made[0].ctl.select(); } catch (e) { } }
    try { if (G.Modes.animate) G.Animator.preview(); } catch (e) { }
    later();
    return { controls: made.map(function (m) { return m.ctl.name; }), message: quick(msg) };
  }
  /** the folder a free chain starts at: the top-most one below the body part (as 'puxar pela ponta') */
  function topOf(g) { var s = g; while (s.parent !== 'root' && s.parent.parent !== 'root') s = s.parent; return s; }
  /**
   * A control on EVERY selected chain at once (the legs of a spider, the fingers of a wing, tentacles): select the last
   * piece of each. o = {tips, from (the folder each chain starts at; by itself: the top one below the body part), mode: '' | 'limit'}. One undo step.
   */
  api.chains = function (o) {
    o = o || {};
    var anim = needAnim(), tips = (o.tips || M.selGroups()).filter(function (g) { return g.parent !== 'root' && !isEff(g); });
    tips = tips.filter(function (g) { return !controls().some(function (c) { var e = node(c.ik_target); return e === g || (e && e.parent === g); }); });
    if (!tips.length) return fail(T('chains.err.pick'));
    var made = [], before = { outliner: true, elements: [], groups: [] };
    if (anim) before.animations = [anim];
    M.edit(T('chains.undo', tips.length), before, function () {
      tips.forEach(function (g) {
        var top = o.from && o.from[(o.tips || []).indexOf(g)], m = build(top && isUnder(g, top) ? top : topOf(g), g, 'IK ' + g.name);
        if (o.mode) writeCfg(m.ctl, { mode: o.mode });
        if (anim) keyAt(anim, m.ctl, m.ctl.position);
        made.push(m);
      });
    }, madeAspects(anim, made));
    return finishMade(anim, made, T('chains.done', made.length));
  };
  /** two folders as a real limb: the control on the tip and the 'lado da dobra' 10 px from the joint, on the side it is already bent to (straight: the front) */
  function limbOn(up, low) {
    var m = build(up, low, 'IK ' + low.name);
    writeCfg(m.ctl, { mode: 'limb' });
    var a = restPlace(up), j = restPlace(low), e = restPlace(m.eff), V = G.THREE.Vector3;
    var line = e.clone().sub(a).normalize(), side = j.clone().sub(a); side.addScaledVector(line, -side.dot(line));
    if (side.length() < 0.2) { side = new V(0, 0, -1); side.addScaledVector(line, -side.dot(line)); if (side.length() < 0.2) side = new V(1, 0, 0); }
    side.normalize().multiplyScalar(10).add(j);
    var pole = new G.NullObject({ name: T('pole.name', low.name), position: side.toArray().map(r4) }).addTo().init();
    m.ctl.ik_pole = pole.uuid; m.pole = pole;
    return m;
  }
  /**
   * 'Achar e montar sozinho', for a rig that is not the player's (a creature, a robot, wings, tentacles, a chain on an
   * item): every loose branch under the picked folders (nothing picked: the whole model) gets its control. Two pieces
   * in a row = a limb with a joint; three or more = a chain with a limit per joint. A branch = a last folder and the
   * folders above it that hold no other branch (the body parts themselves never count: those are 'Corpo inteiro').
   * o = {roots, max}: more branches than max (16) = nothing is made, pick a smaller part first.
   */
  api.autoRig = function (o) {
    o = o || {};
    var anim = needAnim(), start = o.roots || M.selGroups(), used = {}, found = [];
    if (!start.length) start = ((G.Outliner && G.Outliner.root) || []).filter(function (g) { return g instanceof G.Group; });
    controls().forEach(function (c) { chainOf(c).forEach(function (g) { used[g.uuid] = 1; }); if (node(c.ik_target)) used[c.ik_target] = 1; });
    var kids = function (g) { return g.children.filter(function (n) { return n instanceof G.Group && !isEff(n); }); };
    var boxes = function (g) { return g.children.some(function (n) { return n instanceof G.Cube; }); };
    var walk = function (g) {
      var k = kids(g);
      if (k.length) { k.forEach(walk); return; }
      var chain = [g];
      for (var p = g.parent; p && p !== 'root' && p.parent !== 'root' && kids(p).length === 1; p = p.parent) chain.unshift(p);
      if (chain.length >= 2 && boxes(g) && !chain.some(function (x) { return used[x.uuid]; }) && !found.some(function (f) { return f[f.length - 1] === g; })) found.push(chain);
    };
    start.forEach(walk);
    if (!found.length) return fail(T('auto.err.none'));
    var max = o.max || 16;
    if (found.length > max) return fail(T('auto.err.many', found.length, max));
    var made = [], before = { outliner: true, elements: [], groups: [] }, limbs = 0;
    if (anim) before.animations = [anim];
    M.edit(T('auto.undo', found.length), before, function () {
      found.forEach(function (ch) {
        var tip = ch[ch.length - 1], m;
        if (ch.length === 2) { m = limbOn(ch[0], tip); limbs++; } else { m = build(ch[0], tip, 'IK ' + tip.name); writeCfg(m.ctl, { mode: 'limit' }); }
        if (anim) keyAt(anim, m.ctl, m.ctl.position);
        made.push(m);
      });
    }, madeAspects(anim, made));
    var r = finishMade(anim, made, T('auto.done', limbs, made.length - limbs));
    r.limbs = limbs; r.chains = made.length - limbs;
    return r;
  };
  /**
   * An arm / a leg of ANY rig (a creature's leg, a robot arm, a wing of two bones): select its LOWER piece; the folder
   * it is in is the upper one. The two turn as a real limb: a hinge between them, never past straight, and a 'lado da
   * dobra' control in front of the joint. o = {lower}.
   */
  api.customLimb = function (o) {
    o = o || {};
    var anim = needAnim(), low = o.lower || M.selGroups()[0];
    if (!low || low.parent === 'root' || isEff(low)) return fail(T('limb.err.pick'));
    var up = low.parent;
    if (controlFor(low) || controlFor(up)) return fail(T('limb.err.exists', low.name));
    var made = [], before = { outliner: true, elements: [], groups: [] };
    if (anim) before.animations = [anim];
    M.edit(T('limb.undo', low.name), before, function () {
      var m = limbOn(up, low);
      if (anim) keyAt(anim, m.ctl, m.ctl.position);
      made.push(m);
    }, madeAspects(anim, made));
    return finishMade(anim, made, T('limb.done', up.name, low.name));
  };
  var FWD = { front: [0, 0, -1], back: [0, 0, 1], up: [0, 1, 0], down: [0, -1, 0], right: [1, 0, 0], left: [-1, 0, 0] };
  /**
   * 'Olhar para': the selected piece (a head, an eye, a lamp, a cannon, the needle of a compass) always points at a
   * control you move. o = {piece, fwd: 'front' | ... | [x, y, z] (which side of it points; by itself: the face of a
   * head, the far end of anything long)}.
   */
  api.aim = function (o) {
    o = o || {};
    var anim = needAnim(), g = o.piece || M.selGroups()[0];
    if (!g || isEff(g)) return fail(T('aim.err.pick'));
    if (controls().some(function (c) { return c.ik_target === g.uuid || chainOf(c).indexOf(g) >= 0; })) return fail(T('aim.err.exists', g.name));
    var plan = aimPlan(g, o.fwd), made = [], before = { outliner: true, elements: [] };
    if (anim) before.animations = [anim];
    M.edit(T('aim.undo', g.name), before, function () { made.push(aimOn(g, plan, anim)); }, madeAspects(anim, made));
    return finishMade(anim, made, T('aim.done', g.name));
  };
  /** where the target of a piece that looks at it starts (in front of the piece), and which side of the piece is its front */
  function aimPlan(g, want) {
    var d = massDir(g), len = d ? Math.sqrt(d[0] * d[0] + d[1] * d[1] + d[2] * d[2]) : 0;
    var fwd = FWD[want] || (Array.isArray(want) ? want : null) || (/head|cabe|eye|olho|face|rosto/i.test(g.name) || len < 1 ? FWD.front : d.map(function (v) { return r4(v / len); }));
    var V = G.THREE.Vector3, Qn = G.THREE.Quaternion, root = G.Project.model_3d;
    var at = sampled(null, function (at) {
      at(0);
      var p = placeOf(g), dir = new V().fromArray(fwd).applyQuaternion(g.mesh.getWorldQuaternion(new Qn())).applyQuaternion(root.getWorldQuaternion(new Qn()).invert());
      return p.addScaledVector(dir.normalize(), Math.max(10, len * 2 + 8)).toArray().map(r4);
    });
    return { fwd: fwd, at: at };
  }
  function aimOn(g, plan, anim) {
    var ctl = new G.NullObject({ name: T('aim.name', g.name), position: plan.at }).addTo().init();
    ctl.ik_target = g.uuid; ctl.ik_source = g.uuid;
    if (ctl.createUniqueName) ctl.createUniqueName();
    writeCfg(ctl, { mode: 'aim', fwd: plan.fwd });
    if (anim) keyAt(anim, ctl, ctl.position);
    return { ctl: ctl };
  }
  /**
   * 'Criar ligação IK na peça escolhida': the by-hand way with ONE button, for whoever wants no preset. Select the
   * LAST piece (the hand, the paw, the tip of the tail); the row of pieces above it, as far as it goes without
   * branching, is the link, and its length picks the kind: 2 pieces = a limb with a joint, 3 or more = a chain with
   * a limit per joint, 1 piece alone = it looks at a target. Then the handles come on: drag one and the key is made.
   * (The kind, the limits and the bend are changed afterwards in the Avançado tab.) o = {tips}. One undo step.
   */
  api.linkHere = function (o) {
    o = o || {};
    var anim = needAnim(), taken = linked(), kids = function (g) { return g.children.filter(function (n) { return n instanceof G.Group && !isEff(n); }); };
    var tips = (o.tips || M.selGroups()).filter(function (g) { return !isEff(g) && !taken[g.uuid]; });
    if (!tips.length) return fail(T((o.tips || M.selGroups()).length ? 'link.err.has' : 'link.err.pick'));
    var rows = tips.map(function (g) {
      var ch = [g];
      for (var p = g.parent; p && p !== 'root' && p.parent !== 'root' && kids(p).length === 1 && !taken[p.uuid]; p = p.parent) ch.unshift(p);
      return ch;
    });
    var plans = rows.map(function (ch) { return ch.length === 1 ? aimPlan(ch[0]) : null; });   // (read from the model before the edit starts)
    var made = [], before = { outliner: true, elements: [], groups: [] }, n = [0, 0, 0];
    if (anim) before.animations = [anim];
    M.edit(T('link.undo', tips.length), before, function () {
      rows.forEach(function (ch, i) {
        var tip = ch[ch.length - 1], m;
        if (ch.length === 1) { m = aimOn(tip, plans[i], anim); n[2]++; }
        else if (ch.length === 2) { m = limbOn(ch[0], tip); n[0]++; }
        else { m = build(ch[0], tip, 'IK ' + tip.name); writeCfg(m.ctl, { mode: 'limit' }); n[1]++; }
        if (ch.length > 1 && anim) keyAt(anim, m.ctl, m.ctl.position);
        made.push(m);
      });
    }, madeAspects(anim, made));
    api.handles(true);
    var what = ['limb', 'chain', 'aim'].map(function (k, i) { return n[i] ? T('link.k.' + k, n[i]) : ''; }).filter(Boolean).join(', ');
    var r = finishMade(anim, made, T('link.done', what));
    r.limbs = n[0]; r.chains = n[1]; r.aims = n[2];
    return r;
  };
  /** a 'lado da dobra' for a control that has none: 10 px from its middle joint, on the side that joint is on now */
  api.addPole = function (o) {
    o = o || {};
    var anim = needAnim(), ctl = o.control || current();
    if (!ctl) return fail(T('err.control'));
    var chain = chainOf(ctl);
    if (node(ctl.ik_pole) || chain.length < 3) return fail(T('pole.err'));
    var a = placeOf(chain[0]), j = placeOf(chain[Math.floor((chain.length - 1) / 2)]), e = placeOf(chain[chain.length - 1]);
    var line = e.clone().sub(a).normalize(), side = j.clone().sub(a); side.addScaledVector(line, -side.dot(line));
    if (side.length() < 0.2) side = new G.THREE.Vector3(0, 0, -1);
    var at = side.normalize().multiplyScalar(10).add(j).toArray().map(r4), pole = null, before = { outliner: true, elements: [ctl] };
    if (anim) before.animations = [anim];
    M.edit(T('pole.undo', label(ctl)), before, function () {
      pole = new G.NullObject({ name: T('pole.name', label(ctl)), position: at }).addTo().init();
      ctl.ik_pole = pole.uuid;
    }, function () { var o2 = { outliner: true, elements: [ctl, pole] }; if (anim) o2.animations = [anim]; return o2; });
    M.refresh(); later();
    try { if (G.Modes.animate) G.Animator.preview(); } catch (x) { }
    return { pole: pole.name, at: at };
  };

  // =================================================================== the rig goes inside the .cpmproject
  /*
   * A .cpmproject only holds what the game needs: the IK is written into it as plain animation frames, and the
   * controls themselves were lost on the way (only a .bbmodel kept them). The export now also writes this file's own
   * entry (cpmplus_ik.json): the controls, their settings and their keys in every animation. Opening the project puts
   * them back, on one condition: what they do must still be what the project's frames say (somebody may have edited
   * the animation in the CPM editor since). Where it is not, that animation keeps its frames and the control gets no
   * key in it.
   */
  /**
   * How a folder is named in the entry: by the store id of the CPM element it became in this export (ids: uuid -> id,
   * from the exporter), a body part by its name. Its own name is no use: a folder with one box comes back from a
   * .cpmproject named after the box. (No ids = the same session, by uuid.)
   */
  function refOf(g, ids) { return !g ? null : g.parent === 'root' ? 'root:' + g.name : !ids ? 'uuid:' + g.uuid : ids[g.uuid] != null ? 'id:' + ids[g.uuid] : null; }
  function byRef(ref, groups) {
    var m = /^(id|root|uuid):(.*)$/.exec(String(ref || ''));
    if (!m) return null;
    var g = m[1] === 'root' ? (G.Group.all || []).filter(function (x) { return x.parent === 'root' && x.name === m[2]; })[0] : node(m[1] === 'id' ? groups && groups[m[2]] : m[2]);
    return g instanceof G.Group ? g : null;
  }
  function animId(a) { return a.name + '|' + typeOf(a); }
  function keyCopies(a, n) {
    var ba = a.animators && a.animators[n.uuid];
    return ba && ba.position && ba.position.length ? ba.position.map(function (k) { var c = k.getUndoCopy(true); delete c.uuid; delete c.animator; return c; }) : null;
  }
  /** everything the controls are, as the text of the project's cpmplus_ik.json ('' = the model has none); idsJson: see refOf */
  api.rigData = function (idsJson) {
    var cs = G.Project && M.isCpm() ? controls() : [], ids = null;
    if (!cs.length) return '';
    try { ids = idsJson ? JSON.parse(idsJson) : null; } catch (e) { }
    var data = { v: 1, controls: [], anims: {} };
    cs.forEach(function (c) {
      var eff = node(c.ik_target), pole = node(c.ik_pole), empty = isEff(eff);
      var src = refOf(node(c.ik_source), ids), tgt = empty ? refOf(eff.parent, ids) : refOf(eff, ids);
      if (!src || !tgt) return;   // (a folder the export leaves out: its control cannot be found again)
      var i = data.controls.push({ name: c.name, pos: c.position.slice(), src: src, tgt: empty ? null : tgt,
        eff: empty ? { name: eff.name, at: tgt, origin: eff.origin.slice() } : null,
        lock: !!c.lock_ik_target_rotation, cfg: c[CFG] || '', pole: pole ? { name: pole.name, pos: pole.position.slice() } : null }) - 1;
      (G.Animation.all || []).forEach(function (a) {
        var kc = keyCopies(a, c), kp = pole && keyCopies(a, pole);
        if (kc || kp) (data.anims[animId(a)] = data.anims[animId(a)] || {})[i] = { c: kc || [], p: kp || [] };
      });
    });
    return data.controls.length ? JSON.stringify(data) : '';
  };
  function putKeys(a, n, list) {
    var ba = a.getBoneAnimator(n);
    (list || []).forEach(function (k) { ba.addKeyframe(k); });
    return (list || []).length;
  }
  /** the most (degrees) any of `bones` is turned differently by the controls than by the animation's own keys */
  function ikDiffers(a, bones, times) {
    var Qn = G.THREE.Quaternion, worst = 0;
    sampled(a, function (at) {
      times.forEach(function (time) {
        idleIK = true;
        var plain; try { at(time); plain = bones.map(function (b) { return b.mesh.getWorldQuaternion(new Qn()); }); } finally { idleIK = false; }
        at(time);
        bones.forEach(function (b, i) { worst = Math.max(worst, 2 * Math.acos(Math.min(1, Math.abs(b.mesh.getWorldQuaternion(new Qn()).dot(plain[i])))) / RAD); });
      });
    });
    return worst;
  }
  /**
   * json = the text api.rigData wrote, or {rig: that text, groups: store id -> uuid of the folder made for it} from the
   * importer. Puts the controls back on a project that has none (a .cpmproject just opened).
   * {controls, keys, missing: names whose pieces are gone, stale: animations that no longer match, kept as frames}
   */
  api.restore = function (json) {
    var data, groups = null;
    try { data = JSON.parse(json); if (data && typeof data.rig === 'string') { groups = data.groups; data = JSON.parse(data.rig); } } catch (e) { return null; }
    if (!data || !Array.isArray(data.controls) || !G.Project || !M.isCpm() || controls().length) return null;
    var rep = { controls: 0, keys: 0, missing: [], stale: [], diff: {} }, made = [];
    data.controls.forEach(function (d, i) {
      var src = byRef(d.src, groups), eff = d.tgt ? byRef(d.tgt, groups) : null, at = d.eff ? byRef(d.eff.at, groups) : null;
      if (!src || (!eff && !at)) { rep.missing.push(d.name); return; }
      var m;
      if (eff) {
        var ctl = new G.NullObject({ name: d.name, position: d.pos }).addTo().init();
        ctl.ik_target = eff.uuid; ctl.ik_source = src.uuid;
        m = { ctl: ctl, pole: null };
        if (d.pole) { m.pole = new G.NullObject({ name: d.pole.name, position: d.pole.pos }).addTo().init(); ctl.ik_pole = m.pole.uuid; }
      } else m = build(src, at, d.name, { origin: d.eff.origin, effName: d.eff.name, pos: d.pos, keepName: true, pole: d.pole && d.pole.pos, poleName: d.pole && d.pole.name });
      m.ctl.lock_ik_target_rotation = !!d.lock; m.ctl[CFG] = d.cfg || '';
      made[i] = m; rep.controls++;
    });
    try { G.Canvas.updateAllBones(); } catch (e) { }
    Object.keys(data.anims || {}).forEach(function (id) {
      var a = (G.Animation.all || []).filter(function (x) { return animId(x) === id; })[0], rows = data.anims[id], bones = [], nodes = [], times = [], n = 0;
      if (!a) { rep.stale.push(id.split('|')[0]); return; }
      Object.keys(rows).forEach(function (i) {
        var m = made[i];
        if (!m) return;
        n += putKeys(a, m.ctl, rows[i].c); nodes.push(m.ctl);
        if (m.pole) { putKeys(a, m.pole, rows[i].p); nodes.push(m.pole); }
        chainOf(m.ctl).forEach(function (b) { if (bones.indexOf(b) < 0) bones.push(b); });
        rows[i].c.forEach(function (k) { if (times.indexOf(k.time) < 0) times.push(k.time); });
      });
      if (!n) return;
      times.sort(function (x, y) { return x - y; });
      var probe = times.slice(0, 16);
      // between two keys too (an edit made there in the CPM editor), but only ON a frame: the project holds one frame
      // per step, and between two frames straight lines and the IK do not agree (a chain differed by 8 degrees there)
      var fps = Math.max(1, a.snapping || 20);
      for (var i = 0; i + 1 < times.length && probe.length < 24; i++) { var mid = Math.round((times[i] + times[i + 1]) / 2 * fps) / fps; if (probe.indexOf(mid) < 0 && times.indexOf(mid) < 0) probe.push(mid); }
      var stale = false;
      try { rep.diff[a.name] = Math.round(ikDiffers(a, bones, probe) * 100) / 100; stale = rep.diff[a.name] > 3; } catch (e) { L.warn('ik restore', e); stale = true; }
      if (stale) {
        nodes.forEach(function (x) { var ba = a.animators[x.uuid]; if (ba && ba.position) ba.position.slice().forEach(function (k) { k.remove(); }); });
        rep.stale.push(a.name);
      } else {
        // the frames of the chain were written by the IK: the controls give them again
        bones.forEach(function (b) { var ba = a.animators[b.uuid]; if (ba && ba.rotation) ba.rotation.slice().forEach(function (k) { k.remove(); }); });
        rep.keys += n;
      }
    });
    reachCache = {};
    M.refresh();
    try { if (G.Modes.animate) G.Animator.preview(); else G.Canvas.updateAllBones(); } catch (e) { }
    if (rep.controls || rep.missing.length) rep.message = quick(T('restore.done', rep.controls) + (rep.stale.length ? '\n' + T('restore.stale', rep.stale.join(', ')) : '') + (rep.missing.length ? '\n' + T('restore.missing', rep.missing.join(', ')) : ''));
    later();
    return rep;
  };

  // =================================================================== Ver no jogo
  var POSES = ['standing', 'walking', 'running', 'sneaking', 'sneak_walk', 'riding'];
  var pv = null, switching = false;
  function typeOf(a) { return String(a.cpm_type || a.type || '').trim().toLowerCase(); }
  function tick() {
    if (!pv) return;
    var tm = ((performance.now() - pv.t0) / 1000) % 600;
    G.__cpmplusPosePreview.time = tm; G.Timeline.time = tm;
    try { G.Animator.preview(); } catch (e) { }
    pv.raf = requestAnimationFrame(tick);
  }
  api.see = function (pose) {
    if (!G.Project || !M.isCpm() || POSES.indexOf(pose) < 0) return false;
    var was = pv ? pv.was : { mode: G.Modes.selected && G.Modes.selected.id, time: G.Timeline.time, playing: (G.Animation.all || []).map(function (a) { return [a, a.playing]; }) };
    if (pv) cancelAnimationFrame(pv.raf);
    if (!G.Modes.animate) { switching = true; try { G.Modes.options.animate.select(); } finally { switching = false; } }
    // her own animations of that pose play with it, as in the game
    (G.Animation.all || []).forEach(function (a) { a.playing = typeOf(a) === pose; });
    pv = { pose: pose, t0: performance.now(), was: was, project: G.Project };
    G.__cpmplusPosePreview = { pose: pose, time: 0 };
    tick(); later();
    return true;
  };
  /** back to how it was (mode, playhead, what was playing); gone = the project is no longer there */
  api.stopSeeing = function (gone) {
    if (!pv) return false;
    cancelAnimationFrame(pv.raf);
    var was = pv.was, same = !gone && pv.project === G.Project;
    pv = null; delete G.__cpmplusPosePreview;
    if (same) {
      was.playing.forEach(function (p) { p[0].playing = p[1]; });
      try { G.Timeline.setTime(was.time || 0); } catch (e) { }
      switching = true;
      try { if (was.mode && G.Modes.selected && G.Modes.selected.id !== was.mode && G.Modes.options[was.mode]) G.Modes.options[was.mode].select(); else if (G.Modes.animate) G.Animator.preview(); } catch (e) { } finally { switching = false; }
    }
    later();
    return true;
  };
  api.seeing = function () { return pv ? pv.pose : null; };

  // =================================================================== handles on the screen
  /*
   * Blockbench draws a control as a small white ring, the same for all of them. With the handles on, each control is
   * a coloured dot with its name over the model (right side red, left side blue, the rest yellow; the 'lado da dobra'
   * a small square): click = select it, DRAG = move it in the plane of the screen, with a key at the playhead. A
   * hollow dot has no key in this animation yet (the IK only works where its control has one).
   */
  var HK = 'cpmplus.rig.handles', HB = 'cpmplus_rig_handles', handlesOn = true, hbox = null, hraf = null, hmap = {};
  try { handlesOn = localStorage.getItem(HK) !== '0'; } catch (e) { }
  function sideOf(c) { var li = limbOf(c), tw = !li && twinOf(c); return li ? li.s : tw ? (c.position[0] > tw.position[0] ? 1 : -1) : 0; }
  function startDrag(ev, n, ctl) {
    if (ev.button !== 0) return;
    ev.preventDefault(); ev.stopPropagation();
    var anim = needAnim(), pvw = G.Preview.selected, host = pvw.canvas.parentElement, V = G.THREE.Vector3;
    chosen = ctl.uuid;
    try { if (!n.selected) { G.unselectAllElements(); n.select(); } } catch (e) { }
    later();
    if (!anim) { quick(animWhy()); return; }
    var cam = pvw.camera, rect = host.getBoundingClientRect(), began = false, x0 = ev.clientX, y0 = ev.clientY;
    var plane = new G.THREE.Plane().setFromNormalAndCoplanarPoint(cam.getWorldDirection(new V()), n.mesh.getWorldPosition(new V())), ray = new G.THREE.Raycaster();
    var move = function (m) {
      if (!began && Math.abs(m.clientX - x0) + Math.abs(m.clientY - y0) < 3) return;
      if (!began) { began = true; G.Undo.initEdit({ animations: [anim] }); }
      ray.setFromCamera({ x: (m.clientX - rect.left) / rect.width * 2 - 1, y: -((m.clientY - rect.top) / rect.height * 2 - 1) }, cam);
      var hit = ray.ray.intersectPlane(plane, new V());
      if (!hit) return;
      var p = G.Project.model_3d.worldToLocal(hit);
      keyAt(anim, n, [p.x, p.y, p.z]);
      try { G.Animator.preview(); } catch (e) { }
    };
    var up = function () {
      document.removeEventListener('pointermove', move, true); document.removeEventListener('pointerup', up, true);
      if (began) { G.Undo.finishEdit(T('handle.undo', n.name)); later(); }
    };
    document.addEventListener('pointermove', move, true); document.addEventListener('pointerup', up, true);
  }
  function dropHandles() { if (hbox) { hbox.remove(); hbox = null; } hmap = {}; }
  function hframe() {
    hraf = requestAnimationFrame(hframe);
    if (!handlesOn || !G.Modes.animate || pv || !G.Project) { if (hbox) dropHandles(); return; }
    var pvw = G.Preview && G.Preview.selected, cs = M.isCpm() ? controls() : [];
    if (!cs.length || !pvw || !pvw.canvas || !pvw.canvas.parentElement) { if (hbox) dropHandles(); return; }
    var host = pvw.canvas.parentElement;
    if (!hbox || hbox.parentElement !== host) { dropHandles(); hbox = h('div'); hbox.id = HB; host.appendChild(hbox); }
    var w = host.clientWidth, hh = host.clientHeight, cam = pvw.camera, V = G.THREE.Vector3, seen = {}, anim = needAnim();
    var put = function (n, ctl, isPole) {
      var e = hmap[n.uuid], name = isPole ? n.name : label(ctl);
      if (!e || e._name !== name) {
        if (e) e.remove();
        e = hmap[n.uuid] = h('div', 'cr_h' + (isPole ? ' pole' : '')); e._name = name;
        if (!isPole) e.appendChild(h('span', '', name));
        e.title = isPole ? name : name + '\n' + T('handle.tip');
        var sd = sideOf(ctl); e.style.setProperty('--c', sd > 0 ? '#ff6b6b' : sd < 0 ? '#4aa3ff' : '#ffd24a');
        e.onpointerdown = function (ev) { startDrag(ev, n, ctl); };
        hbox.appendChild(e);
      }
      seen[n.uuid] = 1;
      var v = n.mesh.getWorldPosition(new V()).project(cam);
      e.style.display = v.z > 1 || v.z < -1 ? 'none' : '';
      e.style.left = Math.round((v.x + 1) / 2 * w) + 'px'; e.style.top = Math.round((1 - v.y) / 2 * hh) + 'px';
      var cls = 'cr_h' + (isPole ? ' pole' : '') + (n.selected ? ' sel' : '') + (anim && !hasKeys(anim, n) ? ' nokey' : '');
      if (e.className !== cls) e.className = cls;
    };
    cs.forEach(function (c) { put(c, c, false); var p = node(c.ik_pole); if (p) put(p, c, true); });
    Object.keys(hmap).forEach(function (u) { if (!seen[u]) { hmap[u].remove(); delete hmap[u]; } });
  }
  api.handles = function (on) {
    if (on != null) { handlesOn = !!on; try { localStorage.setItem(HK, handlesOn ? '1' : '0'); } catch (e) { } later(); }
    return handlesOn;
  };

  // =================================================================== the window
  var TABS = ['make', 'anim', 'kit', 'adv'], tab = 'make', el = null, meter = null, meterTimer = null, find = '';
  var CK = 'cpmplus.rig.shut', shut = {};
  try { shut = JSON.parse(localStorage.getItem(CK)) || {}; } catch (e) { }
  var CSS = [
    '#' + WIN + '{position:fixed;z-index:16;width:372px;max-height:calc(100vh - 80px);display:flex;flex-direction:column;background:var(--color-ui);color:var(--color-text);border:1px solid var(--color-border);border-radius:8px;box-shadow:0 8px 28px rgba(0,0,0,.45);font-size:13px;overflow:hidden}',
    '#' + WIN + ' .cr_head{display:flex;align-items:center;gap:8px;padding:8px 10px;background:var(--color-dark);cursor:move;user-select:none}',
    '#' + WIN + ' .cr_head b{flex:1;font-size:14px}',
    '#' + WIN + ' .cr_head i{font-size:20px}',
    '#' + WIN + ' .cr_x{cursor:pointer;opacity:.7}', '#' + WIN + ' .cr_x:hover{opacity:1;color:var(--color-close,#e24a4a)}',
    '#' + WIN + ' .cr_tabs{display:flex;background:var(--color-back)}',
    '#' + WIN + ' .cr_tabs div{flex:1;text-align:center;padding:7px 0;cursor:pointer;border-bottom:2px solid transparent;opacity:.75;font-weight:600}',
    '#' + WIN + ' .cr_tabs div.on{border-bottom-color:var(--color-accent);opacity:1}',
    '#' + WIN + ' .cr_find{display:flex;align-items:center;gap:6px;padding:6px 10px 0}',
    '#' + WIN + ' .cr_find i{font-size:18px;opacity:.6}',
    '#' + WIN + ' .cr_find input{flex:1;background:var(--color-back);color:var(--color-text);border:1px solid var(--color-border);border-radius:5px;padding:4px 7px;font-size:12px}',
    '#' + WIN + ' .cr_body{padding:8px 10px 10px;overflow-y:auto;flex:1}',
    '#' + WIN + ' .cr_hint{opacity:.8;line-height:1.35;margin:0 0 8px;white-space:pre-line}',
    '#' + WIN + ' .cr_row{display:flex;align-items:flex-start;gap:9px;padding:7px 8px;margin:3px 0;border-radius:6px;background:var(--color-back);cursor:pointer;border:1px solid transparent}',
    '#' + WIN + ' .cr_row:hover{border-color:var(--color-accent)}',
    '#' + WIN + ' .cr_row.off{opacity:.45;cursor:not-allowed}', '#' + WIN + ' .cr_row.off:hover{border-color:transparent}',
    '#' + WIN + ' .cr_row i{font-size:22px;margin-top:1px}',
    '#' + WIN + ' .cr_row b{display:block}', '#' + WIN + ' .cr_row span{display:block;opacity:.75;font-size:12px;line-height:1.3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '#' + WIN + ' .cr_row>div{min-width:0;flex:1}',
    '#' + WIN + ' .cr_hint.cut{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;cursor:pointer;white-space:normal}',
    '#' + WIN + ' .cr_more{margin:10px;padding:8px;text-align:center;border-radius:6px;border:1px dashed var(--color-border);opacity:.8;cursor:pointer}', '#' + WIN + ' .cr_more:hover{opacity:1;border-color:var(--color-accent)}',
    '#' + WIN + ' .cr_foot select{flex:1;min-width:0}',
    '#' + WIN + ' .cr_sec{margin:11px 0 4px;font-size:11.5px;font-weight:600;letter-spacing:.03em;opacity:.7;cursor:pointer;user-select:none;display:flex;align-items:center;gap:4px}',
    '#' + WIN + ' .cr_sec:before{content:"\\25BE";font-size:10px}', '#' + WIN + ' .cr_sec.shut:before{content:"\\25B8"}',
    '#' + WIN + ' .cr_sec:hover{opacity:1}',
    '#' + WIN + ' .cr_tabname{margin:14px 0 2px;padding:3px 8px;border-radius:5px;background:var(--color-accent);color:var(--color-accent_text,#fff);font-weight:600;font-size:12px}',
    '#' + WIN + ' .cr_chips{display:flex;flex-wrap:wrap;gap:5px;margin:4px 0}',
    '#' + WIN + ' .cr_chip{padding:4px 9px;border-radius:14px;background:var(--color-button);cursor:pointer;border:1px solid transparent;white-space:nowrap}',
    '#' + WIN + ' .cr_chip:hover{border-color:var(--color-accent)}', '#' + WIN + ' .cr_chip.on{background:var(--color-accent);color:var(--color-accent_text,#fff)}',
    '#' + WIN + ' .cr_chip.off{opacity:.45;cursor:not-allowed}',
    '#' + WIN + ' .cr_chip .dot{display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--color-confirm,#5fba7d);margin-left:5px}',
    '#' + WIN + ' .cr_line{display:flex;align-items:center;gap:6px;margin:5px 0;line-height:1.25}',
    '#' + WIN + ' .cr_line>span{flex:1}', '#' + WIN + ' .cr_line small{opacity:.65}',
    '#' + WIN + ' .cr_line.cr_tool{display:block;background:var(--color-back);border-radius:6px;padding:7px 9px;margin:5px 0}',
    '#' + WIN + ' .cr_line.cr_tool>span{display:block;font-weight:600}', '#' + WIN + ' .cr_line.cr_tool>span small{font-weight:400}',
    '#' + WIN + ' .cr_ld{opacity:.78;font-size:12px;line-height:1.3;margin:2px 0 0}',
    '#' + WIN + ' .cr_lc{display:flex;flex-wrap:wrap;align-items:flex-end;gap:6px;margin-top:6px}', '#' + WIN + ' .cr_sp{flex:1}',
    '#' + WIN + ' .cr_f{display:flex;flex-direction:column;gap:1px;margin:0}', '#' + WIN + ' .cr_f small{font-size:10.5px;opacity:.75;white-space:nowrap}',
    '#' + WIN + ' .cr_group{margin:14px 0 5px;padding-bottom:2px;border-bottom:1px solid var(--color-border);font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;opacity:.6}',
    '#' + WIN + ' .cr_sub{margin:10px 0 3px;font-weight:600;font-size:12.5px}',
    '#' + WIN + ' .cr_card{background:var(--color-back);border-radius:6px;padding:7px 9px;margin:5px 0}', '#' + WIN + ' .cr_card>b{display:block;margin-bottom:3px}',
    '#' + WIN + ' .cr_sec.big{margin:5px 0 0;padding:7px 9px;border-radius:6px;background:var(--color-back);opacity:1;font-size:13px;letter-spacing:0;flex-wrap:wrap;border:1px solid transparent}',
    '#' + WIN + ' .cr_sec.big small{flex-basis:100%;margin-left:14px;font-weight:400;font-size:11.5px;opacity:.72}',
    '#' + WIN + ' .cr_sec.big:hover{border-color:var(--color-accent)}',
    '#' + WIN + ' .cr_sec.big:not(.shut){background:var(--color-accent);color:var(--color-accent_text,#fff)}',
    '#' + WIN + ' .cr_sec.big+.cr_box{padding:4px 0 6px 8px;margin-left:5px;border-left:2px solid var(--color-accent)}',
    '#' + WIN + ' .cr_ctx{display:flex;flex-direction:column;gap:5px;margin:7px 10px 0;padding:6px 8px;border-radius:6px;background:var(--color-back);border:1px solid var(--color-border)}',
    '#' + WIN + ' .cr_ctxrow{display:flex;align-items:center;flex-wrap:wrap;gap:6px}', '#' + WIN + ' .cr_ctxrow>span{flex:1;line-height:1.25}', '#' + WIN + ' .cr_ctxrow>span.lbl{flex:0 0 auto;opacity:.75}',
    '#' + WIN + ' .cr_ctxrow .cr_chip{margin:0}',
    '#' + WIN + ' .cr_steps{display:flex;gap:4px;flex-wrap:wrap;font-size:11px}',
    '#' + WIN + ' .cr_steps span{padding:2px 7px;border-radius:10px;background:var(--color-ui);opacity:.6;white-space:nowrap}',
    '#' + WIN + ' .cr_steps span.ok{opacity:.9;color:#7be08f}', '#' + WIN + ' .cr_steps span.now{opacity:1;background:#ffb347;color:#222;font-weight:700}',
    '#' + WIN + ' .cr_say{line-height:1.3}', '#' + WIN + ' .cr_say.small{font-size:12px;opacity:.85}',
    '#' + WIN + ' .cr_help{margin-right:2px}', '#' + WIN + ' .cr_help:hover{color:var(--color-accent)!important}',
    '#' + WIN + ' .cr_ctx select{flex:1;min-width:0;background:var(--color-ui);color:var(--color-text);border:1px solid var(--color-border);border-radius:5px;padding:3px 4px;font-size:12px}',
    '#' + WIN + ' .cr_ctx.warn{border-color:#ffb347;box-shadow:inset 3px 0 0 #ffb347}',
    '#' + WIN + ' .cr_ctx.hot{animation:cpmplus_cr_pulse .5s ease-in-out 4}',
    '@keyframes cpmplus_cr_pulse{0%,100%{outline:0 solid rgba(255,179,71,0)}50%{outline:4px solid rgba(255,179,71,.9)}}',
    '#' + WIN + ' .cr_num,#' + WIN + ' .cr_txt{width:64px;background:var(--color-back);color:var(--color-text);border:1px solid var(--color-border);border-radius:5px;padding:3px 5px;font-size:12px}',
    '#' + WIN + ' .cr_txt{width:auto;flex:1}',
    '#' + WIN + ' .cr_meter{position:relative;height:16px;border-radius:8px;background:var(--color-back);overflow:hidden;margin:4px 0 2px}',
    '#' + WIN + ' .cr_meter div{position:absolute;left:0;top:0;bottom:0;background:var(--color-confirm,#5fba7d);transition:width .12s}',
    '#' + WIN + ' .cr_meter.bad div{background:var(--color-close,#e24a4a)}',
    '#' + WIN + ' .cr_meter span{position:absolute;left:0;right:0;top:0;text-align:center;font-size:11px;line-height:16px;font-weight:600;color:#fff;text-shadow:0 0 3px #000,0 0 2px #000}',
    '#' + WIN + ' .cr_item{display:flex;align-items:flex-start;gap:7px;padding:5px 7px;margin:3px 0;border-radius:6px;background:var(--color-back);line-height:1.3}',
    '#' + WIN + ' .cr_item i{font-size:18px}', '#' + WIN + ' .cr_item.warn i{color:#ffb347}', '#' + WIN + ' .cr_item.bad i{color:var(--color-close,#e24a4a)}', '#' + WIN + ' .cr_item.ok i{color:var(--color-confirm,#5fba7d)}',
    '#' + WIN + ' .cr_item>span{flex:1}',
    '#' + WIN + ' .cr_out{margin:8px 0 0;padding:8px;border-radius:6px;background:var(--color-back);white-space:pre-line;line-height:1.35;max-height:170px;overflow-y:auto}',
    '#' + WIN + ' .cr_foot{padding:8px 10px;background:var(--color-back);border-top:1px solid var(--color-border)}',
    '#' + WIN + ' .cr_foot b{display:block;margin-bottom:2px}',
    '#' + HB + '{position:absolute;left:0;top:0;width:0;height:0;pointer-events:none;z-index:3}',
    '#' + HB + ' .cr_h{position:absolute;margin:-8px 0 0 -8px;width:16px;height:16px;box-sizing:border-box;border-radius:50%;background:var(--c);border:2px solid #fff;box-shadow:0 0 0 1px rgba(0,0,0,.65),0 2px 6px rgba(0,0,0,.5);pointer-events:auto;cursor:grab;opacity:.95}',
    '#' + HB + ' .cr_h span{position:absolute;left:19px;top:-3px;white-space:nowrap;font-size:11px;font-weight:600;color:#fff;text-shadow:0 0 3px #000,0 0 2px #000,0 1px 1px #000;pointer-events:none}',
    '#' + HB + ' .cr_h.pole{margin:-5px 0 0 -5px;width:10px;height:10px;border-radius:2px;border-width:1px}',
    '#' + HB + ' .cr_h.nokey{background:rgba(0,0,0,.25);border-color:var(--c)}',
    '#' + HB + ' .cr_h.sel{box-shadow:0 0 0 3px var(--color-accent,#3e90ff),0 2px 6px rgba(0,0,0,.5)}',
    '#' + HB + ' .cr_h:active{cursor:grabbing}'
  ].join('\n');
  function h(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function icon(name) { return h('i', 'material-icons', name); }
  function guard(name, fn) { return function (e) { status = ''; try { fn(e); } catch (x) { L.warn('ik window: ' + name, x); fail(String(x && x.message || x)); } later(); }; }
  function chip(text, on, fn, title, off) { var c = h('div', 'cr_chip' + (on ? ' on' : '') + (off ? ' off' : ''), text); if (off || title) c.title = off || title; c.onclick = off ? function () { offClick(off); } : guard(text, fn); return c; }
  function chips(box, list) { var cs = h('div', 'cr_chips'); list.forEach(function (c) { if (c) cs.appendChild(c); }); box.appendChild(cs); return cs; }
  /** a number box: onset(value) when it changes (kept inside min..max) */
  function numIn(value, min, max, step, onset, title) {
    var i = h('input', 'cr_num'); i.type = 'number'; i.value = value; i.min = min; i.max = max; i.step = step; if (title) i.title = title;
    i.onkeydown = function (e) { e.stopPropagation(); };
    i.onchange = guard('number', function () { var v = parseFloat(String(i.value).replace(',', '.')); if (v !== v) return; onset(Math.max(min, Math.min(max, v))); });
    return i;
  }
  function line(text, ctrls, title, note) {
    ctrls = [].concat(ctrls).filter(Boolean);
    var isChip = function (c) { return !!(c.classList && c.classList.contains('cr_chip')); }, tool = ctrls.some(isChip);
    var l = h('div', 'cr_line' + (tool ? ' cr_tool' : '')), s = h('span', '', text), cs = tool ? h('div', 'cr_lc') : l, boxes = 0, spaced = false;
    if (note) { s.appendChild(h('br')); s.appendChild(h('small', '', note)); }
    if (title) l.title = title;
    l.appendChild(s);
    if (tool) { if (title) l.appendChild(h('div', 'cr_ld', brief(title))); l.appendChild(cs); }
    ctrls.forEach(function (c) {
      var isNum = c.tagName === 'INPUT' && c.type === 'number';
      if (tool && isChip(c) && boxes && !spaced) { cs.appendChild(h('span', 'cr_sp')); spaced = true; }
      if (isNum) boxes++;
      if (isNum && c.title) { var f = h('label', 'cr_f'); f.appendChild(h('small', '', c.title)); f.appendChild(c); cs.appendChild(f); }
      else cs.appendChild(c);
    });
    return l;
  }
  /** the first sentence of a long description: the card says what the tool does, the details stay in the tooltip */
  function brief(t) { var m = t.length > 110 && /^(.{30,150}?[.!?])(\s|$)/.exec(t); return m ? m[1] : t; }
  /** a title over a group of sections, and a small title inside a section */
  function group(body, text) { body.appendChild(h('div', 'cr_group', text)); }
  function sub(box, text) { box.appendChild(h('div', 'cr_sub', text)); }
  /** a section that folds (its state is remembered, several may be open); returns the box its content goes in.
   *  With a subtitle it is a band of a menu */
  function sec(body, id, title, folded, subtitle) {
    var key = tab + '.' + id, was = key in shut ? !!shut[key] : !!folded, isShut = was && !find, hd = h('div', 'cr_sec' + (subtitle ? ' big' : '') + (isShut ? ' shut' : ''), title), box = h('div', 'cr_box');
    if (subtitle) hd.appendChild(h('small', '', subtitle));
    hd.onclick = function () { shut[key] = !was; try { localStorage.setItem(CK, JSON.stringify(shut)); } catch (e) { } draw(); };
    body.appendChild(hd);
    if (!isShut) body.appendChild(box);
    return box;
  }
  /** the name shown for a control: 'Mão direita'... for the player's limbs, its own name otherwise */
  function label(c) { return String(c.name).replace(/^IK\s+/, ''); }
  /** a function as a row: the Blockbench item (name, what it is for, when it can run) or {icon, name, desc, ready, why, run} */
  function row(it) {
    if (typeof it === 'string') {
      var b = G.BarItems && G.BarItems[it];
      if (!b) return null;
      var ok = true; try { ok = !b.condition || !!G.Condition(b.condition); } catch (e) { ok = false; }
      var nm = String(b.name).replace(/^IK:\s*/, '').replace(/(\.\.\.|…)$/, '');
      it = { icon: typeof b.icon === 'string' ? b.icon : 'build', name: nm.charAt(0).toUpperCase() + nm.slice(1), desc: b.description || '', ready: ok, why: T('row.off'), run: function (e) { b.trigger ? b.trigger(e) : b.click(e); } };
    }
    var r = h('div', 'cr_row' + (it.ready ? '' : ' off')), tx = h('div');
    r.appendChild(icon(it.icon)); tx.appendChild(h('b', '', it.name)); if (it.desc) tx.appendChild(h('span', '', it.desc)); r.appendChild(tx);
    if (!it.ready && it.why) r.title = it.why;
    r.onclick = it.ready ? guard(it.name, it.run) : function () { offClick(it.why); };
    return r;
  }
  function rows(box, list) { list.forEach(function (it) { var r = it && row(it); if (r) box.appendChild(r); }); }
  function controlChips(body, anim, cur) {
    var cs = h('div', 'cr_chips');
    controls().forEach(function (c) {
      var ch = chip(label(c), c === cur, function () { chosen = c.uuid; try { c.select(); } catch (e) { } }, T('ctl.tip'));
      if (anim && hasKeys(anim, c)) { var d = h('span', 'dot'); d.title = T('ctl.keys'); ch.appendChild(d); }
      cs.appendChild(ch);
    });
    cs.appendChild(chip(T('handles'), handlesOn, function () { api.handles(!handlesOn); }, T('handles.tip')));
    body.appendChild(cs);
  }
  function mod(name) { return L.core.modules[name] || {}; }
  /** every folder some control already moves */
  function linked() { var t = {}; controls().forEach(function (c) { chainOf(c).forEach(function (g) { t[g.uuid] = 1; }); if (node(c.ik_target)) t[c.ik_target] = 1; }); return t; }
  function linkRow(sel) {
    var taken = linked(), free = sel.filter(function (g) { return !isEff(g) && !taken[g.uuid]; });
    return { icon: 'add_link', name: free.length > 1 ? T('link.n', free.length) : free.length ? T('link.to', free[0].name) : T('link'), desc: T('link.desc'), ready: !!free.length, why: T(sel.length ? 'link.err.has' : 'link.err.pick'), run: function () { api.linkHere({}); } };
  }
  function makeTab(body) {
    var all = controls(), cur = current(), sel = M.selGroups(), g0 = sel[0], box;
    // making his own first (the ready-made player rig is a shortcut, under it)
    box = sec(body, 'any', T('sec.any'));
    rows(box, [
      linkRow(sel),
      { icon: 'auto_fix_high', name: sel.length ? T('auto.in', sel.length > 1 ? T('auto.n', sel.length) : g0.name) : T('auto'), desc: T('auto.desc'), ready: true, run: function () { api.autoRig({}); } }
    ]);
    box = sec(body, 'player', T('sec.player'), all.length > 0);
    rows(box, ['cpmplus_ik_body', 'cpmplus_ik_create', 'cpmplus_ik_feet', 'cpmplus_ik_fk']);
    box = sec(body, 'anykind', T('sec.anykind'), true);
    rows(box, [
      { icon: 'account_tree', name: T('limb'), desc: T('limb.desc'), ready: !!g0 && g0.parent !== 'root', why: T('limb.err.pick'), run: function () { api.customLimb({}); } },
      { icon: 'device_hub', name: sel.length > 1 ? T('chains.n', sel.length) : T('chains'), desc: T('chains.desc'), ready: !!g0, why: T('chains.err.pick'), run: function () { api.chains({}); } },
      { icon: 'gesture', name: T('chains.limit'), desc: T('chains.limit.desc'), ready: !!g0, why: T('chains.err.pick'), run: function () { api.chains({ mode: 'limit' }); } },
      { icon: 'visibility', name: g0 ? T('aim.to', g0.name) : T('aim'), desc: T('aim.desc'), ready: !!g0, why: T('aim.err.pick'), run: function () { api.aim({}); } }
    ]);
    box = sec(body, 'controls', T('sec.controls'));
    if (!all.length) { box.appendChild(h('p', 'cr_hint', T('ctl.none'))); return; }
    controlChips(box, needAnim(), cur);
    box = sec(body, 'out', T('sec.out'));
    rows(box, ['cpmplus_ik_bake',
      { icon: 'link_off', name: cur ? T('remove.one', label(cur)) : T('remove'), desc: T('remove.desc'), ready: !!cur, why: T('err.control'), run: function () { api.unrig({ control: cur }); } },
      all.length > 1 ? { icon: 'layers_clear', name: T('remove.all', all.length), desc: '', ready: true, run: function () { api.unrig({ all: true }); } } : null]);
  }
  function animTab(body) {
    var anim = needAnim(), all = controls(), cur = current(), box, mv = mod('rig_moves');
    if (!all.length) { body.appendChild(h('p', 'cr_hint', T('ctl.none'))); return; }
    box = sec(body, 'pick', T('sec.pick'));
    controlChips(box, anim, cur);
    var why = !anim ? animWhy() : !cur ? T('err.control') : '';
    if (cur) {
      // ---- reach, live
      if (modeOf(cur) === 'limb') { meter = h('div', 'cr_meter'); meter.appendChild(h('div')); meter.appendChild(h('span')); meter.title = T('reach.tip'); box.appendChild(meter); showReach(); }
      var li = limbOf(cur);
      chips(box, [twinOf(cur) ? chip(T('both'), both, function () { both = !both; }, T('both.tip')) : null,
        trailItem() ? chip(T('trail'), !!trailItem().value, function () { try { cur.select(); } catch (e) { } trailItem().trigger(); }, T('trail.tip')) : null]);
      if (li) {
        box = sec(body, 'pose', T('sec.pose.' + li.kind));
        chips(box, (li.kind === 'hand' ? HAND : FOOT).map(function (id) { return chip(T('pose.' + li.kind + '.' + id), false, function () { api.pose({ control: cur, pose: id, both: both }); }, T('pose.tip'), why); }));
        if (node(cur.ik_pole)) {
          box = sec(body, 'bend', T('sec.bend.' + li.kind));
          chips(box, BEND[li.kind].map(function (id) { return chip(T('bend.' + id), false, function () { api.bend({ control: cur, side: id, both: both }); }, T('bend.tip'), why); }));
        }
      }
    }
    if (mv.bodyTab) mv.bodyTab(body, api.ui, anim);
    box = sec(body, 'motion', T('sec.motion'));
    var twin = cur && twinOf(cur), target = cur && M.selGroups().filter(function (g) { return chainOf(cur).indexOf(g) < 0 && !isUnder(g, node(cur.ik_source)); })[0];
    var mwhy = why || (!twin ? T('mirror.err.twin', label(cur)) : !hasKeys(anim, cur) ? T('mirror.err.keys', label(cur)) : '');
    rows(box, [
      { icon: 'link', name: target ? T('follow.to', target.name) : T('follow'), desc: T('follow.desc'), ready: !why && !!target, why: why || T('follow.err.target'), run: function () { api.follow({ control: cur, target: target }); } },
      twin ? { icon: 'flip', name: T('mirror'), desc: T('mirror.desc'), ready: !mwhy, why: mwhy, run: function () { api.mirror({ control: cur }); } } : null,
      twin ? { icon: 'directions_walk', name: T('mirrorHalf'), desc: T('mirrorHalf.desc'), ready: !mwhy, why: mwhy, run: function () { api.mirror({ control: cur, half: true }); } } : null,
      { icon: 'straighten', name: T('reach.fix'), desc: T('reach.fix.desc'), ready: !!anim, why: animWhy(), run: function () { api.fitReach({}); } }
    ]);
  }
  /** Avançado: what the chosen control IS (how it is solved and its numbers), its exact place, then rig_moves' part */
  function advTab(body) {
    var anim = needAnim(), all = controls(), cur = current(), box, mv = mod('rig_moves');
    body.appendChild(h('p', 'cr_hint', T('adv.hint')));
    group(body, T('adv.g.ik'));
    box = sec(body, 'hand', T('adv.hand'), true, T('adv.hand.sub'));
    box.appendChild(h('p', 'cr_hint', T('adv.hand.hint')));
    var lr = linkRow(M.selGroups()); lr.desc = T('adv.hand.kinds'); rows(box, [lr]);
    box = sec(body, 'ctl', cur ? T('adv.ctl.cur', label(cur)) : T('adv.ctl'), true, T('adv.ctl.sub'));
    if (all.length) controlChips(box, anim, cur); else box.appendChild(h('p', 'cr_hint', T('ctl.none')));
    if (cur) {
      var c = cfg(cur), md = modeOf(cur), n = chainOf(cur).length, set = function (patch) { api.setCfg(cur, patch); };
      sub(box, T('adv.type', label(cur)));
      if (md === 'aim') {
        box.appendChild(h('p', 'cr_hint', T('adv.aim.hint')));
        var fw = JSON.stringify(c.fwd || FWD.front);
        chips(box, Object.keys(FWD).map(function (k) { return chip(T('adv.fwd.' + k), JSON.stringify(FWD[k]) === fw, function () { set({ fwd: FWD[k] }); }, T('adv.fwd.tip')); }));
        box.appendChild(line(T('adv.amount'), numIn(c.amount == null ? 100 : c.amount, 0, 100, 5, function (v) { set({ amount: v >= 100 ? null : v }); }), T('adv.amount.tip'), T('adv.amount.note')));
        box.appendChild(line(T('adv.aimMax'), numIn(c.max || 0, 0, 180, 5, function (v) { set({ max: v || null }); }), T('adv.aimMax.tip'), T('adv.zeroOff')));
      } else {
        chips(box, [
          chip(T('adv.mode.auto'), !c.mode, function () { set({ mode: null }); }, T('adv.mode.auto.tip')),
          chip(T('adv.mode.limb'), c.mode === 'limb', function () { set({ mode: 'limb' }); }, T('adv.mode.limb.tip'), n === 3 ? '' : T('adv.mode.limb.off')),
          chip(T('adv.mode.limit'), c.mode === 'limit', function () { set({ mode: 'limit' }); }, T('adv.mode.limit.tip'))]);
        box.appendChild(h('p', 'cr_hint', T('adv.now.' + md)));
        if (md === 'limb') {
          box.appendChild(h('p', 'cr_hint', T('adv.axis.lbl')));
          chips(box, [chip(T('adv.axis.auto'), !c.axis, function () { set({ axis: null }); }, T('adv.axis.tip'))].concat(['x', 'y', 'z'].map(function (k) { return chip(T('adv.axis', k.toUpperCase()), c.axis === k, function () { set({ axis: k }); }, T('adv.axis.tip')); }),
            [chip(T('adv.flip'), !!c.flip, function () { set({ flip: !c.flip }); }, T('adv.flip.tip'))]));
          box.appendChild(line(T('adv.max'), numIn(c.max || 150, 10, 175, 5, function (v) { set({ max: v === 150 ? null : v }); }), T('adv.max.tip')));
          box.appendChild(line(T('adv.soft'), numIn(c.soft || 0, 0, 50, 5, function (v) { set({ soft: v || null }); }), T('adv.soft.tip'), T('adv.soft.note')));
        }
        if (md === 'limit') {
          box.appendChild(line(T('adv.jmax'), numIn(c.max || 45, 5, 170, 5, function (v) { set({ max: v === 45 ? null : v }); }), T('adv.jmax.tip')));
          box.appendChild(line(T('adv.bias'), numIn(c.bias || 0, -100, 100, 10, function (v) { set({ bias: v || null }); }), T('adv.bias.tip'), T('adv.bias.note')));
        }
        chips(box, [chip(T('adv.lock'), !!cur.lock_ik_target_rotation, function () {
          M.edit(T('cfg.undo', label(cur)), { elements: [cur] }, function () { cur.lock_ik_target_rotation = !cur.lock_ik_target_rotation; });
          try { if (G.Modes.animate) G.Animator.preview(); } catch (e) { }
        }, T('adv.lock.tip'))]);
        if (!node(cur.ik_pole) && n >= 3) rows(box, [{ icon: 'add_location', name: T('pole.add'), desc: T('pole.add.desc'), ready: true, run: function () { api.addPole({ control: cur }); } }]);
      }
      // ---- its exact place at the playhead
      if (anim) {
        sub(box, T('adv.place'));
        var at = placeOf(cur).toArray().map(function (v) { return Math.round(v * 100) / 100; });
        box.appendChild(line(T('adv.place.xyz'), ['X', 'Y', 'Z'].map(function (nm, i) {
          return numIn(at[i], -4096, 4096, 0.25, function (v) { var p = at.slice(); p[i] = v; M.edit(T('handle.undo', cur.name), { animations: [anim] }, function () { keyAt(anim, cur, p); }); try { G.Animator.preview(); } catch (e) { } }, nm);
        }), T('adv.place.tip')));
      }
    }
    if (mv.advTab) mv.advTab(body, api.ui, anim, cur);
    group(body, T('adv.g.keys'));
    var pro = mod('anim_pro'); if (pro.advTab) pro.advTab(body, api.ui, anim);
    group(body, T('adv.g.more'));
    box = sec(body, 'more', T('adv.more'), true, T('adv.more.sub'));
    rows(box, ['cpmplus_ik_bake', 'cpmplus_ik_fk', 'cpmplus_w3animtools_check', 'cpmplus_optim', 'cpmplus_w3animtools_tween', 'cpmplus_w3animtools_f17', 'cpmplus_extra_f5', 'cpmplus_extra_g63']);
  }
  /** the reach bar of the chosen control, from what is drawn now (cheap: two pivots) */
  function showReach() {
    if (!el || !meter || !meter.isConnected) return;
    var c = node(chosen);
    if (!c || controls().indexOf(c) < 0) return;
    var v; try { v = stretchNow(c); } catch (e) { return; }
    var pct = Math.round(v * 100);
    meter.className = 'cr_meter' + (v > 1.001 ? ' bad' : '');
    meter.firstChild.style.width = Math.min(100, pct) + '%';
    meter.lastChild.textContent = v > 1.001 ? T('reach.over', pct) : T('reach.now', pct);
  }
  /** a new animation of the user's own: the guided dialog that gives it the right CPM kind (gesture, toggle, pose, always on...) */
  function newAnim() { G.BarItems.cpmplus_w3animtools_recipe.trigger(); }
  /** every animation kind CPM has (holding an item, armour, value bar...): CPM's own wizard */
  function allKinds() { G.BarItems.cpmplus_animation_wizard.trigger(); }
  /** step 1 skipped: the user animates the folders by hand (FK), no IK controls */
  var NOIK = 'cpmplus.rig.noik', DOC = 'https://github.com/solismissus-bot/CPM-Plugin-Plus/blob/main/docs/IK_E_ANIMACAO.md';
  function noIk() { try { return localStorage.getItem(NOIK) === '1'; } catch (e) { return false; } }
  function setNoIk(on) { try { localStorage.setItem(NOIK, on ? '1' : '0'); } catch (e) { } later(); }
  /** an animation with no key at all yet: the moment a newcomer needs to be told what to do */
  /** how many different times the busiest channel of the animation has keys at: 0 = empty, 1 = a still pose (nothing moves on Space) */
  function keyTimes(a) {
    var best = 0;
    Object.keys(a && a.animators || {}).forEach(function (k) {
      var by = {}; ((a.animators[k] || {}).keyframes || []).forEach(function (f) { (by[f.channel] = by[f.channel] || {})[f.time] = 1; });
      Object.keys(by).forEach(function (c) { best = Math.max(best, Object.keys(by[c]).length); });
    });
    return best;
  }
  /** where the second key goes: 1 s (or the end of a shorter animation) after a key near the start, else the start */
  function nextKeyTime(a) {
    var t1 = Infinity;
    Object.keys(a.animators || {}).forEach(function (k) { ((a.animators[k] || {}).keyframes || []).forEach(function (f) { t1 = Math.min(t1, f.time); }); });
    return t1 < 0.5 ? Math.min(1, a.length > 0 ? a.length : 1) : 0;
  }
  var played = {}, showAll = false;
  function animSelect(bar, hot) {
    var all = (G.Animation.all || []).slice(), cur = G.Animation.selected, row = h('div', 'cr_ctxrow');
    if (!all.length) row.appendChild(h('span', '', T('ctx.none')));
    else {
      var s = h('select');
      if (!cur) s.appendChild(new Option(T('ctx.pick'), ''));
      all.forEach(function (a) { var o = new Option(a.name, a.uuid); if (a === cur) o.selected = true; s.appendChild(o); });
      s.appendChild(new Option(T('ctx.opt.new'), '+new')); s.appendChild(new Option(T('ctx.opt.all'), '+all'));
      s.title = T('ctx.tip'); s.onkeydown = function (e) { e.stopPropagation(); };
      s.onchange = guard('animation', function () {
        var v = s.value, a = all.filter(function (x) { return x.uuid === v; })[0];
        s.blur();
        if (a) a.select(); else if (v === '+new') newAnim(); else if (v === '+all') allKinds();
      });
      row.appendChild(h('span', 'lbl', T('ctx.anim'))); row.appendChild(s);
    }
    row.appendChild(chip(T(all.length ? 'ctx.new' : 'ctx.create'), false, newAnim, T('ctx.new.tip')));
    bar.appendChild(row);
  }
  /** the guide at the top of the window: the next step and the button that does it (state is read live, nothing to dismiss) */
  function ctxBar(bar) {
    var hot = Date.now() - flash < 2500;
    bar.textContent = ''; bar.className = 'cr_ctx'; bar.style.display = '';
    if (!G.Project || !M.isCpm()) { bar.style.display = 'none'; return; }
    var cs = controls(), done = [cs.length > 0 || noIk(), !!G.Modes.animate, !!(G.Modes.animate && G.Animation.selected)], n = done.indexOf(false);
    if (hot && n >= 0) n = !done[1] ? 1 : !done[2] ? 2 : n;   // a function asked for the mode / the animation: show that step
    if (n >= 0) {
      bar.className += ' warn';
      var ps = h('div', 'cr_steps');
      ['rig', 'mode', 'anim', 'go'].forEach(function (k, i) {
        var p = h('span', i < 3 && done[i] ? 'ok' : i === n ? 'now' : '', (i < 3 && done[i] ? '\u2713 ' : (i + 1) + '. ') + T('step.' + k));
        p.title = T('step.' + k + '.tip'); ps.appendChild(p);
      });
      bar.appendChild(ps);
    }
    var row = h('div', 'cr_ctxrow');
    if (n === 0) {
      // making his own comes first: the button names the folder he picked; the ready-made rigs are shortcuts beside it
      var own = linkRow(M.selGroups());
      bar.appendChild(h('div', 'cr_say', T('step.rig.say')));
      row.appendChild(chip(own.name, false, own.run, own.desc, own.ready ? '' : own.why));
      bar.appendChild(row); row = h('div', 'cr_ctxrow'); row.appendChild(h('span', 'lbl', T('step.rig.or')));
      row.appendChild(chip(T('step.rig.body'), false, function () { G.BarItems.cpmplus_ik_body.trigger(); }, T('step.rig.body.tip')));
      row.appendChild(chip(T('step.rig.auto'), false, function () { api.autoRig({}); }, T('step.rig.auto.tip')));
      row.appendChild(chip(T('step.rig.fk'), false, function () { setNoIk(true); }, T('step.rig.fk.tip')));
      bar.appendChild(row);
    } else if (n === 1) {
      bar.appendChild(h('div', 'cr_say', T('ctx.mode', G.Mode && G.Mode.selected ? G.Mode.selected.name : '')));
      row.appendChild(chip(T('ctx.go'), false, function () { G.Modes.options.animate.select(); }, T('ctx.go.tip')));
      bar.appendChild(row);
      var more = linkRow(M.selGroups()), r3 = h('div', 'cr_ctxrow');   // more parts (the other legs, the tail) without leaving the guide
      r3.appendChild(h('span', 'lbl', T('step.more')));
      r3.appendChild(chip(more.ready ? more.name : T('step.more.pick'), false, guard(more.name, more.run), more.desc, more.ready ? '' : more.why));
      bar.appendChild(r3);
    } else {
      if (n === 2) bar.appendChild(h('div', 'cr_say', T('step.anim.say')));
      animSelect(bar, hot);
      var a = G.Animation.selected, kt = n < 0 && a ? keyTimes(a) : -1, r2 = h('div', 'cr_ctxrow');
      if (kt === 0) {
        bar.appendChild(h('div', 'cr_say small', T(cs.length ? 'step.go.ik' : 'step.go.fk')));
        if (cs.length && !handlesOn) r2.appendChild(chip(T('handles'), false, function () { api.handles(true); }, T('handles.tip')));
        if (!cs.length) r2.appendChild(chip(T('step.fk.undo'), false, function () { setNoIk(false); }, T('step.fk.undo.tip')));
      } else if (kt === 1) {   // one key is a still pose: the moment a newcomer thinks the animation is broken
        var t2 = nextKeyTime(a);
        bar.className += ' warn';
        bar.appendChild(h('div', 'cr_say', T('step.one')));
        r2.appendChild(chip(T('step.one.go', num(t2)), false, function () { G.Timeline.setTime(t2); G.Animator.preview(); later(); }, T('step.one.tip')));
      } else if (kt > 1 && !played[a.uuid]) {
        bar.appendChild(h('div', 'cr_say small', T('step.play')));
        r2.appendChild(chip(T('step.play.go'), false, function () { G.Timeline.start(); }, T('step.play.tip')));
      }
      if (r2.firstChild) bar.appendChild(r2);
    }
    if (hot) bar.className += ' hot';
    return n;
  }
  function tabBody(which, body) {
    if (which === 'anim') animTab(body);
    else if (which === 'adv') advTab(body);
    else if (which === 'kit') { var k = mod('anim_kit'); if (k.tab) k.tab(body, api.ui, needAnim()); }
    else makeTab(body);
  }
  /** with a search text: every tab's content one after the other, only the functions that have the text */
  function applyFind(body) {
    var q = find.trim().toLowerCase(), pick = '.cr_row,.cr_chip,.cr_line', showing = function (e) { return e.style.display !== 'none'; };
    [].forEach.call(body.querySelectorAll(pick), function (e) { if ((e.textContent + ' ' + (e.title || '')).toLowerCase().indexOf(q) < 0) e.style.display = 'none'; });
    [].forEach.call(body.querySelectorAll('.cr_chips'), function (b) { if (![].some.call(b.children, showing)) b.style.display = 'none'; });
    [].forEach.call(body.querySelectorAll('.cr_box'), function (b) {
      if ([].some.call(b.querySelectorAll(pick), showing)) return;
      b.style.display = 'none'; if (b.previousSibling) b.previousSibling.style.display = 'none';
    });
    [].forEach.call(body.querySelectorAll('.cr_hint,.cr_meter,.cr_item,.cr_group,.cr_sub,.cr_card>b'), function (e) { e.style.display = 'none'; });
    [].forEach.call(body.querySelectorAll('.cr_tabname'), function (t) {
      var any = false;
      for (var n = t.nextSibling; n && !(n.classList && n.classList.contains('cr_tabname')); n = n.nextSibling) if (n.classList && n.classList.contains('cr_box') && showing(n)) any = true;
      if (!any) t.style.display = 'none';
    });
    if (![].some.call(body.querySelectorAll(pick), showing)) body.appendChild(h('p', 'cr_hint', T('find.none', find)));
  }
  function draw() {
    if (!el) return;
    var body = el.querySelector('.cr_body'), foot = el.querySelector('.cr_foot'), top = body.scrollTop, keep = tab;
    body.textContent = ''; foot.textContent = ''; meter = null;
    var bar = el.querySelector('.cr_ctx'); if (!bar) { bar = h('div', 'cr_ctx'); el.insertBefore(bar, body); }
    var step = ctxBar(bar);
    [].forEach.call(el.querySelectorAll('.cr_tabs div'), function (d) { d.className = d.getAttribute('data-tab') === tab && !find ? 'on' : ''; });
    if (!G.Project || !M.isCpm()) { body.appendChild(h('p', 'cr_hint', T('need.cpm'))); return; }
    if (step >= 0 && !showAll && !find.trim()) {
      var more = h('div', 'cr_more', T('focus.more')); more.title = T('focus.tip');
      more.onclick = function () { showAll = true; draw(); };
      body.appendChild(more); body.scrollTop = 0; seeLine(foot); return;
    }
    try {
      if (find.trim()) { TABS.forEach(function (tb) { tab = tb; body.appendChild(h('div', 'cr_tabname', T('tab.' + tb))); tabBody(tb, body); }); tab = keep; applyFind(body); }
      else tabBody(tab, body);
    } catch (x) { tab = keep; L.warn('ik window', x); body.appendChild(h('p', 'cr_hint', String(x && x.message || x))); }
    if (status) body.appendChild(h('div', 'cr_out', status));
    // long texts: one line under a button, two lines for a hint; the whole text on hover, a click on a hint opens it
    [].forEach.call(body.querySelectorAll('.cr_row span'), function (e) { e.title = e.textContent; });
    [].forEach.call(body.querySelectorAll('.cr_hint'), function (e) {
      if (e.textContent.length < 140 || e.textContent.indexOf('\n') >= 0) return;
      e.classList.add('cut'); e.title = e.textContent; e.onclick = function () { e.classList.toggle('cut'); };
    });
    body.scrollTop = top;
    seeLine(foot);
  }
  /** 'Ver no jogo': one line, a list of the game's poses */
  function seeLine(foot) {
    var row = h('div', 'cr_ctxrow'), lb = h('b', '', T('see')), s = h('select');
    lb.title = T('see.tip'); s.title = T('see.tip');
    s.appendChild(new Option(T('see.off'), ''));
    POSES.forEach(function (p) { var o = new Option(T('see.' + p), p); if (pv && pv.pose === p) o.selected = true; s.appendChild(o); });
    s.onkeydown = function (e) { e.stopPropagation(); };
    s.onchange = function () { var v = s.value; s.blur(); if (v) api.see(v); else api.stopSeeing(); };
    row.appendChild(lb); row.appendChild(s); foot.appendChild(row);
  }
  var timer = null;
  function later() { clearTimeout(timer); timer = setTimeout(draw, 60); }
  function place(pos) {
    var w = window.innerWidth, hh = window.innerHeight;
    el.style.left = Math.max(0, Math.min(w - 120, pos && pos[0] != null ? pos[0] : w - 412)) + 'px';
    el.style.top = Math.max(0, Math.min(hh - 60, pos && pos[1] != null ? pos[1] : 96)) + 'px';
  }
  function style() { if (!document.getElementById(STYLE)) { var st = h('style'); st.id = STYLE; st.textContent = CSS; document.head.appendChild(st); } }
  api.open = function (which) {
    if (TABS.indexOf(which) >= 0) { tab = which; find = ''; showAll = true; }   // a menu asked for that tab: show it
    if (el) { var fi = el.querySelector('.cr_find input'); if (fi) fi.value = find; draw(); return true; }
    style();
    el = h('div'); el.id = WIN;
    var head = h('div', 'cr_head'), x = h('i', 'material-icons cr_x', 'close'), tabs = h('div', 'cr_tabs'), fbox = h('div', 'cr_find'), fin = h('input');
    var help = h('i', 'material-icons cr_x cr_help', 'help_outline'); help.title = T('help.tip');
    help.onclick = function () { try { G.Blockbench.openLink(DOC); } catch (e) { quick(DOC); } };
    head.appendChild(icon('precision_manufacturing')); head.appendChild(h('b', '', T('title'))); head.appendChild(help); head.appendChild(x);
    TABS.forEach(function (tb) {
      var d = h('div', '', T('tab.' + tb)); d.setAttribute('data-tab', tb); d.title = T('tab.' + tb + '.tip');
      d.onclick = function () { tab = tb; showAll = true; status = ''; find = ''; fin.value = ''; el.querySelector('.cr_body').scrollTop = 0; draw(); };
      tabs.appendChild(d);
    });
    fin.type = 'text'; fin.placeholder = T('find'); fin.oninput = function () { find = fin.value; draw(); };
    fin.onkeydown = function (e) { e.stopPropagation(); if (e.key === 'Escape') { fin.value = ''; find = ''; draw(); fin.blur(); } };
    fbox.appendChild(icon('search')); fbox.appendChild(fin);
    el.appendChild(head); el.appendChild(tabs); el.appendChild(fbox); el.appendChild(h('div', 'cr_ctx')); el.appendChild(h('div', 'cr_body')); el.appendChild(h('div', 'cr_foot'));
    document.body.appendChild(el);
    var pos = null; try { pos = JSON.parse(localStorage.getItem(POS)); } catch (e) { }
    place(pos);
    x.onclick = function () { api.close(); };
    head.onmousedown = function (e) {
      if (e.target === x || e.target === help) return;
      var r = el.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
      var move = function (m) { place([m.clientX - dx, m.clientY - dy]); };
      var up = function () { document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up); var q = el.getBoundingClientRect(); try { localStorage.setItem(POS, JSON.stringify([q.left, q.top])); } catch (z) { } };
      document.addEventListener('mousemove', move); document.addEventListener('mouseup', up);
      e.preventDefault();
    };
    meterTimer = setInterval(showReach, 150);
    draw();
    return true;
  };
  api.close = function () { api.stopSeeing(); clearInterval(meterTimer); if (el) { el.remove(); el = null; } return true; };
  api.toggle = function () { return el ? api.close() : api.open(); };
  api.isOpen = function () { return !!el; };
  api.find = function (text) { find = String(text || ''); if (el) { el.querySelector('.cr_find input').value = find; draw(); } return find; };
  /** for the menus (Java actions): the function on what is selected */
  api.followAction = function () { return api.follow({}); };
  api.mirrorAction = function () { return api.mirror({}); };
  api.mirrorHalfAction = function () { return api.mirror({ half: true }); };
  api.unrigAction = function () { return api.unrig({}); };
  api.fitReachAction = function () { return api.fitReach({}); };
  api.openKit = function () { return api.open('kit'); };
  api.controls = controls; api.twinOf = twinOf; api.swapSide = swapSide; api.thin = thin; api.chainOf = chainOf;
  api.modeOf = modeOf; api.cfg = cfg; api.nativeSolver = function (on) { nativeIK = !!on; };   /* (tests and before / after pictures) */
  api.reachOf = reachOf; api.stretchNow = stretchNow; api.poseOf = poseOf; api.limbOf = limbOf; api.pick = function (c) { chosen = c ? c.uuid : null; later(); };
  /** for the other modules of the window (rig_moves, anim_kit): this file's helpers and its window pieces */
  api.u = { T: T, quick: quick, fail: fail, r4: r4, num: num, node: node, sampled: sampled, placeOf: placeOf, frameTimes: frameTimes, thin: thin, setKeys: setKeys, keyAt: keyAt,
    needAnim: needAnim, animWhy: animWhy, unwrap: unwrap, hasKeys: hasKeys, keysOf: keysOf, valueAt: valueAt, copyKeys: copyKeys, within: within, current: current, label: label, later: later, isEff: isEff,
    isUnder: isUnder, sides: sides, typeOf: typeOf, HAND: HAND, FOOT: FOOT };
  api.ui = { h: h, icon: icon, chip: chip, chips: chips, row: row, rows: rows, sec: sec, line: line, numIn: numIn, guard: guard, group: group, sub: sub };

  api.install = function () {
    patchIK();
    style();
    hraf = requestAnimationFrame(hframe);
    var on = function (ev, fn) { G.Blockbench.on(ev, fn); cleanups.push(function () { try { G.Blockbench.removeListener(ev, fn); } catch (e) { } }); };
    ['update_selection', 'undo', 'redo', 'finished_edit', 'select_animation', 'select_mode', 'select_project'].forEach(function (ev) { on(ev, function () { if (el) later(); }); });
    on('select_mode', function () { if (pv && !switching && !G.Modes.animate) api.stopSeeing(); else if (el) later(); });
    // the timeline shows every part with keys, not only the one clicked (a newcomer reads an empty timeline as 'no animation')
    var pin = function () {
      var an = G.Animation.selected;
      if (!an || !G.Modes.animate || !M.isCpm() || !G.Timeline || !G.Timeline.animators) return;
      Object.keys(an.animators || {}).forEach(function (k) { var x = an.animators[k]; if (x && x.keyframes && x.keyframes.length && G.Timeline.animators.indexOf(x) < 0 && x.addToTimeline) x.addToTimeline(true); });
    };
    ['update_selection', 'select_animation', 'finished_edit', 'undo', 'redo', 'select_mode'].forEach(function (ev) { on(ev, function () { setTimeout(pin, 0); }); });
    on('select_project', function () { showAll = false; });
    // Space on a still pose: say why nothing moves, right where it happens
    on('timeline_play', function () {
      var a = G.Animation.selected; if (!a || !M.isCpm()) return;
      var kt = keyTimes(a);
      if (kt === 1) quick(T('play.one'));
      else if (kt > 1 && !played[a.uuid]) { played[a.uuid] = 1; if (el) later(); }
    });
    on('unselect_project', function () { reachCache = {}; status = ''; api.stopSeeing(true); dropHandles(); });
    on('close_project', function () { reachCache = {}; status = ''; api.stopSeeing(true); dropHandles(); });
  };
  api.uninstall = function () {
    api.stopSeeing();
    clearInterval(meterTimer);
    cancelAnimationFrame(hraf); dropHandles();
    if (el) { el.remove(); el = null; }
    var st = document.getElementById(STYLE); if (st) st.remove();
    cleanups.splice(0).forEach(function (f) { try { f(); } catch (e) { } });
  };
  return api;
})
