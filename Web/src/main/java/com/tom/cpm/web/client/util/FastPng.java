package com.tom.cpm.web.client.util;

import com.tom.cpl.util.Image;

import elemental2.core.Uint32Array;

/**
 * CPM+ (big textures): PNG reading and writing with Node's zlib in the Blockbench desktop app
 * (requireNativeModule('zlib'), one of Blockbench's safe modules: no permission prompt). pngj + the Java zlib took
 * about 1 s to read and 12 s to write a 1955x8192 skin (written twice by every export).
 * <ul>
 * <li>Reading: only 8-bit RGB / RGBA, not interlaced (what pngj reads); the pixels are the file's own bytes after the
 * standard PNG unfiltering, the same values pngj gives (RGB: alpha 255, tRNS ignored, like pngj's path). Anything
 * else, a damaged file or no native zlib returns null: pngj (and its error messages) as before.</li>
 * <li>Writing: RGBA 8-bit, each row with the filter of the smallest sum of absolute values (the usual adaptive rule),
 * zlib level 6 (pngj used 9: on a 1955x8192 skin level 9 took 2.7 s for a file 1.5% smaller, level 6 0.36 s). The
 * decoded pixels are exactly the image's; only the compressed bytes differ from pngj's.</li>
 * </ul>
 * The website (no native modules) keeps pngj.
 */
public final class FastPng {
	private FastPng() {
	}

	/** the pixels of an 8-bit RGB / RGBA PNG file, null when this reader can't (pngj reads it then) */
	public static Image read(byte[] png) {
		try {
			if(png == null || !available())return null;
			return decode(ByteArrays.toUint8Array(png));
		} catch (Throwable e) {
			return null;
		}
	}

	/** the PNG file of an image, null when native zlib is not there (pngj writes it then) */
	public static byte[] write(Image img) {
		Object u8 = writeU8(img);
		return u8 == null ? null : ByteArrays.toBytes(u8);
	}

	/** CPM+ (beta42): {@link #write} as a Uint8Array (no Java byte[]), null when native zlib is not there */
	public static Object writeU8(Image img) {
		try {
			if(img == null || !available())return null;
			return encode(img.getData(), img.getWidth(), img.getHeight());
		} catch (Throwable e) {
			return null;
		}
	}

	public static native boolean available()/*-{
		return !!@com.tom.cpm.web.client.util.FastPng::zlib()();
	}-*/;

	private static Object zl;
	private static boolean zlTried;

	/** Node's zlib on desktop (null on the website); also used by NativeZip */
	static native Object zlib()/*-{
		if (@com.tom.cpm.web.client.util.FastPng::zlTried) return @com.tom.cpm.web.client.util.FastPng::zl;
		@com.tom.cpm.web.client.util.FastPng::zlTried = true;
		var z = null;
		try {
			// the plugin runs as new Function('requireNativeModule', 'require', code): reachable lexically on desktop
			if (typeof requireNativeModule === 'function') z = requireNativeModule('zlib');
		} catch (e) {
			z = null;
		}
		if (!z || typeof z.inflateSync !== 'function' || typeof z.deflateSync !== 'function') z = null;
		@com.tom.cpm.web.client.util.FastPng::zl = z;
		return z;
	}-*/;

	private static native Image decode(Object p)/*-{
		var z = @com.tom.cpm.web.client.util.FastPng::zlib()();
		if (!z) return null;
		var n = p.length;
		var sig = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
		if (n < 33) return null;
		for (var i = 0; i < 8; i++) if (p[i] !== sig[i]) return null;
		var u32 = function (o) { return ((p[o] << 24) | (p[o + 1] << 16) | (p[o + 2] << 8) | p[o + 3]) >>> 0; };
		var pos = 8, w = 0, h = 0, ct = -1, parts = [], total = 0, ihdr = false;
		while (pos + 12 <= n) {
			var len = u32(pos), d = pos + 8;
			var type = String.fromCharCode(p[pos + 4], p[pos + 5], p[pos + 6], p[pos + 7]);
			if (d + len + 4 > n) return null;
			if (type === 'IHDR') {
				if (len < 13) return null;
				w = u32(d); h = u32(d + 4);
				var bd = p[d + 8]; ct = p[d + 9];
				if (bd !== 8 || (ct !== 2 && ct !== 6) || p[d + 10] !== 0 || p[d + 11] !== 0 || p[d + 12] !== 0) return null;
				ihdr = true;
			} else if (type === 'IDAT') {
				parts.push(p.subarray(d, d + len));
				total += len;
			} else if (type === 'IEND') {
				break;
			}
			pos = d + len + 4;
		}
		if (!ihdr || !w || !h || !parts.length || w * h > 0x10000000) return null;
		var all = new Uint8Array(total), o = 0;
		for (var k = 0; k < parts.length; k++) {
			all.set(parts[k], o);
			o += parts[k].length;
		}
		var raw;
		try {
			raw = z.inflateSync(all);
		} catch (e) {
			return null;
		}
		var bpp = ct === 6 ? 4 : 3, stride = w * bpp;
		if (raw.length < h * (stride + 1)) return null;
		var out = new Uint8Array(w * h * 4), prev = new Uint8Array(stride), cur = new Uint8Array(stride), t, x, s, a, b, c, pa, pb, pc, q;
		for (var y = 0; y < h; y++) {
			var r = y * (stride + 1), f = raw[r];
			r++;
			if (f === 0) {
				for (x = 0; x < stride; x++) cur[x] = raw[r + x];
			} else if (f === 1) {
				for (x = 0; x < bpp; x++) cur[x] = raw[r + x];
				for (; x < stride; x++) cur[x] = raw[r + x] + cur[x - bpp];
			} else if (f === 2) {
				for (x = 0; x < stride; x++) cur[x] = raw[r + x] + prev[x];
			} else if (f === 3) {
				for (x = 0; x < bpp; x++) cur[x] = raw[r + x] + (prev[x] >> 1);
				for (; x < stride; x++) cur[x] = raw[r + x] + ((cur[x - bpp] + prev[x]) >> 1);
			} else if (f === 4) {
				for (x = 0; x < bpp; x++) cur[x] = raw[r + x] + prev[x];
				for (; x < stride; x++) {
					a = cur[x - bpp]; b = prev[x]; c = prev[x - bpp];
					q = a + b - c;
					pa = q > a ? q - a : a - q; pb = q > b ? q - b : b - q; pc = q > c ? q - c : c - q;
					cur[x] = raw[r + x] + ((pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c));
				}
			} else {
				return null;
			}
			var dst = y * w * 4;
			if (bpp === 4) {
				out.set(cur, dst);
			} else {
				for (x = 0, s = 0; x < w; x++, s += 3, dst += 4) {
					out[dst] = cur[s];
					out[dst + 1] = cur[s + 1];
					out[dst + 2] = cur[s + 2];
					out[dst + 3] = 255;
				}
			}
			t = prev; prev = cur; cur = t;
		}
		return @com.tom.cpl.util.Image::new(Lelemental2/core/Uint32Array;II)(new Uint32Array(out.buffer), w, h);
	}-*/;

	private static native Object encode(Uint32Array px, int w, int h)/*-{
		var z = @com.tom.cpm.web.client.util.FastPng::zlib()();
		if (!z) return null;
		var src = new Uint8Array(px.buffer, px.byteOffset, w * h * 4);
		var stride = w * 4, raw = new Uint8Array(h * (stride + 1));
		var zero = new Uint8Array(stride), f1 = new Uint8Array(stride), f2 = new Uint8Array(stride), f3 = new Uint8Array(stride), f4 = new Uint8Array(stride);
		var x, v, a, b, c, q, pa, pb, pc;
		// signed size of a filtered byte, the usual PNG filter heuristic
		var cost = function (v) { return v < 128 ? v : 256 - v; };
		for (var y = 0; y < h; y++) {
			var cur = src.subarray(y * stride, (y + 1) * stride), up = y ? src.subarray((y - 1) * stride, y * stride) : zero;
			var s0 = 0, s1 = 0, s2 = 0, s3 = 0, s4 = 0;
			for (x = 0; x < stride; x++) {
				a = x >= 4 ? cur[x - 4] : 0; b = up[x]; c = x >= 4 ? up[x - 4] : 0;
				v = cur[x];
				s0 += cost(v);
				f1[x] = v - a; s1 += cost(f1[x]);
				f2[x] = v - b; s2 += cost(f2[x]);
				f3[x] = v - ((a + b) >> 1); s3 += cost(f3[x]);
				q = a + b - c;
				pa = q > a ? q - a : a - q; pb = q > b ? q - b : b - q; pc = q > c ? q - c : c - q;
				f4[x] = v - ((pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c)); s4 += cost(f4[x]);
			}
			var best = 0, bs = s0;
			if (s1 < bs) { best = 1; bs = s1; }
			if (s2 < bs) { best = 2; bs = s2; }
			if (s3 < bs) { best = 3; bs = s3; }
			if (s4 < bs) { best = 4; bs = s4; }
			var o = y * (stride + 1);
			raw[o] = best;
			raw.set(best === 0 ? cur : best === 1 ? f1 : best === 2 ? f2 : best === 3 ? f3 : f4, o + 1);
		}
		var idat = z.deflateSync(raw, {level: 6});
		var crc = typeof z.crc32 === 'function' ? function (u8) { return z.crc32(u8) >>> 0; } : function (u8) {
			var T = @com.tom.cpm.web.client.util.FastPng::crcTable()(), c = 0xffffffff;
			for (var i = 0; i < u8.length; i++) c = T[(c ^ u8[i]) & 0xff] ^ (c >>> 8);
			return (c ^ 0xffffffff) >>> 0;
		};
		var ihdr = new Uint8Array(13);
		var dv = new DataView(ihdr.buffer);
		dv.setUint32(0, w); dv.setUint32(4, h);
		ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
		var size = 8 + (12 + 13) + (12 + idat.length) + 12, out = new Uint8Array(size), odv = new DataView(out.buffer), pos = 0;
		out.set([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A], 0);
		pos = 8;
		var chunk = function (type, data) {
			odv.setUint32(pos, data.length);
			var td = new Uint8Array(4 + data.length);
			for (var i = 0; i < 4; i++) td[i] = type.charCodeAt(i);
			td.set(data, 4);
			out.set(td, pos + 4);
			odv.setUint32(pos + 4 + td.length, crc(td));
			pos += 12 + data.length;
		};
		chunk('IHDR', ihdr);
		chunk('IDAT', idat);
		chunk('IEND', new Uint8Array(0));
		return out;
	}-*/;

	private static Object table;

	private static native Object crcTable()/*-{
		var t = @com.tom.cpm.web.client.util.FastPng::table;
		if (t) return t;
		t = new Int32Array(256);
		for (var n = 0; n < 256; n++) {
			var c = n;
			for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
			t[n] = c;
		}
		@com.tom.cpm.web.client.util.FastPng::table = t;
		return t;
	}-*/;
}
