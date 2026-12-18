/* CAMView — minimal PDF writer (A3 sheet, mm, Helvetica/WinAnsi, no compression).
 *
 * Extracted from panel-pdf.js (item 165): font metrics, text encoding, the
 * vector Page builder and the PDF object/xref serializer. Plain ASCII output,
 * no DOM. Classic script (window.PanelPdfWriter) and require() in Node.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PanelPdfWriter = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // ---------- fonts (Helvetica / Helvetica-Bold advance widths, 1/1000 em) ----------
  const D10 = [556, 556, 556, 556, 556, 556, 556, 556, 556, 556];
  const HELV = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, ...D10,
    278, 278, 584, 584, 584, 556, 1015,
    667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611,
    278, 278, 278, 469, 556, 333,
    556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500,
    334, 260, 334, 584];
  const HELVB = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, ...D10,
    333, 333, 584, 584, 584, 611, 975,
    722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611,
    333, 278, 333, 584, 556, 333,
    556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500,
    389, 280, 389, 584];
  const HIGH = { 133: 1000, 145: 222, 146: 222, 147: 333, 148: 333, 149: 350, 150: 556, 151: 1000, 176: 400, 177: 584, 178: 333, 181: 556, 215: 584, 216: 778 };
  // Unicode → WinAnsi codes; characters outside it get an ASCII stand-in
  const WIN = { 0x2026: 133, 0x2018: 145, 0x2019: 146, 0x201c: 147, 0x201d: 148, 0x2022: 149, 0x2013: 150, 0x2014: 151, 0x20ac: 128 };
  const SUB = { 0x2265: '>=', 0x2264: '<=', 0x2192: '->', 0x2190: '<-', 0x2248: '~', 0x2212: '-', 0x2194: '<->', 0x2026: '...' };
  function codes(s) {
    const out = [];
    for (const ch of String(s)) {
      const c = ch.codePointAt(0);
      if (c >= 32 && c < 127) out.push(c);
      else if (c >= 160 && c <= 255) out.push(c);
      else if (WIN[c]) out.push(WIN[c]);
      else if (SUB[c]) for (const k of SUB[c]) out.push(k.charCodeAt(0));
      else if (c === 9 || c === 10) out.push(32);
      else out.push(63);
    }
    return out;
  }
  const widthOf = (s, size, bold) => {
    const T = bold ? HELVB : HELV;
    let w = 0;
    for (const c of codes(s)) w += c >= 32 && c < 127 ? T[c - 32] : (HIGH[c] || 556);
    return w / 1000 * size * 25.4 / 72; // mm
  };
  const pdfStr = s => '(' + codes(s).map(c => c === 40 || c === 41 || c === 92 ? '\\' + String.fromCharCode(c) : c < 127 ? String.fromCharCode(c) : '\\' + c.toString(8).padStart(3, '0')).join('') + ')';

  // ---------- the PDF writer (page units: mm, origin lower left) ----------
  const PT = 72 / 25.4;
  const n2 = v => { const r = Math.round(v * PT * 100) / 100; return Object.is(r, -0) ? '0' : String(r); };
  const rgb = c => { const h = c.replace('#', ''); return [0, 2, 4].map(i => (parseInt(h.substr(i, 2), 16) / 255).toFixed(3)).join(' '); };
  class Page {
    constructor() { this.c = ['1 J 1 j']; }
    stroke(c) { this.c.push(rgb(c) + ' RG'); return this; }
    fill(c) { this.c.push(rgb(c) + ' rg'); return this; }
    lw(mm) { this.c.push(n2(mm) + ' w'); return this; }
    dash(a) { this.c.push('[' + (a || []).map(n2).join(' ') + '] 0 d'); return this; }
    caps(k) { this.c.push(k + ' J'); return this; }
    poly(p, close) {
      if (p.length < 4) return this;
      this.c.push(n2(p[0]) + ' ' + n2(p[1]) + ' m');
      for (let i = 2; i < p.length; i += 2) this.c.push(n2(p[i]) + ' ' + n2(p[i + 1]) + ' l');
      if (close) this.c.push('h');
      return this;
    }
    rect(x, y, w, h) { this.c.push([x, y, w, h].map(n2).join(' ') + ' re'); return this; }
    circle(x, y, r) {
      const k = 0.5523 * r, P = (a, b) => n2(a) + ' ' + n2(b);
      this.c.push(P(x + r, y) + ' m', P(x + r, y + k) + ' ' + P(x + k, y + r) + ' ' + P(x, y + r) + ' c', P(x - k, y + r) + ' ' + P(x - r, y + k) + ' ' + P(x - r, y) + ' c',
        P(x - r, y - k) + ' ' + P(x - k, y - r) + ' ' + P(x, y - r) + ' c', P(x + k, y - r) + ' ' + P(x + r, y - k) + ' ' + P(x + r, y) + ' c', 'h');
      return this;
    }
    line(x0, y0, x1, y1) { return this.poly([x0, y0, x1, y1]).op('S'); }
    op(o) { this.c.push(o); return this; } // S stroke, f fill, B both, f* / B* even-odd, n nothing, W n clip
    save() { this.c.push('q'); return this; }
    restore() { this.c.push('Q'); return this; }
    // text at (x, y) baseline; o: { size (pt), bold, align: 'l'|'c'|'r', rot (deg), color }
    text(x, y, s, o = {}) {
      const size = o.size || 8, w = widthOf(s, size, o.bold), a = (o.rot || 0) * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a);
      const dx = o.align === 'c' ? -w / 2 : o.align === 'r' ? -w : 0;
      const tx = x + dx * ca, ty = y + dx * sa;
      this.c.push('BT', rgb(o.color || '#000000') + ' rg', '/' + (o.bold ? 'F2' : 'F1') + ' ' + size + ' Tf',
        [ca, sa, -sa, ca].map(v => (Math.round(v * 1e5) / 1e5).toString()).join(' ') + ' ' + n2(tx) + ' ' + n2(ty) + ' Tm', pdfStr(s) + ' Tj', 'ET');
      return this;
    }
  }
  function writePdf(pages, W, H, meta = {}) {
    const objs = [];
    const add = s => { objs.push(s); return objs.length; };
    const cat = add(null), pagesId = add(null);
    const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    const f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    const kids = [];
    for (const p of pages) {
      const body = p.c.join('\n');
      const cs = add('<< /Length ' + body.length + ' >>\nstream\n' + body + '\nendstream');
      kids.push(add('<< /Type /Page /Parent ' + pagesId + ' 0 R /MediaBox [0 0 ' + n2(W) + ' ' + n2(H) + '] /Resources << /Font << /F1 ' + f1 + ' 0 R /F2 ' + f2 + ' 0 R >> >> /Contents ' + cs + ' 0 R >>'));
    }
    objs[cat - 1] = '<< /Type /Catalog /Pages ' + pagesId + ' 0 R >>';
    objs[pagesId - 1] = '<< /Type /Pages /Kids [' + kids.map(k => k + ' 0 R').join(' ') + '] /Count ' + kids.length + ' >>';
    const d = meta.date || new Date(), p2 = v => String(v).padStart(2, '0');
    const pdfDate = 'D:' + d.getUTCFullYear() + p2(d.getUTCMonth() + 1) + p2(d.getUTCDate()) + p2(d.getUTCHours()) + p2(d.getUTCMinutes()) + p2(d.getUTCSeconds()) + 'Z';
    const info = add('<< /Title ' + pdfStr(meta.title || 'Panel fabrication drawing') + ' /Producer (CAMView) /Creator (CAMView Panelize) /CreationDate (' + pdfDate + ') >>');
    let out = '%PDF-1.4\n';
    const offs = [];
    objs.forEach((o, i) => { offs.push(out.length); out += (i + 1) + ' 0 obj\n' + o + '\nendobj\n'; });
    const xref = out.length;
    out += 'xref\n0 ' + (objs.length + 1) + '\n0000000000 65535 f \n' + offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('');
    out += 'trailer\n<< /Size ' + (objs.length + 1) + ' /Root ' + cat + ' 0 R /Info ' + info + ' 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
    return out;
  }



  return { Page, writePdf, widthOf, n2 };
});
