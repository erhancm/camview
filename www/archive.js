// Archives for imports (app-open.js): a design often arrives as .zip, .7z, .rar,
// .tar, .tgz and so on. read(u8, name, opts) returns Map(lower-case path ->
// Uint8Array) of the files inside.
//
// Plain zip (stored or deflate), tar and gzip are read here with the browser's
// DecompressionStream; every other format, and zips this reader cannot do
// (encrypted, zip64, bzip2/LZMA/... methods), go to opts.external(u8, name),
// which app-open.js backs with libarchive (vendor/libarchive, WebAssembly) and
// loads only when it is needed.
//
// An archive that holds no CAM data but holds archives (an ODB++ .tgz zipped
// up, a .rar inside a .zip) is unpacked one level further, up to three deep.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Archive = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const MAX_TOTAL = 1 << 30; // 1 GiB unpacked: more is a zip bomb, not a board

  class Unsupported extends Error {}

  // Suffixes an import treats as an archive (the content decides the format).
  const NAME = /\.(zip|7z|rar|tar|tgz|taz|gz|tbz2?|bz2|txz|xz|tzst|zst|lzma|tlz|z|cab|lzh|lha|cpio|iso)$/i;
  const isArchiveName = name => NAME.test(String(name || ''));

  const at = (u8, o, bytes) => bytes.every((b, i) => u8[o + i] === b);
  function tarChecksumOk(u8, o = 0) {
    if (u8.length < o + 512) return false;
    const want = parseInt(new TextDecoder('latin1').decode(u8.subarray(o + 148, o + 156)).replace(/\0.*$/s, '').trim(), 8);
    if (!(want >= 0)) return false;
    // some writers sum signed bytes
    let sum = 0, signed = 0;
    for (let i = 0; i < 512; i++) { const b = i >= 148 && i < 156 ? 32 : u8[o + i]; sum += b; signed += b > 127 ? b - 256 : b; }
    return sum === want || signed === want;
  }
  // What the bytes are, from their magic numbers.
  function kind(u8) {
    if (at(u8, 0, [0x50, 0x4b]) && (at(u8, 2, [3, 4]) || at(u8, 2, [5, 6]) || at(u8, 2, [7, 8]))) return 'zip';
    if (at(u8, 0, [0x1f, 0x8b])) return 'gzip';
    if (at(u8, 0, [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07])) return 'rar';
    if (at(u8, 0, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) return '7z';
    if (at(u8, 0, [0x42, 0x5a, 0x68])) return 'bzip2';
    if (at(u8, 0, [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00])) return 'xz';
    if (at(u8, 0, [0x28, 0xb5, 0x2f, 0xfd])) return 'zstd';
    if (at(u8, 0, [0x4c, 0x5a, 0x49, 0x50])) return 'lzip';
    if (at(u8, 0, [0x4d, 0x53, 0x43, 0x46])) return 'cab';
    if (at(u8, 0, [0x1f, 0x9d])) return 'compress';
    if (u8.length > 262 && at(u8, 257, [0x75, 0x73, 0x74, 0x61, 0x72])) return 'tar';
    if (tarChecksumOk(u8)) return 'tar';
    if (u8.length > 13 && u8[0] === 0x5d && u8[1] === 0 && u8[2] === 0) return 'lzma';
    if (u8.length > 0x8006 && at(u8, 0x8001, [0x43, 0x44, 0x30, 0x30, 0x31])) return 'iso';
    return null;
  }
  const NATIVE = new Set(['zip', 'gzip', 'tar']);

  const cleanPath = p => p.replace(/\\/g, '/').replace(/^(\.?\/)+/, '').toLowerCase();

  async function inflate(u8, format) {
    const s = new Blob([u8]).stream().pipeThrough(new DecompressionStream(format));
    return new Uint8Array(await new Response(s).arrayBuffer());
  }

  function untar(u8) {
    const dec = new TextDecoder('latin1'), utf8 = new TextDecoder(), files = new Map();
    const str = (o, n) => { let e = o; while (e < o + n && u8[e]) e++; return dec.decode(u8.subarray(o, e)); };
    let longName = null, paxName = null, total = 0;
    for (let o = 0; o + 512 <= u8.length;) {
      if (!u8[o]) break;
      if (!tarChecksumOk(u8, o)) { if (!files.size) throw new Error('Damaged tar archive.'); console.warn('tar: stopped at a damaged header'); break; }
      const size = parseInt(str(o + 124, 12).trim(), 8) || 0, type = String.fromCharCode(u8[o + 156] || 48);
      const name = paxName || longName || ((str(o + 257, 6) === 'ustar' && str(o + 345, 155) ? str(o + 345, 155) + '/' : '') + str(o, 100));
      const data = u8.subarray(o + 512, o + 512 + size);
      if (type === 'L') longName = dec.decode(data).replace(/\0.*$/s, '');
      else if (type === 'x') {
        const m = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(utf8.decode(data));
        paxName = m ? m[1] : null;
      } else if (type === 'g') { /* global pax header: nothing we need */ }
      else {
        longName = paxName = null;
        if (type === '0' || type === '\0' || type === '7') {
          if ((total += size) > MAX_TOTAL) throw new Error('The archive unpacks to more than 1 GiB.');
          files.set(cleanPath(name), data);
        }
      }
      o += 512 + Math.ceil(size / 512) * 512;
    }
    return files;
  }

  // Throws Unsupported for what only libarchive can read.
  async function unzip(u8) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), files = new Map();
    const latin = new TextDecoder('latin1'), utf8 = new TextDecoder();
    let e = u8.length - 22;
    while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Unsupported('no end of central directory');
    const count = dv.getUint16(e + 10, true);
    let o = dv.getUint32(e + 16, true);
    if (count === 0xffff || o === 0xffffffff) throw new Unsupported('zip64');
    let total = 0;
    for (let n = count; n > 0; n--) {
      if (o + 46 > u8.length || dv.getUint32(o, true) !== 0x02014b50) throw new Unsupported('central directory');
      const flags = dv.getUint16(o + 8, true), method = dv.getUint16(o + 10, true);
      const csize = dv.getUint32(o + 20, true), usize = dv.getUint32(o + 24, true);
      const nl = dv.getUint16(o + 28, true), xl = dv.getUint16(o + 30, true), cl = dv.getUint16(o + 32, true), lo = dv.getUint32(o + 42, true);
      const name = cleanPath((flags & 0x800 ? utf8 : latin).decode(u8.subarray(o + 46, o + 46 + nl)));
      o += 46 + nl + xl + cl;
      if (name.endsWith('/') || !name) continue;
      if (flags & 1) throw new Unsupported('encrypted');
      if (csize === 0xffffffff || usize === 0xffffffff || lo === 0xffffffff) throw new Unsupported('zip64');
      if (method !== 0 && method !== 8) throw new Unsupported('method ' + method);
      if ((total += usize) > MAX_TOTAL) throw new Error('The archive unpacks to more than 1 GiB.');
      const start = lo + 30 + dv.getUint16(lo + 26, true) + dv.getUint16(lo + 28, true);
      const raw = u8.subarray(start, start + csize);
      files.set(name, method === 0 ? raw : await inflate(raw, 'deflate-raw'));
    }
    return files;
  }

  // One level: the archive's own files.
  async function extract(u8, name, opts) {
    const k = kind(u8);
    if (NATIVE.has(k)) {
      try {
        if (k === 'zip') return await unzip(u8);
        if (k === 'tar') return untar(u8);
        const inner = await inflate(u8, 'gzip');
        if (kind(inner) === 'tar') return untar(inner);
        // a single gzipped file: board.gbr.gz
        const base = cleanPath(String(name || 'file.gz').split(/[\\/]/).pop());
        return new Map([[base.replace(/\.t?gz$/i, m => m === '.tgz' ? '.tar' : '') || 'file', inner]]);
      } catch (err) { if (!(err instanceof Unsupported) || !opts.external) throw err; }
    } else if (k === 'zstd' || k === 'lzip') throw new Error((k === 'zstd' ? 'Zstandard (.zst)' : 'Lzip (.lz)') + ' compression is not supported: repack it as .zip, .7z or .tar.xz.');
    else if (!k && !isArchiveName(name)) throw new Error('Not an archive.');
    if (!opts.external) throw new Error('This archive format needs the archive reader, which is not available here.');
    const files = new Map();
    let total = 0;
    for (const [p, data] of await opts.external(u8, name)) {
      if ((total += data.length) > MAX_TOTAL) throw new Error('The archive unpacks to more than 1 GiB.');
      files.set(cleanPath(p), data);
    }
    return files;
  }

  // Anything an import reads directly: CAM data or ODB++.
  const CAM = /(^|\/)matrix\/matrix$|\.(gbr|ger|gbx|gtl|gbl|gts|gbs|gto|gbo|gtp|gbp|gko|gm\d+|g\d+|gp[12tb]|pho|art|gdo|gbrjob|drl|drd|xln|exc|nc|ncd|tap|npt|asc|cmp|sol|stc|sts|plc|pls)$/i;

  async function read(u8, name, opts = {}, depth = 0) {
    const files = await extract(u8, name, opts);
    const names = [...files.keys()];
    if (depth >= 3 || names.some(p => CAM.test(p))) return files;
    const inner = names.filter(p => isArchiveName(p) || kind(files.get(p)));
    if (!inner.length) return files;
    const out = new Map([...files].filter(([p]) => !inner.includes(p)));
    for (const p of inner) {
      let sub;
      try { sub = await read(files.get(p), p, opts, depth + 1); }
      catch (err) { if (inner.length === 1) throw err; console.warn('Skipped ' + p + ': ' + err.message); continue; }
      // one inner archive stands in for the outer one; several keep their names apart
      for (const [q, data] of sub) out.set(inner.length === 1 ? q : p + '/' + q, data);
    }
    return out;
  }

  // Map(path -> bytes) -> Map(path -> latin-1 text), as the importers expect.
  function asText(files) {
    const dec = new TextDecoder('latin1');
    return new Map([...files].map(([k, v]) => [k, dec.decode(v)]));
  }

  return { read, extract, kind, isArchiveName, asText, untar, unzip, Unsupported, MAX_TOTAL };
});
