/* CAMView — stored zip, tar and gzip for the export packages.
 *
 * Part of panel-export.js, split out by topic: panel-export.js re-exports the public API.
 * Loaded as a classic script (window.PanelExportPack) and via require() in Node. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PanelExportPack = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // ---------- zip (stored) ----------
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(u8) { let c = 0xffffffff; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
  function zip(files, date = new Date()) {
    const enc = new TextEncoder(), parts = [], central = [];
    const dosT = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
    const dosD = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
    let off = 0;
    for (const f of files) {
      const name = enc.encode(f.name), data = typeof f.data === 'string' ? enc.encode(f.data) : f.data, crc = crc32(data);
      const h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
      h.setUint16(10, dosT, true); h.setUint16(12, dosD, true); h.setUint32(14, crc, true);
      h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, name.length, true); h.setUint16(28, 0, true);
      parts.push(new Uint8Array(h.buffer), name, data);
      const c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
      c.setUint16(12, dosT, true); c.setUint16(14, dosD, true); c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true);
      c.setUint16(28, name.length, true); c.setUint32(42, off, true);
      central.push(new Uint8Array(c.buffer), name);
      off += 30 + name.length + data.length;
    }
    const cdSize = central.reduce((n, p) => n + p.length, 0);
    const e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true);
    e.setUint32(12, cdSize, true); e.setUint32(16, off, true);
    const all = [...parts, ...central, new Uint8Array(e.buffer)];
    const u8 = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
    let o = 0; for (const p of all) { u8.set(p, o); o += p.length; }
    return u8;
  }


  // ---------- tar + gzip ----------
  // ustar with GNU long-name entries (names over 100 bytes), as Archive.untar reads them.
  function tar(files, date = new Date()) {
    const enc = new TextEncoder(), parts = [], mtime = Math.floor(date.getTime() / 1000).toString(8);
    const header = (name, size, type) => {
      const h = new Uint8Array(512), put = (s, o, n) => { const b = enc.encode(s); h.set(b.subarray(0, n), o); };
      put(name, 0, 100); put('0000644\0', 100, 8); put('0000000\0', 108, 8); put('0000000\0', 116, 8);
      put(size.toString(8).padStart(11, '0') + '\0', 124, 12); put(mtime.padStart(11, '0') + '\0', 136, 12);
      put('        ', 148, 8); h[156] = type.charCodeAt(0); put('ustar\0', 257, 6); put('00', 263, 2);
      let sum = 0; for (let i = 0; i < 512; i++) sum += h[i];
      put(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8);
      return h;
    };
    const pad = n => new Uint8Array((512 - n % 512) % 512);
    for (const f of files) {
      const name = enc.encode(f.name), data = typeof f.data === 'string' ? enc.encode(f.data) : f.data;
      if (name.length > 100) { const ln = new Uint8Array(name.length + 1); ln.set(name); parts.push(header('././@LongLink', ln.length, 'L'), ln, pad(ln.length)); }
      parts.push(header(f.name, data.length, '0'), data, pad(data.length));
    }
    parts.push(new Uint8Array(1024));
    const u8 = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let o = 0; for (const p of parts) { u8.set(p, o); o += p.length; }
    return u8;
  }
  async function gzip(u8) {
    const s = new Blob([u8]).stream().pipeThrough(new CompressionStream('gzip'));
    return new Uint8Array(await new Response(s).arrayBuffer());
  }
  const tgz = async files => gzip(tar(files));

  return { crc32, gzip, tar, tgz, zip };
});
