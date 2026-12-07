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
// zip; entries: [name, string | Uint8Array, { method, flags }]
async function zip(entries) {
  const local = [], central = [];
  let offset = 0;
  for (const [name, body, opt = {}] of entries) {
    const data = typeof body === 'string' ? enc(body) : body, n = enc(name);
    const method = opt.method ?? 8, flags = opt.flags ?? 0;
    const comp = method === 8 ? await pack(data, 'deflate-raw') : data;
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(6, flags, true); lh.setUint16(8, method, true);
    lh.setUint32(18, comp.length, true); lh.setUint32(22, data.length, true); lh.setUint16(26, n.length, true);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(8, flags, true); ch.setUint16(10, method, true);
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

test('a single gzipped file keeps its own name', async () => {
  const m = text(await A.read(await pack(enc(GBR), 'gzip'), 'Top.GTL.gz'));
  assert.deepEqual([...m], [['top.gtl', GBR]]);
});

test('what the native reader cannot do goes to the external reader', async () => {
  const calls = [];
  const external = async (u8, name) => { calls.push(name); return new Map([['Inner/Board.GBR', enc(GBR)]]); };
  const rar = enc('Rar!\x1a\x07\x01\x00 rest of a rar');
  assert.deepEqual([...text(await A.read(rar, 'set.rar', { external }))], [['inner/board.gbr', GBR]]);
  // encrypted, or a method other than stored/deflate (here 12, bzip2)
  await A.read(await zip([['a.gbr', GBR, { flags: 1, method: 0 }]]), 'locked.zip', { external });
  await A.read(await zip([['a.gbr', GBR, { method: 0 }]]).then(z => { z[8] = 12; z[z.length - 22 - 46 - 5 + 10] = 12; return z; }), 'bz.zip', { external });
  assert.deepEqual(calls, ['set.rar', 'locked.zip', 'bz.zip']);
  await assert.rejects(A.read(rar, 'set.rar'), /archive reader/);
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

test('a file that is not an archive is refused', async () => {
  await assert.rejects(A.read(enc(GBR), 'top.gtl'), /Not an archive/);
});

test('zstd is refused with a reason, not read as empty', async () => {
  await assert.rejects(A.read(Uint8Array.of(0x28, 0xb5, 0x2f, 0xfd, 0, 0), 'set.tar.zst', { external: async () => new Map() }), /Zstandard/);
});
