/*
 * CPM Plugin+ beta41 - big models and big textures in Blockbench (CPM projects only; toggle 'Desempenho em modelos
 * grandes' in CPM+ > Modelagem, on by default, remembered). Measured on a 7,727-cube model with a 1000x4191 skin:
 * - Pixel grid: Blockbench draws one line per texture pixel on every cube in Paint mode (1.9 million lines, 6,000
 *   more draw calls: 42 -> 27 ms a frame without it, 1 s to rebuild on every switch to Paint, undo, HD...). Here the
 *   grid is drawn by the texture's own shader: a line where two texture pixels meet, about one screen pixel wide,
 *   fading out when a texture pixel is under ~2 screen pixels (Blockbench's lines turn grey there). Same setting,
 *   same colour; nothing else in the picture changes (checked pixel by pixel with the grid off).
 * - Drawing: Blockbench draws the whole scene ~30 times a second even when nothing moves (25-40 ms each frame on a
 *   big model, so every click in the interface waited up to 40 ms). In Edit / Paint mode a frame is drawn only when
 *   something can have changed (Blockbench event, mouse or key, texture / geometry / material update, object added
 *   or removed, camera moved, Canvas update) and at least 4 times a second anyway.
 * - Automatic backup: Blockbench saves the whole project to its recovery storage every 30 s (1.9 s frozen on this
 *   model, animations included). It now runs only when something was edited since the last one (an undo step that
 *   is not just a selection; at least every 5 min anyway) and waits until the mouse and keyboard rest for 1.5 s.
 * - Entering Animate mode: Blockbench looks for an animator by bone name for every group (each one walks all the
 *   animators: 4.2 s). The same search through an index by name, same result (tested with repeated names).
 * - Select all / unselect all: Blockbench filtered the whole selection for every cube selected (1.3 s for 7,727) and
 *   removed them one by one from the front of the list (0.6 s).
 * Loaded after the modelling engine (L.core.modules.model).
 */
(function (L) {
  'use strict';
  var G = L.G, M = L.core.modules.model, T = M.T;
  var api = {};
  var OPT = 'model.perf';
  var item = null, undoers = [];
  var stats = { drawn: 0, skipped: 0, byTime: 0, byCamera: 0, backupDone: 0, backupSkipped: 0, backupWaited: 0, animIndex: 0, animByName: 0 };

  function on() { return item ? !!item.value : !!L.opt(OPT, true); }
  function cpm() { return !!(G.Project && G.Format && G.Format.id === 'cpm'); }
  function active() { return on() && cpm(); }
  function later(f) { undoers.push(f); }

  // =================================================================== pixel grid in the texture shader
  var grid = { shared: null, patched: new WeakMap(), basics: [], webgl2: null };
  // distance (screen pixels) to the nearest edge between two texture pixels; fades out below ~2 screen pixels a texel
  var GRID_CALC = 'float cpmL=0.0;if(cpmGrid.x>0.5){vec2 cpmT2=vUv*vec2(textureSize(map,0));vec2 cpmW=max(fwidth(cpmT2),vec2(1e-6));'
    + 'vec2 cpmD=abs(fract(cpmT2+0.5)-0.5)/cpmW;cpmL=(1.0-smoothstep(0.0,1.0,min(cpmD.x,cpmD.y)))*smoothstep(cpmGrid.z,cpmGrid.w,1.0/max(cpmW.x,cpmW.y))*cpmGrid.y;}';
  var GRID_DECL = 'uniform vec4 cpmGrid;uniform vec3 cpmGridColor;';
  // Blockbench's texture material (texture.frag.glsl): lines also over clear pixels, like its own line grid
  var BB_UNI = 'uniform sampler2D map;', BB_DISCARD = 'if(color.a<0.01)discard;', BB_END = '\n#include <clipping_planes_fragment>';
  // CPM+'s glow / recolour materials (MeshBasicMaterial, util/MaterialGroup.java)
  var BASIC_OUT = 'gl_FragColor = vec4( outgoingLight, diffuseColor.a );';
  function gridUniforms() {
    if (!grid.shared) grid.shared = { cpmGrid: { value: new G.THREE.Vector4(0, 1, 1.5, 3.0) }, cpmGridColor: { value: new G.THREE.Color(0x888888) } };
    return grid.shared;
  }
  function webgl2() {
    if (grid.webgl2 === null) { try { grid.webgl2 = !!G.Preview.selected.renderer.capabilities.isWebGL2; } catch (e) { return false; } }
    return grid.webgl2;
  }
  function patchMaterial(mat) {
    if (!mat) return false;
    if (grid.patched.has(mat)) return true;
    var u = gridUniforms();
    if (mat.isShaderMaterial && typeof mat.fragmentShader === 'string' && mat.uniforms && mat.uniforms.map) {
      var fs = mat.fragmentShader;
      if (fs.indexOf(BB_UNI) < 0 || fs.indexOf(BB_DISCARD) < 0 || fs.indexOf(BB_END) < 0) return false;
      grid.patched.set(mat, fs);
      mat.uniforms.cpmGrid = u.cpmGrid; mat.uniforms.cpmGridColor = u.cpmGridColor;
      mat.fragmentShader = fs.replace(BB_UNI, BB_UNI + GRID_DECL).replace(BB_DISCARD, GRID_CALC + 'bool cpmClear=color.a<0.01;if(cpmClear&&cpmL<0.01)discard;')
        .replace(BB_END, 'if(cpmClear)gl_FragColor=vec4(cpmGridColor,cpmL);else gl_FragColor.rgb=mix(gl_FragColor.rgb,cpmGridColor,cpmL);' + BB_END);
      mat.needsUpdate = true;
      return true;
    }
    if (mat.isMeshBasicMaterial && mat.cpm_materialGroup && mat.map) {
      grid.patched.set(mat, null); grid.basics.push(mat);
      mat.onBeforeCompile = function (sh) {
        if (sh.fragmentShader.indexOf(BASIC_OUT) < 0) return;
        sh.uniforms.cpmGrid = u.cpmGrid; sh.uniforms.cpmGridColor = u.cpmGridColor;
        sh.fragmentShader = GRID_DECL + sh.fragmentShader.replace(BASIC_OUT, BASIC_OUT + '\n#ifdef USE_MAP\n' + GRID_CALC + 'gl_FragColor.rgb=mix(gl_FragColor.rgb,cpmGridColor,cpmL);\n#endif');
      };
      mat.needsUpdate = true;
      return true;
    }
    return false;
  }
  function gridWanted() {
    var Mo = G.Modes, S = G.settings;
    return !!(Mo && S && ((Mo.paint && S.painting_grid && S.painting_grid.value) || (Mo.edit && S.pixel_grid && S.pixel_grid.value)));
  }
  function gridSync() {
    if (!grid.shared && !active()) return;
    var u = gridUniforms(), want = active() && gridWanted() ? 1 : 0;
    if (u.cpmGrid.value.x !== want) u.cpmGrid.value.x = want;
    var col = G.Canvas && G.Canvas.gizmo_colors && G.Canvas.gizmo_colors.grid;
    if (col && !u.cpmGridColor.value.equals(col)) u.cpmGridColor.value.copy(col);
    if (active() && webgl2()) (G.Texture && G.Texture.all || []).forEach(function (t) { patchMaterial(t.material); });
  }
  /** the shader draws this cube's grid (every material of it patched) */
  function shaderGrid(cube) {
    if (!active() || !webgl2()) return false;
    var m = cube && cube.mesh && cube.mesh.material;
    if (!m) return false;
    if (Array.isArray(m)) { for (var i = 0; i < m.length; i++) if (!patchMaterial(m[i])) return false; return m.length > 0; }
    return patchMaterial(m);
  }
  function installGrid() {
    var ctl = G.Cube && G.Cube.preview_controller, orig = ctl && ctl.updatePixelGrid;
    if (typeof orig !== 'function') return;
    ctl.updatePixelGrid = function (cube) {
      if (!shaderGrid(cube)) return orig.apply(this, arguments);
      gridSync();
      var mesh = cube.mesh; if (!mesh) return;
      if (mesh.grid_box) { mesh.remove(mesh.grid_box); if (mesh.grid_box.geometry) mesh.grid_box.geometry.dispose(); mesh.grid_box = null; }
      if (typeof this.dispatchEvent === 'function') this.dispatchEvent('update_painting_grid', { element: cube });
    };
    var onFrame = function () { gridSync(); };
    G.Blockbench.on('render_frame', onFrame);
    later(function () {
      ctl.updatePixelGrid = orig;
      G.Blockbench.removeListener('render_frame', onFrame);
      (G.Texture && G.Texture.all || []).forEach(function (t) {
        var m = t.material, fs = m && grid.patched.get(m);
        if (fs) { m.fragmentShader = fs; delete m.uniforms.cpmGrid; delete m.uniforms.cpmGridColor; m.needsUpdate = true; grid.patched.delete(m); }
      });
      grid.basics.splice(0).forEach(function (m) { delete m.onBeforeCompile; m.needsUpdate = true; grid.patched.delete(m); });
      try { G.Canvas.updatePixelGrid(); } catch (e) { }
    });
  }

  // =================================================================== a frame only when something changed
  var draw = { dirty: 3, inFrame: false, cams: new WeakMap(), last: new WeakMap() };
  function mark() { draw.dirty = 3; }
  function drawOnDemand() {
    var Mo = G.Modes;
    return active() && !!(Mo && (Mo.edit || Mo.paint)) && !(G.TextureAnimator && G.TextureAnimator.isPlaying) && !(G.Timeline && G.Timeline.playing);
  }
  function cameraMoved(p) {
    var c = p.camera, t = p.controls && p.controls.target;
    if (!c) return true;
    var s = draw.cams.get(p), fresh = !s;
    if (!s) draw.cams.set(p, s = new Float64Array(14));
    var v = [c.position.x, c.position.y, c.position.z, c.quaternion.x, c.quaternion.y, c.quaternion.z, c.quaternion.w,
      c.zoom || 1, c.fov || 0, t ? t.x : 0, t ? t.y : 0, t ? t.z : 0, p.width || 0, p.height || 0];
    var moved = fresh;
    for (var i = 0; i < 14; i++) if (s[i] !== v[i]) { moved = true; s[i] = v[i]; }
    return moved;
  }
  function wrapMethod(obj, name, before) {
    var f = obj && obj[name];
    if (typeof f !== 'function') return;
    obj[name] = function () { before(); return f.apply(this, arguments); };
    later(function () { obj[name] = f; });
  }
  function wrapSetter(proto, prop) {
    var d = proto && Object.getOwnPropertyDescriptor(proto, prop);
    if (!d || !d.set || !d.configurable) return;
    Object.defineProperty(proto, prop, { configurable: true, enumerable: d.enumerable, get: d.get, set: function (v) { if (v) mark(); d.set.call(this, v); } });
    later(function () { Object.defineProperty(proto, prop, d); });
  }
  function installOnDemand() {
    var THREE = G.THREE, Bb = G.Blockbench, PP = G.Preview && G.Preview.prototype, TU = G.TickUpdates;
    if (!THREE || !Bb || !PP || typeof PP.render !== 'function' || !TU || typeof TU.Run !== 'function') return;
    // Blockbench events (selection, edits, undo, textures...), except the frame's own
    var dispatch = Bb.dispatchEvent;
    Bb.dispatchEvent = function (name) { if (name !== 'render_frame') mark(); return dispatch.apply(this, arguments); };
    later(function () { Bb.dispatchEvent = dispatch; });
    // mouse and keys: clicks, wheel and keys anywhere; moves when dragging or over a 3D view
    var onPointer = function (e) { if (e.type !== 'pointermove' || e.buttons || (e.target && e.target.closest && e.target.closest('canvas, .preview'))) mark(); };
    var onOther = function () { mark(); };
    ['pointerdown', 'pointerup', 'pointermove', 'pointerleave', 'wheel'].forEach(function (t) { window.addEventListener(t, onPointer, { capture: true, passive: true }); });
    ['keydown', 'keyup', 'resize', 'focus', 'blur'].forEach(function (t) { window.addEventListener(t, onOther, { capture: true, passive: true }); });
    later(function () {
      ['pointerdown', 'pointerup', 'pointermove', 'pointerleave', 'wheel'].forEach(function (t) { window.removeEventListener(t, onPointer, { capture: true }); });
      ['keydown', 'keyup', 'resize', 'focus', 'blur'].forEach(function (t) { window.removeEventListener(t, onOther, { capture: true }); });
    });
    // three.js: texture / material / geometry marked for upload, objects added to or removed from the scene
    wrapSetter(THREE.Texture.prototype, 'needsUpdate');
    wrapSetter(THREE.Material.prototype, 'needsUpdate');
    wrapSetter(THREE.BufferAttribute.prototype, 'needsUpdate');
    ['add', 'remove', 'attach', 'clear'].forEach(function (m) { wrapMethod(THREE.Object3D.prototype, m, mark); });
    // Blockbench's Canvas updates (geometry, UV, visibility, outlines... some without an event)
    Object.keys(G.Canvas || {}).forEach(function (k) { if (/^(update|build|clear|outline|adapt)/.test(k)) wrapMethod(G.Canvas, k, mark); });
    // the frame of Blockbench's loop: TickUpdates.Run() opens it, the 'render_frame' event closes it (only the loop calls
    // Run; a render() called by anything else - screenshots, thumbnails - always draws)
    var run = TU.Run;
    TU.Run = function () { draw.inFrame = true; if (TU.selection || TU.UVEditor || TU.interface) mark(); return run.apply(this, arguments); };
    var onFrame = function () { draw.inFrame = false; if (draw.dirty > 0) draw.dirty--; };
    Bb.on('render_frame', onFrame);
    var render = PP.render;
    PP.render = function () {
      if (!draw.inFrame || !drawOnDemand()) return render.apply(this, arguments);
      if (this.controls && typeof this.controls.update === 'function') this.controls.update();
      var now = performance.now(), moved = cameraMoved(this), lt = draw.last.get(this) || 0;
      if (draw.dirty > 0 || moved || now - lt > 250) {
        if (!(draw.dirty > 0)) { if (moved) stats.byCamera++; else stats.byTime++; }
        draw.last.set(this, now); stats.drawn++;
        return render.apply(this, arguments);
      }
      stats.skipped++;
    };
    later(function () { TU.Run = run; Bb.removeListener('render_frame', onFrame); PP.render = render; });
  }

  // =================================================================== automatic backup
  function installBackup() {
    var AB = G.AutoBackup, orig = AB && AB.backupOpenProject;
    if (typeof orig !== 'function') return;
    var ids = new WeakMap(), next = 1, done = new Map(), lastInput = 0, waiting = 0;
    var idOf = function (o) { if (!o) return 0; var v = ids.get(o); if (!v) ids.set(o, v = next++); return v; };
    // the last undo step applied that is not just a selection
    var lastEdit = function () {
      var U = G.Undo; if (!U || !U.history) return null;
      for (var i = U.index - 1; i >= 0; i--) { var e = U.history[i]; if (e && e.type !== 'selection') return e; }
      return null;
    };
    var onInput = function () { lastInput = performance.now(); };
    ['pointerdown', 'pointermove', 'keydown', 'wheel'].forEach(function (t) { window.addEventListener(t, onInput, { capture: true, passive: true }); });
    AB.backupOpenProject = function () {
      if (!active()) return orig.apply(this, arguments);
      var P = G.Project, e = lastEdit(), sig = idOf(e) + ':' + G.Undo.index, s = done.get(P.uuid);
      // nothing edited since it was opened, or since the last backup (5 min at most)
      if ((!e && !s) || (s && s.sig === sig && Date.now() - s.t < 300000)) { stats.backupSkipped++; return Promise.resolve(); }
      if (waiting) return Promise.resolve();
      var t0 = performance.now(), self = this;
      return new Promise(function (res) {
        var go = function () {
          var now = performance.now();
          if (now - lastInput < 1500 && now - t0 < 60000) { stats.backupWaited++; waiting = setTimeout(go, 500); return; }
          waiting = 0;
          if (!G.Project || G.Project.uuid !== P.uuid) return res();
          done.set(P.uuid, { sig: idOf(lastEdit()) + ':' + G.Undo.index, t: Date.now() });
          stats.backupDone++;
          Promise.resolve(orig.call(self)).then(res, res);
        };
        go();
      });
    };
    later(function () {
      AB.backupOpenProject = orig;
      if (waiting) clearTimeout(waiting);
      ['pointerdown', 'pointermove', 'keydown', 'wheel'].forEach(function (t) { window.removeEventListener(t, onInput, { capture: true }); });
    });
  }

  // =================================================================== entering Animate mode (Animation.select)
  function installAnimSelect() {
    var Anim = G.Animation, AP = Anim && Anim.prototype, BA = G.BoneAnimator, Grp = G.Group;
    if (!AP || typeof AP.select !== 'function' || typeof AP.getBoneAnimator !== 'function' || !BA || !Grp) return;
    var select = AP.select, get = AP.getBoneAnimator, idx = null;
    // while select() asks every group for its animator: the animators a bone name can claim, by lower case name, in the
    // order of the animators object (the first one wins, as in Blockbench's loop)
    AP.select = function () {
      if (!active()) return select.apply(this, arguments);
      var byName = new Map();
      for (var key in this.animators) {
        var a = this.animators[key];
        if (a instanceof BA && a.type == 'bone' && a._name) {
          var k = String(a._name).toLowerCase(), l = byName.get(k);
          if (!l) byName.set(k, l = []);
          l.push({ key: key, a: a });
        }
      }
      idx = { anim: this, byName: byName };
      try { return select.apply(this, arguments); } finally { idx = null; }
    };
    AP.getBoneAnimator = function (node) {
      if (!idx || idx.anim !== this || !node || !(node instanceof Grp) || !node.constructor.animator || this.animators[node.uuid]
        || (node.scope && node.scope != this.scope)) return get.apply(this, arguments);
      stats.animIndex++;
      var uuid = node.uuid, l = idx.byName.get(String(node.name).toLowerCase()), match = null;
      if (l) for (var i = 0; i < l.length; i++) {
        var it = l[i];
        if (this.animators[it.key] !== it.a) { l.splice(i--, 1); continue; }// removed or replaced meanwhile
        if (it.a.group) continue;
        match = it.a; l.splice(i, 1);
        match.uuid = uuid; this.removeAnimator(it.key);
        l.push({ key: uuid, a: match });// last in the object's order now, and still claimable (as in Blockbench)
        stats.animByName++;
        break;
      }
      this.animators[uuid] = match || new node.constructor.animator(uuid, this);
      return this.animators[uuid];
    };
    later(function () { AP.select = select; AP.getBoneAnimator = get; });
  }

  // =================================================================== selecting many cubes (Cube.markAsSelected)
  function installSelect() {
    var C = G.Cube, CP = C && C.prototype, mark0 = CP && CP.markAsSelected, sup = CP && Object.getPrototypeOf(CP).markAsSelected;
    if (typeof mark0 !== 'function' || typeof sup !== 'function') return;
    CP.markAsSelected = function () {
      if (!active()) return mark0.apply(this, arguments);
      var was = this.selected, U = G.UVEditor;
      sup.apply(this, arguments);
      // Blockbench read Cube.selected[0] here (a filter of the whole selection): it always exists, this cube is in it
      if (!was && U) {
        var other = U.selected_faces.slice(), own = U.getSelectedFaces(this, true), self = this;
        if (other && other.length && !(own && own.length)) own.replace(other.filter(function (f) { return self.faces[f]; }));
      }
      return this;
    };
    later(function () { CP.markAsSelected = mark0; });
    // unselectAllElements removes the elements one by one from the front of the (reactive) selection list: n x n
    // (0.6 s for 7,727). The same unselect() of every element, with the list emptied once; Blockbench's own function
    // then does the rest (groups, mesh selection, animator) on the empty list. Every caller uses the global.
    var unsel = G.unselectAllElements;
    if (typeof unsel !== 'function') return;
    G.unselectAllElements = function (exceptions) {
      var P = G.Project, sel = P && P.selected_elements;
      if (!active() || exceptions || !Array.isArray(sel) || sel.length < 64) return unsel.apply(this, arguments);
      var list = sel.slice();
      sel.splice(0, sel.length);
      for (var i = 0; i < list.length; i++) list[i].unselect();
      return unsel.apply(this, arguments);
    };
    later(function () { G.unselectAllElements = unsel; });
  }

  // =================================================================== registration
  api.install = function () {
    item = L.mk('Toggle', 'cpmplus_model_perf', {
      name: T('perf'), description: T('perf.desc'), icon: 'speed', category: 'view', default: !!L.opt(OPT, true),
      onChange: function (v) {
        L.setOpt(OPT, !!v);
        mark();
        try { G.Canvas.updatePixelGrid(); } catch (e) { }
      }
    });
    try {
      var tools = G.MenuBar && G.MenuBar.menus && G.MenuBar.menus.cpm_plus_tools, sub = null;
      (tools && tools.structure || []).forEach(function (s) { if (s && s.id === 'cpmplus_sub_model') sub = s; });
      var kids = sub && sub.children;
      if (Array.isArray(kids) && kids.indexOf(item) < 0) { kids.push(item); later(function () { var k = kids.indexOf(item); if (k >= 0) kids.splice(k, 1); }); }
    } catch (e) { L.warn('could not place the performance toggle', e); }
    [installGrid, installOnDemand, installBackup, installAnimSelect, installSelect].forEach(function (f) {
      try { f(); } catch (e) { L.warn('performance patch ' + f.name + ' failed', e); }
    });
    try { if (active()) G.Canvas.updatePixelGrid(); } catch (e) { }
  };
  api.uninstall = function () {
    undoers.splice(0).reverse().forEach(function (f) { try { f(); } catch (e) { } });
    item = null;
  };
  api.panelItems = [{ sec: 'check', id: 'cpmplus_model_perf' }];
  // QA
  api.stats = function () { var o = {}; for (var k in stats) o[k] = stats[k]; return o; };
  api.mark = mark;
  return api;
})
