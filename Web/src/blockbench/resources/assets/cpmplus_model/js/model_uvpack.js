/*
 * CPM Plugin+ beta34 "CPM+ Modelar" - Arrumar UV automatico (pack the UV): the painted areas of the chosen parts (the
 * selected cubes / groups, or the whole model when nothing is selected) are laid out again on the skin, compactly and
 * without overlaps.
 * - exact pixels: every painted area is copied pixel for pixel to its new spot and the UVs follow by the same shift
 *   (whole UV units: CPM keeps UVs as whole numbers; an HD skin moves by whole skin pixels, its density is kept);
 * - what shares pixels stays shared, always: faces / cubes that show the same pixels (mirrored twins, repeated parts,
 *   one area inside another, the same box template) AND areas that only cross each other (a palette, a sprite reused
 *   with another crop) move together as one piece; a box-UV cube moves its whole template (stays box UV); the faces
 *   of a per-face cube that sit side by side (an unwrap) stay side by side (a checkbox, on), the others are packed
 *   face by face;
 * - never moved: the player's own skin (head, body, arms, legs and the 2nd layer areas of the 64 x 64 layout) and what
 *   shares pixels with it, CPM animated-texture areas, the areas of parts outside the choice, pictures no part uses,
 *   faces on other textures; colour cubes have no texture area (untouched);
 * - crossing paintings can be told apart on request (two different paintings using the same pixels by accident: the
 *   'uv' rows of Conferir modelo): each part gets its own copy of its pixels. A checkbox, OFF (beta39: it was on and
 *   undid links of the model that were right);
 * - the freed old areas become transparent (a checkbox, on); 'Mais espaco na textura' (64 -> 128 UV, pixels kept top
 *   left) when it does not fit;
 * - the window shows the skin before / after and the numbers (area used, largest free space, areas moved, pixels freed);
 * - ONE undo entry for pixels, UVs and texture size; the skin is restored explicitly on undo / redo (the F11 rule).
 * Loaded after model_texture and model_stitch.
 */
(function (L) {
  'use strict';
  var G = L.G, M = L.core.modules.model, T = M.T;
  var api = {};
  var FACES = ['north', 'east', 'south', 'west', 'up', 'down'];
  var EPS = 1e-6, MAX_GROW = 2, MAX_PX = 4096, PIC = 320;
  // the vanilla player on a 64 x 64 skin: [u, v, width, height, depth] (box templates), base + 2nd layer
  var VANILLA = [[0, 0, 8, 8, 8], [32, 0, 8, 8, 8], [16, 16, 8, 12, 4], [16, 32, 8, 12, 4], [40, 16, 4, 12, 4], [40, 32, 4, 12, 4],
    [32, 48, 4, 12, 4], [48, 48, 4, 12, 4], [0, 16, 4, 12, 4], [0, 32, 4, 12, 4], [16, 48, 4, 12, 4], [0, 48, 4, 12, 4]];
  function X() { return L.core.modules.model_texture; }
  function ST() { return L.core.modules.model_stitch; }

  // =================================================================== textures / rects
  function skinTex() {
    var st = ST(), t = st && typeof st.skinTexture === 'function' ? st.skinTexture() : null;
    return t || (X() ? X().mainTexture() : null);
  }
  function sheetOf(t) { var st = ST(); return t && st && typeof st.sheetOf === 'function' ? st.sheetOf(t.name) : null; }
  function uvW(t) { return typeof t.getUVWidth === 'function' ? t.getUVWidth() : (t.uv_width || G.Project.texture_width); }
  function uvH(t) { return typeof t.getUVHeight === 'function' ? t.getUVHeight() : (t.uv_height || G.Project.texture_height); }
  /** texture pixels per UV unit [x, y] */
  function dens(t) { return [t.width / uvW(t), (t.display_height || t.height) / uvH(t)]; }
  /** the smallest whole number n of UV units with n * d a whole number of pixels (0 = none up to 16) */
  function stepFor(d) { for (var n = 1; n <= 16; n++) if (Math.abs(n * d - Math.round(n * d)) < 1e-6) return n; return 0; }
  function textured(f) { return !!f && f.texture !== false && f.texture !== null && f.texture !== undefined && !!f.uv; }
  function rectOf(f) { var u = f.uv; return [Math.min(u[0], u[2]), Math.min(u[1], u[3]), Math.max(u[0], u[2]), Math.max(u[1], u[3])]; }
  function area(r) { return Math.max(0, r[2] - r[0]) * Math.max(0, r[3] - r[1]); }
  function ovArea(a, b) { var w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]), h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]); return w > EPS && h > EPS ? w * h : 0; }
  function sameR(a, b) { return Math.abs(a[0] - b[0]) < 1e-4 && Math.abs(a[1] - b[1]) < 1e-4 && Math.abs(a[2] - b[2]) < 1e-4 && Math.abs(a[3] - b[3]) < 1e-4; }
  function inR(a, b) { return a[0] >= b[0] - 1e-4 && a[1] >= b[1] - 1e-4 && a[2] <= b[2] + 1e-4 && a[3] <= b[3] + 1e-4; }
  /** the UV cells (whole units) a rect touches */
  function cellsOf(r) { return [Math.floor(r[0] + EPS), Math.floor(r[1] + EPS), Math.ceil(r[2] - EPS), Math.ceil(r[3] - EPS)]; }
  /**
   * the cells a rect takes on the skin: on a skin where one UV unit is not a whole number of pixels (step > 1) the area
   * grows to whole pixels, so two areas never end up sharing a pixel (they did: a 64 px skin with a 128 UV)
   */
  function cellsOn(r, step) {
    var c = cellsOf(r);
    if (step > 1) { c[0] = Math.floor(c[0] / step) * step; c[1] = Math.floor(c[1] / step) * step; c[2] = Math.ceil(c[2] / step) * step; c[3] = Math.ceil(c[3] / step) * step; }
    return c;
  }
  /** two rects side by side: they share a piece of an edge (not just a corner) and do not overlap */
  function touching(a, b) {
    var ox = Math.min(a[2], b[2]) - Math.max(a[0], b[0]), oy = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
    return (Math.abs(ox) < 1e-4 && oy > 1e-4) || (Math.abs(oy) < 1e-4 && ox > 1e-4);
  }
  function r4(v) { return Math.round(v * 1e4); }
  /** the size CPM gives a box-UV template (whole pixels, rounded up) */
  function ceilSize(c, i) { return Math.max(0, Math.ceil(Math.abs(c.to[i] - c.from[i]) - 1e-4)); }
  function sameTpl(a, b) { for (var i = 0; i < 5; i++) if (Math.abs(a[i] - b[i]) > 1e-4) return false; return true; }

  // =================================================================== what is on the skin
  /** the faces of a cube in the skin's UV space: [{face, r, other (another non-sheet texture)}] (CPM sheets are apart) */
  function skinFaces(c, skin) {
    var out = [];
    FACES.forEach(function (k) {
      var f = c.faces && c.faces[k]; if (!textured(f)) return;
      var t = typeof f.getTexture === 'function' ? f.getTexture() : null;
      if (t && t !== skin && sheetOf(t)) return;// a CPM sheet (cape, elytra, armor) is its own texture
      var r = rectOf(f); if (r[2] - r[0] <= EPS || r[3] - r[1] <= EPS) return;
      out.push({ face: k, r: r, other: !!(t && t !== skin) });
    });
    return out;
  }
  /** an HD skin has the vanilla layout scaled up; a skin given more room keeps it top left (the base cubes tell which) */
  function vanillaScale(skin, uw) { var k = X().layoutScale(skin, { uvW: uw }); return k === null ? uw / 64 : k; }
  /** the CPM animated-texture areas of the skin (the shown area and the frames strip), UV units */
  function animRects(s) {
    var out = [];
    try {
      var pd = G.Project && G.Project.cpm_data ? JSON.parse(G.Project.cpm_data) : null, list = pd && pd.tex && pd.tex.skin && pd.tex.skin.anim;
      (Array.isArray(list) ? list : []).forEach(function (m) {
        var v = function (o, k) { return o && typeof o[k] === 'number' ? o[k] : 0; };
        var sx = v(m.start, 'x'), sy = v(m.start, 'y'), zw = v(m.size, 'x'), zh = v(m.size, 'y'), fx = v(m.from, 'x'), fy = v(m.from, 'y');
        var fc = typeof m.frameCount === 'number' && m.frameCount > 0 ? m.frameCount : 1;
        // AnimatedTex copies image pixels: back to UV units
        out.push([sx / s, sy / s, (sx + zw) / s, (sy + zh) / s]);
        out.push([fx / s, fy / s, (fx + (m.anX ? zw * fc : zw)) / s, (fy + (m.anX ? zh : zh * fc)) / s]);
      });
    } catch (e) { }
    return out.filter(function (r) { return area(r) > EPS; });
  }

  // =================================================================== analysis: items -> islands
  /**
   * items: a box-UV cube (its whole template), a per-face face, a vanilla template, an anchor (animated area, a face on
   * another texture: whatever overlaps it stays). Items that share pixels are joined and move as one piece, so every
   * link of the model stays a link: the same rect, one inside the other, the same box template, and also areas that only
   * cross each other (a palette, a sprite reused with another crop). Only with fix (off unless asked for) crossing areas
   * are told apart and each keeps its own copy. glue (on unless switched off): the faces of one per-face cube that sit
   * side by side (an unwrap) stay side by side.
   * Islands with something fixed (outside the choice, the player's skin, an anchor, outside the texture) stay.
   */
  function analyse(scope, fix, glue) {
    var skin = skinTex();
    if (!skin) return { why: 'noskin' };
    if (skin.frameCount > 1) return { why: 'anim', skin: skin };
    var d = dens(skin), uw = uvW(skin), uh = uvH(skin), W = Math.round(uw), H = Math.round(uh);
    if (Math.abs(d[0] - d[1]) > 1e-6 || !stepFor(d[0]) || Math.abs(uw - W) > 1e-6 || Math.abs(uh - H) > 1e-6 || !W || !H) return { why: 'odd', skin: skin };
    var s = d[0], step = stepFor(s), inScope = new Set(scope), items = [], otherFaces = 0;
    if (W % step || H % step) return { why: 'odd', skin: skin };
    function outside(r) { return r[0] < -EPS || r[1] < -EPS || r[2] > W + EPS || r[3] > H + EPS; }
    M.allCubes().forEach(function (c) {
      var fs = skinFaces(c, skin); if (!fs.length) return;// colour cubes / nothing on the skin
      var base = M.isBase(c), mine = inScope.has(c) && !base, other = fs.some(function (f) { return f.other; });
      fs.forEach(function (f) { if (f.other) otherFaces++; });
      if (c.box_uv && !other) {
        var u = c.uv_offset ? c.uv_offset[0] : 0, v = c.uv_offset ? c.uv_offset[1] : 0, cw = ceilSize(c, 0), ch = ceilSize(c, 1), cd = ceilSize(c, 2);
        var rects = X().boxRects(u, v, cw, ch, cd).filter(function (r) { return area(r) > EPS; });
        // Blockbench's own face rects too (never outside the template in practice, kept when they are)
        fs.forEach(function (f) { if (!rects.some(function (r) { return inR(f.r, r); })) rects.push(f.r); });
        var out = rects.some(outside);
        items.push({ cube: c, box: true, tpl: [u, v, cw, ch, cd], rects: rects, fixed: !mine || out, why: base ? 'base' : out ? 'outside' : mine ? null : 'out', mine: mine });
      } else {
        fs.forEach(function (f) {
          var o = outside(f.r);
          if (other) items.push({ cube: c, face: f.face, rects: [f.r], fixed: true, anchor: true, why: 'other', mine: mine });
          else items.push({ cube: c, face: f.face, rects: [f.r], fixed: !mine || o, why: base ? 'base' : o ? 'outside' : mine ? null : 'out', mine: mine });
        });
      }
    });
    if (M.isCpm() && (Math.abs(uh / uw - 1) < 1e-6 || Math.abs(uh / uw - 0.5) < 1e-6)) {
      var k = vanillaScale(skin, uw);
      VANILLA.forEach(function (b) {
        if (b[1] * k >= uh) return;
        var rs = X().boxRects(b[0], b[1], b[2], b[3], b[4]).map(function (r) { return [r[0] * k, r[1] * k, r[2] * k, r[3] * k]; });
        items.push({ vanilla: true, box: true, tpl: [b[0] * k, b[1] * k, b[2] * k, b[3] * k, b[4] * k], rects: rs, fixed: true, why: 'vanilla' });
      });
    }
    animRects(s).forEach(function (r) { items.push({ anchor: true, rects: [r], fixed: true, why: 'anim' }); });

    // ---- joining (only items that share a UV cell are compared)
    var n = items.length, up = new Int32Array(n), i;
    for (i = 0; i < n; i++) up[i] = i;
    function root(a) { while (up[a] !== a) { up[a] = up[up[a]]; a = up[a]; } return a; }
    function join(a, b) { var ra = root(a), rb = root(b); if (ra !== rb) up[ra] = rb; }
    function rel(a, b) {
      var anyOv = false, inten = false, acc = false;
      a.rects.forEach(function (x) { b.rects.forEach(function (y) { if (ovArea(x, y) <= 0) return; anyOv = true; if (sameR(x, y) || inR(x, y) || inR(y, x)) inten = true; else acc = true; }); });
      if (!anyOv) return 0;
      if (a.anchor || b.anchor) return 1;
      if (a.box && b.box) return sameTpl(a.tpl, b.tpl) ? 1 : 2;
      return inten ? 1 : acc ? 2 : 0;
    }
    // the very same area again (twins, repeated parts, the copies of a flipbook: thousands in a big model) is the same
    // item for the comparisons: joined right away, only the first one is compared with the rest
    var first = new Map(), reps = [];
    items.forEach(function (it, idx) {
      var key = (it.anchor ? 'A' : it.box ? 'B' + it.tpl.map(r4).join(',') : 'F') + '|' + it.rects.map(function (r) { return r.map(r4).join(','); }).join(';');
      var f = first.get(key);
      if (f === undefined) { first.set(key, idx); reps.push(idx); } else join(f, idx);
    });
    // every pair is looked at once: seenWith[o] = the item o was last compared with (items are taken one at a time)
    var cells = new Map(), seenWith = new Int32Array(n).fill(-1), accPairs = [], DENSE = 400, dense = 0;
    reps.forEach(function (idx) {
      var it = items[idx];
      it.rects.forEach(function (r) {
        var c = cellsOf(r);
        for (var y = Math.max(0, c[1]); y < Math.min(H, c[3]); y++) for (var x = Math.max(0, c[0]); x < Math.min(W, c[2]); x++) {
          var key = y * W + x, list = cells.get(key);
          if (!list) { cells.set(key, [idx]); continue; }
          // hundreds of different areas on one cell are a shared palette: one piece, no pair by pair
          if (list.length >= DENSE) { if (root(list[0]) !== root(idx)) { join(list[0], idx); dense++; } continue; }
          for (var j = 0; j < list.length; j++) {
            var o = list[j]; if (o === idx || seenWith[o] === idx) continue;
            if (!fix && root(o) === root(idx)) continue;
            seenWith[o] = idx;
            var rl = rel(items[o], it);
            if (rl === 1) join(o, idx);
            else if (rl === 2) { if (fix) accPairs.push([o, idx]); else join(o, idx); }
          }
          if (list[list.length - 1] !== idx) list.push(idx);
        }
      });
    });
    // the faces of one per-face cube laid out side by side (an unwrap) stay side by side
    var glued = 0;
    if (glue) {
      var byCube = new Map();
      items.forEach(function (it, idx) { if (!it.cube || it.box || it.anchor) return; var l = byCube.get(it.cube); if (!l) { l = []; byCube.set(it.cube, l); } l.push(idx); });
      byCube.forEach(function (l) {
        for (var a = 0; a < l.length; a++) for (var b = a + 1; b < l.length; b++) {
          if (root(l[a]) !== root(l[b]) && touching(items[l[a]].rects[0], items[l[b]].rects[0])) { join(l[a], l[b]); glued++; }
        }
      });
    }
    // ---- islands
    var byRoot = new Map(), islands = [];
    var PRIO = { base: 6, vanilla: 5, anim: 4, other: 3, outside: 2, out: 1 };
    items.forEach(function (it, idx) {
      var r = root(idx), is = byRoot.get(r);
      if (!is) { is = { items: [], rects: [], cubes: [], fixed: false, why: null, mine: false, idx: islands.length }; byRoot.set(r, is); islands.push(is); }
      is.items.push(it); it.island = is;
      it.rects.forEach(function (q) { is.rects.push(q); });
      if (it.cube && is.cubes.indexOf(it.cube) < 0) is.cubes.push(it.cube);
      if (it.mine) is.mine = true;
      if (it.fixed) { is.fixed = true; if (it.why && (!is.why || PRIO[it.why] > PRIO[is.why])) is.why = it.why; }
    });
    // ---- what stays: fixed islands + painted pixels no item uses
    var fixOcc = new Uint8Array(W * H), covered = new Uint8Array(W * H);
    function markRect(occ, r) { var c = cellsOn(r, step); for (var y = Math.max(0, c[1]); y < Math.min(H, c[3]); y++) for (var x = Math.max(0, c[0]); x < Math.min(W, c[2]); x++) occ[y * W + x] = 1; }
    islands.forEach(function (is) { is.rects.forEach(function (r) { markRect(covered, r); if (is.fixed) markRect(fixOcc, r); }); });
    var px = pixelsOf(skin), stray = 0;
    if (px) {
      for (var cy = 0; cy < H; cy++) for (var cx = 0; cx < W; cx++) {
        if (covered[cy * W + cx]) continue;
        var hit = false, x1 = Math.floor(cx * s), y1 = Math.floor(cy * s), x2 = Math.ceil((cx + 1) * s), y2 = Math.ceil((cy + 1) * s);
        for (var py = y1; py < y2 && !hit; py++) for (var pxx = x1; pxx < x2; pxx++) if (px.data[(py * px.width + pxx) * 4 + 3] > 0) { hit = true; break; }
        if (hit) { fixOcc[cy * W + cx] = 1; stray++; }
      }
    }
    // ---- the islands that move: their shape on the grid (origin on the step grid)
    var movers = islands.filter(function (is) { return !is.fixed && is.rects.length; });
    movers.forEach(function (is) {
      var mx = Infinity, my = Infinity;
      is.rects.forEach(function (r) { mx = Math.min(mx, r[0]); my = Math.min(my, r[1]); });
      var o = [Math.floor(mx / step + EPS) * step, Math.floor(my / step + EPS) * step], list = [], w = 0, h = 0, occ = {};
      // the same rect once (an island of thousands of twins has a handful of different rects)
      var done = {};
      is.rects.forEach(function (r) {
        var c = cellsOn(r, step), q = [c[0] - o[0], c[1] - o[1], c[2] - o[0], c[3] - o[1]];
        if (q[2] <= q[0] || q[3] <= q[1]) return;
        var qk = q.join(','); if (done[qk]) return; done[qk] = 1;
        list.push(q); w = Math.max(w, q[2]); h = Math.max(h, q[3]);
        for (var y = q[1]; y < q[3]; y++) for (var x = q[0]; x < q[2]; x++) occ[y * 4096 + x] = 1;
      });
      is.o = o; is.shape = { cells: list, w: w, h: h }; is.area = Object.keys(occ).length;
    });
    // ---- accidental overlaps between different islands: who has to move to get its own copy
    var pairs = 0, unfixable = 0, pk2 = new Set();
    accPairs.forEach(function (p) {
      var A = items[p[0]].island, B = items[p[1]].island; if (A === B) { unfixable++; return; }
      var key = Math.min(A.idx, B.idx) + ',' + Math.max(A.idx, B.idx); if (pk2.has(key)) return; pk2.add(key);
      if (A.fixed && B.fixed) { unfixable++; return; }
      pairs++;
      if (A.fixed) B.must = true; else if (B.fixed) A.must = true;
      else if (!A.must && !B.must) { if (A.area <= B.area) A.must = true; else B.must = true; }
    });
    var kept = {};
    // (a part that shares a body part's own area stays for the same reason as the player's skin)
    islands.forEach(function (is) { if (is.fixed && is.mine) { var w = is.why === 'base' ? 'vanilla' : is.why; kept[w] = (kept[w] || 0) + 1; } });
    return { skin: skin, s: s, step: step, W: W, H: H, uw: uw, uh: uh, items: items, islands: islands, movers: movers, fixOcc: fixOcc, pairs: pairs, unfixable: unfixable, kept: kept, otherFaces: otherFaces, stray: stray, fix: !!fix, glued: glued, dense: dense };
  }
  function pixelsOf(tex) {
    var cv = tex && tex.canvas; if (!cv || !cv.width) return null;
    try { return cv.getContext('2d').getImageData(0, 0, cv.width, cv.height); } catch (e) { return null; }
  }

  // =================================================================== layout (grid of UV units)
  function markCells(occ, W, cells, x0, y0) { cells.forEach(function (c) { for (var y = y0 + c[1]; y < y0 + c[3]; y++) for (var x = x0 + c[0]; x < x0 + c[2]; x++) occ[y * W + x] = 1; }); }
  /**
   * the first spot (top left first, on the step grid) where every cell rect of a shape is free; marks it; null = none.
   * F = the search table of the grid (model_texture finder: built once per layout, not once per area)
   */
  function alloc(F, shape, step) {
    var at = F.find(shape.cells, shape.w, shape.h, step);
    if (at) F.mark(shape.cells, at[0], at[1]);
    return at;
  }
  /** the largest free rectangle of a grid {area, w, h} */
  function largestFree(occ, W, H) {
    var hg = new Int32Array(W), best = { area: 0, w: 0, h: 0 };
    for (var y = 0; y < H; y++) {
      for (var x = 0; x < W; x++) hg[x] = occ[y * W + x] ? 0 : hg[x] + 1;
      var st = [];
      for (var x2 = 0; x2 <= W; x2++) {
        var h = x2 < W ? hg[x2] : 0, start = x2;
        while (st.length && st[st.length - 1][1] >= h) {
          var top = st.pop(), a = top[1] * (x2 - top[0]);
          if (a > best.area) best = { area: a, w: x2 - top[0], h: top[1] };
          start = top[0];
        }
        st.push([start, h]);
      }
    }
    return best;
  }
  function embed(occ, W, H, W2, H2) {
    if (W2 === W && H2 === H) return occ.slice();
    var out = new Uint8Array(W2 * H2);
    for (var y = 0; y < H; y++) for (var x = 0; x < W; x++) out[y * W2 + x] = occ[y * W + x];
    return out;
  }
  var ORDERS = [
    function (a, b) { return (b.shape.h - a.shape.h) || (b.shape.w - a.shape.w) || (b.area - a.area); },
    function (a, b) { return (b.area - a.area) || (b.shape.h - a.shape.h); },
    function (a, b) { return (b.shape.w - a.shape.w) || (b.shape.h - a.shape.h); },
    function (a, b) { return (a.o[1] - b.o[1]) || (a.o[0] - b.o[0]); }
  ];
  /** every moving island packed again (several orders tried, the most compact kept); null = does not fit */
  function repack(A, W, H) {
    var base = embed(A.fixOcc, A.W, A.H, W, H), best = null;
    ORDERS.forEach(function (cmp) {
      var list = A.movers.slice().sort(cmp), occ = base.slice(), at = new Map(), F = X().finder(occ, W, H);
      for (var i = 0; i < list.length; i++) { var p = alloc(F, list[i].shape, A.step); if (!p) return; at.set(list[i], p); }
      var free = largestFree(occ, W, H), bottom = 0, dist = 0;
      at.forEach(function (p, is) { bottom = Math.max(bottom, p[1] + is.shape.h); dist += Math.abs(p[0] - is.o[0]) + Math.abs(p[1] - is.o[1]); });
      var score = [-free.area, bottom, dist];
      if (!best || score[0] < best.score[0] || (score[0] === best.score[0] && (score[1] < best.score[1] || (score[1] === best.score[1] && score[2] < best.score[2])))) best = { at: at, score: score };
    });
    return best ? { at: best.at, W: W, H: H, mode: 'pack' } : null;
  }
  /** everything stays where it is except the islands that must get their own copy; null = they do not fit */
  function keepLayout(A) {
    var occ = A.fixOcc.slice(), at = new Map();
    A.movers.forEach(function (is) { if (!is.must) { markCells(occ, A.W, is.shape.cells, is.o[0], is.o[1]); at.set(is, is.o.slice()); } });
    var list = A.movers.filter(function (is) { return is.must; }).sort(ORDERS[0]), F = X().finder(occ, A.W, A.H);
    for (var i = 0; i < list.length; i++) { var p = alloc(F, list[i].shape, A.step); if (!p) return null; at.set(list[i], p); }
    return { at: at, W: A.W, H: A.H, mode: 'keep' };
  }

  // =================================================================== the plan
  /**
   * opts = {scope (cubes; default: the selection or the whole model), fix (only true separates crossing paintings: off
   * by default, a link of the model is never undone unasked), faces (false = the faces of a per-face cube are packed one
   * by one), clear, grow (true / false / undefined = the default)} -> {why} or {A, mode: 'pack' | 'keep' | 'none', fits,
   * grow (doublings), needGrow, growTo, moves, stats ...}
   */
  function plan(opts) {
    opts = opts || {};
    var sel = M.cubesOf(M.selNodes()), scope = opts.scope || (sel.length ? sel : M.allCubes()), all = !opts.scope && !sel.length;
    var fix = opts.fix === true, glue = opts.faces !== false, A = analyse(scope, fix, glue);
    if (A.why) return A;
    var p = { A: A, scope: scope, all: all, fix: fix, glue: glue, clear: opts.clear !== false, grow: 0, needGrow: false, growTo: 0, fits: true, mode: 'none', layout: null };
    if (!A.movers.length) return finish(p);
    var full = null, g;
    for (g = 0; g <= MAX_GROW; g++) {
      var W = A.W << g, H = A.H << g;
      if (g && (W * A.s > MAX_PX || H * A.s > MAX_PX)) break;
      full = repack(A, W, H);
      if (full) { full.grow = g; break; }
    }
    var kept = !full || full.grow ? keepLayout(A) : null;
    p.growTo = full ? full.grow : 0;
    p.needGrow = !!(full && full.grow);
    // the grow box: on when nothing fits without it, off when the overlaps can be fixed in place
    p.growDefault = p.needGrow && !kept;
    var wantGrow = opts.grow === undefined ? p.growDefault : !!opts.grow;
    if (full && (!full.grow || wantGrow)) { p.layout = full; p.grow = full.grow; }
    else if (kept) { p.layout = kept; kept.grow = 0; }
    else { p.fits = false; }
    if (p.layout) p.mode = p.layout.mode;
    return finish(p);
  }
  function finish(p) {
    var A = p.A, L0 = p.layout, f = 1 << p.grow, W = A.W * f, H = A.H * f;
    p.moves = [];
    if (L0) A.movers.forEach(function (is) { var at = L0.at.get(is); if (at) p.moves.push({ island: is, at: at, shift: [at[0] - is.o[0], at[1] - is.o[1]] }); });
    p.moved = p.moves.filter(function (m) { return m.shift[0] || m.shift[1]; });
    // occupancy before / after (cells), what gets cleared, the numbers
    var before = A.fixOcc.slice();
    A.movers.forEach(function (is) { markCells(before, A.W, is.shape.cells, is.o[0], is.o[1]); });
    var after = embed(A.fixOcc, A.W, A.H, W, H), oldCells = new Uint8Array(A.W * A.H), newCells = new Uint8Array(W * H);
    p.moves.forEach(function (m) { markCells(after, W, m.island.shape.cells, m.at[0], m.at[1]); markCells(newCells, W, m.island.shape.cells, m.at[0], m.at[1]); });
    p.moved.forEach(function (m) { markCells(oldCells, A.W, m.island.shape.cells, m.island.o[0], m.island.o[1]); });
    var clearCells = [];
    for (var i = 0; i < oldCells.length; i++) if (oldCells[i] && !A.fixOcc[i]) clearCells.push(i);
    if (!p.clear) clearCells.forEach(function (i) { var x = i % A.W, y = (i - x) / A.W; after[y * W + x] = 1; });
    p.clearCells = p.clear ? clearCells : [];
    var used = function (o) { var n = 0; for (var k = 0; k < o.length; k++) if (o[k]) n++; return n; };
    // pixels freed: painted pixels of the old areas that end up unused and transparent
    var freed = 0, px = p.clear ? pixelsOf(A.skin) : null;
    if (px) clearCells.forEach(function (i) {
      var x = i % A.W, y = (i - x) / A.W; if (newCells[y * W + x]) return;
      for (var py = Math.floor(y * A.s); py < Math.ceil((y + 1) * A.s); py++) for (var pxx = Math.floor(x * A.s); pxx < Math.ceil((x + 1) * A.s); pxx++) if (px.data[(py * px.width + pxx) * 4 + 3] > 0) freed++;
    });
    p.occBefore = before; p.occAfter = after; p.W = W; p.H = H;
    var ub = used(before), ua = used(after), px2 = A.s * A.s;
    p.stats = {
      usedBefore: ub / before.length, usedAfter: ua / after.length, usedPxBefore: Math.round(ub * px2), usedPxAfter: Math.round(ua * px2),
      freeBefore: largestFree(before, A.W, A.H), freeAfter: largestFree(after, W, H),
      moved: p.moved.length, split: p.fix ? A.pairs : 0, freed: freed, cubes: p.scope.length
    };
    p.nothing = p.fits && !p.moved.length && !p.grow;
    return p;
  }

  // =================================================================== pixels (exact copies; read everything first)
  function copyCanvas(src) { var c = document.createElement('canvas'); c.width = src.width; c.height = src.height; var g = c.getContext('2d'); g.imageSmoothingEnabled = false; g.drawImage(src, 0, 0); return c; }
  /** the pixel surfaces of a texture: its pixel layers, or its own canvas */
  function surfaces(tex) {
    if (tex.layers_enabled && tex.layers && tex.layers.length) return tex.layers.filter(function (l) { return l && l.ctx && (!l.type || l.type === 'pixel_layer'); }).map(function (l) { return { ctx: l.ctx, layer: l }; });
    var cv = tex.canvas;
    return cv ? [{ ctx: tex.ctx || cv.getContext('2d'), layer: null }] : [];
  }
  /**
   * one surface after the plan: the canvas grown (pixels kept top left), the old areas cleared (when chosen, never a
   * fixed cell), then every moving island's rects copied from the ORIGINAL pixels to their new spot (islands that stay
   * are written back too: what a clear touched under them comes back exactly)
   */
  function compose(p, src) {
    var A = p.A, s = A.s, f = 1 << p.grow, sw = src.width, sh = src.height, ow = sw * f, oh = sh * f;
    // the pixels are read once and written once (one read per area took seconds on a model of thousands of areas)
    var sd = src.getContext('2d').getImageData(0, 0, sw, sh).data;
    var out = document.createElement('canvas'); out.width = ow; out.height = oh;
    var g = out.getContext('2d'), img = g.createImageData(ow, oh), od = img.data, y;
    for (y = 0; y < sh; y++) od.set(sd.subarray(y * sw * 4, (y + 1) * sw * 4), y * ow * 4);
    p.clearCells.forEach(function (i) {
      var x = i % A.W, cy = (i - x) / A.W, x1 = Math.floor(x * s), x2 = Math.min(ow, Math.ceil((x + 1) * s)), y1 = Math.floor(cy * s), y2 = Math.min(oh, Math.ceil((cy + 1) * s));
      for (var yy = y1; yy < y2; yy++) od.fill(0, (yy * ow + x1) * 4, (yy * ow + x2) * 4);
    });
    var seen = {};
    p.moves.forEach(function (m) {
      var dx = Math.round(m.shift[0] * s), dy = Math.round(m.shift[1] * s);
      m.island.rects.forEach(function (r) {
        var x1 = Math.max(0, Math.floor(r[0] * s + EPS)), y1 = Math.max(0, Math.floor(r[1] * s + EPS)), x2 = Math.min(sw, Math.ceil(r[2] * s - EPS)), y2 = Math.min(sh, Math.ceil(r[3] * s - EPS));
        if (x2 <= x1 || y2 <= y1) return;
        // the same area of a thousand twins is copied once
        var key = x1 + ',' + y1 + ',' + x2 + ',' + y2 + ',' + dx + ',' + dy; if (seen[key]) return; seen[key] = 1;
        var tx = x1 + dx; if (tx < 0 || tx + (x2 - x1) > ow) return;
        for (var yy = y1; yy < y2; yy++) {
          var ty = yy + dy; if (ty < 0 || ty >= oh) continue;
          // always from the ORIGINAL pixels (sd), so the order of the copies does not matter
          od.set(sd.subarray((yy * sw + x1) * 4, (yy * sw + x2) * 4), (ty * ow + tx) * 4);
        }
      });
    });
    g.putImageData(img, 0, 0);
    return out;
  }
  /**
   * a pixel surface drawn on a canvas of the whole texture: a layer has its own size, place and scale, and an area
   * moved to a spot outside the layer's own canvas was cut off
   */
  function whole(tex, sf) {
    var c = document.createElement('canvas'); c.width = tex.width; c.height = tex.height;
    var g = c.getContext('2d'); g.imageSmoothingEnabled = false;
    if (sf.layer) {
      var o = sf.layer.offset || [0, 0], sc = sf.layer.scale || [1, 1];
      g.drawImage(sf.ctx.canvas, o[0], o[1], Math.round(sf.ctx.canvas.width * sc[0]), Math.round(sf.ctx.canvas.height * sc[1]));
    } else g.drawImage(sf.ctx.canvas, 0, 0);
    return c;
  }
  function snapshot(tex) {
    return { w: tex.width, h: tex.height, uvw: tex.uv_width, uvh: tex.uv_height, s: surfaces(tex).map(function (s) { return { c: copyCanvas(s.ctx.canvas), off: s.layer && s.layer.offset ? s.layer.offset.slice() : null, sc: s.layer && s.layer.scale ? s.layer.scale.slice() : null }; }) };
  }
  function refreshTexture(tex) {
    try { if (typeof tex.updateChangesAfterEdit === 'function') tex.updateChangesAfterEdit(); } catch (e) { }
    try { if (G.UVEditor && G.UVEditor.vue && typeof G.UVEditor.vue.updateTexture === 'function') G.UVEditor.vue.updateTexture(); } catch (e) { }
    try { if (G.Canvas && typeof G.Canvas.updateAllFaces === 'function') G.Canvas.updateAllFaces(tex); } catch (e) { }
  }
  /** puts a snapshot on the texture (size, UV size, every pixel surface) */
  function restore(tex, snap) {
    var run = function () {
      surfaces(tex).forEach(function (s, i) {
        var b = snap.s[i]; if (!b) return;
        s.ctx.canvas.width = b.c.width; s.ctx.canvas.height = b.c.height; s.ctx.imageSmoothingEnabled = false; s.ctx.drawImage(b.c, 0, 0);
        if (s.layer && b.off) s.layer.offset = b.off.slice();
        if (s.layer && b.sc) s.layer.scale = b.sc.slice();
      });
      tex.width = snap.w; tex.height = snap.h;
    };
    if (typeof tex.edit === 'function') tex.edit(run, { no_undo: true }); else run();
    tex.uv_width = snap.uvw; tex.uv_height = snap.uvh;
    refreshTexture(tex);
    try { if (G.Canvas && typeof G.Canvas.updateAllUVs === 'function') G.Canvas.updateAllUVs(); } catch (e) { }
  }

  // =================================================================== applying (one undo entry)
  var steps = new Map();
  function cubesOfPlan(p) { var seen = new Set(), out = []; p.moved.forEach(function (m) { m.island.cubes.forEach(function (c) { if (!seen.has(c)) { seen.add(c); out.push(c); } }); }); return out; }
  function remap(p) {
    p.moved.forEach(function (m) {
      var dx = m.shift[0], dy = m.shift[1];
      m.island.items.forEach(function (it) {
        var c = it.cube; if (!c) return;
        if (it.box) {
          c.uv_offset = [(c.uv_offset ? c.uv_offset[0] : 0) + dx, (c.uv_offset ? c.uv_offset[1] : 0) + dy];
          FACES.forEach(function (k) { var f = c.faces[k]; if (f && f.uv) f.uv = [f.uv[0] + dx, f.uv[1] + dy, f.uv[2] + dx, f.uv[3] + dy]; });
        } else {
          var f = c.faces[it.face]; f.uv = [f.uv[0] + dx, f.uv[1] + dy, f.uv[2] + dx, f.uv[3] + dy];
        }
      });
    });
  }
  /** the plan on the model: one undo entry (cubes, texture); null when there is nothing to do */
  function apply(p) {
    if (!p || p.why || !p.fits || p.nothing) return null;
    var A = p.A, skin = A.skin, f = 1 << p.grow;
    X().checkSize(skin.width * f, skin.height * f);
    var before = snapshot(skin);
    // every surface as a canvas of the whole texture (a layer keeps place [0, 0] and scale 1 afterwards)
    var after = { w: Math.round(skin.width * f), h: Math.round(skin.height * f), uvw: A.uw * f, uvh: A.uh * f, s: surfaces(skin).map(function (s) { return { c: compose(p, whole(skin, s)), off: s.layer ? [0, 0] : null, sc: s.layer ? [1, 1] : null }; }) };
    // a grown skin: the body the game draws itself becomes cubes first (model_texture.ownBody), with the size it has now
    var own = p.grow ? X().vanillaBody(skin) : [], planned = cubesOfPlan(p), shells = [];
    var cubes = planned.concat(own.filter(function (c) { return planned.indexOf(c) < 0; })), aspects = { elements: cubes, textures: [skin], bitmap: true, outliner: own.length > 0 };
    M.edit(T('uvpack'), aspects, function () {
      shells = X().ownBody(skin, own);
      restore(skin, after);
      if (p.grow) skin.keep_size = true;
      remap(p);
    }, function () { return { elements: cubes.concat(shells), textures: [skin], bitmap: true, outliner: own.length > 0 }; });
    var H = G.Undo && G.Undo.history, entry = H && H[H.length - 1];
    if (entry) steps.set(entry, { tex: skin, before: before, after: after });
    try { G.Canvas.updateAllFaces(); } catch (e) { }
    try { if (G.Canvas.updateAllUVs) G.Canvas.updateAllUVs(); } catch (e) { }
    try { if (G.BARS && G.BARS.updateConditions) G.BARS.updateConditions(); } catch (e) { }
    M.refresh();
    return { moved: p.moved.length, cubes: cubes.length, grow: p.grow, freed: p.stats.freed, split: p.stats.split };
  }
  function onUndo(d) { var s = d && d.entry && steps.get(d.entry); if (s) try { restore(s.tex, s.before); } catch (e) { L.warn('could not put the skin back', e); } }
  function onRedo(d) { var s = d && d.entry && steps.get(d.entry); if (s) try { restore(s.tex, s.after); } catch (e) { L.warn('could not redo the skin', e); } }

  // =================================================================== the window
  /**
   * a picture of the skin (its real pixels, scaled to fit) with the texture map's colours: free cells green, the areas
   * that move framed in yellow (old spots dashed before, new spots after), crossing paintings red (before)
   */
  function picture(p, after) {
    var A = p.A, s = A.s, W = after ? p.W : A.W, H = after ? p.H : A.H, img = after ? compose(p, A.skin.canvas) : A.skin.canvas;
    var k = PIC / Math.max(W * s, H * s); if (k >= 1) k = Math.floor(k);
    var out = document.createElement('canvas'); out.width = Math.max(1, Math.round(W * s * k)); out.height = Math.max(1, Math.round(H * s * k));
    out.className = 'cmp_uvp_pic'; out.setAttribute('data-state', after ? 'after' : 'before');
    var g = out.getContext('2d'); g.imageSmoothingEnabled = false;
    try { g.drawImage(img, 0, 0, img.width * k, img.height * k); } catch (e) { }
    var occ = after ? p.occAfter : p.occBefore, u = s * k;
    g.fillStyle = 'rgba(67,160,71,0.30)';
    for (var y = 0; y < H; y++) for (var x = 0; x < W; x++) if (!occ[y * W + x]) g.fillRect(x * u, y * u, u, u);
    if (!after && p.fix) {
      // the crossing paintings (the parts that get their own copy)
      g.fillStyle = 'rgba(229,57,53,0.45)';
      A.movers.forEach(function (is) { if (is.must) is.shape.cells.forEach(function (c) { g.fillRect((is.o[0] + c[0]) * u, (is.o[1] + c[1]) * u, (c[2] - c[0]) * u, (c[3] - c[1]) * u); }); });
    }
    g.strokeStyle = 'rgba(255,193,7,0.95)'; g.lineWidth = 1;
    if (!after) g.setLineDash([3, 2]);
    p.moved.forEach(function (m) {
      var at = after ? m.at : m.island.o;
      m.island.shape.cells.forEach(function (c) { g.strokeRect(Math.round((at[0] + c[0]) * u) + 0.5, Math.round((at[1] + c[1]) * u) + 0.5, Math.max(1, Math.round((c[2] - c[0]) * u) - 1), Math.max(1, Math.round((c[3] - c[1]) * u) - 1)); });
    });
    return out;
  }
  function pct(v) { return Math.round(v * 100) + '%'; }
  function statLines(p) {
    var st = p.stats, out = [];
    out.push(p.all ? T('uvpack.scope.all', st.cubes) : T('uvpack.scope.sel', st.cubes));
    if (!p.fits) return out;
    out.push(T('uvpack.used', st.usedPxBefore, st.usedPxAfter, pct(st.usedBefore), pct(st.usedAfter)));
    out.push(T('uvpack.free', st.freeBefore.w + '\u00D7' + st.freeBefore.h, st.freeAfter.w + '\u00D7' + st.freeAfter.h));
    if (st.split) out.push(T('uvpack.split', st.split));
    out.push(p.clear ? T('uvpack.freed', st.freed) : T('uvpack.freed.off'));
    return out;
  }
  /** what the colours of the pictures mean */
  function legend(p) {
    var box = document.createElement('div'); box.className = 'cmp_uvp_legend';
    var items = [['rgba(67,160,71,0.75)', T('uvpack.leg.free')], ['#ffc107', T('uvpack.leg.moved')]];
    if (p.fix && p.A.pairs) items.push(['rgba(229,57,53,0.85)', T('uvpack.leg.mixed')]);
    items.forEach(function (it) {
      var s = document.createElement('span'), sw = document.createElement('i');
      sw.style.background = it[0]; s.appendChild(sw); s.appendChild(document.createTextNode(it[1])); box.appendChild(s);
    });
    return box;
  }
  function noteLines(p) {
    var A = p.A, out = [];
    if (p.mode === 'keep') out.push({ t: T('uvpack.keepmode'), warn: false });
    if (p.grow) out.push({ t: T('uvpack.grown', Math.round(A.uw), Math.round(A.uh), Math.round(A.uw * (1 << p.grow)), Math.round(A.uh * (1 << p.grow))), warn: false });
    // lang: uvpack.kept.{vanilla|out|anim|other|outside}
    Object.keys(A.kept).forEach(function (k) { out.push({ t: T('uvpack.kept.' + k, A.kept[k]), warn: false }); });
    if (A.otherFaces) out.push({ t: T('uvpack.otherfaces', A.otherFaces), warn: true });
    if (A.unfixable && p.fix) out.push({ t: T('uvpack.unfixable', A.unfixable), warn: true });
    if (!p.fits) out.push({ t: p.needGrow ? T('uvpack.nogrow') : T('uvpack.nofit'), warn: true });
    return out;
  }
  var dlg = null, current = null;
  function render(box, p) {
    if (!box) return;
    box.innerHTML = '';
    var big = document.createElement('p'); big.className = 'cmp_uvp_big';
    big.textContent = p.nothing ? T('uvpack.tidy') : !p.fits ? T('uvpack.nofit.big') : T('uvpack.sum', p.stats.moved);
    box.appendChild(big);
    var ul = document.createElement('ul'); ul.className = 'cmp_uvp_stats';
    statLines(p).forEach(function (t) { var li = document.createElement('li'); li.textContent = t; ul.appendChild(li); });
    box.appendChild(ul);
    noteLines(p).forEach(function (n) { var q = document.createElement('p'); q.className = 'cmp_uvp_note' + (n.warn ? ' warn' : ''); q.textContent = n.t; box.appendChild(q); });
    var row = document.createElement('div'); row.className = 'cmp_uvp_pics';
    [false, true].forEach(function (after) {
      if (after && !p.fits) return;
      var fig = document.createElement('div'), cap = document.createElement('div');
      // the size in each caption: a grown skin is drawn smaller to fit
      var sz = ' (' + Math.round(after ? p.W : p.A.W) + '\u00D7' + Math.round(after ? p.H : p.A.H) + ')';
      cap.className = 'cmp_uvp_cap'; cap.textContent = (after ? T('uvpack.after') : T('uvpack.before')) + sz;
      fig.appendChild(cap);
      try { fig.appendChild(picture(p, after)); } catch (e) { L.warn('uv pack picture failed', e); }
      row.appendChild(fig);
    });
    box.appendChild(row);
    box.appendChild(legend(p));
  }
  // what is shared stays shared unless the box is ticked (it was on by default and undid links that were right)
  function optsOf(f, base) { f = f || {}; return { fix: !!f.fix, faces: f.faces === undefined ? true : !!f.faces, clear: f.clear === undefined ? true : !!f.clear, grow: f.grow === undefined ? base.grow : !!f.grow }; }
  function open() {
    var probe = plan({});
    if (probe.why) {
      // lang: uvpack.why.{noskin|anim|odd}
      G.Blockbench.showQuickMessage(T('uvpack.why.' + probe.why), 3000);
      return null;
    }
    if (!probe.A.movers.length) { G.Blockbench.showQuickMessage(T('uvpack.none'), 3000); return null; }
    current = probe;
    // the crossing paintings there are (the box that separates them is only offered, never on by itself)
    var mixed = 0, need = probe;
    try { var pf = plan({ fix: true }); if (!pf.why) { mixed = pf.A.pairs; if (pf.needGrow && !need.needGrow) need = pf; } } catch (e) { L.warn('uv pack: could not count the crossing paintings', e); }
    var form = {};
    form.clear = { label: T('uvpack.f.clear'), description: T('uvpack.f.clear.desc'), type: 'checkbox', value: true };
    if (probe.A.glued) form.faces = { label: T('uvpack.f.faces', probe.A.glued), description: T('uvpack.f.faces.desc'), type: 'checkbox', value: true };
    if (mixed) form.fix = { label: T('uvpack.f.fix', mixed), description: T('uvpack.f.fix.desc'), type: 'checkbox', value: false };
    if (need.needGrow) form.grow = { label: T('uvpack.f.grow', Math.round(need.A.uw), Math.round(need.A.uh), Math.round(need.A.uw * (1 << need.growTo)), Math.round(need.A.uh * (1 << need.growTo))), description: T('uvpack.f.grow.desc'), type: 'checkbox', value: !!probe.growDefault };
    var base = { grow: probe.growDefault };
    // the tip, then the choices (always in view), then the numbers and the pictures (Blockbench: lines, form, component)
    dlg = new G.Dialog({
      id: 'cpmplus_model_uvpack', title: T('uvpack'), width: 760, buttons: [T('uvpack.go'), 'dialog.cancel'],
      lines: ['<p class="cmp_dlg_tip">' + L.esc(T('uvpack.tip')) + '</p>'],
      form: form,
      component: { template: '<div class="cmp_uvp_box"></div>' },
      onFormChange: function (f) {
        try { current = plan(optsOf(f, base)); render(dlg && dlg.object && dlg.object.querySelector('.cmp_uvp_box'), current); }
        catch (e) { L.warn('uv pack update failed', e); }
      },
      onConfirm: function (f) {
        var p = null;
        try { p = plan(optsOf(f, base)); } catch (e) { L.warn('uv pack failed', e); }
        if (!p || p.why) { dlg = null; return; }
        if (!p.fits) { G.Blockbench.showQuickMessage(p.needGrow ? T('uvpack.nogrow') : T('uvpack.nofit'), 3000); return false; }
        dlg = null;
        if (p.nothing) { G.Blockbench.showQuickMessage(T('uvpack.tidy'), 2500); return; }
        try { var r = apply(p); if (r) G.Blockbench.showQuickMessage(T('uvpack.done', r.moved), 2500); }
        catch (e) { L.warn('uv pack failed', e); G.Blockbench.showMessageBox({ title: T('uvpack'), message: T('error') + '\n' + (e && e.message ? e.message : String(e)) }); }
      },
      onCancel: function () { dlg = null; }
    });
    dlg.show();
    var first = function () { try { render(dlg && dlg.object && dlg.object.querySelector('.cmp_uvp_box'), current); } catch (e) { L.warn('uv pack window failed', e); } };
    if (dlg.object && dlg.object.querySelector('.cmp_uvp_box')) first(); else setTimeout(first, 0);
    return dlg;
  }

  // =================================================================== registration
  var STYLE = 'cmp_uvpack_style';
  api.install = function () {
    if (!document.getElementById(STYLE)) {
      var st = document.createElement('style'); st.id = STYLE;
      st.textContent = ['.cmp_uvp_big{font-size:1.1em;font-weight:600;margin:6px 0 4px}',
        '.cmp_uvp_stats{margin:2px 0 4px 18px;padding:0;list-style:disc}',
        '.cmp_uvp_stats li{margin:1px 0}',
        '.cmp_uvp_note{opacity:.85;margin:2px 0}',
        '.cmp_uvp_note.warn{color:var(--color-warning, #e8a33d);opacity:1}',
        '.cmp_uvp_pics{display:flex;gap:14px;justify-content:center;flex-wrap:wrap;margin:8px 0 0}',
        '.cmp_uvp_cap{text-align:center;font-size:.92em;opacity:.85;margin-bottom:3px}',
        '.cmp_uvp_legend{display:flex;gap:16px;justify-content:center;flex-wrap:wrap;margin:6px 0 2px;font-size:.92em;opacity:.9}',
        '.cmp_uvp_legend span{display:flex;align-items:center;gap:5px}',
        '.cmp_uvp_legend i{display:inline-block;width:12px;height:12px;border:1px solid var(--color-border)}',
        '.cmp_uvp_pic{display:block;image-rendering:pixelated;border:1px solid var(--color-border);background:repeating-conic-gradient(#3a3a3a 0% 25%, #2a2a2a 0% 50%) 50%/16px 16px}'].join('\n');
      document.head.appendChild(st);
      L.onUninstall(function () { var e = document.getElementById(STYLE); if (e) e.remove(); });
    }
    try {
      G.Blockbench.on('undo', onUndo); G.Blockbench.on('redo', onRedo);
      L.onUninstall(function () { G.Blockbench.removeListener('undo', onUndo); G.Blockbench.removeListener('redo', onRedo); steps.clear(); });
    } catch (e) { }
    var action = M.register({ id: 'cpmplus_model_uvpack', sec: 'texture', icon: 'view_quilt', key: 'uvpack', mode: 'edit', cpm: true, spots: ['textures', 'cube', 'group'], after: { textures: 'cpmplus_model_stitch' }, run: function () { open(); } });
    // also where people right-click a texture (after 'Juntar texturas', under the same CPM+ Modelar line)
    try {
      var menu = G.Texture && G.Texture.prototype.menu, s = menu && menu.structure;
      if (Array.isArray(s) && s.indexOf(action) < 0) {
        var at = -1, added = [];
        for (var i = 0; i < s.length; i++) if (s[i] && s[i].id === 'cpmplus_model_stitch') at = i;
        if (at < 0) {
          var sep = typeof G.MenuSeparator === 'function' ? new G.MenuSeparator('cpmplus_model_tex_uvpack', T('menu.section')) : '_';
          s.push(sep); added.push(sep); at = s.length - 1;
        }
        s.splice(at + 1, 0, action); added.push(action);
        L.onUninstall(function () { added.forEach(function (x) { var k = s.indexOf(x); if (k >= 0) s.splice(k, 1); }); });
      }
    } catch (e) { L.warn('could not add Arrumar UV to the texture menu', e); }
  };
  api.uninstall = function () { if (dlg) { try { dlg.close(); } catch (e) { } dlg = null; } };
  // QA / other modules
  api.plan = plan; api.apply = apply; api.open = open; api.dialog = function () { return dlg; }; api.current = function () { return current; };
  api.pack = function (opts) { return apply(plan(opts)); };
  api.largestFree = largestFree;
  return api;
})
