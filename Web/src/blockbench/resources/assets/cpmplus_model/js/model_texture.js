/*
 * CPM Plugin+ beta33 "CPM+ Modelar" - texture space for parts:
 * - free space on the skin: what is taken = the UV areas of every textured cube + (CPM, skin layout) the areas of the
 *   vanilla player, base and 2nd layer, even when no cube uses them (the game draws them) + every painted pixel. The
 *   empty corners of a box template stay free.
 * - Duplicar com textura própria: the copy gets its own free area with the same pixels (box UV or per-face UV, HD
 *   textures too), so painting it never changes the original; one Ctrl+Z for parts and pixels; nothing changes when
 *   there is no room (with a message).
 * - Mapa da textura: free / taken / shared areas at a glance.
 * Loaded after the modelling engine (L.core.modules.model).
 */
(function (L) {
  'use strict';
  var G = L.G, M = L.core.modules.model, T = M.T;
  var api = {};
  var FACES = ['north', 'east', 'south', 'west', 'up', 'down'];

  // =================================================================== texture / UV units
  function textureOf(cube) {
    for (var i = 0; i < FACES.length; i++) {
      var f = cube.faces && cube.faces[FACES[i]]; if (!f || f.texture === false || f.texture === null || f.texture === undefined) continue;
      var t = typeof f.getTexture === 'function' ? f.getTexture() : null;
      if (t) return t;
    }
    return null;
  }
  function selectedTexture() { return (G.Texture && (G.Texture.getDefault ? G.Texture.getDefault() : (G.Texture.selected || G.Texture.all[0]))) || null; }
  /**
   * the texture new painted parts go on: in a CPM project the skin sheet the export uses (not whichever texture is
   * selected: a part painted on the cape sheet showed the wrong pixels on the body), else the selected / default one
   */
  function mainTexture() {
    var st = L.core.modules.model_stitch;
    if (M.isCpm() && st && typeof st.skinTexture === 'function') { var t = st.skinTexture(); if (t) return t; }
    return selectedTexture();
  }
  /** UV size of a texture and how many texture pixels one UV unit is */
  function uvInfo(tex) {
    var uvW = (tex && tex.uv_width) || (G.Project && G.Project.texture_width) || 16, uvH = (tex && tex.uv_height) || (G.Project && G.Project.texture_height) || 16;
    var w = (tex && tex.width) || uvW, h = (tex && (tex.display_height || tex.height)) || uvH;
    return { uvW: uvW, uvH: uvH, sx: w / uvW, sy: h / uvH, w: w, h: h };
  }
  /** UV rects ([x1, y1, x2, y2], UV units) of the textured faces of a cube that use tex */
  function faceRects(cube, tex) {
    var out = [];
    FACES.forEach(function (k) {
      var f = cube.faces && cube.faces[k]; if (!f || !f.uv || f.texture === false || f.texture === null) return;
      var t = typeof f.getTexture === 'function' ? f.getTexture() : null;
      if (tex && t && t !== tex) return;
      var x1 = Math.min(f.uv[0], f.uv[2]), x2 = Math.max(f.uv[0], f.uv[2]), y1 = Math.min(f.uv[1], f.uv[3]), y2 = Math.max(f.uv[1], f.uv[3]);
      if (x2 - x1 <= 0 || y2 - y1 <= 0) return;
      out.push({ face: k, r: [x1, y1, x2, y2] });
    });
    return out;
  }
  /**
   * the cube IS a body part the game still draws itself (CPM data 'vanilla': the base cube of an imported project that
   * was not touched). The game maps such a part over the WHOLE skin sheet, like any player skin, whatever UV the cube
   * shows in Blockbench.
   */
  function isVanillaPart(c) {
    try { var d = c && c.cpm_data ? JSON.parse(c.cpm_data) : null; return !!(d && d.vanilla); } catch (e) { return false; }
  }
  // the vanilla player on a 64 x 64 skin: [u, v, width, height, depth] (box UV templates), base + 2nd layer
  var VANILLA = [[0, 0, 8, 8, 8], [32, 0, 8, 8, 8], [16, 16, 8, 12, 4], [16, 32, 8, 12, 4], [40, 16, 4, 12, 4], [40, 32, 4, 12, 4],
    [32, 48, 4, 12, 4], [48, 48, 4, 12, 4], [0, 16, 4, 12, 4], [0, 32, 4, 12, 4], [16, 48, 4, 12, 4], [0, 48, 4, 12, 4]];
  /** the face rects of a box UV template at (u, v) for a box w (x) * h (y) * d (z): the two top corners stay out */
  function boxRects(u, v, w, h, d) {
    return [[u + d, v, u + d + w, v + d], [u + d + w, v, u + d + 2 * w, v + d], [u, v + d, u + 2 * d + 2 * w, v + d + h]];
  }
  /** the face UVs Blockbench gives a box-UV cube (its Cube preview updateUV, mirror included), without needing its mesh */
  function boxFaces(c) {
    var x = Math.abs(c.to[0] - c.from[0]), y = Math.abs(c.to[1] - c.from[1]), z = Math.abs(c.to[2] - c.from[2]), u = c.uv_offset ? c.uv_offset[0] : 0, v = c.uv_offset ? c.uv_offset[1] : 0;
    // [from u, from v, size u, size v] like Blockbench's face_list
    var F = { east: [0, z, z, y], west: [z + x, z, z, y], up: [z + x, z, -x, -z], down: [z + 2 * x, 0, -x, z], south: [2 * z + x, z, x, y], north: [z, z, x, y] };
    if (c.mirror_uv) {
      FACES.forEach(function (k) { F[k][0] += F[k][2]; F[k][2] *= -1; });
      var e = F.east; F.east = F.west; F.west = e;
    }
    var out = {};
    FACES.forEach(function (k) { var f = F[k]; out[k] = [f[0] + u, f[1] + v, f[0] + f[2] + u, f[1] + f[3] + v]; });
    return out;
  }

  // =================================================================== the skin's own layout
  /**
   * UV units per model unit of the player's own body on this sheet: 1 = the 64 x 64 layout (also a sheet grown from one:
   * the skin stays in its top left), 8 = an HD skin from the CPM editor (UV size 512, the game maps the body over the
   * whole sheet). Told by the body's base cubes: one the game still draws itself -> UV width / 64; a box-UV one -> 1; a
   * per-face one -> its north face's UV width / its width. null = no base cube on this sheet.
   * o = {cubes, uses (a face shows this sheet), uvW} to read a model that is not the open one (Juntar).
   */
  function layoutScale(tex, o) {
    o = o || {};
    var uvW = o.uvW || uvInfo(tex).uvW, k = null;
    var uses = o.uses || function (f) {
      if (f.texture === false || f.texture === null || f.texture === undefined) return false;
      var t = typeof f.getTexture === 'function' ? f.getTexture() : null;
      return !t || t === tex;
    };
    (o.cubes || M.allCubes()).some(function (c) {
      if (typeof M.isBase !== 'function' || !M.isBase(c)) return false;
      var f = c.faces && c.faces.north; if (!f || !uses(f)) return false;
      if (isVanillaPart(c)) { k = uvW / 64; return true; }
      if (c.box_uv) { k = 1; return true; }
      var w = Math.abs(c.to[0] - c.from[0]), u = f.uv ? Math.abs(f.uv[2] - f.uv[0]) : 0;
      if (w > 1e-6 && u > 1e-6) { k = u / w; return true; }
      return false;
    });
    return k;
  }
  /**
   * the scale new paintings are placed with on this sheet: its layout scale when that is a whole number above 1, else 1.
   * A part painted for a 64 skin goes onto an HD skin from the CPM editor that many times bigger in UV units (the same
   * share of the sheet, the same look) - it was put in at 1/8 of the body's pixels, and the 'HD' step multiplied the
   * whole skin by 8 (512 -> 4096, 2048 -> 16384: over CPM's limit).
   */
  function unitScale(tex, o) {
    // ponytail: no base cube to tell (a body all hidden or deleted) = 1, the old behaviour; a whole-sheet guess there made
    // a big sheet grown for a custom model hand out 8 x bigger areas
    var k = tex ? layoutScale(tex, o) : null;
    return k && k > 1.0001 && Math.abs(k - Math.round(k)) < 1e-3 ? Math.round(k) : 1;
  }

  // =================================================================== the body as the model's own cubes
  // the 2nd layer of each body part on a 64 x 64 skin: [u, v of its box template, how much bigger (inflate)]
  var LAYER2 = { head: [32, 0, 0.5], body: [16, 32, 0.25], right_arm: [40, 32, 0.25], left_arm: [48, 48, 0.25], right_leg: [0, 32, 0.25], left_leg: [0, 48, 0.25] };
  /** the body parts on this sheet the game still draws itself (base cubes of an imported project, untouched) */
  function vanillaBody(tex) {
    if (!tex || !M.isCpm() || typeof M.isBase !== 'function') return [];
    return M.allCubes().filter(function (c) { return LAYER2[c.name] && isVanillaPart(c) && M.isBase(c) && faceRects(c, tex).length > 0; });
  }
  /**
   * BEFORE a sheet's UV area grows (Mais espaço na textura, Arrumar UV, Juntar texturas, the library / Juntar / Converter
   * making room): the game maps a body part it still draws itself over the WHOLE sheet, so on the bigger sheet the body
   * showed the wrong pixels in game. Those base cubes become the model's own cubes (the export writes them as cubes),
   * with the 2nd layer (hat, jacket, sleeves, pants) as cubes of their own beside them; on a sheet whose layout is k times
   * the 64 one (HD from the CPM editor) both get per-face UV k times the box template. Same look, same pixels.
   * Inside the caller's undo edit, whose 'before' holds the cubes (the vanillaBody list) -> the new 2nd-layer cubes.
   */
  function ownBody(tex, cubes) {
    cubes = cubes || vanillaBody(tex);
    if (!cubes.length) return [];
    var I = uvInfo(tex), k = I.uvW / 64, square = Math.abs(I.uvH - I.uvW) < 1e-6, shells = [];
    function place(c) {
      var r = boxFaces(c);
      if (Math.abs(k - 1) < 1e-6) { FACES.forEach(function (f) { if (c.faces[f]) c.faces[f].uv = r[f]; }); return; }
      c.box_uv = false; if (c.autouv !== undefined) c.autouv = 0;
      FACES.forEach(function (f) { if (c.faces[f]) { c.faces[f].uv = r[f].map(function (v) { return v * k; }); c.faces[f].rotation = 0; } });
    }
    function dataOf(c) { try { var d = c.cpm_data ? JSON.parse(c.cpm_data) : {}; return d && typeof d === 'object' ? d : {}; } catch (e) { return {}; } }
    cubes.forEach(function (c) {
      var d = dataOf(c); delete d.vanilla; c.cpm_data = JSON.stringify(d);
      var l2 = LAYER2[c.name];
      // an old 64 x 32 skin has no 2nd layer but the hat
      if (l2 && (square || c.name === 'head')) {
        var s = M.duplicateNode(c), sd = dataOf(s);
        delete sd.vanilla; sd.l2 = true; s.cpm_data = JSON.stringify(sd);
        s.name = T('layer2.name', c.name); s.inflate = M.snap((c.inflate || 0) + l2[2]);
        s.box_uv = true; s.mirror_uv = false; s.uv_offset = [l2[0], l2[1]];
        place(s); shells.push(s);
      }
      if (c.box_uv) place(c);
    });
    return shells;
  }

  // =================================================================== what is taken
  /**
   * the vanilla player's areas on a CPM skin (UV rects), base + 2nd layer, that the game draws even when no cube uses
   * them. An HD skin has the vanilla layout scaled up; a texture given more space (Mais espaço na textura) keeps the 64 x 64
   * skin in its top left: the body's base parts tell which (no base part: scaled to the whole sheet)
   */
  function vanillaRects(tex, I) {
    var out = [], k = layoutScale(tex); if (k === null) k = I.uvW / 64;
    if (Math.abs(I.uvH / I.uvW - 1) < 1e-6 || Math.abs(I.uvH / I.uvW - 0.5) < 1e-6) VANILLA.forEach(function (b) {
      if (b[1] * k >= I.uvH) return;
      boxRects(b[0], b[1], b[2], b[3], b[4]).forEach(function (r) { out.push([r[0] * k, r[1] * k, r[2] * k, r[3] * k]); });
    });
    return out;
  }
  /**
   * occupancy grid (UV units, 1 = taken) of a texture: textured cube faces (+ counts: 2 = shared by two parts),
   * vanilla player areas (CPM skins), painted pixels. o.skip = cubes left out (the ones being moved).
   */
  function occupancy(tex, o) {
    o = o || {};
    var I = uvInfo(tex), W = Math.ceil(I.uvW), H = Math.ceil(I.uvH), occ = new Uint8Array(W * H), owners = new Uint16Array(W * H);
    function mark(r, owner) {
      var x1 = Math.max(0, Math.floor(r[0] + 1e-6)), y1 = Math.max(0, Math.floor(r[1] + 1e-6)), x2 = Math.min(W, Math.ceil(r[2] - 1e-6)), y2 = Math.min(H, Math.ceil(r[3] - 1e-6));
      for (var y = y1; y < y2; y++) for (var x = x1; x < x2; x++) { var i = y * W + x; occ[i] = 1; if (owner) owners[i] = Math.min(65535, owners[i] + 1); }
    }
    M.allCubes().forEach(function (c) { if (o.skip && o.skip.indexOf(c) >= 0) return; faceRects(c, tex).forEach(function (f) { mark(f.r, true); }); });
    if (M.isCpm() && o.vanilla !== false) vanillaRects(tex, I).forEach(function (r) { mark(r, false); });
    if (o.pixels !== false) {
      var data = pixelsOf(tex);
      if (data) {
        for (var y = 0; y < H; y++) for (var x = 0; x < W; x++) {
          if (occ[y * W + x]) continue;
          var px1 = Math.floor(x * I.sx), py1 = Math.floor(y * I.sy), px2 = Math.ceil((x + 1) * I.sx), py2 = Math.ceil((y + 1) * I.sy), hit = false;
          for (var py = py1; py < py2 && !hit; py++) for (var px = px1; px < px2; px++) { if (data.data[(py * data.width + px) * 4 + 3] > 0) { hit = true; break; } }
          if (hit) occ[y * W + x] = 1;
        }
      }
    }
    return { W: W, H: H, occ: occ, owners: owners, info: I };
  }
  /** a texture with pixel layers (its own canvas is then what they show together) */
  function layered(tex) { return !!(tex && tex.layers_enabled && tex.layers && tex.layers.length && tex.canvas && tex.canvas.width); }
  /**
   * the canvas to READ a texture's pixels from: what it shows (every layer; a pixel painted on another layer than the
   * active one counted as free space and was painted over, copies lost it). Writing goes to the active layer.
   */
  function canvasOf(tex) {
    if (layered(tex)) return tex.canvas;
    try { return typeof tex.getActiveCanvas === 'function' ? tex.getActiveCanvas().canvas : tex.canvas; } catch (e) { return tex && tex.canvas; }
  }
  function pixelsOf(tex) {
    var cv = canvasOf(tex); if (!cv || !cv.width) return null;
    try { return cv.getContext('2d').getImageData(0, 0, cv.width, cv.height); } catch (e) { return null; }
  }
  /** the first free w * h rect (UV units, whole units) top-left first; marks it taken; null = no room */
  function alloc(map, w, h) { return allocShape(map, [[0, 0, w, h]]); }
  /**
   * the first spot (top-left first) where every rect of a shape (relative [x1, y1, x2, y2], UV units) is free - a box
   * template only needs its FACES free (its empty corners may sit on something else, like the vanilla skin); marks the
   * rects taken; null = no room
   */
  function allocShape(map, rects) {
    var cells = rects.map(function (r) { return [Math.floor(r[0] + 1e-6), Math.floor(r[1] + 1e-6), Math.ceil(r[2] - 1e-6), Math.ceil(r[3] - 1e-6)]; }).filter(function (c) { return c[2] > c[0] && c[3] > c[1]; });
    if (!cells.length) return [0, 0];
    var bw = 0, bh = 0; cells.forEach(function (c) { bw = Math.max(bw, c[2]); bh = Math.max(bh, c[3]); });
    // the search table lives with the map: a plan of thousands of areas builds it once (every taken cell goes through it)
    var F = map.finder || (map.finder = finder(map.occ, map.W, map.H));
    var at = F.find(cells, bw, bh, 1);
    if (at) F.mark(cells, at[0], at[1]);
    return at;
  }
  /**
   * First-fit search on an occupancy grid (UV units, 1 = taken) that stays fast from one call to the next: for every
   * cell it keeps how many free cells start there going right ('run', 0 = taken) and the longest run of each row. The
   * answer is the one of trying every spot top-left first on the step grid; taking a spot rebuilds only its rows.
   * (A summed-area table rebuilt for every area made big plans take tens of seconds.)
   * -> {find(cells, w, h, step) -> [x, y] | null, mark(cells, x, y)}; cells = [[x1, y1, x2, y2]] relative to the spot,
   * none negative, w * h = their bounding size. Whoever writes occ directly afterwards must build a new finder.
   */
  function finder(occ, W, H) {
    var run = new Int32Array(W * H), rowMax = new Int32Array(H);
    function row(y) {
      var r = 0, m = 0, o = y * W;
      for (var x = W - 1; x >= 0; x--) { r = occ[o + x] ? 0 : r + 1; run[o + x] = r; if (r > m) m = r; }
      rowMax[y] = m;
    }
    for (var y = 0; y < H; y++) row(y);
    return {
      find: function (cells, w, h, step) {
        step = step || 1;
        if (w > W || h > H) return null;
        var i, c, yy;
        for (var y0 = 0; y0 + h <= H; y0 += step) {
          // no row of this band can hold the area at all: next band
          var can = true;
          for (i = 0; i < cells.length && can; i++) { c = cells[i]; for (yy = y0 + c[1]; yy < y0 + c[3]; yy++) if (rowMax[yy] < c[2] - c[0]) { can = false; break; } }
          if (!can) continue;
          var x0 = 0;
          while (x0 + w <= W) {
            var jump = 0;
            for (i = 0; i < cells.length && !jump; i++) {
              c = cells[i]; var need = c[2] - c[0], xs = x0 + c[0];
              // a taken cell r cells ahead blocks every spot up to it
              for (yy = y0 + c[1]; yy < y0 + c[3]; yy++) { var r = run[yy * W + xs]; if (r < need) { jump = r + 1; break; } }
            }
            if (!jump) return [x0, y0];
            x0 += Math.ceil(jump / step) * step;
          }
        }
        return null;
      },
      mark: function (cells, x0, y0) {
        var lo = H, hi = 0;
        cells.forEach(function (c) {
          for (var yy = y0 + c[1]; yy < y0 + c[3]; yy++) for (var xx = x0 + c[0]; xx < x0 + c[2]; xx++) occ[yy * W + xx] = 1;
          lo = Math.min(lo, y0 + c[1]); hi = Math.max(hi, y0 + c[3]);
        });
        for (var y = Math.max(0, lo); y < Math.min(H, hi); y++) row(y);
      }
    };
  }

  // =================================================================== giving parts their own texture area
  /**
   * plans new areas for cubes (copies of originals): box UV = the whole template moves; per-face UV = every face on
   * its own. Returns [{cube, src, moves: [{face|null, from: [x1, y1, x2, y2], to: [x, y]}]}] or throws 'no room'.
   */
  function planAreas(pairs, tex, map) {
    return pairs.map(function (p) {
      var rects = faceRects(p.src, tex);
      if (!rects.length) return { cube: p.cube, src: p.src, moves: [] };
      if (p.src.box_uv) {
        // the template starts at uv_offset; only its faces need room
        var u0 = p.src.uv_offset ? p.src.uv_offset[0] : 0, v0 = p.src.uv_offset ? p.src.uv_offset[1] : 0;
        var x1 = Infinity, y1 = Infinity; rects.forEach(function (f) { x1 = Math.min(x1, f.r[0]); y1 = Math.min(y1, f.r[1]); });
        u0 = Math.min(u0, x1); v0 = Math.min(v0, y1);
        var rel = rects.map(function (f) { return [f.r[0] - u0, f.r[1] - v0, f.r[2] - u0, f.r[3] - v0]; });
        var at = allocShape(map, rel);
        if (!at) throw new Error('noroom');
        var off = p.src.uv_offset ? [at[0] + (p.src.uv_offset[0] - u0), at[1] + (p.src.uv_offset[1] - v0)] : at;
        return { cube: p.cube, src: p.src, moves: rel.map(function (r, i) { return { face: null, box: true, from: rects[i].r, to: [at[0] + r[0], at[1] + r[1]], offset: off }; }) };
      }
      return { cube: p.cube, src: p.src, moves: rects.map(function (f) {
        var at = alloc(map, f.r[2] - f.r[0], f.r[3] - f.r[1]);
        if (!at) throw new Error('noroom');
        return { face: f.face, from: f.r, to: at };
      }) };
    });
  }
  /**
   * copies the pixels of every move and points the cubes at their new areas (inside an undo edit); returns the pixel
   * blocks it wrote {before, after} (for bindPixels)
   */
  function applyAreas(plans, tex) {
    var I = uvInfo(tex), ops = [];
    plans.forEach(function (p) {
      p.moves.forEach(function (m) {
        var sx = Math.round(m.from[0] * I.sx), sy = Math.round(m.from[1] * I.sy), w = Math.round((m.from[2] - m.from[0]) * I.sx), h = Math.round((m.from[3] - m.from[1]) * I.sy);
        if (w > 0 && h > 0) ops.push({ sx: sx, sy: sy, w: w, h: h, dx: Math.round(m.to[0] * I.sx), dy: Math.round(m.to[1] * I.sy) });
        if (m.box) { p.cube.uv_offset = [m.offset[0], m.offset[1]]; }
        else {
          var f = p.cube.faces[m.face], dw = m.from[2] - m.from[0], dh = m.from[3] - m.from[1];
          var flipX = f.uv[0] > f.uv[2], flipY = f.uv[1] > f.uv[3];
          f.uv = [flipX ? m.to[0] + dw : m.to[0], flipY ? m.to[1] + dh : m.to[1], flipX ? m.to[0] : m.to[0] + dw, flipY ? m.to[1] : m.to[1] + dh];
        }
      });
      try { if (p.cube.box_uv && typeof p.cube.updateUV === 'function') p.cube.updateUV(); } catch (e) { }
    });
    if (!ops.length) return { before: [], after: [] };
    var rects = ops.map(function (o) { return [o.dx, o.dy, o.w, o.h]; });
    var before = grabBlocks(tex, rects);
    writeBlocks(tex, ops);
    return { before: before, after: grabBlocks(tex, rects) };
  }
  /**
   * copies pixel blocks inside a texture (ops: {sx, sy, w, h, dx, dy} in texture pixels) the way the CPM+ brushes write
   * (Painter.edit: synchronous, the active layer, its offset) - every block is read before any is written
   */
  function writeBlocks(tex, ops) {
    // read from what the texture shows (all its layers), written into the active layer
    var src = layered(tex) ? tex.canvas.getContext('2d') : null;
    var run = function (ctx, off) {
      var blocks = ops.map(function (o) { return { o: o, img: src ? src.getImageData(o.sx, o.sy, o.w, o.h) : ctx.getImageData(o.sx - off[0], o.sy - off[1], o.w, o.h) }; });
      blocks.forEach(function (b) { ctx.putImageData(b.img, b.o.dx - off[0], b.o.dy - off[1]); });
    };
    if (G.Painter && typeof G.Painter.edit === 'function') {
      G.Painter.edit(tex, function () { run(G.Painter.current.ctx, G.Painter.current.offset || [0, 0]); }, { no_undo: true });
    } else { var cv = canvasOf(tex); if (cv) run(cv.getContext('2d'), [0, 0]); }
  }
  // ---- pixels in the undo: Blockbench keeps the texture in the undo step, but on a CPM skin its canvas does not come
  // back on Ctrl+Z (seen with Blockbench's own paint strokes too). Every modelling tool that writes pixels also keeps the
  // blocks it wrote (before / after) with its undo step and puts them back on undo / redo itself.
  var pixelSteps = new Map();
  function grabBlocks(tex, rects) {
    var out = [];
    var read = function (ctx, off) { rects.forEach(function (r) { out.push({ x: r[0], y: r[1], w: r[2], h: r[3], img: ctx.getImageData(r[0] - off[0], r[1] - off[1], r[2], r[3]) }); }); };
    var ac = typeof tex.getActiveCanvas === 'function' ? tex.getActiveCanvas() : { ctx: canvasOf(tex).getContext('2d'), offset: [0, 0] };
    read(ac.ctx, ac.offset || [0, 0]);
    return out;
  }
  function putBlocks(tex, blocks) {
    var run = function (ctx, off) { blocks.forEach(function (b) { ctx.putImageData(b.img, b.x - off[0], b.y - off[1]); }); };
    if (G.Painter && typeof G.Painter.edit === 'function') G.Painter.edit(tex, function () { run(G.Painter.current.ctx, G.Painter.current.offset || [0, 0]); }, { no_undo: true });
    else { var cv = canvasOf(tex); if (cv) run(cv.getContext('2d'), [0, 0]); }
  }
  /** after M.edit: ties the before / after pixel blocks to the undo step just made */
  function bindPixels(tex, before, after) {
    var H = G.Undo && G.Undo.history, entry = H && H[H.length - 1];
    if (entry && before.length) pixelSteps.set(entry, { tex: tex, before: before, after: after });
  }
  function onUndo(d) {
    var q = d && d.entry && pdSteps.get(d.entry); if (q) applyAnimSnapshot(q.before);
    var s = d && d.entry && sizeSteps.get(d.entry); if (s) try { restoreSize(s.tex, s.before); } catch (e) { L.warn('could not put the texture size back', e); }
    var p = d && d.entry && pixelSteps.get(d.entry); if (p) try { putBlocks(p.tex, p.before); } catch (e) { L.warn('could not put the pixels back', e); }
  }
  function onRedo(d) {
    var q = d && d.entry && pdSteps.get(d.entry); if (q) applyAnimSnapshot(q.after);
    var s = d && d.entry && sizeSteps.get(d.entry); if (s) try { restoreSize(s.tex, s.after); } catch (e) { L.warn('could not redo the texture size', e); }
    var p = d && d.entry && pixelSteps.get(d.entry); if (p) try { putBlocks(p.tex, p.after); } catch (e) { L.warn('could not redo the pixels', e); }
  }

  // =================================================================== CPM animated textures
  // their areas (cpm_data tex.<sheet>.anim: start, size, from) are image PIXELS: a texture given more pixels per UV unit
  // (Textura em HD, the library / Juntar / Converter HD step, Juntar texturas) must take them along, or the animation
  // played a corner of its old area in game. cpm_data is not in Blockbench's undo: each step keeps the animated-texture
  // lists before / after and Ctrl+Z / Ctrl+Y put back ONLY those (the whole cpm_data string put back would also undo
  // project settings changed after the step, which never go through Ctrl+Z).
  var pdSteps = new Map();
  function sheetName(tex) {
    var st = L.core.modules.model_stitch; if (!st || !tex) return null;
    var n = typeof st.sheetOf === 'function' ? st.sheetOf(tex.name) : null;
    return n || (typeof st.skinTexture === 'function' && st.skinTexture() === tex ? 'skin' : null);
  }
  /** every animated-texture area of tex's sheet times f -> true when one changed (call inside the tool's undo step) */
  function scaleAnimTex(tex, f) {
    if (!G.Project || !G.Project.cpm_data || !(Math.abs(f - 1) > 1e-9)) return false;
    var sh = sheetName(tex), pd = null; if (!sh) return false;
    try { pd = JSON.parse(G.Project.cpm_data); } catch (e) { return false; }
    var list = pd && pd.tex && pd.tex[sh] && pd.tex[sh].anim;
    if (!Array.isArray(list) || !list.length) return false;
    list.forEach(function (m) { ['start', 'size', 'from'].forEach(function (k) { var o = m && m[k]; if (o && typeof o.x === 'number') { o.x = Math.round(o.x * f); o.y = Math.round(o.y * f); } }); });
    G.Project.cpm_data = JSON.stringify(pd);
    return true;
  }
  /** the animated-texture lists of every sheet, as a string ('' = none / no project data) */
  function animSnapshot() {
    try {
      var pd = G.Project && G.Project.cpm_data ? JSON.parse(G.Project.cpm_data) : null, out = {};
      if (pd && pd.tex) Object.keys(pd.tex).forEach(function (k) { var t = pd.tex[k]; if (t && Array.isArray(t.anim)) out[k] = t.anim; });
      return JSON.stringify(out);
    } catch (e) { return ''; }
  }
  /** puts animated-texture lists back (a snapshot string), leaving every other part of the project data as it is now */
  function applyAnimSnapshot(snap) {
    if (!snap || !G.Project || !G.Project.cpm_data) return;
    try {
      var lists = JSON.parse(snap), pd = JSON.parse(G.Project.cpm_data), changed = false;
      Object.keys(lists).forEach(function (k) {
        if (!pd.tex || !pd.tex[k]) return;
        if (JSON.stringify(pd.tex[k].anim) !== JSON.stringify(lists[k])) { pd.tex[k].anim = lists[k]; changed = true; }
      });
      if (changed) G.Project.cpm_data = JSON.stringify(pd);
    } catch (e) { L.warn('could not put the animated-texture areas back', e); }
  }
  /** after a tool's finishEdit: ties the animated-texture areas it changed (before = animSnapshot() when it started) to that step */
  function bindAnimTex(before) {
    var now = animSnapshot(), H = G.Undo && G.Undo.history, entry = H && H[H.length - 1];
    if (entry && before !== now) pdSteps.set(entry, { before: before, after: now });
  }

  // =================================================================== Textura em HD
  // more texture pixels per UV unit: every pixel becomes k x k (nearest), the UV size stays, so the model looks exactly the
  // same and new paintings (HD feathers, brushes) get room for detail. CPM keeps the UV size and the picture apart (the
  // exporter writes provider.size = UV size + the full picture). Like the paint steps, the size change keeps its own
  // before / after copies with its undo step and puts them back itself.
  var sizeSteps = new Map();
  function copyCanvas(src) { var c = document.createElement('canvas'); c.width = src.width; c.height = src.height; c.getContext('2d').drawImage(src, 0, 0); return c; }
  /** the pixel surfaces of a texture: its pixel layers, or its own canvas */
  function surfaces(tex) {
    if (tex.layers_enabled && tex.layers && tex.layers.length) return tex.layers.filter(function (l) { return l && l.ctx && (!l.type || l.type === 'pixel_layer'); }).map(function (l) { return { ctx: l.ctx, layer: l }; });
    var cv = tex.canvas || canvasOf(tex);
    return cv ? [{ ctx: tex.ctx || cv.getContext('2d'), layer: null }] : [];
  }
  function snapshot(tex) {
    var sel = tex.selection;
    return { w: tex.width, h: tex.height, uvw: tex.uv_width, uvh: tex.uv_height, s: surfaces(tex).map(function (s) { return { c: copyCanvas(s.ctx.canvas), off: s.layer && s.layer.offset ? s.layer.offset.slice() : null }; }),
      sel: sel ? { w: sel.width, h: sel.height, override: sel.override, array: sel.array ? sel.array.slice() : null } : null };
  }
  /**
   * the paint selection (Blockbench's texture.selection: one byte per texture pixel) on the new size, each new pixel
   * taking the old one under its centre. Blockbench empties it on any size change (changeSize) and only puts it back on
   * Ctrl+Z when the size matches: the selected area was lost. Done before Blockbench sees the new size, so its
   * changeSize finds nothing to do.
   */
  function scaleSelection(tex, W, H, f) {
    var s = tex.selection; if (!s || (s.width === W && s.height === H)) return;
    if (s.override !== null || !s.array) { s.width = W; s.height = H; if (s.array) s.array = new Int8Array(W * H); return; }
    var ow = s.width, oh = s.height, a = s.array, n = new Int8Array(W * H), xs = new Int32Array(W), x, y;
    for (x = 0; x < W; x++) xs[x] = Math.min(ow - 1, Math.floor((x + 0.5) / f));
    for (y = 0; y < H; y++) { var r = Math.min(oh - 1, Math.floor((y + 0.5) / f)) * ow, o = y * W; for (x = 0; x < W; x++) n[o + x] = a[r + xs[x]]; }
    s.width = W; s.height = H; s.array = n;
  }
  function restoreSelection(tex, b) {
    var s = tex.selection; if (!s || !b) return;
    s.width = b.w; s.height = b.h; s.override = b.override; s.array = b.array ? b.array.slice() : s.array && new Int8Array(b.w * b.h);
    try { if (G.UVEditor && typeof G.UVEditor.updateSelectionOutline === 'function') G.UVEditor.updateSelectionOutline(); } catch (e) { }
  }
  /**
   * texture pixels the model shows (1 = a face of a cube on this texture, or a vanilla skin area of a CPM skin) on the
   * texture as it is now: {m, w, h}
   */
  function usedMask(tex) {
    var I = uvInfo(tex), w = tex.width, h = tex.height, m = new Uint8Array(w * h);
    // every pixel a face shows any part of (a UV finer than the pixels puts face edges inside pixels)
    function mark(r) {
      var x1 = Math.max(0, Math.floor(r[0] * I.sx + 1e-6)), y1 = Math.max(0, Math.floor(r[1] * I.sy + 1e-6)), x2 = Math.min(w, Math.ceil(r[2] * I.sx - 1e-6)), y2 = Math.min(h, Math.ceil(r[3] * I.sy - 1e-6));
      if (x2 > x1) for (var y = y1; y < y2; y++) m.fill(1, y * w + x1, y * w + x2);
    }
    M.allCubes().forEach(function (c) { faceRects(c, tex).forEach(function (f) { mark(f.r); }); });
    if (M.isCpm()) vanillaRects(tex, I).forEach(mark);
    return { m: m, w: w, h: h };
  }
  /**
   * along one axis, for every new pixel: the old pixel under its centre (c) and the other old pixel it touches (a, -1 =
   * none: f >= 1, so at most two), in the surface's own pixels; t / at = the same in texture pixels for the face mask (-1 =
   * off the texture). nOff / oOff = the surface's offset on the texture, new / old.
   */
  function axis(n, nOff, oOff, len, texLen, f) {
    var c = new Int32Array(n), a = new Int32Array(n), t = new Int32Array(n), at = new Int32Array(n);
    for (var i = 0; i < n; i++) {
      var T = i + nOff, k = Math.floor((T + 0.5) / f), lo = Math.floor(T / f), hi = Math.floor((T + 1) / f - 1e-7), o = lo !== k ? lo : hi;
      c[i] = k - oOff >= 0 && k - oOff < len ? k - oOff : -1;
      a[i] = o !== k && o - oOff >= 0 && o - oOff < len ? o - oOff : -1;
      t[i] = k >= 0 && k < texLen ? k : -1;
      at[i] = o !== k && o >= 0 && o < texLen ? o : -1;
    }
    return { c: c, a: a, t: t, at: at };
  }
  /**
   * one surface f times bigger when f is not a whole number (Máximo: straight to 8192 px). Each new pixel takes the old
   * pixel under its centre; a new pixel only partly on a face takes the face's pixel when the other old pixel it covers is
   * free space (mk = usedMask) - with the centre alone a thin line of the free side (mostly transparent) showed along the
   * faces' edges in game. Between two faces the bigger share wins (the borders of the UV stay where they are; at a
   * fractional size a border can fall inside a new pixel, and then one of the two faces gets it).
   */
  function resample(s, f, mk) {
    var cv = s.ctx.canvas, ow = cv.width, oh = cv.height, off = s.layer && s.layer.offset ? s.layer.offset : [0, 0];
    var nw = Math.round(ow * f), nh = Math.round(oh * f), no = [Math.round(off[0] * f), Math.round(off[1] * f)];
    if (!ow || !oh) return;
    var src = new Uint32Array(s.ctx.getImageData(0, 0, ow, oh).data.buffer), out = new ImageData(nw, nh), dst = new Uint32Array(out.data.buffer);
    var X = axis(nw, no[0], off[0], ow, mk.w, f), Y = axis(nh, no[1], off[1], oh, mk.h, f), m = mk.m, mw = mk.w;
    for (var y = 0; y < nh; y++) {
      var cy = Y.c[y], ay = Y.a[y], ty = Y.t[y], aty = Y.at[y], o = y * nw;
      if (cy < 0) continue;
      for (var x = 0; x < nw; x++) {
        var cx = X.c[x]; if (cx < 0) continue;
        var px = cy * ow + cx, tx = X.t[x];
        if (tx >= 0 && ty >= 0 && !m[ty * mw + tx]) {
          var ax = X.a[x], atx = X.at[x];
          if (ax >= 0 && atx >= 0 && m[ty * mw + atx]) px = cy * ow + ax;
          else if (ay >= 0 && aty >= 0 && m[aty * mw + tx]) px = ay * ow + cx;
          else if (ax >= 0 && ay >= 0 && atx >= 0 && aty >= 0 && m[aty * mw + atx]) px = ay * ow + ax;
        }
        dst[o + x] = src[px];
      }
    }
    cv.width = nw; cv.height = nh; s.ctx.putImageData(out, 0, 0);
    if (s.layer && s.layer.offset) s.layer.offset = no;
  }
  function refreshTexture(tex) {
    try { if (typeof tex.updateChangesAfterEdit === 'function') tex.updateChangesAfterEdit(); } catch (e) { }
    try { if (G.UVEditor && G.UVEditor.vue && typeof G.UVEditor.vue.updateTexture === 'function') G.UVEditor.vue.updateTexture(); } catch (e) { }
    try { if (G.Canvas && typeof G.Canvas.updateAllFaces === 'function') G.Canvas.updateAllFaces(tex); } catch (e) { }
  }
  function restoreSize(tex, snap) {
    var run = function () {
      surfaces(tex).forEach(function (s, i) {
        var b = snap.s[i]; if (!b) return;
        s.ctx.canvas.width = b.c.width; s.ctx.canvas.height = b.c.height; s.ctx.imageSmoothingEnabled = false; s.ctx.drawImage(b.c, 0, 0);
        if (s.layer && b.off) s.layer.offset = b.off.slice();
      });
      tex.width = snap.w; tex.height = snap.h;
      restoreSelection(tex, snap.sel);
    };
    if (typeof tex.edit === 'function') tex.edit(run, { no_undo: true }); else run();
    if (snap.uvw) { tex.uv_width = snap.uvw; tex.uv_height = snap.uvh; }
    refreshTexture(tex);
  }
  // CPM loads no texture past 8192 px (the top of its maxTex setting), and a canvas past the browser's limit becomes
  // Blockbench's 'file not found' texture (16 x 16, the pixels lost): every tool that makes the picture bigger checks first
  var MAX_PX = 8192;
  function checkSize(w, h) { if (!(w <= MAX_PX && h <= MAX_PX)) throw new Error(T('tex.tooBig', Math.round(w), Math.round(h), MAX_PX)); }
  /** how many texture pixels one UV unit is (the smaller of the two directions) */
  function density(tex) { var I = uvInfo(tex); return Math.min(I.sx, I.sy); }
  /**
   * Textura em HD: k texture pixels per UV unit (nothing changes when it already has that many) -> true when it changed.
   * One undo step.
   */
  function makeHD(tex, k) {
    tex = tex || mainTexture();
    if (!tex) throw new Error(T('texmap.none'));
    return scaleBy(tex, k / density(tex));
  }
  /** the biggest picture CPM still loads, same shape: how many times the texture can grow (1 = it is there already) */
  function maxFactor(tex) { return MAX_PX / Math.max(tex.width, tex.height); }
  /**
   * the texture's picture f times bigger, UV untouched (the model looks the same): every surface, the paint selection and
   * the animated-texture areas. A whole f = each pixel becomes f x f; any other f (Máximo) goes through resample.
   * -> true when it changed. One undo step.
   */
  function scaleBy(tex, f) {
    if (!(f > 1.0001)) return false;
    var W = Math.round(tex.width * f), H = Math.round(tex.height * f);
    checkSize(W, H);
    // ponytail: animated-texture areas are rounded to whole pixels; at a fractional f a frame can be 1 px off its old share
    var whole = Math.abs(f - Math.round(f)) < 1e-9, mk = whole ? null : usedMask(tex);
    var before = snapshot(tex), a0 = animSnapshot();
    G.Undo.initEdit({ textures: [tex], bitmap: true });
    scaleAnimTex(tex, f);
    var run = function () {
      surfaces(tex).forEach(function (s) {
        if (!whole) { resample(s, f, mk); return; }
        var c = copyCanvas(s.ctx.canvas);
        s.ctx.canvas.width = Math.round(c.width * f); s.ctx.canvas.height = Math.round(c.height * f);
        s.ctx.imageSmoothingEnabled = false; s.ctx.drawImage(c, 0, 0, s.ctx.canvas.width, s.ctx.canvas.height);
        if (s.layer && s.layer.offset) s.layer.offset = [Math.round(s.layer.offset[0] * f), Math.round(s.layer.offset[1] * f)];
      });
      tex.width = W; tex.height = H; tex.keep_size = true;
      scaleSelection(tex, W, H, f);
    };
    if (typeof tex.edit === 'function') tex.edit(run, { no_undo: true }); else run();
    G.Undo.finishEdit(T('hd.step'));
    bindAnimTex(a0);
    var hist = G.Undo.history, entry = hist && hist[hist.length - 1];
    if (entry) sizeSteps.set(entry, { tex: tex, before: before, after: snapshot(tex) });
    refreshTexture(tex);
    return true;
  }
  /**
   * Mais espaço na textura: the texture's UV area k times wider and taller (a 64 x 64 skin becomes 128 x 128), every
   * pixel kept where it is (top left), so every UV in the model stays right and the new area is free space. The same
   * number of texture pixels per UV unit (HD stays HD). One undo step.
   */
  function growUV(tex, k) {
    tex = tex || mainTexture();
    if (!tex) throw new Error(T('texmap.none'));
    k = k || 2;
    checkSize(uvInfo(tex).w * k, uvInfo(tex).h * k);
    var I = uvInfo(tex), before = snapshot(tex), body = vanillaBody(tex), shells = [];
    function aspects(els) { return Object.assign({ textures: [tex], bitmap: true }, body.length ? { elements: els, outliner: true } : {}); }
    G.Undo.initEdit(aspects(body.slice()));
    // the body first, with the size the sheet has now
    shells = ownBody(tex, body);
    var run = function () {
      surfaces(tex).forEach(function (s) {
        var c = copyCanvas(s.ctx.canvas);
        s.ctx.canvas.width = c.width * k; s.ctx.canvas.height = c.height * k;
        s.ctx.imageSmoothingEnabled = false; s.ctx.clearRect(0, 0, s.ctx.canvas.width, s.ctx.canvas.height); s.ctx.drawImage(c, 0, 0);
      });
      tex.width = Math.round(I.w * k); tex.height = Math.round(I.h * k); tex.keep_size = true;
    };
    if (typeof tex.edit === 'function') tex.edit(run, { no_undo: true }); else run();
    tex.uv_width = I.uvW * k; tex.uv_height = I.uvH * k;
    G.Undo.finishEdit(T('grow.step'), aspects(body.concat(shells)));
    if (shells.length) M.refresh();
    var hist = G.Undo.history, entry = hist && hist[hist.length - 1];
    if (entry) sizeSteps.set(entry, { tex: tex, before: before, after: snapshot(tex) });
    refreshTexture(tex);
    try { if (G.Canvas && typeof G.Canvas.updateAllUVs === 'function') G.Canvas.updateAllUVs(); } catch (e) { }
    return true;
  }
  /** the undo aspects that keep a texture's pixels (its active layer when it has layers) */
  function pixelAspects(tex) {
    if (!tex) return {};
    var layered = tex.layers_enabled && tex.layers && tex.layers[0] && typeof tex.getActiveLayer === 'function';
    return layered ? { layers: [tex.getActiveLayer()], bitmap: true } : { textures: [tex], bitmap: true };
  }
  /** Duplicar com textura própria: copies of the parts, each cube with its own copy of its texture area; one undo entry */
  function duplicateWithTexture(nodes) {
    nodes = nodes || M.selNodes();
    if (!nodes.length) throw new Error(T('need.sel'));
    var tex = null; M.cubesOf(nodes).some(function (c) { tex = textureOf(c); return !!tex; });
    tex = tex || mainTexture();
    var copies = [], newCubes = [], newGroups = [], px = { before: [], after: [] };
    // plan first (no change at all when there is no room)
    var srcCubes = M.cubesOf(nodes), map = tex ? occupancy(tex) : null, plans = null;
    if (tex) {
      try { plans = planAreas(srcCubes.map(function (c) { return { cube: null, src: c }; }), tex, map); }
      catch (e) { if (e.message === 'noroom') throw new Error(T('duptex.noroom')); throw e; }
    }
    // the texture's pixels are in the same undo step ('bitmap'; without it Blockbench only keeps its properties)
    M.edit(T('duptex'), Object.assign({ outliner: true, elements: [], groups: [] }, pixelAspects(tex)), function () {
      nodes.forEach(function (n) { var c = M.duplicateNode(n); copies.push(c); });
      newCubes = M.cubesOf(copies);
      copies.forEach(function (c) { if (M.isGroup(c)) M.groupsOf([c]).forEach(function (g) { newGroups.push(g); }); });
      // copies come out in the same order as the originals: pair them cube by cube
      if (plans) { plans.forEach(function (p, i) { p.cube = newCubes[i]; }); px = applyAreas(plans.filter(function (p) { return p.cube; }), tex); }
    }, function () { return Object.assign({ outliner: true, elements: newCubes, groups: newGroups }, pixelAspects(tex)); });
    if (tex) bindPixels(tex, px.before, px.after);
    M.refresh();
    try { if (tex && typeof tex.updateLayerChanges === 'function') tex.updateLayerChanges(true); } catch (e) { }
    M.selectNodes(copies);
    return { copies: copies, cubes: newCubes, texture: tex };
  }

  // =================================================================== Mapa da textura
  function mapStats(tex) {
    var m = occupancy(tex, { pixels: true }), free = 0, shared = 0;
    for (var i = 0; i < m.occ.length; i++) { if (!m.occ[i]) free++; if (m.owners[i] > 1) shared++; }
    return { map: m, free: free, shared: shared, total: m.occ.length };
  }
  var mdlg = null;
  var MAP_SHARED = [229, 57, 53, 191], MAP_USED = [120, 120, 120, 140], MAP_FREE = [67, 160, 71, 140];// rgba .75 / .55 / .55
  function openMap() {
    var tex = selectedTexture();
    if (!tex) { G.Blockbench.showQuickMessage(T('texmap.none'), 2500); return null; }
    var st = mapStats(tex), m = st.map, scale = Math.max(2, Math.floor(384 / Math.max(m.W, m.H)));
    var cv = document.createElement('canvas'); cv.width = m.W * scale; cv.height = m.H * scale; cv.className = 'cmp_texmap';
    var g = cv.getContext('2d');
    try { g.imageSmoothingEnabled = false; g.globalAlpha = 0.35; g.drawImage(canvasOf(tex), 0, 0, cv.width, cv.height); g.globalAlpha = 1; } catch (e) { }
    // beta41: one pixel per UV cell, then drawn scaled (a fillRect per cell took 2 s on a 1000 x 4191 UV)
    try {
      var ov = document.createElement('canvas'); ov.width = m.W; ov.height = m.H;
      var og = ov.getContext('2d'), od = og.createImageData(m.W, m.H), px = od.data;
      for (var i = 0, n = m.W * m.H; i < n; i++) {
        var c = m.owners[i] > 1 ? MAP_SHARED : m.occ[i] ? MAP_USED : MAP_FREE, o = i * 4;
        px[o] = c[0]; px[o + 1] = c[1]; px[o + 2] = c[2]; px[o + 3] = c[3];
      }
      og.putImageData(od, 0, 0);
      g.imageSmoothingEnabled = false; g.drawImage(ov, 0, 0, cv.width, cv.height);
      ov.width = ov.height = 0;
    } catch (e) { L.warn('texture map drawing failed', e); }
    mdlg = new G.Dialog({
      id: 'cpmplus_model_texmap', title: T('texmap'), width: Math.max(440, cv.width + 60), buttons: ['dialog.close'],
      lines: ['<p class="cmp_dlg_tip">' + L.esc(T('texmap.tip')) + '</p>',
        '<p class="cmp_count">' + L.esc(T('texmap.stats', Math.round(st.free / st.total * 100), st.free, st.shared)) + '</p>'],
      onConfirm: function () { mdlg = null; }, onCancel: function () { mdlg = null; }
    });
    mdlg.show();
    try { var host = mdlg.object.querySelector('.dialog_content') || mdlg.object; host.appendChild(cv); cv.style.cssText = 'display:block;margin:8px auto;image-rendering:pixelated;border:1px solid var(--color-border)'; } catch (e) { }
    return mdlg;
  }

  /** Textura em HD window: how many pixels per UV unit (only the steps above what the texture has now) */
  var hdlg = null;
  function openHD() {
    var tex = selectedTexture();
    if (!tex) { G.Blockbench.showQuickMessage(T('texmap.none'), 2500); return null; }
    var d = density(tex), I = uvInfo(tex), opts = {}, first = null, fm = maxFactor(tex);
    [2, 4, 8, 16].forEach(function (k) { if (k > d + 1e-6) { opts[String(k)] = T('hd.opt', k, Math.round(I.uvW * k), Math.round(I.uvH * k)); if (!first) first = String(k); } });
    // straight to the biggest size CPM loads, for a texture already too big to double (6144 x 2 = 12288)
    var mw = Math.round(tex.width * fm), mh = Math.round(tex.height * fm);
    if (fm > 1.0001 && !Object.keys(opts).some(function (k) { return Math.round(I.uvW * Number(k)) === mw; })) { opts.max = T('hd.max', mw, mh); if (!first) first = 'max'; }
    if (!first) { G.Blockbench.showQuickMessage(T('hd.already', Math.round(d)), 2500); return null; }
    hdlg = new G.Dialog({
      id: 'cpmplus_model_hd', title: T('hd'), width: 480,
      lines: ['<p class="cmp_dlg_tip">' + L.esc(T('hd.tip', Math.round(tex.width), Math.round(tex.height), Math.round(I.uvW), Math.round(I.uvH))) + '</p>'],
      form: { k: { label: T('hd.k'), type: 'select', options: opts, value: opts['8'] ? '8' : first } },
      onConfirm: function (r) {
        hdlg = null;
        try { if (r.k === 'max' ? scaleBy(tex, fm) : makeHD(tex, Number(r.k))) G.Blockbench.showQuickMessage(T('hd.done', Math.round(tex.width), Math.round(tex.height)), 2200); }
        catch (e) { G.Blockbench.showMessageBox({ title: T('hd'), message: e.message || String(e) }); }
      },
      onCancel: function () { hdlg = null; }
    });
    hdlg.show();
    return hdlg;
  }

  // =================================================================== a texture that fails to load keeps its picture
  // Blockbench shows its 'file not found' texture (assets/missing.png, 16 x 16) for ANY picture that fails to load: a PNG
  // linked to a file and reloaded while another program writes it (OneDrive, an image editor, a skin exported over the same
  // file), a file that moved... In a CPM project the picture is still in the texture's canvas: it comes back from there
  // and the user is told once. A texture that never loaded (size 0) or a canvas the browser can't encode (too big) still
  // gets Blockbench's own missing texture.
  var rescueOrig = null, rescueFn = null, rescued = new WeakMap();
  function hookRescue() {
    var P = G.Texture && G.Texture.prototype;
    if (!P || rescueOrig || typeof P.loadEmpty !== 'function') return;
    rescueOrig = P.loadEmpty;
    P.loadEmpty = rescueFn = function (error_id) {
      try {
        var cv = this.canvas, now = Date.now();
        if (!error_id && G.Format && G.Format.id === 'cpm' && cv && this.width > 0 && cv.width === this.width && cv.height === this.height && !(rescued.get(this) > now - 3000)) {
          var url = cv.toDataURL('image/png');
          if (url && url.length > 64) {
            rescued.set(this, now);
            this.error = 0; this.show_icon = true;
            this.img.src = url;
            try { G.Blockbench.showQuickMessage(T('tex.rescued', this.name), 4000); } catch (e) { }
            L.warn('texture ' + this.name + ' failed to load (' + String(this.source || '').slice(0, 80) + '): kept the picture it had');
            return this;
          }
        }
      } catch (e) { L.warn('texture rescue', e); }
      return rescueOrig.apply(this, arguments);
    };
    L.onUninstall(function () { if (G.Texture && G.Texture.prototype.loadEmpty === rescueFn) G.Texture.prototype.loadEmpty = rescueOrig; rescueOrig = rescueFn = null; });
  }

  // =================================================================== registration
  api.install = function () {
    try { hookRescue(); } catch (e) { L.warn('texture rescue hook', e); }
    try {
      G.Blockbench.on('undo', onUndo); G.Blockbench.on('redo', onRedo);
      L.onUninstall(function () { G.Blockbench.removeListener('undo', onUndo); G.Blockbench.removeListener('redo', onRedo); pixelSteps.clear(); sizeSteps.clear(); pdSteps.clear(); });
    } catch (e) { }
    M.register({ id: 'cpmplus_model_duptex', sec: 'texture', icon: 'library_add', key: 'duptex', mode: 'edit', need: 'sel', spots: ['edit', 'cube', 'group'], run: function () {
      try { var r = duplicateWithTexture(); G.Blockbench.showQuickMessage(T('duptex.done', r.cubes.length), 1800); }
      catch (e) { G.Blockbench.showMessageBox({ title: T('duptex'), message: e.message || String(e) }); }
    } });
    M.register({ id: 'cpmplus_model_texmap', sec: 'texture', icon: 'grid_view', key: 'texmap', spots: ['textures'], run: function () { openMap(); } });
    M.register({ id: 'cpmplus_model_hd', sec: 'texture', icon: 'hd', key: 'hd', spots: ['textures'], after: { textures: 'cpmplus_model_texmap' }, run: function () { openHD(); } });
  };
  api.uninstall = function () {
    if (mdlg) { try { mdlg.close(); } catch (e) { } mdlg = null; }
    if (hdlg) { try { hdlg.close(); } catch (e) { } hdlg = null; }
  };
  // for the other modules (library, merge, slice, 2nd layer) and QA
  api.uvInfo = uvInfo; api.faceRects = faceRects; api.occupancy = occupancy; api.alloc = alloc; api.allocShape = allocShape; api.finder = finder; api.planAreas = planAreas; api.applyAreas = applyAreas;
  api.writeBlocks = writeBlocks; api.pixelAspects = pixelAspects; api.grabBlocks = grabBlocks; api.putBlocks = putBlocks; api.bindPixels = bindPixels;
  api.textureOf = textureOf; api.mainTexture = mainTexture; api.boxRects = boxRects; api.pixelsOf = pixelsOf; api.canvasOf = canvasOf; api.isVanillaPart = isVanillaPart;
  api.duplicateWithTexture = function (nodes) { return duplicateWithTexture(nodes); };
  api.mapStats = mapStats; api.openMap = openMap;
  api.makeHD = makeHD; api.scaleBy = scaleBy; api.maxFactor = maxFactor; api.resample = resample; api.checkSize = checkSize; api.density = density; api.openHD = openHD; api.growUV = growUV;
  api.scaleAnimTex = scaleAnimTex; api.animSnapshot = animSnapshot; api.applyAnimSnapshot = applyAnimSnapshot; api.bindAnimTex = bindAnimTex; api.layered = layered;
  api.layoutScale = layoutScale; api.unitScale = unitScale; api.vanillaBody = vanillaBody; api.ownBody = ownBody; api.boxFaces = boxFaces; api.selectedTexture = selectedTexture;
  return api;
})
