/*
 * CPM Plugin+ "CPM+ Modelar" - Copias ligadas: 'Criar copia ligada' on a group makes a copy that follows every later
 * change made inside the original (cubes, sizes, turns, pivots, colours, UV / painting areas, cubes added or removed)
 * until 'Desligar copia'. The copy's own folder keeps its place and turn (move / turn it freely).
 * - The follow-up is part of the same undo step as the change: while copies exist, every edit that touches the model
 *   also keeps the copies' before / after state, and the copies are brought up to date right before Blockbench closes
 *   the step (one Ctrl+Z gives both back, nothing is ever changed outside the history).
 * - The link lives in plugin-owned data only: the copy folder's cpm_data extra 'linked' (= the CPM store id of the
 *   original, the id the export writes: its 'sid' or the exporter's stable id of its uuid) and, for the .cpmproject,
 *   a file 'tags/cpmplus_links.json' kept through the project's raw files (CPM reads only tags/items|blocks|entities|
 *   biomes.json, the game never sees it; CPM+ keeps every tags/ file on import and writes it back on export). After
 *   an import the extras are put back from that file.
 * Loaded after the modelling engine.
 */
(function (L) {
  'use strict';
  var G = L.G, M = L.core.modules.model, T = M.T;
  var api = {};
  var RAW = 'tags/cpmplus_links.json', KEY = 'linked';
  var FACES = ['north', 'east', 'south', 'west', 'up', 'down'];

  // =================================================================== ids (the same numbers the export writes)
  var B = typeof BigInt === 'function' ? BigInt : null;
  /** BlockbenchExport.stableId: 31-hash of the uuid in 64 bits, the low 53 bits, at least 1000 */
  function stableId(s) {
    if (!s || !B) return 0;
    var h = B('1125899906842597'), mask = (B(1) << B(64)) - B(1), k = B(31);
    for (var i = 0; i < s.length; i++) h = (k * h + B(s.charCodeAt(i))) & mask;
    var v = Number(h & ((B(1) << B(53)) - B(1)));
    return v < 1000 ? v + 1000 : v;
  }
  function data(n) { try { var d = n.cpm_data ? JSON.parse(n.cpm_data) : {}; return d && typeof d === 'object' ? d : {}; } catch (e) { return {}; } }
  /** the store id a group gets in the exported file */
  function idOf(g) { var d = data(g), s = d.sid !== undefined && d.sid !== null ? Number(d.sid) : 0; return s ? s : stableId(g.uuid); }
  function linkOf(g) { var v = data(g)[KEY]; return v !== undefined && v !== null && v !== '' ? Number(v) : 0; }
  function setLink(g, id) { var d = data(g); if (id) d[KEY] = id; else delete d[KEY]; g.cpm_data = Object.keys(d).length ? JSON.stringify(d) : ''; }
  function groups() { return (G.Group && G.Group.all ? G.Group.all : []).slice(); }
  function byId() { var m = {}; groups().forEach(function (g) { var k = idOf(g); if (!m[k]) m[k] = g; }); return m; }
  /** the linked copies: [{copy, orig}] (orig null when it is not in the project now) */
  function links() {
    var out = [], map = null;
    groups().forEach(function (g) { var l = linkOf(g); if (!l) return; if (!map) map = byId(); out.push({ copy: g, orig: map[l] && map[l] !== g ? map[l] : null, id: l }); });
    return out;
  }
  function inside(n, top) { for (var p = n; p && p !== 'root'; p = p.parent) if (p === top) return true; return false; }
  /** is there any linked copy in the project? (asked on every edit: no JSON is parsed unless the word is there) */
  function anyLink() {
    var gs = G.Group && G.Group.all ? G.Group.all : [];
    for (var i = 0; i < gs.length; i++) { var d = gs[i].cpm_data; if (d && d.indexOf('"' + KEY + '"') >= 0 && linkOf(gs[i])) return true; }
    return false;
  }

  // =================================================================== bringing a copy up to date
  function stripData(n) { var d = data(n); delete d.sid; delete d[KEY]; var k = Object.keys(d).sort(), o = {}; k.forEach(function (x) { o[x] = d[x]; }); return JSON.stringify(o); }
  /** what a folder holds, relative to its pivot (the copy must hold the same) */
  function sig(top) {
    var o = top.origin;
    function rel(p) { return [M.snap(p[0] - o[0]), M.snap(p[1] - o[1]), M.snap(p[2] - o[2])]; }
    function walk(n) {
      if (M.isGroup(n)) return ['G', n.name, rel(n.origin), n.rotation.slice(), n.visibility !== false, !!n.cpm_hidden, n.cpm_copy_transform || '', stripData(n), (n.children || []).map(walk)];
      if (M.isCube(n)) return ['C', n.name, rel(n.from), rel(n.to), rel(n.origin), n.rotation.slice(), n.inflate || 0, !!n.box_uv, n.uv_offset ? n.uv_offset.slice() : null, !!n.mirror_uv,
        n.cpm_recolor, !!n.cpm_glow, !!n.cpm_extrude, n.visibility !== false, n.export !== false, n.color, stripData(n), FACES.map(function (f) { var fc = n.faces && n.faces[f]; return fc ? [fc.uv ? fc.uv.slice() : null, fc.rotation || 0, fc.texture === undefined ? null : fc.texture] : null; })];
      return ['X', String(n.name || ''), String(n.type || '')];
    }
    return JSON.stringify((top.children || []).map(walk));
  }
  function kind(n) { return M.isGroup(n) ? 'G' : M.isCube(n) ? 'C' : 'X'; }
  function sameShape(a, b) {
    if (a.length !== b.length) return false;
    for (var i = 0; i < a.length; i++) {
      if (kind(a[i]) !== kind(b[i])) return false;
      if (kind(a[i]) === 'G' && !sameShape(a[i].children || [], b[i].children || [])) return false;
    }
    return true;
  }
  function plus(p, d) { return [M.snap(p[0] + d[0]), M.snap(p[1] + d[1]), M.snap(p[2] + d[2])]; }
  function copyData(src, dst) { var s = data(src), d = data(dst); delete s[KEY]; if (d.sid !== undefined) s.sid = d.sid; else delete s.sid; dst.cpm_data = Object.keys(s).length ? JSON.stringify(s) : ''; }
  function copyProps(s, t, d) {
    t.name = s.name;
    t.origin = plus(s.origin, d); t.rotation = s.rotation.slice();
    if (s.visibility !== undefined) t.visibility = s.visibility;
    if (M.isGroup(s)) {
      t.cpm_hidden = s.cpm_hidden; t.cpm_copy_transform = s.cpm_copy_transform;
      copyData(s, t);
      return;
    }
    t.from = plus(s.from, d); t.to = plus(s.to, d);
    t.inflate = s.inflate; t.box_uv = s.box_uv; t.mirror_uv = s.mirror_uv; t.export = s.export;
    if (s.uv_offset) t.uv_offset = s.uv_offset.slice();
    if (s.autouv !== undefined) t.autouv = s.autouv;
    if (s.color !== undefined) t.color = s.color;
    t.cpm_recolor = s.cpm_recolor; t.cpm_glow = s.cpm_glow; t.cpm_extrude = s.cpm_extrude;
    FACES.forEach(function (f) { var a = s.faces && s.faces[f], b = t.faces && t.faces[f]; if (!a || !b) return; b.uv = a.uv ? a.uv.slice() : b.uv; b.rotation = a.rotation || 0; b.texture = a.texture; });
    copyData(s, t);
  }
  /** a copy of one part of the original, placed in the copy folder (new CPM ids, no link of its own) */
  function cloneInto(k, c, d) {
    var x = k.duplicate(); if (!x) return null;
    x.addTo(c);
    if (M.isGroup(x)) M.shiftGroup(x, d); else if (M.isCube(x)) M.shiftCube(x, d); else if (x.origin) for (var i = 0; i < 3; i++) x.origin[i] += d[i];
    M.forgetIds(x);
    if (M.isGroup(x)) M.groupsOf([x]).forEach(function (g) { if (linkOf(g)) setLink(g, 0); });
    try { if (typeof x.init === 'function' && !x.mesh) x.init(); } catch (e) { }
    return x;
  }
  /**
   * the copy's content made equal to the original's: properties in place; where something was added or removed in the
   * original only THAT part is made or removed in the copy. (beta39: any added cube threw the whole copy away and
   * built it again: every folder inside got a new identity and the keyframes of the old ones were deleted.)
   */
  function syncKids(o, c, d) {
    var ok = o.children || [], ck = (c.children || []).slice(), pair = [], i;
    if (sameShape(ok, ck)) pair = ck;
    else {
      // each part of the original takes the copy's part of the same kind and name (the one at the same place first)
      var used = new Set();
      for (i = 0; i < ok.length; i++) {
        var k = ok[i], kk = kind(k), hit = null;
        if (ck[i] && !used.has(ck[i]) && kind(ck[i]) === kk && ck[i].name === k.name) hit = ck[i];
        for (var j = 0; j < ck.length && !hit; j++) if (!used.has(ck[j]) && kind(ck[j]) === kk && ck[j].name === k.name) hit = ck[j];
        if (hit) used.add(hit);
        pair.push(hit);
      }
      // gone from the original: gone from the copy
      ck.slice().reverse().forEach(function (x) { if (!used.has(x)) { try { x.remove(); } catch (e) { } } });
      // new in the original: made in the copy
      for (i = 0; i < ok.length; i++) if (!pair[i]) pair[i] = cloneInto(ok[i], c, d);
      // the same order as the original
      var order = pair.filter(Boolean), kids = c.children;
      if (kids && order.length === kids.length && order.every(function (x) { return kids.indexOf(x) >= 0; })) { kids.length = 0; order.forEach(function (x) { kids.push(x); }); }
    }
    for (i = 0; i < ok.length; i++) {
      if (!pair[i] || kind(ok[i]) === 'X' || kind(pair[i]) !== kind(ok[i])) continue;
      copyProps(ok[i], pair[i], d);
      if (kind(ok[i]) === 'G') syncKids(ok[i], pair[i], d);
    }
  }
  /** brings every linked copy up to date -> how many changed */
  function syncAll() {
    var n = 0, sel = null, flags = null;
    links().forEach(function (l) {
      if (!l.orig || inside(l.orig, l.copy) || inside(l.copy, l.orig)) return;
      if (sig(l.orig) === sig(l.copy)) return;
      // Blockbench's duplicate() puts every copy it makes into the selection (in place of the original): the
      // selection is the user's, it comes back exactly as it was
      if (!sel) { try { sel = G.Outliner.selected.slice(); flags = sel.map(function (x) { return x.selected; }); } catch (e) { sel = null; } }
      var d = [l.copy.origin[0] - l.orig.origin[0], l.copy.origin[1] - l.orig.origin[1], l.copy.origin[2] - l.orig.origin[2]];
      syncKids(l.orig, l.copy, d);
      n++;
    });
    if (n && sel) {
      try {
        var cur = G.Outliner.selected, keep = new Set(sel);
        cur.slice().forEach(function (x) { if (!keep.has(x)) { try { x.selected = false; } catch (e) { } } });
        cur.length = 0;
        sel.forEach(function (x, i) { cur.push(x); try { x.selected = flags[i]; } catch (e) { } });
      } catch (e) { L.warn('linked copies: could not put the selection back', e); }
    }
    if (n) M.refresh();
    return n;
  }

  // =================================================================== undo: the copies are part of every model edit
  var origInit = null, origFinish = null, busy = false;
  // what initEdit added to the step: the same parts go into the closing state when they still exist (a part kept in
  // the opening state but missing from the closing one would read as deleted on redo)
  var pending = null, pendingSrc = null;
  function touchesModel(a) { return !!(a && (a.elements || a.outliner || a.groups || a.group)); }
  /**
   * the animations that hold keyframes of a folder inside a linked copy: they go into the step too, so a folder the
   * follow-up removes gets its keyframes back on Ctrl+Z (Blockbench deletes them with the folder)
   */
  function copyAnimations(ls) {
    var out = [], anims = (G.Animation && G.Animation.all) || []; if (!anims.length || !ls.length) return out;
    var ids = [];
    ls.forEach(function (l) { M.groupsOf([l.copy]).forEach(function (g) { ids.push(g.uuid); }); });
    anims.forEach(function (a) {
      if (!a.animators) return;
      for (var i = 0; i < ids.length; i++) { var an = a.animators[ids[i]]; if (an && an.keyframes && an.keyframes.length) { out.push(a); return; } }
    });
    return out;
  }
  function aliveC(c) { return M.allCubes().indexOf(c) >= 0; }
  function aliveG(g) { return groups().indexOf(g) >= 0; }
  function widen(a, extra) {
    if (!touchesModel(a)) return a;
    var ls = links(); if (!ls.length && !(extra && (extra.els.length || extra.grs.length))) return a;
    var o = Object.assign({}, a), els = (a.elements || []).slice(), grs = (a.groups || []).slice(), addE = [], addG = [];
    // (sets: with thousands of cubes in the copies, searching the lists made every edit of the model slow)
    var hasE = new Set(els), hasG = new Set(grs);
    function pushE(c) { if (!hasE.has(c)) { hasE.add(c); els.push(c); addE.push(c); } }
    function pushG(g) { if (!hasG.has(g)) { hasG.add(g); grs.push(g); addG.push(g); } }
    if (extra) {
      var liveC = new Set(M.allCubes()), liveG = new Set(groups());
      extra.els.forEach(function (c) { if (liveC.has(c)) pushE(c); }); extra.grs.forEach(function (g) { if (liveG.has(g)) pushG(g); });
    }
    ls.forEach(function (l) { M.cubesOf([l.copy]).forEach(pushE); M.groupsOf([l.copy]).forEach(pushG); });
    o.elements = els; o.groups = grs; o.outliner = true;
    var an = extra && extra.anims ? extra.anims : copyAnimations(ls);
    if (an.length) { var list = (a.animations || []).slice(); an.forEach(function (x) { if (list.indexOf(x) < 0) list.push(x); }); o.animations = list; }
    o.__cpmplusLinked = { els: addE, grs: addG, anims: an };
    return o;
  }
  var hooked = null;
  function hookUndo() {
    // every project has its own undo system (the global Undo is the open project's): the class is patched
    var U = G.UndoSystem && G.UndoSystem.prototype && typeof G.UndoSystem.prototype.initEdit === 'function' ? G.UndoSystem.prototype : G.Undo;
    if (!U || origInit) return;
    hooked = U;
    origInit = U.initEdit; origFinish = U.finishEdit;
    U.initEdit = function (aspects) {
      var args = Array.prototype.slice.call(arguments);
      pending = null; pendingSrc = null;
      try {
        restore();
        var w = widen(aspects);
        // the caller's own object is remembered: Blockbench fills lists AFTER opening the step (Ctrl+D pushes the
        // duplicates into the array it gave here and closes without aspects)
        if (w !== aspects) { pending = w.__cpmplusLinked; delete w.__cpmplusLinked; args[0] = w; pendingSrc = aspects; }
      } catch (e) { L.warn('linked copies: initEdit', e); }
      return origInit.apply(this, args);
    };
    U.finishEdit = function (action, aspects) {
      var args = Array.prototype.slice.call(arguments), extra = pending, src = pendingSrc;
      pending = null; pendingSrc = null;
      // The closing lists are read NOW, before the copies are brought up to date (Blockbench gives live lists, the
      // selection itself in 'Add cube', and the follow-up changes the selection while it works).
      // No closing aspects: Blockbench closes with the opening ones as they are now: the caller's own object, whose
      // lists may have been filled after the step opened (Ctrl+D), never our widened copy of it.
      // (a project without linked copies goes straight to Blockbench, untouched)
      var has = !!extra;
      if (!has) { try { has = anyLink(); } catch (e) { has = false; } }
      if (!busy && has) {
        var base = null, from = aspects || src || (this.current_save && this.current_save.aspects);
        if (from) {
          var liveC = new Set(M.allCubes()), liveG = new Set(groups());
          base = Object.assign({}, from);
          if (from.elements) base.elements = from.elements.filter(function (c) { return liveC.has(c); });
          if (from.groups) base.groups = from.groups.filter(function (g) { return liveG.has(g); });
        }
        if (base && (touchesModel(base) || extra)) {
          busy = true;
          try {
            syncAll();
            var w = widen(base, extra);
            delete w.__cpmplusLinked;
            // always our own copy of the lists: a live list handed over here would be read later, changed
            args[1] = w;
          } catch (e) { L.warn('linked copies: could not follow the original', e); }
          finally { busy = false; }
        }
      }
      var r = origFinish.apply(this, args);
      try { writeMirror(); } catch (e) { L.warn('linked copies: could not save the links', e); }
      return r;
    };
    L.onUninstall(function () { if (hooked) { hooked.initEdit = origInit; hooked.finishEdit = origFinish; } hooked = null; origInit = origFinish = null; });
  }

  // =================================================================== the links in the .cpmproject (raw file)
  function b64(s) { return btoa(unescape(encodeURIComponent(s))); }
  function unb64(s) { try { return decodeURIComponent(escape(atob(s))); } catch (e) { return ''; } }
  function projectData() { if (!G.Project) return null; try { return G.Project.cpm_data ? JSON.parse(G.Project.cpm_data) : {}; } catch (e) { return null; } }
  function readMirror() {
    var pd = projectData(), r = pd && pd.raw && pd.raw[RAW]; if (!r) return null;
    try { var j = JSON.parse(unb64(r)); return j && Array.isArray(j.links) ? j : null; } catch (e) { return null; }
  }
  /** writes the links [[copy id, original id]] into the project's raw files (nothing when unchanged) */
  function writeMirror() {
    if (!M.isCpm()) return;
    // a project opened from a file whose links are not back on the folders yet: never overwrite them
    if (!settled()) return;
    var list = links().map(function (l) { return [idOf(l.copy), l.id]; }).sort(function (a, b) { return a[0] - b[0]; });
    // no link and no saved links: nothing to read (the project data can be big)
    if (!list.length && !rawPresent()) return;
    var pd = projectData(); if (!pd) return;
    var raw = pd.raw && typeof pd.raw === 'object' ? pd.raw : {}, cur = raw[RAW] || null, next = list.length ? b64(JSON.stringify({ v: 1, links: list })) : null;
    if (cur === next) return;
    if (next) raw[RAW] = next; else delete raw[RAW];
    if (Object.keys(raw).length) pd.raw = raw; else delete pd.raw;
    G.Project.cpm_data = JSON.stringify(pd);
    // what this session wrote is what the folders hold
    restored[G.Project.uuid] = true;
  }
  /** after an import the folder extras are gone: they come back from the raw file (once per project) */
  var restored = {};
  function rawPresent() { var raw = G.Project && G.Project.cpm_data; return !!raw && raw.indexOf('cpmplus_links') >= 0; }
  /** true when the project has no saved links or they are back on its folders */
  function settled() { return !G.Project || !rawPresent() || !!restored[G.Project.uuid]; }
  function restore() {
    if (!G.Project || !rawPresent() || restored[G.Project.uuid]) return 0;
    var j = readMirror(); if (!j) { restored[G.Project.uuid] = true; return 0; }
    // only once the project has its parts (an import fills it after it opens)
    if (!groups().length) return 0;
    var map = byId(), n = 0;
    j.links.forEach(function (p) { var g = map[Number(p[0])]; if (g && !linkOf(g)) { setLink(g, Number(p[1])); n++; } });
    restored[G.Project.uuid] = true;
    return n;
  }

  // =================================================================== the actions
  function selGroup() { var g = M.selGroups()[0]; return g && g.parent !== 'root' ? g : null; }
  function link(g) {
    g = g || selGroup();
    if (!g) throw new Error(T('link.need'));
    var src = linkOf(g) ? (byId()[linkOf(g)] || g) : g, id = linkOf(g) || idOf(g);
    var copy = null, cubes = [], grs = [];
    M.edit(T('link'), { outliner: true, elements: [], groups: [] }, function () {
      copy = M.duplicateNode(g);
      copy.name = T('link.name', src.name);
      M.groupsOf([copy]).forEach(function (x) { if (x !== copy && linkOf(x)) setLink(x, 0); });
      setLink(copy, id);
      cubes = M.cubesOf([copy]); grs = M.groupsOf([copy]);
    }, function () { return { outliner: true, elements: cubes, groups: grs }; });
    M.refresh();
    M.selectNodes([copy]);
    return copy;
  }
  function unlink(g) {
    g = g || M.selGroups().filter(function (x) { return linkOf(x); })[0];
    if (!g || !linkOf(g)) throw new Error(T('unlink.need'));
    M.edit(T('unlink'), { groups: [g] }, function () { setLink(g, 0); });
    M.refresh();
    return g;
  }
  function onEvent() { try { restore(); writeMirror(); } catch (e) { } }
  api.install = function () {
    hookUndo();
    try {
      ['undo', 'redo', 'select_project'].forEach(function (ev) { G.Blockbench.on(ev, onEvent); });
      L.onUninstall(function () { ['undo', 'redo', 'select_project'].forEach(function (ev) { G.Blockbench.removeListener(ev, onEvent); }); });
    } catch (e) { }
    M.register({ id: 'cpmplus_model_link', sec: 'create', icon: 'link', key: 'link', mode: 'edit', need: function () { return !!selGroup(); }, spots: ['group'],
      run: function () { try { link(); G.Blockbench.showQuickMessage(T('link.done'), 2500); } catch (e) { G.Blockbench.showQuickMessage(e.message || String(e), 2500); } } });
    M.register({ id: 'cpmplus_model_unlink', sec: 'create', icon: 'link_off', key: 'unlink', mode: 'edit', need: function () { return M.selGroups().some(function (x) { return linkOf(x); }); }, spots: ['group'],
      run: function () { try { unlink(); G.Blockbench.showQuickMessage(T('unlink.done'), 2200); } catch (e) { G.Blockbench.showQuickMessage(e.message || String(e), 2500); } } });
  };
  api.uninstall = function () { };
  api.link = link; api.unlink = unlink; api.links = links; api.syncAll = syncAll; api.restore = function () { if (G.Project) delete restored[G.Project.uuid]; return restore(); };
  api.idOf = idOf; api.stableId = stableId; api.readMirror = readMirror; api.writeMirror = writeMirror; api.linkOf = linkOf; api.sig = sig;
  return api;
})
