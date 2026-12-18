/* CAMView — rf-calc-diagram: inline top-view footprint diagrams for the RF
 * calculator antenna results (rectangular patch and inverted-F). Matches the
 * dimensioned preview diagram RayRF Studio shows beside its antenna
 * calculators, drawn client-side as plain SVG strings with no dependencies.
 * Pure; classic script (window.RfCalcDiagram) and require() in Node.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RfCalcDiagram = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const f2 = v => (Math.round(v * 100) / 100).toFixed(2);
  const n = v => Math.round(v * 100) / 100;
  const pos = v => Number.isFinite(v) && v > 0;

  function esc(s) {
    return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }

  function line(x1, y1, x2, y2, cls) {
    return `<line class="${cls || 'st-fig-dim'}" x1="${n(x1)}" y1="${n(y1)}" x2="${n(x2)}" y2="${n(y2)}"/>`;
  }

  // Dimension line with arrowheads at both ends and a centred label above it.
  function hDim(x1, x2, y, label) {
    let s = line(x1, y, x2, y);
    if (Math.abs(x2 - x1) > 16) {
      s += `<polygon class="st-fig-arr" points="${n(x1)},${n(y)} ${n(x1 + 6)},${n(y - 3)} ${n(x1 + 6)},${n(y + 3)}"/>`;
      s += `<polygon class="st-fig-arr" points="${n(x2)},${n(y)} ${n(x2 - 6)},${n(y - 3)} ${n(x2 - 6)},${n(y + 3)}"/>`;
    }
    if (label) s += `<text class="st-fig-txt" x="${n((x1 + x2) / 2)}" y="${n(y - 5)}" text-anchor="middle">${esc(label)}</text>`;
    return s;
  }

  // Vertical dimension line; the label is set horizontally to its right.
  function vDim(y1, y2, x, label) {
    let s = line(x, y1, x, y2);
    if (Math.abs(y2 - y1) > 16) {
      s += `<polygon class="st-fig-arr" points="${n(x)},${n(y1)} ${n(x - 3)},${n(y1 + 6)} ${n(x + 3)},${n(y1 + 6)}"/>`;
      s += `<polygon class="st-fig-arr" points="${n(x)},${n(y2)} ${n(x - 3)},${n(y2 - 6)} ${n(x + 3)},${n(y2 - 6)}"/>`;
    }
    s += `<text class="st-fig-txt" x="${n(x + 6)}" y="${n((y1 + y2) / 2)}" dominant-baseline="central">${esc(label)}</text>`;
    return s;
  }

  // Rectangular microstrip patch: W across, L along the feed axis, edge feed
  // at the centre of the bottom edge.
  function patchTopView(result) {
    const o = result || {};
    const W = +o.Wmm, L = +o.Lmm;
    if (!pos(W) || !pos(L)) return '';
    const maxW = 138, maxL = 104;
    const s = Math.min(maxW / W, maxL / L);
    const w = W * s, h = L * s;
    const px = 18 + (maxW - w) / 2, py = 34 + (maxL - h) / 2;
    const cx = px + w / 2;
    const wTxt = `W ${f2(W)} mm`, lTxt = `L ${f2(L)} mm`;
    const label = `Patch antenna top view: width ${f2(W)} mm, length ${f2(L)} mm, edge feed at the bottom centre.`;
    let svg = `<svg class="st-fig" viewBox="0 0 270 190" role="img" aria-label="${esc(label)}" xmlns="http://www.w3.org/2000/svg">`;
    svg += `<title>${esc('Patch antenna — ' + wTxt + ' × ' + lTxt)}</title>`;
    // W dimension above the patch.
    svg += line(px, py - 3, px, py - 15);
    svg += line(px + w, py - 3, px + w, py - 15);
    svg += hDim(px, px + w, py - 10, wTxt);
    // L dimension on the right.
    svg += line(px + w + 3, py, px + w + 13, py);
    svg += line(px + w + 3, py + h, px + w + 13, py + h);
    svg += vDim(py, py + h, px + w + 9, lTxt);
    // Patch copper, edge feed line and connector marker.
    svg += `<rect class="st-fig-copper" x="${n(px)}" y="${n(py)}" width="${n(w)}" height="${n(h)}" rx="1"/>`;
    svg += `<line class="st-fig-copper-line" x1="${n(cx)}" y1="${n(py + h)}" x2="${n(cx)}" y2="${n(py + h + 15)}"/>`;
    svg += `<circle class="st-fig-dot" cx="${n(cx)}" cy="${n(py + h + 15)}" r="2.6"/>`;
    svg += `<text class="st-fig-cap" x="${n(cx + 7)}" y="${n(py + h + 19)}">feed (edge)</text>`;
    svg += '</svg>';
    return svg;
  }

  // Inverted-F antenna in a ground cutout: the arm sits centred in the slot
  // (trace width plus the gap H to ground each side), shorted to ground at
  // one end and tapped at feedOffset from that shorted end.
  function ifaTopView(result) {
    const o = result || {};
    const L = +o.Lmm, feed = +o.feedOffsetMm, CL = +o.cutoutLengthMm, CW = +o.cutoutWidthMm;
    if (!pos(L) || !pos(feed) || !pos(CL) || !pos(CW)) return '';
    const H = pos(+o.heightMm) ? +o.heightMm : null;
    const Wt = pos(+o.traceWidthMm) ? +o.traceWidthMm : null;
    const s = Math.min(156 / CL, 52 / CW);
    const slotW = CL * s, slotH = CW * s;
    const groundX = 13, groundW = 244, groundTop = 34;
    const slotX = groundX + (groundW - slotW) / 2, slotY = 42, slotBottom = slotY + slotH;
    const groundBottom = slotBottom + 22;
    const sideMargin = Math.max(2, (CL - L) / 2 * s);
    const armW = Math.max(8, slotW - 2 * sideMargin);
    const armLeft = slotX + sideMargin, armRight = armLeft + armW;
    const armH = Math.max(3, Math.min(slotH - 6, Wt !== null ? Wt * s : 6));
    const armTop = slotY + (slotH - armH) / 2, armMid = armTop + armH / 2;
    const shortEnd = slotX + slotW;
    const feedX = Math.max(armLeft + 1, armRight - feed * s);
    const lTxt = `L ${f2(L)} mm`, feedTxt = `feed ${f2(feed)} mm`;
    const cutTxt = `cutout ${f2(CL)} × ${f2(CW)} mm`;
    const parts = [`length ${f2(L)} mm`, `feed tap ${f2(feed)} mm from the shorted end`, `cutout ${f2(CL)} by ${f2(CW)} mm`];
    if (Wt !== null) parts.push(`trace width ${f2(Wt)} mm`);
    if (H !== null) parts.push(`gap to ground ${f2(H)} mm`);
    const label = 'Inverted-F antenna top view: ' + parts.join(', ') + '.';
    let svg = `<svg class="st-fig" viewBox="0 0 270 160" role="img" aria-label="${esc(label)}" xmlns="http://www.w3.org/2000/svg">`;
    svg += `<title>${esc('Inverted-F antenna — ' + lTxt + ', ' + feedTxt)}</title>`;
    // L dimension over the arm.
    svg += line(armLeft, armTop - 2, armLeft, 26);
    svg += line(armRight, armTop - 2, armRight, 26);
    svg += hDim(armLeft, armRight, 24, lTxt);
    // Ground plane with the rectangular cutout.
    svg += `<rect class="st-fig-ground" x="${n(groundX)}" y="${n(groundTop)}" width="${groundW}" height="${n(groundBottom - groundTop)}" rx="2"/>`;
    svg += `<rect class="st-fig-cut" x="${n(slotX)}" y="${n(slotY)}" width="${n(slotW)}" height="${n(slotH)}" rx="1"/>`;
    // Radiating arm and the shorting strip bridging to the right slot wall.
    svg += `<rect class="st-fig-copper" x="${n(armLeft)}" y="${n(armTop)}" width="${n(armW)}" height="${n(armH)}" rx="0.8"/>`;
    if (shortEnd > armRight + 0.2) {
      svg += `<rect class="st-fig-copper" x="${n(armRight)}" y="${n(armTop)}" width="${n(shortEnd - armRight)}" height="${n(armH)}" rx="0.5"/>`;
    }
    // Feed tap marker and the offset dimension under the arm.
    svg += `<circle class="st-fig-mark" cx="${n(feedX)}" cy="${n(armMid)}" r="3.2"/>`;
    svg += `<circle class="st-fig-dot" cx="${n(feedX)}" cy="${n(armMid)}" r="1.2"/>`;
    const gap = (slotH - armH) / 2;
    if (gap > 12) {
      const dimY = slotBottom - 12;
      svg += line(feedX, armMid + 3.5, feedX, dimY);
      svg += hDim(feedX, armRight, dimY, null);
      svg += `<text class="st-fig-cap" x="${n(feedX - 4)}" y="${n(slotBottom - 2.5)}" text-anchor="end">${esc(feedTxt)}</text>`;
    }
    // Caption: H / Wt and the cutout size.
    const capX = groundX + groundW / 2;
    let capY = groundBottom + 15;
    if (H !== null || Wt !== null) {
      const bits = [];
      if (H !== null) bits.push(`H ${f2(H)} mm`);
      if (Wt !== null) bits.push(`Wt ${f2(Wt)} mm`);
      svg += `<text class="st-fig-cap" x="${n(capX)}" y="${n(capY)}" text-anchor="middle">${esc(bits.join(' · '))}</text>`;
      capY += 11;
    }
    svg += `<text class="st-fig-cap" x="${n(capX)}" y="${n(capY)}" text-anchor="middle">${esc(cutTxt)}</text>`;
    svg += '</svg>';
    return svg;
  }

  return { patchTopView, ifaTopView };
});
