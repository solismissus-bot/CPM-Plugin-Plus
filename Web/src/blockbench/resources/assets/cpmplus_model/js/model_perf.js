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
 * - Painting (beta42): each mouse move of a stroke sends only the painted rectangles to the graphics card (it was the
 *   whole texture: 64 MB, 46 ms a move on a 1955 x 8192 skin) and the end of a stroke no longer sends it twice.
 * - Drawing in batches (beta43): in Edit / Paint the cubes are drawn as a few merged meshes per texture (4,900 draw
 *   calls -> ~7: 22 -> 1 ms a frame, 105 -> 4 ms with a 4x slower CPU), in Blockbench's own order (coplanar copies
 *   stay the same); glows are drawn after the rest, like in the game. The cubes stay in the scene, hidden from the
 *   camera only, so clicking, the outliner and every tool still use them; an edit rewrites only what it changed.
 * - Paint undo (beta43): the end of a stroke keeps the 64x64 blocks it changed (before / after) and undo / redo puts
 *   them back (Blockbench reloaded the whole PNG and rebuilt every face: 0.4 s, 1.7 s on 8k); the PNG of the texture
 *   is made in the background, and whatever needs it before that (save, export, undo copies) gets it made at once.
 * Loaded after the modelling engine (L.core.modules.model).
 */
(function (L) {
  'use strict';
  var G = L.G, M = L.core.modules.model, T = M.T;
  var api = {};
  var OPT = 'model.perf';
  var item = null, undoers = [];
  var stats = { drawn: 0, skipped: 0, byTime: 0, byCamera: 0, backupDone: 0, backupSkipped: 0, backupWaited: 0, animIndex: 0, animByName: 0, upPartial: 0, upFull: 0, upPixels: 0, upSkipped: 0 };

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

  // =================================================================== painting: only the painted part goes to the graphics card
  /**
   * beta42: every mouse move of a paint stroke marks the whole texture for upload (Painter.edit with use_cache ->
   * map.needsUpdate): a 1955 x 8192 texture is 64 MB to the graphics card, 46 ms a move before the frame is drawn, and
   * the end of the stroke sent it twice more (Blockbench marks it again when the PNG it made of the canvas loads).
   * While a brush edits (each move, and the end of the stroke), the writes to the texture canvas are recorded
   * (putImageData: Blockbench's brushes and ours write only that way) and only those rectangles are sent
   * (texSubImage2D, 0.5 ms for 300 x 300); the PNG made from the canvas is not sent again. Anything else drawn
   * meanwhile (fill, shapes, copy brush...), a texture with layers, a WebGL 1 view or one whose copy is not up to date:
   * the whole texture, as before.
   */
  var up = { by: null };// THREE texture -> what the brush wrote on its canvas meanwhile {tex, rects, unknown}
  var CTX_OTHER = ['drawImage', 'fillRect', 'strokeRect', 'clearRect', 'fill', 'stroke', 'fillText', 'strokeText'];
  function addRect(rec, x0, y0, x1, y1) {
    var c = rec.tex.canvas;
    x0 = Math.max(0, Math.floor(x0)); y0 = Math.max(0, Math.floor(y0)); x1 = Math.min(c.width, Math.ceil(x1)); y1 = Math.min(c.height, Math.ceil(y1));
    if (x1 <= x0 || y1 <= y0) return;
    var r = [x0, y0, x1, y1], l = rec.rects, again = true;
    // rectangles that touch (or nearly) become one
    while (again) {
      again = false;
      for (var i = 0; i < l.length; i++) {
        var q = l[i];
        if (q[0] <= r[2] + 32 && r[0] <= q[2] + 32 && q[1] <= r[3] + 32 && r[1] <= q[3] + 32) {
          r = [Math.min(q[0], r[0]), Math.min(q[1], r[1]), Math.max(q[2], r[2]), Math.max(q[3], r[3])];
          l.splice(i, 1); again = true; break;
        }
      }
    }
    l.push(r);
    if (l.length > 8) { var b = l.reduce(function (a, q) { return [Math.min(a[0], q[0]), Math.min(a[1], q[1]), Math.max(a[2], q[2]), Math.max(a[3], q[3])]; }); l.splice(0, l.length, b); }
  }
  /** the canvas rectangle a putImageData call writes, null when nothing */
  function putRect(args) {
    var data = args[0], dx = args[1], dy = args[2], sx = 0, sy = 0, sw = data && data.width, sh = data && data.height;
    if (!data) return null;
    if (args.length >= 7) { sx = args[3]; sy = args[4]; sw = args[5]; sh = args[6]; }
    if (sw < 0) { sx += sw; sw = -sw; }
    if (sh < 0) { sy += sh; sh = -sh; }
    sx = Math.max(0, sx); sy = Math.max(0, sy); sw = Math.min(sw, data.width - sx); sh = Math.min(sh, data.height - sy);
    return sw > 0 && sh > 0 ? [dx + sx, dy + sy, dx + sx + sw, dy + sy + sh] : null;
  }
  /** sends the recorded rectangles to every 3D view that has the texture up to date; false = send it all */
  function partialUpload(map, rec) {
    var THREE = G.THREE, img = map.image, tex = rec.tex;
    if (rec.unknown || !img || img !== tex.canvas || map.format !== THREE.RGBAFormat || map.type !== THREE.UnsignedByteType) return false;
    var list = (G.Preview && G.Preview.all) || [], ready = [], i;
    for (i = 0; i < list.length; i++) {
      var r = list[i] && list[i].renderer; if (!r || !r.properties || !r.capabilities) continue;
      var props = r.properties.get(map);
      // a view without the texture or with an older version sends all of it when it draws anyway
      if (!props || !props.__webglTexture || props.__version !== map.version) continue;
      if (!r.capabilities.isWebGL2 || r.capabilities.maxTextureSize < Math.max(img.width, img.height)) return false;
      ready.push([list[i], r, props]);
    }
    var rects = rec.rects.splice(0), datas = null, H = img.height;
    try {
      for (i = 0; i < ready.length && rects.length; i++) {
        var p = ready[i][0], rr = ready[i][1], pr = ready[i][2], gl = rr.getContext();
        // a hidden view: the whole texture when it draws again
        if (!p.canvas || !p.canvas.isConnected || gl.isContextLost()) { pr.__version = -1; continue; }
        if (!datas) datas = rects.map(function (q) { return tex.ctx.getImageData(q[0], q[1], q[2] - q[0], q[3] - q[1]); });
        rr.state.bindTexture(gl.TEXTURE_2D, pr.__webglTexture);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, !!map.flipY);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, !!map.premultiplyAlpha);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, map.unpackAlignment);
        gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
        for (var j = 0; j < rects.length; j++) {
          var q = rects[j];
          gl.texSubImage2D(gl.TEXTURE_2D, 0, q[0], map.flipY ? H - q[3] : q[1], gl.RGBA, gl.UNSIGNED_BYTE, datas[j]);
          stats.upPixels += (q[2] - q[0]) * (q[3] - q[1]);
        }
        rr.state.unbindTexture();
      }
    } catch (e) {
      ready.forEach(function (x) { x[2].__version = -1; });
      L.warn('partial texture upload failed, the whole texture is sent', e);
    }
    stats.upPartial++;
    return true;
  }
  /**
   * starts recording the canvas writes of these textures (null = none can be recorded: Blockbench as before);
   * returns the function that stops it
   */
  function record(textures) {
    var CP = G.CanvasRenderingContext2D.prototype, own = Object.prototype.hasOwnProperty, recs = [];
    if (up.by || !active() || (G.Format && G.Format.image_editor)) return null;
    (textures || []).forEach(function (texture) {
      var ctx = texture && texture.ctx;
      if (!ctx || texture.layers_enabled || typeof texture.getOwnMaterial !== 'function' || own.call(ctx, 'putImageData')
        || CTX_OTHER.some(function (m) { return own.call(ctx, m); })) return;
      var mat = texture.getOwnMaterial(), map = mat && mat.map;
      if (!map || recs.some(function (x) { return x.map === map; })) return;
      var rec = { tex: texture, map: map, ctx: ctx, rects: [], unknown: false };
      ctx.putImageData = function () {
        var r = putRect(arguments);
        // (a paint stroke keeps the blocks it is about to change: light undo)
        if (r && ps.stroke) beforeWrite(rec.tex, r[0], r[1], r[2], r[3]);
        var res = CP.putImageData.apply(this, arguments);
        if (r) addRect(rec, r[0], r[1], r[2], r[3]);
        return res;
      };
      CTX_OTHER.forEach(function (m) { ctx[m] = function () { rec.unknown = true; if (ps.stroke) markBad(rec.tex); return CP[m].apply(this, arguments); }; });
      recs.push(rec);
    });
    if (!recs.length) return null;
    up.by = new Map(); recs.forEach(function (x) { up.by.set(x.map, x); });
    return function () {
      recs.forEach(function (x) { delete x.ctx.putImageData; CTX_OTHER.forEach(function (m) { delete x.ctx[m]; }); });
      up.by = null;
    };
  }
  /** this texture's image is loading the PNG Blockbench made of its own canvas (updateImageFromCanvas) */
  function fromOwnCanvas(map) {
    var all = (G.Texture && G.Texture.all) || [];
    for (var i = 0; i < all.length; i++) {
      var t = all[i];
      if (t && t.material && t.material.map === map) return !!(t.img && t.img.update_from_canvas && !t.layers_enabled && map.image === t.canvas);
    }
    return false;
  }
  function installUpload() {
    var THREE = G.THREE, P = G.Painter, CP = G.CanvasRenderingContext2D && G.CanvasRenderingContext2D.prototype;
    var d = THREE && Object.getOwnPropertyDescriptor(THREE.Texture.prototype, 'needsUpdate');
    if (!P || typeof P.edit !== 'function' || typeof P.stopPaintTool !== 'function' || !CP || !d || !d.set || !d.configurable) return;
    Object.defineProperty(THREE.Texture.prototype, 'needsUpdate', {
      configurable: true, enumerable: d.enumerable, get: d.get,
      set: function (v) {
        var rec = v && up.by && up.by.get(this);
        if (rec && partialUpload(this, rec)) { mark(); return; }
        if (rec) stats.upFull++;
        // the PNG of the canvas finished loading: the graphics card already has these pixels (Blockbench sent the
        // whole texture again here). Only a texture already sent (version > 0); a new one (new size) is sent.
        else if (v && this.version > 0 && active() && fromOwnCanvas(this)) { stats.upSkipped++; mark(); return; }
        d.set.call(this, v);
      }
    });
    later(function () { Object.defineProperty(THREE.Texture.prototype, 'needsUpdate', d); });
    var edit = P.edit, stop = P.stopPaintTool;
    var followed = function (texture) { var m = texture && texture.getOwnMaterial && texture.getOwnMaterial(); return !!(up.by && m && up.by.has(m.map)); };
    P.edit = function (texture, callback, options) {
      var end = options && options.no_undo && options.use_cache && options.no_update !== true ? record([texture]) : null;
      // a write a paint stroke can't follow: that stroke undoes the old way
      if (ps.stroke && texture && !followed(texture)) markBad(texture);
      try { return edit.apply(this, arguments); } finally { if (end) end(); }
    };
    // the end of the stroke: what the brush still writes (fade-outs) and Blockbench's update of each texture painted
    P.stopPaintTool = function () {
      var cur = P.current, texs = cur && cur.textures ? cur.textures.slice() : null, end = record(texs);
      if (ps.stroke && texs) texs.forEach(function (t) { if (!followed(t)) markBad(t); });
      var U = G.Undo, before = U && U.current_save;
      ps.ending = true;
      try { return stop.apply(this, arguments); }
      finally {
        ps.ending = false;
        if (end) end();
        try { finishStroke(before); } catch (e) { L.warn('could not keep the stroke for a light undo', e); }
        ps.stroke = null;
      }
    };
    later(function () { P.edit = edit; P.stopPaintTool = stop; });
  }

  // =================================================================== paint strokes: the PNG on the side, light undo
  /**
   * beta43: at the end of every stroke Blockbench turned the whole texture into a PNG (toDataURL: 80 ms here, 330 ms
   * on a weak CPU for a 1955 x 8192 skin, the interface frozen) and undoing the stroke decoded that PNG again, redrew
   * the canvas, sent all of it to the graphics card and rebuilt the faces of every cube (2.4 s on a weak CPU). Now, on
   * big textures (1 million pixels and up, no layers):
   * - the PNG is made on the side (canvas.toBlob: the same bytes, the interface keeps running); until it is ready the
   *   texture keeps its last PNG and the undo steps taken meanwhile receive the new one when it arrives; whatever
   *   needs it at once (save, export, copy, another kind of edit or undo) gets it made on the spot;
   * - a stroke keeps the pixels it changed, in 64 x 64 blocks (before and after); undo / redo of that stroke puts the
   *   blocks back and sends only them to the graphics card. Up to 128 MB of blocks are kept (the oldest strokes then
   *   undo the old way, from their PNG). A stroke that drew in another way, a texture with layers, a shared editing
   *   session: Blockbench's own steps, as before.
   */
  var ps = { stroke: null, ending: false, pend: new Map(), jobOf: new WeakMap(), gen: 0, tiled: [], tiledBytes: 0, noFlush: 0 };
  var TILE = 64, TILE_BUDGET = 128 * 1048576, STROKE_MAX_TILES = 4096, BIG = 1 << 20;
  var PIX_KEYS = { aspects: 1, mode: 1, textures: 1, selected_texture: 1, cpm_tiles: 1 };
  var psStats = { deferred: 0, async: 0, flushed: 0, tiledUndo: 0, tiledRedo: 0, oldUndo: 0, dropped: 0, fast: 0 };
  function psWanted(tex) {
    var c = tex && tex.canvas;
    return !!(active() && c && tex.ctx && !tex.layers_enabled && tex.internal && c.width * c.height >= BIG
      && !(G.Project && G.Project.EditSession) && !(G.Format && G.Format.image_editor));
  }
  /** the blocks this stroke changed on a texture (made when the stroke starts on it) */
  function strokeTex(tex) {
    var st = ps.stroke; if (!st || !tex) return null;
    var s = st.get(tex);
    if (!s) st.set(tex, s = { tiles: new Map(), bad: !psWanted(tex), w: tex.canvas.width, h: tex.canvas.height, deferred: false });
    return s;
  }
  function markBad(tex) { var s = strokeTex(tex); if (s) { s.bad = true; s.tiles.clear(); } }
  /** before a write on the canvas: the blocks it touches, as they were (once per stroke) */
  function beforeWrite(tex, x0, y0, x1, y1) {
    var s = strokeTex(tex); if (!s || s.bad) return;
    x0 = Math.max(0, Math.floor(x0)); y0 = Math.max(0, Math.floor(y0)); x1 = Math.min(s.w, Math.ceil(x1)); y1 = Math.min(s.h, Math.ceil(y1));
    if (x1 <= x0 || y1 <= y0) return;
    for (var ty = Math.floor(y0 / TILE); ty <= Math.floor((y1 - 1) / TILE); ty++) for (var tx = Math.floor(x0 / TILE); tx <= Math.floor((x1 - 1) / TILE); tx++) {
      var key = ty * 65536 + tx;
      if (s.tiles.has(key)) continue;
      if (s.tiles.size >= STROKE_MAX_TILES) { s.bad = true; s.tiles.clear(); return; }
      var x = tx * TILE, y = ty * TILE, w = Math.min(TILE, s.w - x), h = Math.min(TILE, s.h - y);
      s.tiles.set(key, { x: x, y: y, w: w, h: h, before: tex.ctx.getImageData(x, y, w, h).data, after: null });
    }
  }
  // ------------------------------------------------------------------- the PNG on the side
  function startEncode(tex) {
    var job = { tex: tex, gen: ++ps.gen, copies: [], url: null };
    ps.pend.set(tex, job);
    try {
      tex.canvas.toBlob(function (blob) {
        if (job.url) return;
        if (!blob) { flushJob(job); return; }
        var fr = new FileReader();
        fr.onload = function () { if (!job.url) { psStats.async++; applyJob(job, String(fr.result)); } };
        fr.onerror = function () { flushJob(job); };
        fr.readAsDataURL(blob);
      }, 'image/png');
    } catch (e) { flushJob(job); }
    return job;
  }
  /** the job's PNG made on the spot (from the canvas as it is now) */
  function flushJob(job) {
    if (job.url) return job.url;
    psStats.flushed++;
    applyJob(job, job.tex.canvas.toDataURL('image/png', 1));
    return job.url;
  }
  function applyJob(job, url) {
    job.url = url;
    job.copies.forEach(function (c) { c.source = url; if ('image_data' in c) c.image_data = url; });
    job.copies.length = 0;
    var tex = job.tex;
    if (ps.pend.get(tex) !== job) return;// a newer PNG is on its way for this texture
    ps.pend.delete(tex);
    tex.source = url;// (Vue's setter: the texture's thumbnail follows)
    try { tex.updateImageFromCanvas(); } catch (e) { }// (its reload sends nothing to the graphics card: installUpload)
    try { tex.syncToOtherProject(); } catch (e) { }
  }
  function flushTex(tex) { var job = ps.pend.get(tex); if (job) flushJob(job); }
  // ------------------------------------------------------------------- light undo
  function findTex(uuid) { var all = (G.Texture && G.Texture.all) || []; for (var i = 0; i < all.length; i++) if (all[i].uuid === uuid) return all[i]; return null; }
  function tilesFit(t) {
    var tex = t.tex, all = (G.Texture && G.Texture.all) || [];
    return all.indexOf(tex) >= 0 && !tex.layers_enabled && tex.canvas && tex.canvas.width === t.w && tex.canvas.height === t.h;
  }
  function applyTiles(use) {
    use.forEach(function (t) {
      var tex = t.tex, ctx = tex.ctx, rects = [];
      t.tiles.forEach(function (b) {
        ctx.putImageData(new ImageData(t.use === 'before' ? b.before : b.after, b.w, b.h), b.x, b.y);
        rects.push([b.x, b.y, b.x + b.w, b.y + b.h]);
      });
      // only these blocks to the graphics card (the whole texture when that can't be done)
      var mat = tex.getOwnMaterial && tex.getOwnMaterial(), map = mat && mat.map;
      if (map && !partialUpload(map, { tex: tex, map: map, rects: rects, unknown: false })) map.needsUpdate = true;
      // the texture's PNG of this state, on the side
      startEncode(tex);
    });
    mark();
  }
  function trimTiles() {
    var U = G.Undo, live = new Set();
    ((U && U.history) || []).forEach(function (e) { live.add(e); });
    ps.tiled = ps.tiled.filter(function (x) { if (live.has(x.entry)) return true; ps.tiledBytes -= x.bytes; return false; });
    while (ps.tiledBytes > TILE_BUDGET && ps.tiled.length) {
      var x = ps.tiled.shift();
      delete x.entry.before.cpm_tiles; delete x.entry.post.cpm_tiles;
      ps.tiledBytes -= x.bytes; psStats.dropped++;
    }
  }
  /** the stroke ended: its undo step keeps the blocks it changed (before / after) */
  function finishStroke(before) {
    var U = G.Undo, entry = U && U.history && U.history[U.index - 1];
    if (!ps.stroke || !before || !entry || entry.before !== before || !entry.post) return;
    var tb = new Map(), ta = new Map(), bytes = 0;
    ps.stroke.forEach(function (s, tex) {
      if (s.bad || !s.tiles.size || tex.canvas.width !== s.w || tex.canvas.height !== s.h) return;
      var list = [];
      s.tiles.forEach(function (b) { b.after = tex.ctx.getImageData(b.x, b.y, b.w, b.h).data; bytes += b.before.length * 2; list.push(b); });
      tb.set(tex.uuid, { tex: tex, tiles: list, use: 'before', w: s.w, h: s.h });
      ta.set(tex.uuid, { tex: tex, tiles: list, use: 'after', w: s.w, h: s.h });
    });
    if (!tb.size) return;
    entry.before.cpm_tiles = tb; entry.post.cpm_tiles = ta;
    ps.tiled.push({ entry: entry, bytes: bytes }); ps.tiledBytes += bytes;
    trimTiles();
  }
  function installPaintUndo() {
    var P = G.Painter, TP = G.Texture && G.Texture.prototype, US = G.UndoSystem, SP = US && US.save && US.save.prototype;
    if (!P || !TP || !SP || typeof SP.load !== 'function' || typeof P.startPaintTool !== 'function' || typeof TP.updateChangesAfterEdit !== 'function'
      || typeof TP.getUndoCopy !== 'function' || typeof G.HTMLCanvasElement.prototype.toBlob !== 'function') return;
    // a stroke: its state lives from startPaintTool to the end of stopPaintTool (the latter is wrapped by installUpload)
    var start = P.startPaintTool;
    P.startPaintTool = function (texture) {
      ps.stroke = active() ? new Map() : null;
      if (ps.stroke && texture) strokeTex(texture);
      var r = start.apply(this, arguments);
      if (P.paint_stroke_canceled) ps.stroke = null;
      return r;
    };
    later(function () { P.startPaintTool = start; ps.stroke = null; });
    // the end of the stroke: no PNG now (it is made on the side)
    var uca = TP.updateChangesAfterEdit;
    TP.updateChangesAfterEdit = function () {
      var s = ps.ending && ps.stroke && ps.stroke.get(this);
      if (!s || s.bad || !psWanted(this)) return uca.apply(this, arguments);
      s.deferred = true; psStats.deferred++;
      var mat = this.getOwnMaterial && this.getOwnMaterial();
      if (mat && mat.map) mat.map.needsUpdate = true;
      startEncode(this);
      try {
        var grp = (this.pbr_channel == 'mer' || this.pbr_channel == 'height') && this.getGroup && this.getGroup();
        if (grp && grp.is_material && G.BarItems.view_mode.value == 'material') grp.updateMaterial();
      } catch (e) { }
      this.saved = false;
    };
    later(function () { TP.updateChangesAfterEdit = uca; });
    // the copies Blockbench keeps for undo get the PNG when it is ready; outside a stroke of this texture it is made now
    var guc = TP.getUndoCopy;
    TP.getUndoCopy = function () {
      var job = ps.pend.get(this), s = ps.stroke && ps.stroke.get(this);
      if (job && !(s && !s.bad)) { flushJob(job); job = null; }
      ps.noFlush++;
      var copy;
      try { copy = guc.apply(this, arguments); } finally { ps.noFlush--; }
      job = ps.pend.get(this);
      if (job && copy && typeof copy === 'object' && 'source' in copy) { job.copies.push(copy); ps.jobOf.set(copy, job); }
      return copy;
    };
    later(function () { TP.getUndoCopy = guc; });
    // whatever reads the PNG (save, export, copy...) gets it made now when it is still on its way
    ['getSaveCopy', 'getDataURL', 'getBase64'].forEach(function (k) {
      var f = TP[k]; if (typeof f !== 'function') return;
      TP[k] = function () { if (!ps.noFlush) flushTex(this); return f.apply(this, arguments); };
      later(function () { TP[k] = f; });
    });
    // undo / redo: a stroke that kept its blocks puts them back (Blockbench's own reload for the rest)
    var load = SP.load;
    SP.load = function (reference, mode) {
      var tiles = this.cpm_tiles, keep = null, use = null, uuid;
      if (tiles && this.textures && mode !== 'session' && active()) {
        var rest = {}, n = 0;
        use = new Map();
        for (uuid in this.textures) {
          var t = tiles.get(uuid);
          if (t && tilesFit(t)) use.set(uuid, t); else { rest[uuid] = this.textures[uuid]; n++; }
        }
        if (use.size && !n && Object.keys(this).every(function (k) { return PIX_KEYS[k]; })) {
          // only pixels changed in this step: what Blockbench's load does for it, without reloading the PNG,
          // rebuilding every face and updating the selection of every element (0.35 s each on a weak CPU)
          var Mo = G.Modes;
          if (this.mode && Mo && Mo.options[this.mode] && Mo.selected && Mo.selected.id != this.mode) Mo.options[this.mode].select();
          if (G.Painter) G.Painter.current = {};
          var copies = this.textures;
          use.forEach(function (t, id) { var c = copies[id]; if (c && 'saved' in c) t.tex.saved = c.saved; });
          applyTiles(use);
          if (this.selected_texture) { var stx = findTex(this.selected_texture); if (stx && G.Texture.selected !== stx) stx.select(); }
          else if (this.selected_texture === null && typeof G.unselectTextures === 'function') G.unselectTextures();
          if (use.values().next().value.use === 'before') psStats.tiledUndo++; else psStats.tiledRedo++;
          psStats.fast++;
          G.Blockbench.dispatchEvent('load_undo_save', { save: this, reference: reference, mode: mode });
          return;
        }
        if (use.size) { keep = this.textures; this.textures = n ? rest : undefined; } else use = null;
      }
      // copies of this step still waiting for their PNG: made now (Blockbench reloads them)
      if (this.textures) for (uuid in this.textures) {
        var j = ps.jobOf.get(this.textures[uuid]); if (j && !j.url) flushJob(j);
        // (Blockbench's race: the reload of the PNG it made of the canvas after the last edit may still be on its way
        // with its 'from the canvas' mark; the PNG this undo loads would then not be drawn into the canvas)
        var tx = active() && findTex(uuid);
        if (tx && tx.img && tx.img.update_from_canvas) delete tx.img.update_from_canvas;
      }
      if (!use && this.textures) psStats.oldUndo++;
      try { return load.apply(this, arguments); }
      finally {
        if (keep) {
          this.textures = keep;
          // what Blockbench does to each texture on undo, without reloading its PNG nor rebuilding every face
          if (G.Painter) G.Painter.current = {};
          use.forEach(function (t, id) { var c = keep[id]; if (c && 'saved' in c) t.tex.saved = c.saved; });
          applyTiles(use);
          if (use.values().next().value.use === 'before') psStats.tiledUndo++; else psStats.tiledRedo++;
        }
      }
    };
    later(function () {
      SP.load = load;
      // Blockbench's own undo from here: every PNG on its way is finished, no step keeps blocks
      ps.pend.forEach(function (job) { flushJob(job); });
      ps.tiled.forEach(function (x) { delete x.entry.before.cpm_tiles; delete x.entry.post.cpm_tiles; });
      ps.tiled = []; ps.tiledBytes = 0;
    });
  }

  // =================================================================== cubes drawn in a few merged meshes (Edit / Paint)
  /**
   * beta43: a big model is one draw call per cube (and the CPM colours / glows gave each cube its own material): 4,900
   * draw calls, 21 ms a frame here and over 100 ms on a weak CPU, for every orbit, brush move or click. In Edit and
   * Paint mode the cubes are drawn by a few merged meshes:
   * - per Blockbench texture, one mesh with its cubes and the CPM colour cubes on that texture (one shader that does
   *   either, per vertex: Blockbench's texture shading, or CPM's colour x texture), drawn in two passes: the opaque
   *   pixels first, then the see-through pixels, cube by cube from back to front - the same order three.js sorts
   *   separate objects in (so cubes on the same spot, like copies, show the same one on top as before);
   * - the CPM glows (light added, no depth written) in one mesh, between the two passes.
   * The only difference with Blockbench's own drawing is where its order per object was wrong: a glow drawn before a
   * cube right behind it was covered by it; now the glow shows, like in the game. The cubes stay as they are for
   * everything else (clicks, outlines, every tool): they are only hidden from the camera (layer 31; every raycaster
   * also tests it). Each drawn frame after any change checks every cube (matrix, geometry, UV, highlight, visibility,
   * material, colour) and rewrites what changed in place; a cube whose material changed kind is drawn by itself until
   * the merged meshes are built again (once edits pause). When nothing in the scene changed (orbiting the camera), the
   * model's matrices are not walked again (15,000 objects a frame), only the rest of the scene.
   */
  var HIDE = 1 << 31, BT_MIN = 200;
  var bt = {
    on: false, disabled: false, scene: null, project: null, recs: [], parts: [], epoch: 1, walkEpoch: 0, lastWalk: 0, checkEpoch: 0, lastCheck: 0,
    lastEdit: 0, lastBuild: 0, elemCount: -1, pending: 0, hidden: [], cams: new WeakMap(), failed: false, dirty: new Set(), byCube: new Map()
  };
  var btStats = { builds: 0, rewrites: 0, released: 0, sorts: 0, skippedWalks: 0, walks: 0, buildMs: 0 };
  function touch() { bt.epoch++; bt.lastEdit = performance.now(); }
  /** one element changed in a way that moves nothing (highlight, UV, faces, geometry, visibility): only its cube is checked */
  function touchEl(el) { if (el && typeof el === 'object') { bt.dirty.add(el); bt.lastEdit = performance.now(); } else touch(); }
  function batchWanted() {
    var Mo = G.Modes, BI = G.BarItems;
    if (bt.disabled || bt.failed || !active() || !Mo || !(Mo.edit || Mo.paint) || !webgl2()) return false;
    if ((G.Timeline && G.Timeline.playing) || (BI && BI.view_mode && BI.view_mode.value !== 'textured')) return false;
    return !!(G.Canvas && G.Canvas.scene && G.Project && G.Project.model_3d);
  }
  // per-vertex kind: 0 Blockbench texture material, 1 CPM colour material on a texture, 2 CPM colour without texture;
  // +8 = that material does not draw the pixel grid (not patched by installGrid)
  var KIND = { bb: 0, basic: 1, solid: 2 };
  /** bb / basic / solid: merged by the mixed shader; glow: merged additive; null: drawn by itself */
  function matKind(m) {
    var THREE = G.THREE;
    if (!m || m.visible === false || m.wireframe || m.colorWrite === false || m.clippingPlanes && m.clippingPlanes.length) return null;
    if (m.isShaderMaterial) {
      var u = m.uniforms;
      if (!u || !u.map || !u.SHADE || !u.LIGHTCOLOR || !u.EMISSIVE || !u.LIGHTSIDE || m.vertexColors || m.defines && Object.keys(m.defines).length) return null;
      return m.blending === THREE.NormalBlending && m.depthWrite && m.depthTest && m.transparent ? 'bb' : null;
    }
    if (m.isMeshBasicMaterial && m.cpm_materialGroup && !m.vertexColors && !m.alphaMap && !m.envMap && !m.lightMap && !m.aoMap && !m.specularMap && m.transparent
      && !m.premultipliedAlpha && !m.dithering && !m.polygonOffset && m.blendEquation === THREE.AddEquation) {
      if (m.map && (m.map.encoding !== THREE.LinearEncoding || m.map.offset.x || m.map.offset.y || m.map.repeat.x !== 1 || m.map.repeat.y !== 1 || m.map.rotation)) return null;
      if (m.blending === THREE.AdditiveBlending && !m.depthWrite) return 'glow';
      if (m.blending === THREE.NormalBlending && m.depthWrite && m.depthTest) return m.map ? 'basic' : 'solid';
    }
    return null;
  }
  // (the grid gives every CPM material its own onBeforeCompile with the same code: compared by code, kept per function)
  var obcKeys = new WeakMap();
  function obcKey(f) { if (!f) return ''; var k = obcKeys.get(f); if (k === undefined) obcKeys.set(f, k = String(f)); return k; }
  function glowKey(m) {
    return ['glow', m.map ? m.map.uuid : '-', m.side, m.alphaTest, m.opacity, m.depthTest, m.depthFunc, m.toneMapped,
      m.blendSrc, m.blendDst, m.blendSrcAlpha, m.blendDstAlpha, m.blendEquationAlpha, obcKey(m.onBeforeCompile)].join('|');
  }
  /** a CPM colour material can join the mixed mesh of a texture when it draws like the ones already in it */
  function basicFits(m, p) {
    var r = p.basicRef;
    if (m.side !== p.src.side || m.depthFunc !== p.src.depthFunc) return false;
    if (!r) return true;
    return m.opacity === r.opacity && m.alphaTest === r.alphaTest && m.toneMapped === r.toneMapped;
  }
  function sameGlow(a, b) {
    return a.map === b.map && a.side === b.side && a.alphaTest === b.alphaTest && a.opacity === b.opacity && a.transparent === b.transparent
      && a.depthTest === b.depthTest && a.depthWrite === b.depthWrite && a.blending === b.blending && a.visible === b.visible
      && (a.onBeforeCompile === b.onBeforeCompile || obcKey(a.onBeforeCompile) === obcKey(b.onBeforeCompile)) && a.wireframe === b.wireframe && a.vertexColors === b.vertexColors;
  }
  var PASS_OPAQUE = 'if(gl_FragColor.a<0.999)discard;', PASS_SEE = 'if(gl_FragColor.a>=0.999)discard;';
  var BASIC_LINE = 'gl_FragColor = vec4( outgoingLight, diffuseColor.a );';
  var BB_MAIN = 'void main(void){vec4 color=texture2D(map,vUv);if(color.a<0.01)discard;', BB_ATTR = 'attribute float highlight;', BB_VUV = 'vUv=uv;';
  /** the vertex / fragment shaders of a mixed mesh, from Blockbench's own (not the grid-patched one); null if unknown */
  function mixShaders(src) {
    var fs = grid.patched.get(src) || src.fragmentShader, vs = src.vertexShader;
    var one = function (t, x) { var i = t.indexOf(x); return i >= 0 && t.indexOf(x, i + 1) < 0; };
    if (!one(vs, BB_ATTR) || !one(vs, BB_VUV) || !one(fs, BB_UNI) || !one(fs, BB_MAIN) || !one(fs, BB_END)) return null;
    var grd = GRID_CALC.replace('if(cpmGrid.x>0.5){', 'if(cpmG&&cpmGrid.x>0.5){');
    var v = vs.replace(BB_ATTR, BB_ATTR + 'attribute float cpmKind;attribute vec3 cpmColor;flat varying float vKind;flat varying vec3 vColor;varying vec2 vUvN;')
      .replace(BB_VUV, BB_VUV + 'vKind=cpmKind;vColor=cpmColor;vUvN=uv;');
    var body = 'void main(void){float cpmK=mod(vKind,8.0);bool cpmG=vKind<7.5;if(cpmK>0.5){'
      // CPM's colour material (three.js MeshBasicMaterial): colour x texture, alpha test, then its grid (texture only)
      + 'vec4 dc=vec4(1.0,1.0,1.0,cpmOpacity);if(cpmK<1.5)dc*=texture2D(map,vUvN);dc.rgb*=vColor;if(dc.a<cpmAlphaTest)discard;'
      + 'gl_FragColor=vec4(dc.rgb,dc.a);CPM_PASS if(cpmK<1.5){' + grd.replace(/vUv\b/g, 'vUvN') + 'gl_FragColor.rgb=mix(gl_FragColor.rgb,cpmGridColor,cpmL);}'
      // Blockbench's texture material, with the grid of installGrid when that material has it
      + '}else{vec4 color=texture2D(map,vUv);' + grd + 'bool cpmClear=color.a<0.01;if(cpmClear&&cpmL<0.01)discard;';
    var f = fs.replace(BB_UNI, BB_UNI + GRID_DECL + 'uniform float cpmOpacity;uniform float cpmAlphaTest;flat varying float vKind;flat varying vec3 vColor;varying vec2 vUvN;')
      .replace(BB_MAIN, body)
      .replace(BB_END, 'if(cpmClear)gl_FragColor=vec4(cpmGridColor,cpmL);else gl_FragColor.rgb=mix(gl_FragColor.rgb,cpmGridColor,cpmL);CPM_PASS}' + BB_END);
    return { vs: v, fs: f };
  }
  function mixMaterial(p, pass) {
    var THREE = G.THREE, src = p.src, sh = p.shaders, u = src.uniforms, gu = gridUniforms();
    var m = new THREE.ShaderMaterial({
      uniforms: { map: u.map, SHADE: u.SHADE, LIGHTCOLOR: u.LIGHTCOLOR, LIGHTSIDE: u.LIGHTSIDE, EMISSIVE: u.EMISSIVE, cpmGrid: gu.cpmGrid, cpmGridColor: gu.cpmGridColor,
        cpmOpacity: p.opacity, cpmAlphaTest: p.alphaTest },
      vertexShader: sh.vs, fragmentShader: sh.fs.split('CPM_PASS').join(pass),
      blending: THREE.NormalBlending, side: src.side, transparent: pass !== PASS_OPAQUE, clipping: src.clipping, depthTest: true, depthWrite: true
    });
    m.depthFunc = src.depthFunc;
    return m;
  }
  function glowMaterial(src) {
    var m = src.clone(), obc = src.onBeforeCompile;
    m.color.setRGB(1, 1, 1); m.vertexColors = true;
    m.onBeforeCompile = function (sh, r) { if (typeof obc === 'function') obc.call(this, sh, r); };
    m.customProgramCacheKey = function () { return 'cpmBatchGlow' + obcKey(obc); };
    m.cpm_obc = obc;
    return m;
  }
  function effVisible(m, sc) {
    for (var n = m; n; n = n.parent) { if (!n.visible) return false; if (n === sc) return true; }
    return false;
  }
  function makePart(spec, nv, ni) {
    var THREE = G.THREE, geo = new THREE.BufferGeometry(), glow = spec.kind === 'glow';
    var p = { key: spec.key, kind: spec.kind, src: spec.src, basicRef: spec.basicRef || null, shaders: spec.shaders || null, nv: nv, geo: geo, slots: [], meshes: [],
      sorted: !glow, needIndex: true, lo: Infinity, hi: -1, indexEpoch: 0,
      opacity: { value: spec.basicRef ? spec.basicRef.opacity : 1 }, alphaTest: { value: spec.basicRef ? spec.basicRef.alphaTest : 0 },
      pos: new Float32Array(nv * 3), nor: new Float32Array(nv * 3), uv: new Float32Array(nv * 2), hl: new Uint8Array(nv),
      kd: glow ? null : new Uint8Array(nv), col: new Float32Array(nv * 3), idx: new Uint32Array(ni) };
    geo.setAttribute('position', new THREE.BufferAttribute(p.pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(p.nor, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(p.uv, 2));
    geo.setAttribute('highlight', new THREE.BufferAttribute(p.hl, 1));
    if (glow) geo.setAttribute('color', new THREE.BufferAttribute(p.col, 3));
    else { geo.setAttribute('cpmKind', new THREE.BufferAttribute(p.kd, 1)); geo.setAttribute('cpmColor', new THREE.BufferAttribute(p.col, 3)); }
    geo.setIndex(new THREE.BufferAttribute(p.idx, 1));
    geo.setDrawRange(0, 0);
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Infinity);
    // one pass, cube by cube from back to front like three.js draws separate objects (copies on the same spot show the
    // same one on top: an opaque / see-through split put a see-through copy over an opaque one); the glows after it
    var passes = glow ? [[glowMaterial(p.src), 0.1]] : [[mixMaterial(p, ''), 0]];
    passes.forEach(function (pp) {
      var mesh = new THREE.Mesh(geo, pp[0]);
      mesh.frustumCulled = false; mesh.matrixAutoUpdate = false; mesh.renderOrder = pp[1];
      mesh.name = 'cpmplus_batch'; mesh.no_export = true; mesh.raycast = function () { };
      p.meshes.push(mesh);
    });
    return p;
  }
  function slotKind(sl) { return sl.kind === 'glow' ? 0 : KIND[sl.kind] + (grid.patched.has(sl.mat) ? 0 : 8); }
  function rewrite(r) {
    var m = r.mesh, A = m.geometry.attributes, pos = A.position.array, nor = A.normal.array, uv = A.uv.array, hl = A.highlight ? A.highlight.array : null;
    var e = m.matrixWorld.elements, n = A.position.count;
    for (var s = 0; s < r.slots.length; s++) {
      var sl = r.slots[s], p = sl.part, o = sl.v, P = p.pos, N = p.nor, U = p.uv, H = p.hl, C = p.col, K = p.kd;
      for (var i = 0; i < n; i++) {
        var i3 = i * 3, k = (o + i) * 3, x = pos[i3], y = pos[i3 + 1], z = pos[i3 + 2], a = nor[i3], b = nor[i3 + 1], c = nor[i3 + 2];
        P[k] = e[0] * x + e[4] * y + e[8] * z + e[12]; P[k + 1] = e[1] * x + e[5] * y + e[9] * z + e[13]; P[k + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
        // Blockbench's shader lights with modelMatrix * vec4(normal, 0.0): the same, done here
        N[k] = e[0] * a + e[4] * b + e[8] * c; N[k + 1] = e[1] * a + e[5] * b + e[9] * c; N[k + 2] = e[2] * a + e[6] * b + e[10] * c;
        U[(o + i) * 2] = uv[i * 2]; U[(o + i) * 2 + 1] = uv[i * 2 + 1];
        H[o + i] = hl ? hl[i] : 0;
      }
      var col = sl.kind === 'bb' ? null : sl.mat.color, cr = col ? col.r : 1, cg = col ? col.g : 1, cb = col ? col.b : 1, kd = slotKind(sl);
      sl.cr = cr; sl.cg = cg; sl.cb = cb; sl.kd = kd;
      for (var q = 0; q < n; q++) { var kq = (o + q) * 3; C[kq] = cr; C[kq + 1] = cg; C[kq + 2] = cb; if (K) K[o + q] = kd; }
      if (o < p.lo) p.lo = o;
      if (o + n > p.hi) p.hi = o + n;
    }
    for (var j = 0; j < 16; j++) r.mw[j] = e[j];
    r.ver[0] = A.position.version; r.ver[1] = A.normal.version; r.ver[2] = A.uv.version; r.ver[3] = A.highlight ? A.highlight.version : -1;
    btStats.rewrites++;
  }
  function flushVerts(p) {
    if (p.hi < 0) return;
    var g = p.geo.attributes, lo = p.lo, hi = p.hi;
    [['position', 3], ['normal', 3], ['uv', 2], ['highlight', 1], ['color', 3], ['cpmKind', 1], ['cpmColor', 3]].forEach(function (a) {
      var at = g[a[0]]; if (!at) return;
      at.updateRange.offset = lo * a[1]; at.updateRange.count = (hi - lo) * a[1]; at.needsUpdate = true;
    });
    p.lo = Infinity; p.hi = -1;
  }
  function slotMat(r, sl) {
    var m = r.mesh.material, gr = r.mesh.geometry.groups;
    if (!Array.isArray(m)) return m;
    var g = gr.length ? gr[sl.gi] : null;
    return g ? m[g.materialIndex] : m[0];
  }
  function groupsOf(g) { return g.groups.length ? g.groups : null; }
  function sameGroups(r) {
    var gr = groupsOf(r.mesh.geometry);
    if (!gr) return r.slots.length === 1 && r.slots[0].start === 0 && r.slots[0].count === r.index.count;
    if (gr.length !== r.slots.length) return false;
    for (var i = 0; i < gr.length; i++) if (gr[i].start !== r.slots[i].start || gr[i].count !== r.slots[i].count) return false;
    return true;
  }
  /** the cube is drawn by itself again (its material changed kind, its geometry was rebuilt, it was removed...) */
  function release(r) {
    r.released = true;
    var m = r.mesh;
    if (m && m.layers.mask === HIDE) m.layers.mask = r.mask;
    r.slots.forEach(function (sl) { sl.part.needIndex = true; });
    bt.pending++; btStats.released++;
  }
  function teardown() {
    if (!bt.on && !bt.parts.length) return;
    bt.recs.forEach(function (r) { if (!r.released && r.mesh && r.mesh.layers.mask === HIDE) r.mesh.layers.mask = r.mask; });
    bt.parts.forEach(function (p) {
      p.meshes.forEach(function (mesh) { if (mesh.parent) mesh.parent.remove(mesh); mesh.material.dispose(); });
      p.geo.dispose();
    });
    bt.recs = []; bt.parts = []; bt.on = false; bt.scene = null; bt.project = null; bt.pending = 0; bt.elemCount = -1; bt.byCube = new Map(); bt.dirty.clear();
    mark();
  }
  function build() {
    var t0 = performance.now(), sc = G.Canvas.scene, cubes = G.Cube.all, specs = new Map(), recs = [], i, j;
    // the mixed mesh of each Blockbench texture (by the THREE texture its material draws)
    var byMap = new Map(), firstMix = null;
    (G.Texture && G.Texture.all || []).forEach(function (t) {
      var m = t.material; if (matKind(m) !== 'bb' || byMap.has(m.uniforms.map.value)) return;
      var sh = mixShaders(m); if (!sh) return;
      var spec = { key: 'mix|' + m.uuid, kind: 'mix', src: m, shaders: sh, basicRef: null, nv: 0, ni: 0 };
      byMap.set(m.uniforms.map.value, spec); specs.set(spec.key, spec);
      if (!firstMix) firstMix = spec;
    });
    for (i = 0; i < cubes.length; i++) {
      var c = cubes[i], m = c.mesh;
      if (!m || !m.isMesh || m.renderOrder !== 0 || m.layers.mask !== 1 || !m.geometry || !m.geometry.index || !m.geometry.isBufferGeometry) continue;
      var g = m.geometry, A = g.attributes;
      if (!A.position || !A.normal || !A.uv || A.position.isInterleavedBufferAttribute || A.normal.isInterleavedBufferAttribute || A.uv.isInterleavedBufferAttribute
        || (A.highlight && A.highlight.isInterleavedBufferAttribute) || g.morphAttributes && Object.keys(g.morphAttributes).length) continue;
      var groups = groupsOf(g) || [{ start: 0, count: g.index.count, materialIndex: 0 }], slots = [], ok = true;
      for (j = 0; j < groups.length; j++) {
        var gr = groups[j], mat = Array.isArray(m.material) ? m.material[gr.materialIndex] : m.material, kind = matKind(mat), spec = null;
        if (kind === 'bb') spec = byMap.get(mat.uniforms.map.value);
        else if (kind === 'basic' || kind === 'solid') {
          spec = kind === 'basic' ? byMap.get(mat.map) : firstMix;
          if (spec && !basicFits(mat, { src: spec.src, basicRef: spec.basicRef })) spec = null;
          if (spec && !spec.basicRef) spec.basicRef = mat;
        } else if (kind === 'glow') {
          var gk = glowKey(mat);
          spec = specs.get(gk);
          if (!spec) specs.set(gk, spec = { key: gk, kind: 'glow', src: mat, nv: 0, ni: 0 });
        }
        if (!spec || (kind === 'bb' && spec.src !== mat)) { ok = false; break; }
        slots.push({ gi: j, start: gr.start, count: gr.count, mat: mat, kind: kind, spec: spec, part: null, v: 0, ix: null, cr: 1, cg: 1, cb: 1, kd: 0, z: 0, rec: null });
      }
      if (!ok || !slots.length) continue;
      var r = { cube: c, mesh: m, geo: g, index: g.index, slots: slots, mw: new Float64Array(16), ver: [0, 0, 0, 0, g.index.version], mask: m.layers.mask, vis: true, released: false };
      recs.push(r);
      slots.forEach(function (sl) { sl.spec.nv += A.position.count; sl.spec.ni += sl.count; });
    }
    bt.elemCount = G.Project.elements.length;
    if (recs.length < BT_MIN) return false;
    var parts = new Map();
    specs.forEach(function (spec) { if (spec.nv) parts.set(spec, makePart(spec, spec.nv, spec.ni)); });
    var used = new Map();
    recs.forEach(function (r) {
      var n = r.mesh.geometry.attributes.position.count, ia = r.index.array;
      r.slots.forEach(function (sl) {
        var p = parts.get(sl.spec), v = used.get(p) || 0;
        used.set(p, v + n);
        sl.part = p; sl.v = v; sl.ix = new Uint32Array(sl.count); sl.rec = r; sl.spec = null;
        for (var k = 0; k < sl.count; k++) sl.ix[k] = ia[sl.start + k] + v;
        p.slots.push(sl);
      });
      r.vis = effVisible(r.mesh, sc);
      rewrite(r);
      r.mesh.layers.mask = HIDE;
    });
    bt.parts = []; parts.forEach(function (p) { bt.parts.push(p); flushVerts(p); p.meshes.forEach(function (mesh) { sc.add(mesh); }); });
    bt.byCube = new Map(); recs.forEach(function (r) { bt.byCube.set(r.cube, r); });
    bt.recs = recs; bt.on = true; bt.scene = sc; bt.project = G.Project; bt.pending = 0; bt.lastBuild = performance.now(); bt.dirty.clear();
    bt.checkEpoch = bt.epoch; bt.lastCheck = bt.lastBuild;
    btStats.builds++; btStats.buildMs = Math.round(performance.now() - t0);
    return true;
  }
  /** every cube against what is merged: rewritten in place, or released */
  function check(list) {
    var sc = bt.scene, recs = list || bt.recs, kinds = new Map();
    var kindOf = function (m) { var k = kinds.get(m); if (k === undefined) { k = matKind(m); kinds.set(m, k); } return k; };
    for (var i = 0; i < recs.length; i++) {
      var r = recs[i]; if (r.released) continue;
      var m = r.mesh;
      if (r.cube.mesh !== m || !m.parent || m.layers.mask !== HIDE || m.renderOrder !== 0 || m.geometry !== r.geo || m.geometry.index !== r.index
        || r.index.version !== r.ver[4] || !sameGroups(r)) { release(r); continue; }
      var bad = false, redo = false;
      for (var s = 0; s < r.slots.length; s++) {
        var sl = r.slots[s], p = sl.part, cur = slotMat(r, sl), k = kindOf(cur);
        if (cur !== sl.mat) {
          // another material of the same kind that draws the same way: kept (CPM makes a new one per colour change)
          if (sl.kind === 'bb' || k !== sl.kind || (k === 'glow' ? glowKey(cur) !== p.key : !basicFits(cur, p))) { bad = true; break; }
          sl.mat = cur; redo = true;
        } else if (k !== sl.kind) { bad = true; break; }
        if (k === 'glow' ? !sameGlow(cur, p.src) : k === 'bb' ? cur !== p.src : !basicFits(cur, p) || (k === 'basic' && cur.map !== p.src.uniforms.map.value)) { bad = true; break; }
        if (k !== 'bb' && (cur.color.r !== sl.cr || cur.color.g !== sl.cg || cur.color.b !== sl.cb)) redo = true;
        if (k !== 'glow' && slotKind(sl) !== sl.kd) redo = true;
      }
      if (bad) { release(r); continue; }
      var vis = effVisible(m, sc);
      if (vis !== r.vis) { r.vis = vis; r.slots.forEach(function (x) { x.part.needIndex = true; }); }
      if (!vis) continue;
      var A = m.geometry.attributes, e = m.matrixWorld.elements, mw = r.mw, moved = false;
      for (var q = 0; q < 16; q++) if (mw[q] !== e[q]) { moved = true; break; }
      if (moved || redo || A.position.version !== r.ver[0] || A.normal.version !== r.ver[1] || A.uv.version !== r.ver[2] || (A.highlight ? A.highlight.version : -1) !== r.ver[3]) {
        rewrite(r);
        if (moved) r.slots.forEach(function (x) { x.part.needIndex = true; });
      }
    }
    bt.parts.forEach(function (p) {
      // the merged meshes follow their source material (side, clipping, the glow's shader patch...)
      p.meshes.forEach(function (mesh) {
        var bm = mesh.material, src = p.src, ch = false;
        if (p.kind === 'glow') {
          if (bm.cpm_obc !== src.onBeforeCompile) { var keep = glowMaterial(src); bm.onBeforeCompile = keep.onBeforeCompile; bm.customProgramCacheKey = keep.customProgramCacheKey; bm.cpm_obc = keep.cpm_obc; keep.dispose(); ch = true; }
        } else {
          var u = src.uniforms, bu = bm.uniforms;
          bu.map = u.map; bu.SHADE = u.SHADE; bu.LIGHTCOLOR = u.LIGHTCOLOR; bu.LIGHTSIDE = u.LIGHTSIDE; bu.EMISSIVE = u.EMISSIVE;
          if (bm.depthFunc !== src.depthFunc) { bm.depthFunc = src.depthFunc; ch = true; }
        }
        if (bm.side !== src.side) { bm.side = src.side; ch = true; }
        if (bm.clipping !== src.clipping) { bm.clipping = src.clipping; ch = true; }
        if (ch) bm.needsUpdate = true;
      });
      flushVerts(p);
    });
  }
  /** the index of each merged mesh: the cubes shown, back to front for this camera (three.js' order) */
  function order(p, camera) {
    var THREE = G.THREE, cam = null, e = null, k;
    if (p.sorted) {
      cam = bt.cams.get(camera);
      if (!cam) bt.cams.set(camera, cam = { ps: new THREE.Matrix4(), seen: new WeakMap() });
      cam.ps.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      e = cam.ps.elements;
      // same camera and same cubes as the last time this mesh was ordered for it: nothing to do
      var last = cam.seen.get(p);
      if (!p.needIndex && last && last.epoch === p.indexEpoch) {
        var same = true; for (k = 0; k < 16; k++) if (last.ps[k] !== e[k]) { same = false; break; }
        if (same) return;
      }
    } else if (!p.needIndex) return;
    var live = [], i;
    for (i = 0; i < p.slots.length; i++) { var sl = p.slots[i]; if (!sl.rec.released && sl.rec.vis) live.push(sl); }
    if (p.sorted) {
      for (i = 0; i < live.length; i++) {
        var w = live[i].rec.mw, x = w[12], y = w[13], z = w[14];
        live[i].z = (e[2] * x + e[6] * y + e[10] * z + e[14]) / (e[3] * x + e[7] * y + e[11] * z + e[15]);
      }
      live.sort(function (a, b) { return a.z !== b.z ? b.z - a.z : a.rec.mesh.id - b.rec.mesh.id; });
      btStats.sorts++;
    }
    var idx = p.idx, n = 0;
    for (i = 0; i < live.length; i++) { idx.set(live[i].ix, n); n += live[i].ix.length; }
    var ia = p.geo.index;
    ia.updateRange.offset = 0; ia.updateRange.count = n; ia.needsUpdate = true;
    p.geo.setDrawRange(0, n);
    if (p.needIndex) { p.needIndex = false; p.indexEpoch++; }
    if (p.sorted) {
      var seen = cam.seen.get(p);
      if (!seen) cam.seen.set(p, seen = { ps: new Float64Array(16), epoch: 0 });
      for (k = 0; k < 16; k++) seen.ps[k] = e[k];
      seen.epoch = p.indexEpoch;
    }
  }
  function installBatch() {
    var THREE = G.THREE, PP = G.Preview && G.Preview.prototype, RP = THREE && THREE.Raycaster && THREE.Raycaster.prototype;
    if (!PP || typeof PP.render !== 'function' || !RP || !G.Cube) return;
    // every raycaster also sees the hidden cubes (layer 31): clicks, painting, every tool work on them as before
    ['intersectObject', 'intersectObjects'].forEach(function (name) {
      var f = RP[name]; if (typeof f !== 'function') return;
      RP[name] = function () {
        var l = this.layers, m0 = l.mask;
        l.mask = m0 | HIDE;
        try { return f.apply(this, arguments); } finally { l.mask = m0; }
      };
      later(function () { RP[name] = f; });
    });
    // what can change the scene: Blockbench events, Canvas updates, the preview controllers of every element type,
    // objects added / removed
    var Bb = G.Blockbench, dispatch = Bb.dispatchEvent;
    // (not the frame's own event, the camera's (orbiting) nor a texture edit (every brush move): they change nothing in the scene)
    // (nor the undo bookkeeping: an undo that changes the scene does it through Canvas / the controllers, which count)
    var QUIET = { render_frame: 1, update_camera_position: 1, edit_texture: 1, undo: 1, redo: 1, load_undo_save: 1, create_undo_save: 1, init_edit: 1,
      finish_edit: 1, finished_edit: 1, saved_state_changed: 1 };
    Bb.dispatchEvent = function (name) { if (!QUIET[name]) touch(); return dispatch.apply(this, arguments); };
    later(function () { bt.dirty.clear(); });
    later(function () { Bb.dispatchEvent = dispatch; });
    Object.keys(G.Canvas || {}).forEach(function (k) { if (/^(update|build|clear|outline|adapt)/.test(k)) wrapMethod(G.Canvas, k, touch); });
    ['add', 'remove', 'attach', 'clear'].forEach(function (k) { wrapMethod(THREE.Object3D.prototype, k, touch); });
    var ctls = [];
    var types = (G.OutlinerElement && G.OutlinerElement.types) || {};
    Object.keys(types).forEach(function (k) { if (types[k] && types[k].preview_controller) ctls.push(types[k].preview_controller); });
    if (G.Group && G.Group.preview_controller) ctls.push(G.Group.preview_controller);
    // (own methods of each controller, and the shared ones of NodePreviewController.prototype: updateTransform...)
    var protos = [], skipName = function (k) { return k === 'constructor' || k === 'dispatchEvent' || /^(on|get|has|add|remove)Listener|^(on|get|has)[A-Z]/.test(k); };
    var LOCAL = /^update(Highlight|UV|Faces|Geometry|PixelGrid|Visibility|FaceTransparency|Selection|RenderOrder|Painting)$/;
    var wrapCtl = function (obj, k) {
      var f = obj[k];
      if (!LOCAL.test(k)) { wrapMethod(obj, k, touch); return; }
      obj[k] = function (el) { touchEl(el); return f.apply(this, arguments); };
      later(function () { obj[k] = f; });
    };
    ctls.forEach(function (pc) {
      Object.keys(pc).forEach(function (k) { if (typeof pc[k] === 'function' && !skipName(k)) wrapCtl(pc, k); });
      var pr = Object.getPrototypeOf(pc);
      if (pr && pr !== Object.prototype && protos.indexOf(pr) < 0) protos.push(pr);
    });
    protos.forEach(function (pr) {
      Object.getOwnPropertyNames(pr).forEach(function (k) {
        var d = Object.getOwnPropertyDescriptor(pr, k);
        if (d && typeof d.value === 'function' && !skipName(k)) wrapCtl(pr, k);
      });
    });
    var render = PP.render;
    PP.render = function () {
      var sc = G.Canvas && G.Canvas.scene, now = performance.now();
      if (!sc || !batchWanted()) { if (bt.on) teardown(); return render.apply(this, arguments); }
      if (bt.on && (bt.scene !== sc || bt.project !== G.Project)) teardown();
      var model = G.Project.model_3d;
      var skip = bt.on && bt.walkEpoch === bt.epoch && now - bt.lastWalk < 500 && model.parent === sc && !(G.Transformer && G.Transformer.dragging);
      var own = Object.prototype.hasOwnProperty.call(sc, 'onBeforeRender'), obr = sc.onBeforeRender, au = sc.autoUpdate;
      sc.onBeforeRender = function (renderer, scene, camera) {
        if (skip) {
          // nothing in the scene changed: the model keeps its matrices, the rest (gizmos, grid...) is updated
          var ch = scene.children;
          for (var i = 0; i < ch.length; i++) if (ch[i] !== model) ch[i].updateMatrixWorld();
          btStats.skippedWalks++;
        } else {
          if (obr) obr.apply(this, arguments);
          bt.walkEpoch = bt.epoch; bt.lastWalk = now; btStats.walks++;
        }
        try { batchFrame(camera, now); } catch (e) { bt.failed = true; L.warn('merged cubes failed, every cube is drawn by itself again', e); try { teardown(); } catch (e2) { } }
      };
      if (skip) sc.autoUpdate = false;
      try { return render.apply(this, arguments); }
      finally {
        if (own) sc.onBeforeRender = obr; else delete sc.onBeforeRender;
        sc.autoUpdate = au;
        var h = bt.hidden;
        for (var k = 0; k < h.length; k++) h[k].visible = true;
        h.length = 0;
      }
    };
    later(function () { PP.render = render; teardown(); });
  }
  function batchFrame(camera, now) {
    var o;
    // a second draw of the scene in the same frame (cubes already left out): only the order for that camera
    if (bt.hidden.length) { for (o = 0; o < bt.parts.length; o++) order(bt.parts[o], camera); return; }
    if (!bt.on) {
      // built once edits pause; a model under BT_MIN cubes is drawn as before
      if (now - bt.lastEdit > 600 && now - bt.lastBuild > 1500 && G.Project.elements.length !== bt.elemCount) {
        bt.lastBuild = now;
        if (!build()) return;
      } else return;
    }
    if (bt.checkEpoch !== bt.epoch || now - bt.lastCheck > 500) { bt.dirty.clear(); check(); bt.checkEpoch = bt.epoch; bt.lastCheck = now; }
    else if (bt.dirty.size) {
      // only the cubes whose own controller ran (a hover highlight, a UV change...)
      var some = [];
      bt.dirty.forEach(function (el) { var r = bt.byCube.get(el); if (r) some.push(r); });
      bt.dirty.clear();
      if (some.length) check(some);
    }
    if (G.Project.elements.length !== bt.elemCount) { bt.pending++; bt.elemCount = G.Project.elements.length; }
    // many cubes drawn by themselves (added, released): built again once edits pause
    if (bt.pending && now - bt.lastEdit > 800 && (bt.pending >= 16 || now - bt.lastBuild > 4000)) {
      teardown();
      bt.lastBuild = now;
      if (!build()) return;
    }
    for (o = 0; o < bt.parts.length; o++) order(bt.parts[o], camera);
    // the hidden cubes whose outline is not shown are left out of three.js' walk of the scene (restored after the frame)
    var h = bt.hidden, recs = bt.recs;
    for (var j = 0; j < recs.length; j++) {
      var r = recs[j], m = r.mesh;
      if (r.released || !m.visible || (m.outline && m.outline.visible)) continue;
      m.visible = false; h.push(m);
    }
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
    [installGrid, installOnDemand, installBackup, installAnimSelect, installSelect, installUpload, installPaintUndo, installBatch].forEach(function (f) {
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
  /** QA: merged cubes on / off (A/B), and what they hold */
  api.batch = function (on) { bt.disabled = !on; bt.failed = false; if (!on) teardown(); mark(); touch(); return true; };
  api.batchDebug = function () { return bt; };
  api.paintStats = function () { var o = { pendentes: ps.pend.size, blocosMB: Math.round(ps.tiledBytes / 1048576), passosComBlocos: ps.tiled.length }; for (var k in psStats) o[k] = psStats[k]; return o; };
  api.batchStats = function () {
    var o = { on: bt.on, partes: bt.parts.length, cubos: 0, soltos: 0, desenhos: 0, pendentes: bt.pending };
    bt.recs.forEach(function (r) { if (r.released) o.soltos++; else o.cubos++; });
    bt.parts.forEach(function (p) { o.desenhos += p.meshes.length; });
    for (var k in btStats) o[k] = btStats[k];
    return o;
  };
  return api;
})
