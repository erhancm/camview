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

  function sizeText(n) {
    for (const [s, name] of [[1 << 30, 'GiB'], [1 << 20, 'MiB'], [1 << 10, 'KiB']]) {
      if (n >= s && n % s === 0) return (n / s) + ' ' + name;
    }
    for (const [s, name] of [[1 << 30, 'GiB'], [1 << 20, 'MiB'], [1 << 10, 'KiB']]) {
      if (n >= s) return (n / s).toFixed(1) + ' ' + name;
    }
    return n + ' bytes';
  }
  // One message for every place the cap trips, whatever the cap is (tests lower it).
  const tooBig = limit => Object.assign(new Error('The archive unpacks to more than ' + sizeText(limit) + '.'), { code: 'tooBig' });

  // A zip whose headers point outside the file, or whose entry data is cut
  // short. Reported as damage instead of a DataView RangeError, and instead of
  // a silently truncated file that would later look like a corrupt board.
  const damaged = what => new Error('Damaged zip archive: ' + what + '.');
  const sameBytes = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  // CRC-32 (IEEE 802.3) of a zip entry's unpacked bytes, checked against the
  // central directory's copy: a flipped byte in a stored entry otherwise reads
  // as a valid-looking board file (deflate usually fails on its own, but can
  // also decode to the wrong bytes).
  const CRC = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
    return t;
  })();
  function crc32(u8) { let c = 0xffffffff; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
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

  // Normalise an entry name to a relative path inside the archive root.
  // Backslashes become separators, "." and empty segments are dropped, and
  // any ".." segment is removed so an entry can never escape the archive
  // root (path traversal / zip-slip). The result is lower-cased to match
  // the rest of the reader.
  const cleanPath = p => {
    // Drop NUL and other control characters: some readers treat a NUL as the
    // end of a name, and a control char can smuggle a second path past a
    // naive filter. Backslashes become separators as before.
    const s = String(p || '').replace(/[\u0000-\u001f\u007f]/g, '');
    const stack = [];
    for (const seg of s.replace(/\\/g, '/').split('/')) {
      if (!seg || seg === '.') continue;
      if (seg === '..') { if (stack.length) stack.pop(); continue; }
      // An absolute root or drive letter is not a real segment.
      if (seg === '' ) continue;
      stack.push(seg);
    }
    return stack.join('/').toLowerCase();
  };

  // Decompress with a byte budget. The stream is read in chunks so an entry
  // that expands past `limit` is stopped there instead of being materialised
  // whole first (a deflate stream can grow ~1000x: a warm zip bomb).
  async function inflate(u8, format, limit = MAX_TOTAL) {
    const s = new Blob([u8]).stream().pipeThrough(new DecompressionStream(format));
    const reader = s.getReader(), chunks = [];
    let n = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if ((n += value.length) > limit) { await reader.cancel(); throw tooBig(limit); }
      chunks.push(value);
    }
    const out = new Uint8Array(n);
    let o = 0;
    for (const c of chunks) { out.set(c, o); o += c.length; }
    return out;
  }

  function untar(u8, limit = MAX_TOTAL) {
    const dec = new TextDecoder('latin1'), utf8 = new TextDecoder(), files = new Map();
    const str = (o, n) => { let e = o; while (e < o + n && u8[e]) e++; return dec.decode(u8.subarray(o, e)); };
    const damaged = what => new Error('Damaged tar archive: ' + what + '.');
    let longName = null, paxName = null, total = 0;
    for (let o = 0; o + 512 <= u8.length;) {
      if (!u8[o]) break;
      if (!tarChecksumOk(u8, o)) throw damaged('entry header checksum does not match');
      // The size is an octal number. A negative or non-numeric one would make
      // the loop stand still or walk backwards, and a size past the end of the
      // buffer would hand out a torn entry as if it were whole.
      const sizeField = str(o + 124, 12).trim();
      if (!/^[0-7]*$/.test(sizeField)) throw damaged('entry size is not an octal number');
      const size = sizeField ? parseInt(sizeField, 8) : 0;
      if (o + 512 + size > u8.length) throw damaged('entry data is cut short');
      const type = String.fromCharCode(u8[o + 156] || 48);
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
          if ((total += size) > limit) throw tooBig(limit);
          const clean = cleanPath(name);
          if (clean) files.set(clean, data);
        }
      }
      o += 512 + Math.ceil(size / 512) * 512;
    }
    return files;
  }

  // Throws Unsupported for what only libarchive can read.
  async function unzip(u8, limit = MAX_TOTAL) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), files = new Map();
    const latin = new TextDecoder('latin1'), utf8 = new TextDecoder();
    // The end-of-central-directory record ends the file and carries a comment
    // of at most 65,535 bytes, so the spec puts it within the last 65,557 bytes.
    // A backwards scan over the whole buffer would let a hostile file that
    // merely starts with a zip signature keep the reader busy over megabytes.
    let e = u8.length - 22;
    const first = Math.max(0, u8.length - 65557);
    while (e >= first && dv.getUint32(e, true) !== 0x06054b50) e--;
    if (e < first) throw new Unsupported('no end of central directory');
    const count = dv.getUint16(e + 10, true);
    let o = dv.getUint32(e + 16, true);
    if (count === 0xffff || o === 0xffffffff) throw new Unsupported('zip64');
    let total = 0;
    for (let n = count; n > 0; n--) {
      if (o + 46 > u8.length || dv.getUint32(o, true) !== 0x02014b50) throw new Unsupported('central directory');
      const flags = dv.getUint16(o + 8, true), method = dv.getUint16(o + 10, true);
      const crc = dv.getUint32(o + 16, true);
      const csize = dv.getUint32(o + 20, true), usize = dv.getUint32(o + 24, true);
      const nl = dv.getUint16(o + 28, true), xl = dv.getUint16(o + 30, true), cl = dv.getUint16(o + 32, true), lo = dv.getUint32(o + 42, true);
      const nameBytes = u8.subarray(o + 46, o + 46 + nl);
      const rawName = (flags & 0x800 ? utf8 : latin).decode(nameBytes);
      o += 46 + nl + xl + cl;
      if (rawName.endsWith('/') || !rawName.trim()) continue;
      const name = cleanPath(rawName);
      if (!name) continue;
      if (flags & 1) throw new Unsupported('encrypted');
      if (csize === 0xffffffff || usize === 0xffffffff || lo === 0xffffffff) throw new Unsupported('zip64');
      if (method !== 0 && method !== 8) throw new Unsupported('method ' + method);
      // The central directory only claims where the entry is. Every offset is
      // checked against the file before it is used, and the local header must
      // be one, with the same name, holding the whole compressed entry.
      if (lo + 30 > u8.length || dv.getUint32(lo, true) !== 0x04034b50) throw damaged('entry header is outside the file');
      const lnl = dv.getUint16(lo + 26, true), lxl = dv.getUint16(lo + 28, true);
      if (!sameBytes(nameBytes, u8.subarray(lo + 30, lo + 30 + lnl))) throw damaged('entry name does not match its header');
      // The header's size is only a claim: refuse on it before inflating, then
      // count the bytes that really came out (a stored entry can lie too).
      const budget = limit - total;
      if (usize > budget) throw tooBig(limit);
      const start = lo + 30 + lnl + lxl;
      if (start + csize > u8.length) throw damaged('entry data is cut short');
      const raw = u8.subarray(start, start + csize);
      let data;
      if (method === 0) data = raw;
      else {
        try { data = await inflate(raw, 'deflate-raw', budget); }
        catch (err) { if (err && err.code === 'tooBig') throw err; throw damaged('entry data is not valid deflate'); }
      }
      if (data.length < usize) throw damaged('entry is shorter than its header claims');
      // Some old writers leave the checksum as 0; a real CRC-32 of non-empty
      // data is never 0, so only a recorded checksum is verified.
      if (crc !== 0 && crc32(data) !== crc) throw damaged('entry data does not match its checksum');
      if ((total += data.length) > limit) throw tooBig(limit);
      files.set(name, data);
    }
    return files;
  }

  // Formats the bundled libarchive (3.7.2, see docs/third-party.md) decodes but
  // that have published memory-safety fixes since: RAR and ISO. Refused here,
  // before the worker and its wasm are loaded, so a hostile archive never
  // reaches the decoder.
  const REFUSED = {
    rar: 'RAR archives are not opened: the bundled RAR decoder is an older libarchive (3.7.2) with published memory-safety fixes. Unpack the .rar first, or re-pack it as .zip.',
    iso: 'ISO disc images are not opened: the bundled ISO decoder is an older libarchive (3.7.2) with published memory-safety fixes. Unpack the .iso first, or re-pack its contents as .zip.',
  };

  // One level: the archive's own files.
  async function extract(u8, name, opts) {
    const k = kind(u8);
    const limit = opts.limit || MAX_TOTAL;
    const refused = k ? REFUSED[k]
      : /\.iso$/i.test(String(name || '')) ? REFUSED.iso
      : /\.rar$/i.test(String(name || '')) && REFUSED.rar;
    if (refused) throw new Error(refused);
    if (NATIVE.has(k)) {
      try {
        if (k === 'zip') return await unzip(u8, limit);
        if (k === 'tar') return untar(u8, limit);
        let inner;
        // The browser's gzip decoder rejects with an empty TypeError; name it.
        try { inner = await inflate(u8, 'gzip', limit); }
        catch (err) { if (err && err.code === 'tooBig') throw err; throw new Error('Damaged gzip archive: the stream is corrupt or cut short.'); }
        if (kind(inner) === 'tar') return untar(inner, limit);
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
      if ((total += data.length) > limit) throw tooBig(limit);
      files.set(cleanPath(p), data);
    }
    return files;
  }

  // libarchive answers with a tree of lazy entries ({dir: {name: {size,
  // extract()}}}): listing costs no unpacking. Flatten it to [path, entry]
  // pairs, still without reading a byte.
  function entriesOf(tree, dir = '', out = []) {
    for (const [k, v] of Object.entries(tree || {})) {
      if (v && typeof v.extract === 'function') out.push([dir + k, v]);
      else if (v && typeof v === 'object') entriesOf(v, dir + k + '/', out);
    }
    return out;
  }
  const bytesOf = async d => d instanceof Uint8Array ? d
    : d && typeof d.arrayBuffer === 'function' ? new Uint8Array(await d.arrayBuffer()) : new Uint8Array(d);

  // Read such a tree into Map(path -> bytes). The sizes the headers report are
  // summed first, so a bomb is refused before anything is unpacked; then one
  // entry is read at a time and the bytes are counted for real, in case a
  // header understated them. Peak memory is one entry, not the whole archive.
  async function collect(tree, { limit = MAX_TOTAL, read = e => e.extract() } = {}) {
    const entries = Array.isArray(tree) ? tree : entriesOf(tree);
    let total = 0;
    for (const [, e] of entries) if ((total += Math.max(0, Number(e.size) || 0)) > limit) throw tooBig(limit);
    const files = new Map();
    total = 0;
    for (const [p, e] of entries) {
      const data = await bytesOf(await read(e));
      if ((total += data.length) > limit) throw tooBig(limit);
      files.set(cleanPath(p), data);
    }
    return files;
  }

  // Anything an import reads directly: CAM data or ODB++.
  const CAM = /(^|\/)matrix\/matrix$|\.(gbr|ger|gbx|gtl|gbl|gts|gbs|gto|gbo|gtp|gbp|gko|gm\d+|g\d+|gp[12tb]|pho|art|gdo|gbrjob|drl|drd|xln|exc|nc|ncd|tap|npt|asc|cmp|sol|stc|sts|plc|pls)$/i;

  async function read(u8, name, opts = {}, depth = 0) {
    const limit = opts.limit || MAX_TOTAL;
    const files = await extract(u8, name, opts);
    const names = [...files.keys()];
    if (depth >= 3 || names.some(p => CAM.test(p))) return files;
    const inner = names.filter(p => isArchiveName(p) || kind(files.get(p)));
    if (!inner.length) return files;
    const out = new Map([...files].filter(([p]) => !inner.includes(p)));
    // The cap covers everything this call returns, nested archives included:
    // each inner archive only gets what is left, not a fresh budget of its own.
    let total = 0;
    for (const data of out.values()) total += data.length;
    for (const p of inner) {
      let sub;
      try {
        const left = Math.max(1, limit - total);
        sub = await read(files.get(p), p, Object.assign({}, opts, { limit: left }), depth + 1);
      }
      catch (err) {
        // Over the cap is a refusal of the whole archive, not damage to skip.
        if (err && err.code === 'tooBig') throw tooBig(limit);
        if (inner.length === 1) throw err;
        // One bad archive in a bundle is skipped, not fatal. opts.onSkip lets
        // the caller tell the user which part is missing.
        if (typeof opts.onSkip === 'function') opts.onSkip(p, err);
        console.warn('Skipped ' + p + ': ' + err.message);
        continue;
      }
      // one inner archive stands in for the outer one; several keep their names apart
      for (const [q, data] of sub) {
        const key = inner.length === 1 ? q : p + '/' + q;
        const prev = out.get(key);
        if (prev) total -= prev.length;
        if ((total += data.length) > limit) throw tooBig(limit);
        out.set(key, data);
      }
    }
    return out;
  }

  // A Unix compress (.Z) stream: LZW codes of 9..maxbits bits, packed low byte
  // first. In block mode the writer flushes its 8-code buffer before widening
  // the code (or on a clear code), so the reader skips the padding to that
  // n_bits-byte boundary. Used by ODB++ jobs whose features files are .Z.
  // Output is capped (a tiny stream can expand to gigabytes): `limit` bytes.
  function uncompressZ(u8, limit = MAX_TOTAL) {
    if (u8.length < 3 || u8[0] !== 0x1f || u8[1] !== 0x9d) throw new Error('Not a Unix compress (.Z) file.');
    const flags = u8[2], maxbits = flags & 0x1f, block = !!(flags & 0x80);
    if (maxbits < 9 || maxbits > 16) throw new Error('Unsupported .Z code width ' + maxbits + '.');
    const maxmax = 1 << maxbits;
    let bitpos = 24, phase = 24, n_bits = 9, maxcode = (1 << 9) - 1, next = block ? 257 : 256;
    const bitsLen = u8.length * 8;
    function read(n) {
      if (bitpos + n > bitsLen) return -1;
      const p = bitpos >> 3, sh = bitpos & 7; bitpos += n;
      let v = u8[p] >> sh, got = 8 - sh;
      if (got < n) { v |= u8[p + 1] << got; got += 8; }
      if (got < n) { v |= u8[p + 2] << got; }
      return v & ((1 << n) - 1);
    }
    function align() {
      const blockBits = n_bits * 8;
      const off = (bitpos - phase) % blockBits;
      if (off) bitpos += blockBits - off;
      phase = bitpos;
    }
    const prefix = new Int32Array(maxmax), suffix = new Uint8Array(maxmax);
    for (let i = 0; i < 256; i++) suffix[i] = i;
    const stack = new Uint8Array(maxmax + 2);
    let out = new Uint8Array(Math.max(1, Math.min(limit, Math.max(1024, u8.length * 4 + 1024))));
    let outLen = 0;
    function ensure(n) {
      if (outLen + n <= out.length) return;
      if (outLen + n > limit) throw tooBig(limit);
      let sz = out.length;
      while (sz < outLen + n) sz *= 2;
      if (sz > limit) sz = limit;
      const nw = new Uint8Array(sz);
      nw.set(out.subarray(0, outLen));
      out = nw;
    }
    // Write the string for code s (root to leaf) and return its first byte.
    function writeStr(s) {
      let sp = 0, x = s;
      while (x >= 256) { stack[sp++] = suffix[x]; x = prefix[x]; }
      stack[sp++] = suffix[x];
      ensure(sp);
      for (let i = sp - 1; i >= 0; i--) out[outLen++] = stack[i];
      return stack[sp - 1];
    }
    let prev = -1;
    for (;;) {
      const code = read(n_bits);
      if (code < 0) break;
      if (block && code === 256) {
        align();
        n_bits = 9; maxcode = (1 << 9) - 1; next = 257; prev = -1;
        continue;
      }
      if (prev < 0) {
        if (code > 255) throw new Error('Damaged .Z stream: first code ' + code + '.');
        ensure(1); out[outLen++] = code; prev = code;
      } else {
        let fc;
        if (code < next) fc = writeStr(code);
        else if (code === next) {
          let sp = 0, x = prev;
          while (x >= 256) { stack[sp++] = suffix[x]; x = prefix[x]; }
          fc = suffix[x]; stack[sp++] = fc;
          ensure(sp + 1);
          for (let i = sp - 1; i >= 0; i--) out[outLen++] = stack[i];
          out[outLen++] = fc;
        } else throw new Error('Damaged .Z stream: code ' + code + ' is beyond the table (' + next + ').');
        if (next < maxmax) { prefix[next] = prev; suffix[next] = fc; next++; }
        prev = code;
      }
      if (next > maxcode && n_bits < maxbits) {
        align();
        n_bits++;
        maxcode = n_bits === maxbits ? maxmax : (1 << n_bits) - 1;
      }
    }
    return out.subarray(0, outLen);
  }

  // Map(path -> bytes) -> Map(path -> latin-1 text), as the importers expect.
  // A .Z entry is unpacked and stored under the name without ".z" (an
  // uncompressed copy of the same name wins); other entries are decoded as is.
  function asText(files, limit = MAX_TOTAL) {
    const dec = new TextDecoder('latin1'), out = new Map(), zs = [];
    let total = 0;
    for (const [k, v] of files) {
      if (/\.z$/i.test(k) && v.length >= 3 && v[0] === 0x1f && v[1] === 0x9d) { zs.push([k, v]); continue; }
      if ((total += v.length) > limit) throw tooBig(limit);
      out.set(k, dec.decode(v));
    }
    for (const [k, v] of zs) {
      const key = k.slice(0, -2);
      if (out.has(key)) continue;
      if (total >= limit) throw tooBig(limit);
      let raw;
      try { raw = uncompressZ(v, limit - total); }
      catch (err) { if (err && err.code === 'tooBig') throw tooBig(limit); throw err; }
      if ((total += raw.length) > limit) throw tooBig(limit);
      out.set(key, dec.decode(raw));
    }
    return out;
  }

  return { read, extract, kind, isArchiveName, asText, uncompressZ, untar, unzip, collect, entriesOf, Unsupported, REFUSED, MAX_TOTAL };
});
