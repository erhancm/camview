'use strict';
// Archives for imports (www/archive.js): the native zip/tar/gzip readers and
// the hand-over of everything else to the external reader (libarchive).
const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../www/archive.js');

const enc = s => new TextEncoder().encode(s);
const text = m => new Map([...A.asText(m)]);
const pack = async (u8, format) => new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new CompressionStream(format))).arrayBuffer());

// ustar archive; entries: [name, string | Uint8Array, type?]
function tar(entries) {
  const blocks = [];
  for (const [name, body, type = '0'] of entries) {
    const data = typeof body === 'string' ? enc(body) : body;
    const h = new Uint8Array(512);
    h.set(enc(name).subarray(0, 100), 0);
    h.set(enc('0000644\0'), 100); h.set(enc('0000000\0'), 108); h.set(enc('0000000\0'), 116);
    h.set(enc(data.length.toString(8).padStart(11, '0') + '\0'), 124);
    h.set(enc('00000000000\0'), 136);
    h[156] = type.charCodeAt(0);
    h.set(enc('ustar\0'), 257); h.set(enc('00'), 263);
    h.fill(32, 148, 156);
    let sum = 0; for (const b of h) sum += b;
    h.set(enc(sum.toString(8).padStart(6, '0') + '\0 '), 148);
    blocks.push(h, data, new Uint8Array((512 - data.length % 512) % 512));
  }
  blocks.push(new Uint8Array(1024));
  return concat(blocks);
}
function concat(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
// CRC-32 of the bytes, as a zip central directory records it.
function crc32(u8) {
  let c = 0xffffffff;
  for (const b of u8) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}
// zip; entries: [name, string | Uint8Array, { method, flags }]
async function zip(entries) {
  const local = [], central = [];
  let offset = 0;
  for (const [name, body, opt = {}] of entries) {
    const data = typeof body === 'string' ? enc(body) : body, n = enc(name);
    const method = opt.method ?? 8, flags = opt.flags ?? 0;
    const comp = method === 8 ? await pack(data, 'deflate-raw') : data, sum = crc32(data);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(6, flags, true); lh.setUint16(8, method, true);
    lh.setUint32(14, sum, true);
    lh.setUint32(18, comp.length, true); lh.setUint32(22, data.length, true); lh.setUint16(26, n.length, true);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(8, flags, true); ch.setUint16(10, method, true);
    ch.setUint32(16, sum, true);
    ch.setUint32(20, comp.length, true); ch.setUint32(24, data.length, true); ch.setUint16(28, n.length, true);
    ch.setUint32(42, offset, true);
    local.push(new Uint8Array(lh.buffer), n, comp); central.push(new Uint8Array(ch.buffer), n);
    offset += 30 + n.length + comp.length;
  }
  const cd = concat(central), end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true);
  end.setUint32(12, cd.length, true); end.setUint32(16, offset, true);
  return concat([...local, cd, new Uint8Array(end.buffer)]);
}
const GBR = '%FSLAX26Y26*%\n%MOMM*%\nM02*\n';

test('formats are told apart by their magic numbers', async () => {
  assert.equal(A.kind(await zip([['a.gbr', GBR]])), 'zip');
  assert.equal(A.kind(tar([['a.gbr', GBR]])), 'tar');
  assert.equal(A.kind(await pack(enc('x'), 'gzip')), 'gzip');
  assert.equal(A.kind(enc('Rar!\x1a\x07\x01\x00')), 'rar');
  assert.equal(A.kind(Uint8Array.of(0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0, 4)), '7z');
  assert.equal(A.kind(enc('BZh91AY&SY')), 'bzip2');
  assert.equal(A.kind(Uint8Array.of(0xfd, 0x37, 0x7a, 0x58, 0x5a, 0, 0, 4)), 'xz');
  assert.equal(A.kind(enc(GBR)), null);
  for (const n of ['a.zip', 'B.7Z', 'c.rar', 'd.tar.gz', 'e.tgz', 'f.tar.bz2', 'g.tar.xz', 'h.gbr.gz']) assert.ok(A.isArchiveName(n), n);
  for (const n of ['a.gbr', 'b.drl', 'c.asc', 'zip.txt']) assert.ok(!A.isArchiveName(n), n);
});

test('a zip is read natively, stored and deflated, paths lower-cased', async () => {
  const z = await zip([['Gerbers/Top.GTL', GBR], ['Gerbers/', ''], ['drill.drl', 'M48\nM30\n', { method: 0 }]]);
  const m = text(await A.read(z, 'board.zip', { external: () => assert.fail('no external reader needed') }));
  assert.deepEqual([...m.keys()], ['gerbers/top.gtl', 'drill.drl']);
  assert.equal(m.get('gerbers/top.gtl'), GBR);
});

test('tar and tar.gz are read natively, long pax names included', async () => {
  const long = 'odb/' + 'x'.repeat(120) + '/matrix/matrix';
  const t = tar([['PaxHeader', `${(' path=' + long + '\n').length + 3} path=${long}\n`, 'x'], ['short', 'STEP {\n}\n'], ['./steps/pcb/profile', 'P\n']]);
  for (const [bytes, name] of [[t, 'job.tar'], [await pack(t, 'gzip'), 'job.tgz']]) {
    const m = text(await A.read(bytes, name));
    assert.deepEqual([...m.keys()], [long, 'steps/pcb/profile'], name);
    assert.equal(m.get(long), 'STEP {\n}\n');
  }
});

// One tar header with a chosen size field and a valid checksum.
function tarHead(name, sizeField, type = '0') {
  const h = new Uint8Array(512);
  h.set(enc(name).subarray(0, 100), 0);
  h.set(enc('0000644\0'), 100);
  h.set(enc(sizeField).subarray(0, 12), 124);
  h[156] = type.charCodeAt(0);
  h.set(enc('ustar\0'), 257); h.set(enc('00'), 263);
  h.fill(32, 148, 156);
  let sum = 0; for (const b of h) sum += b;
  h.set(enc(sum.toString(8).padStart(6, '0') + '\0 '), 148);
  return h;
}

test('malformed tar sizes are reported as damage, never a torn entry or a hang', () => {
  // An entry that claims 4096 bytes while the buffer ends after 10 must not be
  // handed back short.
  const short = concat([tarHead('a.txt', '00000010000'), enc('0123456789'), new Uint8Array(1024)]);
  assert.throws(() => A.untar(short), /Damaged tar archive: entry data is cut short\./);
  // A negative octal size would make the block offset stand still (a hang).
  assert.throws(() => A.untar(concat([tarHead('b.txt', '-00000001000'), new Uint8Array(1024)])), /entry size is not an octal number/);
  // Text in the size field must be refused, not read as zero.
  assert.throws(() => A.untar(concat([tarHead('c.txt', 'notanumber'), new Uint8Array(1024)])), /entry size is not an octal number/);
  // Damage after a good entry is still damage: no silent partial archive.
  const later = tar([['ok.txt', 'hello']]);
  later[1024] = 1; // the first padding block now looks like a header
  assert.throws(() => A.untar(later), /Damaged tar archive: entry header checksum does not match\./);
});

test('a single gzipped file keeps its own name', async () => {
  const m = text(await A.read(await pack(enc(GBR), 'gzip'), 'Top.GTL.gz'));
  assert.deepEqual([...m], [['top.gtl', GBR]]);
});

test('a corrupt or truncated gzip stream is reported as damaged', async () => {
  const external = () => assert.fail('damage must not be handed to libarchive');
  const gz = await pack(enc(GBR.repeat(20)), 'gzip');
  const flipped = gz.slice(); flipped[12] ^= 0xff;
  for (const [what, bytes] of [
    ['flipped body', flipped],
    ['cut short', gz.slice(0, gz.length - 4)],
    ['only the header', gz.slice(0, 12)],
  ]) {
    await assert.rejects(A.read(bytes, 'top.gbr.gz', { external }), /Damaged gzip archive/, what);
  }
});

test('what the native reader cannot do goes to the external reader', async () => {
  const calls = [];
  const external = async (u8, name) => { calls.push(name); return new Map([['Inner/Board.GBR', enc(GBR)]]); };
  const sevenZ = Uint8Array.of(0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0, 4);
  assert.deepEqual([...text(await A.read(sevenZ, 'set.7z', { external }))], [['inner/board.gbr', GBR]]);
  // encrypted, or a method other than stored/deflate (here 12, bzip2)
  await A.read(await zip([['a.gbr', GBR, { flags: 1, method: 0 }]]), 'locked.zip', { external });
  await A.read(await zip([['a.gbr', GBR, { method: 0 }]]).then(z => { z[8] = 12; z[z.length - 22 - 46 - 5 + 10] = 12; return z; }), 'bz.zip', { external });
  assert.deepEqual(calls, ['set.7z', 'locked.zip', 'bz.zip']);
  await assert.rejects(A.read(sevenZ, 'set.7z'), /archive reader/);
});

// RAR is refused outright until the bundled libarchive is rebuilt (docs/third-party.md):
// 3.7.2 has published fixes for the RAR reader (CVE-2025-5914, CVE-2026-4424).
test('RAR is refused before the external reader is called', async () => {
  const noReader = () => assert.fail('the external reader must not be called for RAR');
  const rar = enc('Rar!\x1a\x07\x01\x00 rest of a rar');
  await assert.rejects(A.read(rar, 'set.rar', { external: noReader }), /RAR archives are not opened/);
  // A damaged file that only claims to be RAR by name is refused the same way.
  await assert.rejects(A.read(enc('not an archive at all'), 'loose.RAR', { external: noReader }), /RAR archives are not opened/);
  // RAR4 magic (Rar!\x1a\x07\x00) too.
  await assert.rejects(A.read(enc('Rar!\x1a\x07\x00 rar4 body'), 'old.rar', { external: noReader }), /RAR archives are not opened/);
});

test('a nested RAR inside a zip is refused, not unpacked', async () => {
  const rar = enc('Rar!\x1a\x07\x01\x00 rest of a rar');
  const z = await zip([['inner.rar', rar, { method: 0 }]]);
  await assert.rejects(A.read(z, 'job.zip'), /RAR archives are not opened/);
});

// The bundled libarchive 3.7.2 also has published ISO/zisofs fixes (CVE-2026-4426,
// USN-8292-1) and the wasm is 32-bit, so ISO images are refused the same way as RAR.
test('ISO images are refused before the external reader is called', async () => {
  const noReader = () => assert.fail('the external reader must not be called for ISO');
  const iso = new Uint8Array(0x8100);
  iso.set([0x43, 0x44, 0x30, 0x30, 0x31], 0x8001);
  assert.equal(A.kind(iso), 'iso');
  await assert.rejects(A.read(iso, 'set.iso', { external: noReader }), /ISO disc images are not opened/);
  // A damaged file that only claims to be ISO by name is refused the same way.
  await assert.rejects(A.read(enc('not an archive at all'), 'disc.ISO', { external: noReader }), /ISO disc images are not opened/);
});

test('a nested ISO inside a zip is refused, not unpacked', async () => {
  const iso = new Uint8Array(0x8100);
  iso.set([0x43, 0x44, 0x30, 0x30, 0x31], 0x8001);
  const z = await zip([['inner.iso', iso, { method: 0 }]]);
  await assert.rejects(A.read(z, 'job.zip'), /ISO disc images are not opened/);
});

test('an archive holding only an archive is unpacked one level further', async () => {
  const inner = await pack(tar([['odb/matrix/matrix', 'STEP {\n}\n']]), 'gzip');
  const m = text(await A.read(await zip([['export/job.tgz', inner, { method: 0 }], ['readme.txt', 'hi']]), 'job.zip'));
  assert.deepEqual([...m.keys()].sort(), ['odb/matrix/matrix', 'readme.txt']);
  // two inner archives keep their names apart
  const two = await zip([['a.zip', await zip([['top.gtl', GBR]]), { method: 0 }], ['b.zip', await zip([['top.gtl', GBR]]), { method: 0 }]]);
  assert.deepEqual([...(await A.read(two, 'both.zip')).keys()].sort(), ['a.zip/top.gtl', 'b.zip/top.gtl']);
  // CAM data next to an archive: the archive is just another file
  const beside = await zip([['top.gtl', GBR], ['old.zip', await zip([['x.gbr', GBR]]), { method: 0 }]]);
  assert.deepEqual([...(await A.read(beside, 'set.zip')).keys()], ['top.gtl', 'old.zip']);
});

test('a damaged archive beside good ones is skipped and reported', async () => {
  const good = await zip([['top.gtl', GBR]]);
  const bad = (await pack(enc(GBR.repeat(20)), 'gzip')).slice(0, 12);
  const cover = await zip([['a.zip', good, { method: 0 }], ['b.gbr.gz', bad, { method: 0 }]]);
  const skips = [];
  const m = text(await A.read(cover, 'set.zip', { onSkip: (path, err) => skips.push([path, err.message]) }));
  assert.deepEqual([...m.keys()], ['a.zip/top.gtl']);
  assert.deepEqual(skips.map(s => s[0]), ['b.gbr.gz']);
  assert.match(skips[0][1], /Damaged gzip archive/);
  // a lone inner archive is still a hard error, not a silent skip
  const only = await zip([['a.zip', good, { method: 0 }], ['readme.txt', 'hi']]);
  assert.deepEqual([...text(await A.read(only, 'set.zip')).keys()].sort(), ['readme.txt', 'top.gtl']);
});

test('a file that is not an archive is refused', async () => {
  await assert.rejects(A.read(enc(GBR), 'top.gtl'), /Not an archive/);
});

test('the zip directory footer is only sought in the spec-sized tail', async () => {
  // A buffer wearing a zip signature with a valid-looking empty end record
  // buried before the 65,557-byte tail must not pass as an empty zip.
  const fake = new Uint8Array(200000);
  fake.set([0x50, 0x4b, 0x03, 0x04], 0);
  fake.set([0x50, 0x4b, 0x05, 0x06], 10);
  await assert.rejects(A.read(fake, 'big.zip'), /no end of central directory/);
  let handed = 0;
  await assert.rejects(A.read(fake, 'big.zip', { external: async () => { handed++; throw new Error('external reader'); } }), /external reader/);
  assert.equal(handed, 1);
  // A comment of the maximum legal length (65,535) keeps the record inside the
  // window; one byte more moves it outside and is refused, as the spec allows.
  const base = await zip([['a.gbr', GBR]]);
  const commented = n => {
    const z = new Uint8Array(base.length + n);
    z.set(base);
    const dv = new DataView(z.buffer);
    dv.setUint16(base.length - 2, n, true);
    return z;
  };
  const ok = await A.read(commented(65535), 'set.zip', { external: () => assert.fail('no external reader needed') });
  assert.equal(ok.get('a.gbr').length, GBR.length);
  await assert.rejects(A.read(commented(65536), 'set.zip'), /no end of central directory/);
});

test('zstd is refused with a reason, not read as empty', async () => {
  await assert.rejects(A.read(Uint8Array.of(0x28, 0xb5, 0x2f, 0xfd, 0, 0), 'set.tar.zst', { external: async () => new Map() }), /Zstandard/);
});

// Rewrite the uncompressed size a zip entry declares (local and central copy).
function lieUsize(z, nameLen, usize) {
  const dv = new DataView(z.buffer, z.byteOffset, z.byteLength);
  dv.setUint32(22, usize, true);
  dv.setUint32(z.length - 22 - 46 - nameLen + 24, usize, true);
  return z;
}

test('the unpacked-size cap counts real bytes, not only the size a zip declares', async () => {
  // A deflate stream that expands 8192:1 but claims to be 8 bytes.
  const lied = lieUsize(await zip([['a.gbr', 'x'.repeat(64 * 1024), { method: 8 }]]), 5, 8);
  await assert.rejects(A.read(lied, 'set.zip', { limit: 4096 }), /more than 4 KiB/);
  const ok = await A.read(lied, 'set.zip', { limit: 1 << 20 });
  assert.equal(ok.get('a.gbr').length, 64 * 1024);
});

// Field offsets of the first central-directory entry and of its local header.
function central(z) {
  const dv = new DataView(z.buffer, z.byteOffset, z.byteLength);
  let e = z.length - 22;
  while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
  const cd = dv.getUint32(e + 16, true);
  return { dv, cd, local: dv.getUint32(cd + 42, true) };
}

// A zip is just a set of offsets into the file. Each one is checked before it
// is used: a lying offset used to throw a DataView RangeError, and a stored
// entry whose size ran past the file returned a silent slice of its neighbours.
test('a zip whose offsets or sizes lie is reported as damaged, not crashed on', async () => {
  const external = () => assert.fail('damage must not be handed to libarchive');
  const away = z => { const { dv, cd } = central(z); dv.setUint32(cd + 42, z.length - 8, true); return z; };
  await assert.rejects(A.read(away(await zip([['a.gbr', GBR]])), 'set.zip', { external }), /Damaged zip archive/);
  // Inside the file, but pointing at something that is not a local header.
  const skew = z => { const { dv, cd } = central(z); dv.setUint32(cd + 42, 1, true); return z; };
  await assert.rejects(A.read(skew(await zip([['a.gbr', GBR]])), 'set.zip', { external }), /Damaged zip archive/);
  // Central name length trimmed: the local header still holds the full name.
  const shorter = z => { const { dv, cd } = central(z); dv.setUint16(cd + 28, 4, true); return z; };
  await assert.rejects(A.read(shorter(await zip([['a.gbr', GBR]])), 'set.zip', { external }), /name does not match/);
  // A stored entry claiming 64 KiB of data in a file with 27 bytes left.
  const stretched = z => { const { dv, cd } = central(z); dv.setUint32(cd + 20, 1 << 16, true); return z; };
  await assert.rejects(A.read(stretched(await zip([['a.gbr', GBR, { method: 0 }]])), 'set.zip', { external }), /cut short/);
  // Header says 4096 bytes came out; the stored entry carries 27.
  const padded = z => { const { dv, cd } = central(z); dv.setUint32(cd + 24, 4096, true); return z; };
  await assert.rejects(A.read(padded(await zip([['a.gbr', GBR, { method: 0 }]])), 'set.zip', { external }), /shorter than its header/);
  // Corrupt deflate data is caught too, not surfaced as a stream TypeError.
  const noise = new Uint8Array(4000);
  for (let i = 0; i < noise.length; i++) noise[i] = (i * 73 + (i >> 3) * 19) & 0xff;
  const broken = await zip([['a.gbr', noise]]);
  for (const at of [37, 38, 40]) {
    const z = broken.slice(); z[at] ^= 0xff;
    await assert.rejects(A.read(z, 'set.zip', { external }), /Damaged zip archive/);
  }
});

// A zip entry carries a CRC-32 of its unpacked bytes. Checked, a single
// flipped byte in a stored entry is damage instead of a silently corrupt board.
test('a stored entry whose bytes do not match its checksum is reported as damaged', async () => {
  const external = () => assert.fail('damage must not be handed to libarchive');
  const z = await zip([['a.gbr', GBR, { method: 0 }]]);
  const flipped = z.slice(); flipped[35] ^= 0x01; // first byte of entry data (30-byte header + 5-byte name)
  await assert.rejects(A.read(flipped, 'set.zip', { external }), /Damaged zip archive: .*checksum/);
  // The same bytes with an untouched checksum still read.
  const ok = await A.read(z, 'set.zip', { external });
  assert.equal(new TextDecoder().decode(ok.get('a.gbr')), GBR);
  // A deflated entry's unpacked bytes are checked too.
  const def = await zip([['a.gbr', 'x'.repeat(5000), { method: 8 }]]);
  const { dv, cd } = central(def);
  dv.setUint32(cd + 16, 12345, true);
  await assert.rejects(A.read(def, 'set.zip', { external }), /Damaged zip archive: .*checksum/);
  // An empty stored entry has CRC 0 and is fine.
  const empty = await A.read(await zip([['empty.gbr', '', { method: 0 }]]), 'set.zip', { external });
  assert.equal(empty.get('empty.gbr').length, 0);
});

test('an external listing is refused from its headers, before any entry is unpacked', async () => {
  const read = [];
  const entry = (size, n) => ({ size, extract: async () => { read.push(size); return new Uint8Array(n); } });
  const tree = { odb: { matrix: entry(9, 9), 'big.bin': entry(2 * (1 << 30), 4) } };
  await assert.rejects(A.collect(tree), /more than 1 GiB/);
  assert.deepEqual(read, []);
});

test('an external listing is read one entry at a time and counted for real', async () => {
  const lying = { 'a.bin': { size: 4, extract: async () => new Uint8Array(4096) } };
  await assert.rejects(A.collect(lying, { limit: 1000 }), /more than 1000 bytes/);
  // Nested folders keep their path (lower-cased); one extract per file, none for folders.
  let reads = 0;
  const tree = { ODB: { MATRIX: { size: 3, extract: async () => { reads++; return new Uint8Array([1, 2, 3]); } } } };
  const m = await A.collect(tree);
  assert.deepEqual([...m.keys()], ['odb/matrix']);
  assert.deepEqual([...m.get('odb/matrix')], [1, 2, 3]);
  assert.equal(reads, 1);
});

test('archive entry paths cannot escape the archive root (zip-slip)', async () => {
  const z = await zip([['../evil.gbr', GBR], ['a/../b.gbr', GBR], ['x/./y.gbr', GBR]]);
  const m = text(await A.read(z, 'slip.zip', { external: () => assert.fail('no external reader needed') }));
  for (const k of m.keys()) assert.ok(!k.includes('..') && !k.startsWith('/'), k);
  assert.ok(m.has('evil.gbr'));
  assert.ok(m.has('b.gbr'));
  assert.ok(m.has('x/y.gbr'));
});

test('archive entry names with NUL or control chars are sanitised', async () => {
  const z = await zip([['a\x00/../b.gbr', GBR], ['c\x01d.gbr', GBR]]);
  const m = text(await A.read(z, 'ctrl.zip', { external: () => assert.fail('no external reader needed') }));
  for (const k of m.keys()) assert.ok(!/[\x00-\x1f\x7f]/.test(k), k);
  assert.ok(m.has('a/b.gbr') || m.has('b.gbr'), [...m.keys()].join(','));
  assert.ok(m.has('cd.gbr'), [...m.keys()].join(','));
});

// A Unix compress (.Z) stream: block mode, 16-bit max, made from the text below.
const Z_FIXTURE = 'H52QQ4I0sZKmzB0QT4gIWbEChAstIOiUmUMHRMCBBQ8mXNjwYcSJFS8SNIhQIUOHECVStChwpEaTHVOCZImR5MaTHlWGbJmxJEeUH1eK7HkzZtCdNV/+zDlzqE2YQHXSdOkTp0yhPJ8uvYqUatGoTbMqtXp0KlGoTLEmrWpUqtOxbcOu/Zq269mtZd+yBavWK1quZrWSdSt2b93AcPnaFRy3793Bcv3iJTz3b97CdAHrzXy58uTIjxsvTnx4s2XKkiE7ZqwYsWHNmE+DZl069ufVpGF7Vj36defUol1zRh26tenbvYfPzv27eO3dwY/zFi4bt2/itHUDN257uvTo3cFD5z7++XbzzrWnb56dPXPs75dfl6/cev3k1fEjp77/O/nz6rUH33z25cefd+H9t96A9x0oHoDuEagfguUFGF+B/SWInoD0GejfhhdO+OCCHWZYYYQNfmihhA4qyCGGFELIoIcarphijSjSeOKMJspYYowkwjjiiyK6GGKLILII'.replace(/ /g, '');
const Z_TEXT = 'CAMView ODB++ .Z test '.repeat(120);
test('Unix compress (.Z) ODB++ entries are decoded and named without .z', () => {
  const z = new Uint8Array(Buffer.from(Z_FIXTURE, 'base64'));
  assert.equal(Buffer.from(A.uncompressZ(z)).toString('latin1'), Z_TEXT);
  const m = A.asText(new Map([
    ['job/steps/pcb/layers/top/features.z', z],
    ['job/matrix/matrix', enc('MATRIX')],
    ['job/steps/pcb/layers/bot/features', enc('PLAIN')],
  ]));
  assert.equal(m.get('job/steps/pcb/layers/top/features'), Z_TEXT);
  assert.ok(!m.has('job/steps/pcb/layers/top/features.z'));
  assert.equal(m.get('job/steps/pcb/layers/bot/features'), 'PLAIN');
  assert.equal(m.get('job/matrix/matrix'), 'MATRIX');
});
test('a .Z entry cannot unpack past the archive budget', () => {
  const z = new Uint8Array(Buffer.from(Z_FIXTURE, 'base64'));
  assert.throws(() => A.uncompressZ(z, 1000), /more than/);
  assert.throws(() => A.asText(new Map([['a/features.z', z]]), 1000), /more than/);
});
test('an uncompressed ODB++ features file wins over its .Z copy', () => {
  const z = new Uint8Array(Buffer.from(Z_FIXTURE, 'base64'));
  const m = A.asText(new Map([['a/features', enc('PLAIN')], ['a/features.z', z]]));
  assert.equal(m.get('a/features'), 'PLAIN');
  assert.ok(!m.has('a/features.z'));
});
test('nested archives share one unpacked-size cap instead of each getting a fresh one', async () => {
  const body = GBR + 'x'.repeat(800);
  const inner = await zip([['top.gtl', body]]);
  const outer = await zip([['a.zip', inner, { method: 0 }], ['b.zip', inner, { method: 0 }]]);
  // Each inner archive fits under 1.4 KB on its own; their sum does not.
  await assert.rejects(A.read(outer, 'set.zip', { limit: 1400 }), /more than 1\.4 KiB/);
  const ok = await A.read(outer, 'set.zip', { limit: 2000 });
  assert.deepEqual([...ok.keys()].sort(), ['a.zip/top.gtl', 'b.zip/top.gtl']);
  // The same holds when the two archives sit two levels down.
  const deep = await zip([['bundle.zip', outer, { method: 0 }]]);
  await assert.rejects(A.read(deep, 'set.zip', { limit: 1400 }), /more than 1\.4 KiB/);
  assert.equal([...(await A.read(deep, 'set.zip', { limit: 2000 })).keys()].length, 2);
});
test('an inner archive over the cap refuses the whole archive, not skipped as damage', async () => {
  const big = await zip([['top.gtl', 'x'.repeat(9000)]]);
  const small = await zip([['top.gtl', GBR]]);
  const cover = await zip([['big.zip', big, { method: 0 }], ['small.zip', small, { method: 0 }]]);
  const skips = [];
  await assert.rejects(A.read(cover, 'set.zip', { limit: 2000, onSkip: p => skips.push(p) }), /more than 2\.0 KiB/);
  assert.deepEqual(skips, []);
});
test('the archive cap counts plain files as well as .Z output in asText', () => {
  const z = new Uint8Array(Buffer.from(Z_FIXTURE, 'base64'));
  const files = new Map([['job/a.art', enc('x'.repeat(2000))], ['job/b.art.z', z]]);
  assert.throws(() => A.asText(files, 3000), /more than 2\.9 KiB/);
  const ok = A.asText(files, 5000);
  assert.equal(ok.get('job/a.art').length, 2000);
  assert.equal(ok.get('job/b.art'), Z_TEXT);
});
test('a .Z stream is held to a limit below its first buffer', () => {
  // "aaaa": literal 'a', then the table entry pair for "aa", then literal 'a'.
  const v = 97 | (256 << 9) | (97 << 18);
  const z = new Uint8Array([0x1f, 0x9d, 0x10, v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >> 24) & 255]);
  assert.equal(Buffer.from(A.uncompressZ(z)).toString('latin1'), 'aaaa');
  assert.equal(Buffer.from(A.uncompressZ(z, 4)).toString('latin1'), 'aaaa');
  assert.throws(() => A.uncompressZ(z, 2), /more than 2 bytes/);
});
