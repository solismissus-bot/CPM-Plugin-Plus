package com.tom.cpm.web.client.util;

import elemental2.core.JsArray;
import elemental2.dom.Blob;
import elemental2.promise.Promise;

/**
 * CPM+ (beta42): the .cpmproject zip written with Node's zlib in the Blockbench desktop app (FastPng's zlib). Every
 * entry is compressed on Node's worker threads (gzip level 6: its trailer also gives the CRC-32), not by JSZip's pako
 * and crc32 on the page (about 2 s for the 125 MB of JSON of a big project, the interface frozen meanwhile). The same
 * layout as JSZip with streamFiles off: entries in the order given (folders as 'name/' entries), sizes and CRC in the
 * local headers (Java's ZipInputStream reads it), UTF-8 names (flag 0x0800 + the Info-ZIP Unicode path field, like
 * JSZip), PNGs stored. Null when zlib is not there (website): JSZip as before.
 */
public final class NativeZip {
	private NativeZip() {
	}

	/** one entry: name ('dir/' for a folder), data (Uint8Array, null for a folder), store (no compression) */
	public static native Object entry(String name, Object data, boolean store)/*-{
		return { name: name, data: data, store: store, dir: name.charAt(name.length - 1) === '/' };
	}-*/;

	public static native Promise<Blob> write(JsArray<Object> entries)/*-{
		var z = @com.tom.cpm.web.client.util.FastPng::zlib()();
		if (!z || typeof z.gzip !== 'function' || typeof Blob === 'undefined' || typeof TextEncoder === 'undefined') return null;
		var TABLE = null;
		function crcJs(u8) {
			if (!TABLE) { TABLE = new Int32Array(256); for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; TABLE[n] = c; } }
			var crc = -1;
			for (var i = 0; i < u8.length; i++) crc = TABLE[(crc ^ u8[i]) & 0xFF] ^ (crc >>> 8);
			return (crc ^ -1) >>> 0;
		}
		function crc32(u8) { return typeof z.crc32 === 'function' ? z.crc32(u8) >>> 0 : crcJs(u8); }
		var list = [];
		for (var i = 0; i < entries.length; i++) list.push(entries[i]);
		var jobs = list.map(function (e) {
			if (e.dir) return null;
			var data = e.data || new Uint8Array(0);
			if (e.store) return { method: 0, crc: crc32(data), data: data, size: data.length };
			return new Promise(function (ok, no) {
				z.gzip(data, { level: 6 }, function (err, gz) {
					if (err) return no(err);
					var n = gz.length;
					// Node writes a plain 10 byte header (no name / extra) and the 8 byte trailer CRC-32 + size
					if (n < 18 || gz[0] !== 0x1f || gz[1] !== 0x8b || gz[2] !== 8 || gz[3] !== 0) return no(new Error('unexpected gzip header'));
					var crc = (gz[n - 8] | (gz[n - 7] << 8) | (gz[n - 6] << 16) | (gz[n - 5] << 24)) >>> 0;
					var isize = (gz[n - 4] | (gz[n - 3] << 8) | (gz[n - 2] << 16) | (gz[n - 1] << 24)) >>> 0;
					if (isize !== (data.length >>> 0)) return no(new Error('gzip size mismatch'));
					ok({ method: 8, crc: crc, data: gz.subarray(10, n - 8), size: data.length });
				});
			});
		});
		return Promise.all(jobs).then(function (done) {
			var enc = new TextEncoder(), parts = [], central = [], offset = 0, cdSize = 0, d = new Date();
			var dosTime = (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | Math.floor(d.getUTCSeconds() / 2);
			var dosDate = ((d.getUTCFullYear() - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate();
			for (var i = 0; i < list.length; i++) {
				var e = list[i], r = done[i], name = enc.encode(e.name), utf = name.length !== e.name.length;
				var method = r ? r.method : 0, crc = r ? r.crc : 0, csize = r ? r.data.length : 0, usize = r ? r.size : 0;
				if (offset > 0xFFFFFFFF || csize > 0xFFFFFFFF || usize > 0xFFFFFFFF) throw new Error('zip too big for 32 bits');
				// Info-ZIP Unicode Path extra field for non-ASCII names, as JSZip writes it
				var extra = new Uint8Array(0);
				if (utf) {
					extra = new Uint8Array(9 + name.length);
					var xv = new DataView(extra.buffer);
					xv.setUint16(0, 0x7075, true); xv.setUint16(2, 5 + name.length, true); extra[4] = 1; xv.setUint32(5, crc32(name), true); extra.set(name, 9);
				}
				var flag = utf ? 0x0800 : 0;
				var lh = new DataView(new ArrayBuffer(30));
				lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 10, true); lh.setUint16(6, flag, true); lh.setUint16(8, method, true);
				lh.setUint16(10, dosTime, true); lh.setUint16(12, dosDate, true); lh.setUint32(14, crc, true); lh.setUint32(18, csize, true);
				lh.setUint32(22, usize, true); lh.setUint16(26, name.length, true); lh.setUint16(28, extra.length, true);
				parts.push(lh.buffer, name, extra);
				if (r) parts.push(r.data);
				var ch = new DataView(new ArrayBuffer(46));
				ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 0x0014, true); ch.setUint16(6, 10, true); ch.setUint16(8, flag, true);
				ch.setUint16(10, method, true); ch.setUint16(12, dosTime, true); ch.setUint16(14, dosDate, true); ch.setUint32(16, crc, true);
				ch.setUint32(20, csize, true); ch.setUint32(24, usize, true); ch.setUint16(28, name.length, true); ch.setUint16(30, extra.length, true);
				ch.setUint16(32, 0, true); ch.setUint16(34, 0, true); ch.setUint16(36, 0, true); ch.setUint32(38, e.dir ? 0x10 : 0, true);
				ch.setUint32(42, offset, true);
				central.push(ch.buffer, name, extra);
				cdSize += 46 + name.length + extra.length;
				offset += 30 + name.length + extra.length + csize;
			}
			if (list.length > 0xFFFF) throw new Error('too many zip entries');
			var end = new DataView(new ArrayBuffer(22));
			end.setUint32(0, 0x06054b50, true); end.setUint16(8, list.length, true); end.setUint16(10, list.length, true);
			end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
			return new Blob(parts.concat(central, [end.buffer]), { type: 'application/zip' });
		});
	}-*/;
}
