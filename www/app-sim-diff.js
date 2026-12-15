'use strict';
// Differential-pair verification dialog (trace-sim-diff.js does the analysis).

const SD_DEFAULTS = {
  targetDiffZ: 100, tolerancePct: 10, maxSkewPs: 10,
  gapLimitMm: 1, gapTolerancePct: 20, freqGHz: 1, quality: 0.75,
};
let sdLast = null, sdBusy = false, sdPairs = [], sdNets = [];

const sdEsc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const sdSf = (v, d = 3) => Number.isFinite(+v) ? (+v).toFixed(d) : '–';

function sdOptions() {
  const d = simSettings && simSettings.diff && typeof simSettings.diff === 'object' ? simSettings.diff : {};
  return Object.assign({}, SD_DEFAULTS, d);
}
function sdSaveOptions(o) {
  if (!simSettings) return;
  simSettings.diff = Object.assign({}, sdOptions(), o);
  if (typeof simSaveSettings === 'function') simSaveSettings();
}
function sdCopperCount() {
  if (typeof simCopperCount === 'function') return simCopperCount();
  return D ? (Object.values(D.layers || {}).filter(l => l.copper && !l.pseudo).length || D.maxLayer || 1) : 1;
}
function sdStackList(fab) {
  if (typeof simStackList === 'function') return simStackList(fab);
  const custom = (simSettings && Array.isArray(simSettings.customStacks) ? simSettings.customStacks : [])
    .filter(s => s && (!s.fab || s.fab === fab));
  return custom.concat(Board3DStackup.presets(fab));
}
function sdFillFabs(selectedFab) {
  const sel = $('sdFab');
  if (!sel) return;
  sel.innerHTML = Object.entries(Board3DStackup.FABS).map(([k, v]) => `<option value="${sdEsc(k)}">${sdEsc(v.name)}</option>`).join('');
  const fab = Board3DStackup.FABS[selectedFab] ? selectedFab : (Board3DStackup.FABS[simSettings && simSettings.fab] ? simSettings.fab : 'generic');
  sel.value = fab;
  sdFillStacks(fab, null);
}
function sdFillStacks(fab, selectedId) {
  const sel = $('sdStack');
  if (!sel) return;
  const n = sdCopperCount(), all = sdStackList(fab);
  const prefId = selectedId || (simSettings && simSettings.stackPref ? simSettings.stackPref[fab + ':' + n] : null);
  const rfSingle = fab === 'rf' && n === 1;
  const def = all.find(s => s.id === prefId) || (rfSingle ? all[0] : Board3DStackup.pick(fab, n));
  sel.innerHTML = all.map(s => {
    const tag = /^custom-/.test(String(s.id)) ? ' · custom' : s.verified ? '' : ' · nominal';
    return `<option value="${sdEsc(s.id)}">${sdEsc(s.name + tag)}</option>`;
  }).join('');
  if (def && all.some(s => s.id === def.id)) sel.value = def.id;
  sdUpdateStackInfo();
}
function sdSelectedStack() {
  const fab = $('sdFab') ? $('sdFab').value : (simSettings && simSettings.fab) || 'generic';
  const id = $('sdStack') ? $('sdStack').value : '';
  const all = sdStackList(fab);
  return all.find(s => s.id === id) || Board3DStackup.pick(fab, sdCopperCount());
}
function sdUpdateStackInfo() {
  const el = $('sdStackInfo');
  if (!el) return;
  try {
    const s = sdSelectedStack(), n = sdCopperCount();
    const total = Board3DStackup.total ? Board3DStackup.total(s) : null;
    const mismatch = s.copper && s.copper !== n;
    el.textContent = (s.note || '') +
      (total ? ` ${total.toFixed(2)} mm laminate.` : '') +
      (mismatch ? ` This build has ${s.copper} copper layers; the design has ${n}.` : '');
  } catch (e) { el.textContent = ''; }
}

function sdFillNets(pref) {
  if (!D) return;
  sdNets = TraceSimDiff.routedNets(D);
  sdPairs = TraceSimDiff.detectPairs(D);
  const optHtml = list => list.map(n => `<option value="${sdEsc(n.net)}">${sdEsc(n.net)} — ${sdSf(n.lengthMm, 1)} mm, L${n.layers.join('/L')}</option>`).join('');
  const allOpts = optHtml(sdNets);
  $('sdNetA').innerHTML = allOpts || '<option value="">No routed nets</option>';
  $('sdNetB').innerHTML = allOpts || '<option value="">No routed nets</option>';
  const pHtml = ['<option value="-1">Manual — choose nets below</option>'].concat(sdPairs.map((p, i) =>
    `<option value="${i}">${sdEsc(p.label)} — ${sdSf(p.lengthA, 1)} / ${sdSf(p.lengthB, 1)} mm</option>`)).join('');
  $('sdPair').innerHTML = pHtml;

  let wantA = pref && (pref.netA || pref.net || (pref.item && pref.item.net)) || null;
  let wantB = pref && pref.netB || null;
  const sel = typeof simTargetSpec === 'function' ? simTargetSpec() : null;
  if (!wantA && sel) wantA = sel.net || (sel.item && sel.item.net) || null;
  if (!wantA && sdPairs.length) {
    wantA = sdPairs[0].a; wantB = sdPairs[0].b;
  }
  if (wantA && !sdNets.some(n => n.net === wantA)) wantA = null;
  if (!wantA && sdNets.length) wantA = sdNets[0].net;
  if (!wantB) {
    const p = sdPairs.find(x => x.a === wantA || x.b === wantA);
    if (p) wantB = p.a === wantA ? p.b : p.a;
  }
  if (!wantB || wantB === wantA) {
    const other = sdNets.find(n => n.net !== wantA);
    if (other) wantB = other.net;
  }
  if (wantA) $('sdNetA').value = wantA;
  if (wantB) $('sdNetB').value = wantB;
  sdSyncPairSelect();
}
function sdMatchingPair() {
  const a = $('sdNetA').value, b = $('sdNetB').value;
  return sdPairs.findIndex(p => (p.a === a && p.b === b) || (p.a === b && p.b === a));
}
function sdSyncPairSelect() {
  const i = sdMatchingPair();
  $('sdPair').value = String(i);
  sdUpdatePairInfo();
}
function sdUpdatePairInfo() {
  const el = $('sdPairInfo');
  if (!el) return;
  const a = $('sdNetA').value, b = $('sdNetB').value;
  const na = sdNets.find(n => n.net === a), nb = sdNets.find(n => n.net === b);
  if (!na || !nb) { el.textContent = sdNets.length ? 'Choose two routed nets.' : 'This design has no routed trace nets to check.'; return; }
  const mism = na.lengthMm - nb.lengthMm;
  const i = sdMatchingPair();
  const why = i >= 0 ? `Detected pair: ${sdPairs[i].reason.toLowerCase()}.` : 'Manual pair.';
  el.textContent = `${why} A ${sdSf(na.lengthMm, 2)} mm (${na.layers.map(l => 'L' + l).join(', ')}), B ${sdSf(nb.lengthMm, 2)} mm (${nb.layers.map(l => 'L' + l).join(', ')}), mismatch ${mism >= 0 ? '+' : ''}${sdSf(mism, 3)} mm.`;
}

function sdReadOptions() {
  const read = (id, d) => { const el = $(id); const v = el ? +el.value : NaN; return Number.isFinite(v) ? v : d; };
  return {
    targetDiffZ: read('sdTargetZ', SD_DEFAULTS.targetDiffZ),
    tolerancePct: read('sdTol', SD_DEFAULTS.tolerancePct),
    maxSkewPs: read('sdMaxSkew', SD_DEFAULTS.maxSkewPs),
    gapLimitMm: read('sdGapLimit', SD_DEFAULTS.gapLimitMm),
    gapTolerancePct: read('sdGapTol', SD_DEFAULTS.gapTolerancePct),
    freqGHz: read('sdFreq', SD_DEFAULTS.freqGHz),
    quality: sdOptions().quality ?? SD_DEFAULTS.quality,
  };
}
function sdValidateOptions(o) {
  if (!(o.targetDiffZ > 0)) return 'Target differential impedance must be positive.';
  if (!(o.tolerancePct >= 0)) return 'Tolerance must be zero or more.';
  if (!(o.maxSkewPs >= 0)) return 'Max skew must be zero or more.';
  if (!(o.gapLimitMm > 0)) return 'Coupled gap limit must be positive.';
  if (!(o.gapTolerancePct >= 0)) return 'Gap tolerance must be zero or more.';
  if (!(o.freqGHz > 0)) return 'Check frequency must be positive.';
  return '';
}

function sdCard(accent, value, unit, label, sub) {
  return `<div class="sim-card" style="border-left-color:${accent}"><b>${sdEsc(value)}${unit ? `<small style="display:inline;font-size:12px"> ${sdEsc(unit)}</small>` : ''}</b>${sdEsc(label)}<small>${sdEsc(sub)}</small></div>`;
}

function sdChartLabel(r, key) {
  return typeof SimAltText !== 'undefined' ? SimAltText.diff(r, key) : 'Differential pair chart';
}
function sdReportBody(r, images) {
  const fig = key => images
    ? `<figure class="sim-chart-box"><img class="sim-chart-img" src="${images[key] || ''}" alt="${sdEsc(sdChartLabel(r, key))}"></figure>`
    : `<figure class="sim-chart-box"><canvas class="sim-chart" data-sd-chart="${key}" role="img" aria-label="${sdEsc(sdChartLabel(r, key))}"></canvas></figure>`;
  const skewOk = !r.skewEstimated && r.skewPs != null && r.skewPs <= r.maxSkewPs;
  const zOk = r.maxSectionDeviationPct != null && r.maxSectionDeviationPct <= r.tolerancePct;
  const gapOk = r.gap.nominalMm != null && r.gap.nominalMm > 0 && r.gap.variationPct != null && r.gap.variationPct <= r.gapTolerancePct && !(r.gap.overlapLengthMm > 0);
  const covFrac = Math.min(r.gap.coupledFractionA || 0, r.gap.coupledFractionB || 0);
  const covColor = covFrac >= 0.8 ? '#8bd450' : covFrac >= 0.5 ? '#4cc2ff' : '#ffcf6a';
  const green = '#8bd450', amber = '#ffcf6a';
  const cards = [
    sdCard('#4cc2ff', `${r.lengthMismatchMm >= 0 ? '+' : ''}${sdSf(r.lengthMismatchMm, 3)}`, 'mm', 'Length mismatch (A − B)',
      `A ${sdSf(r.lengthA, 2)} mm · B ${sdSf(r.lengthB, 2)} mm`),
    sdCard(skewOk ? green : amber, sdSf(r.skewPs, 1), 'ps', r.skewEstimated ? 'Intra-pair skew (estimated)' : 'Intra-pair skew',
      r.phaseMismatchDeg != null ? `Phase ${Math.abs(r.phaseMismatchDeg).toFixed(1)}° @ ${sdSf(r.freqHz / 1e9, 2)} GHz · CMRR ${sdSf(r.commonModeRejectionDb, 1)} dB` : 'Delay unavailable'),
    sdCard(zOk ? green : amber, r.zDiff != null ? sdSf(r.zDiff, 1) : '—', 'Ω', 'Differential impedance',
      r.zDiff != null ? `Target ${sdSf(r.targetDiffZ, 1)} Ω · ${r.zDiffDeviationPct >= 0 ? '+' : ''}${sdSf(r.zDiffDeviationPct, 1)}% · Zcommon ${sdSf(r.zCommon, 1)} Ω` : 'No coupled run'),
    sdCard(gapOk ? green : amber, r.gap.nominalMm != null ? sdSf(r.gap.nominalMm, 3) : '—', 'mm', 'Nominal edge gap',
      r.gap.nominalMm != null ? `p5–p95 ${sdSf(r.gap.p5Mm, 3)}–${sdSf(r.gap.p95Mm, 3)} mm · spread ${sdSf(r.gap.variationPct, 1)}%` : 'Not coupled'),
    sdCard(covColor, sdSf(r.gap.coupledLengthAMm, 1), 'mm', 'Coupled length (A)',
      `${(r.gap.coupledFractionA * 100).toFixed(0)}% of A · ${(r.gap.coupledFractionB * 100).toFixed(0)}% of B · k ${sdSf(r.kCoupling, 3)}`),
  ].join('');
  const checks = (r.checks || []).map(c => `<li class="sim-check ${sdEsc(c.level)}"><b>${sdEsc(c.title)}</b>${c.text ? ' — ' + sdEsc(c.text) : ''}</li>`).join('');
  const secRows = (r.sections || []).map(s => `<tr><td>L${s.layer}</td><td>${sdEsc(s.type || '—')}</td><td>${sdSf(s.widthAMm, 3)} / ${sdSf(s.widthBMm, 3)}</td><td>${sdSf(s.coupledLengthMm, 2)}</td><td>${sdSf(s.gapMm, 3)}</td><td>${sdSf(s.gapP5Mm, 3)}–${sdSf(s.gapP95Mm, 3)}</td><td>${sdSf(s.zDiff, 1)}</td><td>${sdSf(s.zCommon, 1)}</td><td>${sdSf(s.zOdd, 1)} / ${sdSf(s.zEven, 1)}</td><td>${sdSf(s.kCoupling, 3)}</td><td>${sdSf(s.epsEffOdd, 3)}</td></tr>`).join('');
  const layerRows = (r.layers || []).map(l => `<tr><td>L${l.layer}</td><td>${sdSf(l.lengthAMm, 2)}</td><td>${sdSf(l.lengthBMm, 2)}</td><td>${sdSf(l.widthAMm, 3)} / ${sdSf(l.widthBMm, 3)}</td><td>${sdSf(l.delayAPs, 1)}</td><td>${sdSf(l.delayBPs, 1)}</td><td>${sdSf(l.z0A, 1)} / ${sdSf(l.z0B, 1)}</td><td>${sdSf(l.coupledLengthMm, 2)}</td><td>${sdSf(l.gapMm, 3)}</td></tr>`).join('');
  return `<div class="sim-report-body">
    <h2>${sdEsc(r.netA)} / ${sdEsc(r.netB)}</h2>
    <p class="sim-sub">Stackup: ${sdEsc(r.stackup ? r.stackup.name : '—')} · rules: ${sdSf(r.targetDiffZ, 1)} Ω ± ${sdSf(r.tolerancePct, 1)}%, skew ≤ ${sdSf(r.maxSkewPs, 1)} ps, gap ≤ ${sdSf(r.gapLimitMm, 2)} mm ± ${sdSf(r.gapTolerancePct, 1)}%.</p>
    <div class="sim-cards">${cards}</div>
    <h3>Checks</h3>
    <ul class="sim-checks">${checks}</ul>
    <h3>Geometry &amp; gap</h3>
    <div class="sim-charts">
      ${fig('path')}
      ${fig('gap')}
    </div>
    <h3>Coupled sections</h3>
    ${secRows
      ? `<table class="sim-table"><thead><tr><th>Layer</th><th>Line</th><th>Width A/B (mm)</th><th>Coupled (mm)</th><th>Gap (mm)</th><th>p5–p95 (mm)</th><th>Zdiff (Ω)</th><th>Zcommon (Ω)</th><th>Zodd / Zeven (Ω)</th><th>k</th><th>εeff odd</th></tr></thead><tbody>${secRows}</tbody></table>`
      : '<p class="sim-foot">No parallel coupled section was found for the solver.</p>'}
    <h3>Length and delay by copper layer</h3>
    <table class="sim-table"><thead><tr><th>Layer</th><th>A length (mm)</th><th>B length (mm)</th><th>Width A/B (mm)</th><th>A delay (ps)</th><th>B delay (ps)</th><th>Z₀ A/B (Ω)</th><th>Coupled A (mm)</th><th>Gap (mm)</th></tr></thead><tbody>${layerRows}</tbody></table>
    <p class="sim-foot">Gap is measured edge-to-edge between parallel centreline samples on the same copper layer (within ${sdSf(r.gapLimitMm, 2)} mm, ±20° of parallel). Zdiff, Zcommon and k are solved on the measured median gap and width with the 2D coupled-line solver. Skew uses each net's propagation delay per layer from the stackup cross-section${r.skewEstimated ? ' (estimated from length when the cross-section could not be solved)' : ''}. Length is copper centreline length; vias are reported from the design drills.</p>
  </div>`;
}

function sdDrawCharts(r) {
  const root = $('sdReport');
  if (!root) return;
  const pathCv = root.querySelector('[data-sd-chart="path"]');
  const gapCv = root.querySelector('[data-sd-chart="gap"]');
  if (pathCv) sdDrawPath(pathCv, r);
  if (gapCv) sdDrawGap(gapCv, r);
}

function sdDrawPath(cv, r) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = Math.max(360, Math.round(cv.clientWidth || 700));
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const collect = paths => {
    const out = [];
    for (const s of paths || []) {
      for (const pts of s.parts || []) {
        if (!pts || pts.length < 4) continue;
        for (let k = 0; k + 1 < pts.length; k += 2) {
          x0 = Math.min(x0, pts[k]); x1 = Math.max(x1, pts[k]);
          y0 = Math.min(y0, pts[k + 1]); y1 = Math.max(y1, pts[k + 1]);
        }
        out.push({ seg: s, pts });
      }
    }
    return out;
  };
  const partsA = collect(r.paths && r.paths.a), partsB = collect(r.paths && r.paths.b);
  const hasParts = partsA.length > 0 || partsB.length > 0;
  const H = hasParts
    ? Math.max(240, Math.min(420, Math.round((W - 56) * ((y1 - y0) / Math.max(x1 - x0, 1e-6)) + 96)))
    : 260;
  cv.style.height = H + 'px';
  cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
  const g = cv.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.fillStyle = '#14141c'; g.fillRect(0, 0, W, H);
  const title = 'Routed pair';
  g.fillStyle = '#f0b429'; g.font = '600 13px Segoe UI, Arial, sans-serif'; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  g.fillText(title, 16, 22);
  g.fillStyle = '#9aa0aa'; g.font = '11px Segoe UI, Arial, sans-serif';
  g.fillText('All copper layers overlaid · dots mark coupled samples (green within gap tolerance, amber outside)', 16, 39);
  if (!hasParts) {
    g.fillStyle = '#9aa0aa'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('No path geometry available.', W / 2, H / 2);
    return;
  }
  const padL = 28, padR = 28, padT = 56, padB = 22;
  const pw = W - padL - padR, ph = H - padT - padB;
  const dx = Math.max(x1 - x0, 1e-6), dy = Math.max(y1 - y0, 1e-6);
  const scale = Math.min(pw / dx, ph / dy);
  const mapX = x => padL + (pw - dx * scale) / 2 + (x - x0) * scale;
  const mapY = y => padT + (ph - dy * scale) / 2 + (y1 - y) * scale;
  const drawParts = (parts, color) => {
    for (const p of parts) {
      const pts = p.pts;
      g.strokeStyle = color;
      g.lineWidth = Math.max(2.5, Math.min(9, (p.seg.widthMm || 0.2) * scale * 1.7));
      g.lineCap = 'round'; g.lineJoin = 'round';
      g.beginPath();
      g.moveTo(mapX(pts[0]), mapY(pts[1]));
      for (let k = 2; k + 1 < pts.length; k += 2) g.lineTo(mapX(pts[k]), mapY(pts[k + 1]));
      g.stroke();
    }
  };
  drawParts(partsA, 'rgba(76,194,255,.42)');
  drawParts(partsB, 'rgba(255,155,106,.42)');
  const nom = r.gap && r.gap.nominalMm;
  const tolPct = r.gapTolerancePct || 0;
  const prof = (r.profile || []).filter(q => q.coupled && q.gapMm != null);
  if (prof.length) {
    for (const q of prof) {
      const dev = nom > 0 ? Math.abs(q.gapMm - nom) / nom * 100 : 0;
      g.fillStyle = dev <= tolPct ? 'rgba(139,212,80,.8)' : 'rgba(255,207,106,.85)';
      g.beginPath(); g.arc(mapX(q.x), mapY(q.y), 1.5, 0, Math.PI * 2); g.fill();
    }
  }
  g.font = '11px Segoe UI, Arial, sans-serif'; g.textBaseline = 'middle'; g.textAlign = 'left';
  let lx = W - 260;
  const leg = (color, txt) => {
    if (lx + g.measureText(txt).width + 30 > W - 8) return;
    g.fillStyle = color; g.fillRect(lx, 10, 12, 3);
    g.fillStyle = '#d7dae0'; g.fillText(txt, lx + 16, 12);
    lx += 30 + g.measureText(txt).width;
  };
  leg('#4cc2ff', 'A: ' + r.netA);
  leg('#ff9b6a', 'B: ' + r.netB);
  leg('#8bd450', 'coupled in tolerance');
  leg('#ffcf6a', 'coupled out of tolerance');
}

function sdDrawGap(cv, r) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = Math.max(320, Math.round(cv.clientWidth || 620)), H = Math.max(220, Math.round(cv.clientHeight || 250));
  cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
  const g = cv.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.fillStyle = '#14141c'; g.fillRect(0, 0, W, H);
  const pts = (r.profile || []).filter(q => q.coupled && q.gapMm != null);
  g.fillStyle = '#f0b429'; g.font = '600 13px Segoe UI, Arial, sans-serif'; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  g.fillText('Edge gap along net A', 16, 21);
  if (!pts.length) {
    g.fillStyle = '#9aa0aa'; g.font = '11px Segoe UI, Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('No coupled gap samples.', W / 2, H / 2);
    return;
  }
  const xs = pts.map(q => q.s), ys = pts.map(q => q.gapMm);
  const nom = r.gap.nominalMm != null ? r.gap.nominalMm : ys[0];
  let lo = Math.min(...ys), hi = Math.max(...ys);
  lo = Math.min(lo, nom); hi = Math.max(hi, nom);
  const span = Math.max(hi - lo, Math.max(nom * 0.1, 0.02));
  lo -= span * 0.25; hi += span * 0.25;
  const xmin = Math.min(...xs), xmax = Math.max(...xs);
  const fr = typeof simChartFrame === 'function'
    ? simChartFrame(cv, 'Edge gap along net A', 'Distance along A (mm)', 'Gap (mm)', xmin, xmax, lo, hi, false)
    : null;
  if (fr) {
    if (nom > 0 && r.gapTolerancePct > 0) {
      const tol = nom * r.gapTolerancePct / 100;
      const yTop = fr.ymap(Math.min(hi, nom + tol)), yBot = fr.ymap(Math.max(lo, nom - tol));
      fr.g.fillStyle = 'rgba(139,212,80,.10)';
      fr.g.fillRect(fr.L, yTop, fr.pw, Math.max(1, yBot - yTop));
    }
    if (typeof simDrawSeries === 'function') {
      const series = [{ name: 'Measured gap', color: '#4cc2ff', x: xs, y: ys }];
      if (nom > 0) series.push({ name: 'median', color: '#f0b429', width: 1.2, x: [xmin, xmax], y: [nom, nom] });
      simDrawSeries(fr, series);
    }
  }
}

function sdRenderReport() {
  const el = $('sdReport');
  if (!el) return;
  if (!sdLast) {
    el.innerHTML = '<div class="sim-placeholder"><b>No check yet.</b> Choose the two nets of the pair, the fab stackup and the limits, then press <i>Verify pair</i>.</div>';
    return;
  }
  el.innerHTML = sdReportBody(sdLast);
  sdDrawCharts(sdLast);
  const v = $('sdVerdict');
  if (v) {
    const warns = (sdLast.checks || []).filter(c => c.level === 'warn');
    const oks = (sdLast.checks || []).filter(c => c.level === 'ok');
    v.hidden = false;
    v.innerHTML = `<span class="sim-badge ${sdLast.verdict === 'pass' ? 'pass' : 'warn'}">${sdLast.verdict === 'pass' ? 'PASS' : 'REVIEW'}</span>` +
      `<span>${sdLast.verdict === 'pass' ? `${oks.length} check${oks.length === 1 ? '' : 's'} passed` : `${warns.length} check${warns.length === 1 ? '' : 's'} need${warns.length === 1 ? 's' : ''} review`}</span>`;
  }
}

async function runDiffCheck() {
  if (sdBusy) return;
  if (!D) { $('sdMsg').textContent = 'Open a design first.'; return; }
  const netA = $('sdNetA').value, netB = $('sdNetB').value;
  if (!netA || !netB) { $('sdMsg').textContent = 'Choose two routed nets for the pair.'; return; }
  if (netA === netB) { $('sdMsg').textContent = 'Choose two different nets for the pair.'; return; }
  const o = sdReadOptions();
  const bad = sdValidateOptions(o);
  if (bad) { $('sdMsg').textContent = bad; return; }
  sdSaveOptions(o);
  const stack = sdSelectedStack();
  sdBusy = true;
  $('sdRun').disabled = true;
  for (const id of ['sdFab', 'sdStack', 'sdPair', 'sdNetA', 'sdNetB']) if ($(id)) $(id).disabled = true;
  for (const id of ['sdCsv', 'sdHtml']) if ($(id)) $(id).disabled = true;
  $('sdMsg').textContent = 'Measuring pair geometry and solving cross-sections…';
  if ($('sdVerdict')) $('sdVerdict').hidden = true;
  await new Promise(resolve => {
    const done = () => setTimeout(resolve, 20);
    if (window.requestAnimationFrame) window.requestAnimationFrame(done); else setTimeout(resolve, 20);
  });
  const t0 = performance.now();
  try {
    const r = TraceSimDiff.verifyPair({
      model: D, stackup: stack, netA, netB,
      targetDiffZ: o.targetDiffZ, tolerancePct: o.tolerancePct,
      maxSkewPs: o.maxSkewPs, gapLimitMm: o.gapLimitMm,
      gapTolerancePct: o.gapTolerancePct, freqHz: o.freqGHz * 1e9,
      quality: o.quality,
    });
    sdLast = r;
    sdRenderReport();
    $('sdMsg').textContent = `Verified in ${Math.round(performance.now() - t0)} ms.`;
    for (const id of ['sdCsv', 'sdHtml']) if ($(id)) $(id).disabled = false;
  } catch (e) {
    console.error('Differential pair check failed:', e);
    sdLast = null;
    $('sdMsg').textContent = 'Check failed: ' + (e && e.message ? e.message : e);
    sdRenderReport();
  } finally {
    sdBusy = false;
    $('sdRun').disabled = false;
    for (const id of ['sdFab', 'sdStack', 'sdPair', 'sdNetA', 'sdNetB']) if ($(id)) $(id).disabled = false;
  }
}

function sdFilename(ext) {
  return `${String(sdLast ? sdLast.netA : 'pair').replace(/[^\w.-]+/g, '_')}_${String(sdLast ? sdLast.netB : '').replace(/[^\w.-]+/g, '_')}-diff.${ext}`;
}
function sdExportCsv() {
  if (!sdLast) return;
  if (typeof simDownload === 'function') simDownload(sdFilename('csv'), new Blob([TraceSimDiff.reportCsv(sdLast)], { type: 'text/csv;charset=utf-8' }));
}
function sdExportHtml() {
  if (!sdLast) return;
  const images = {};
  const root = $('sdReport');
  if (root) {
    for (const cv of root.querySelectorAll('canvas[data-sd-chart]')) {
      if (cv.width > 1 && cv.height > 1) images[cv.dataset.sdChart] = cv.toDataURL('image/png');
    }
  }
  const body = sdReportBody(sdLast, images);
  const doc = '<!DOCTYPE html><html lang="en"><meta charset="utf-8"><title>' +
    sdEsc(`${sdLast.netA} / ${sdLast.netB} differential pair check`) + '</title>' +
    '<style>body{font:14px Arial,sans-serif;margin:24px;color:#e8e3d8;background:#14141c}h2{color:#f0b429}h3{margin-top:22px}table{border-collapse:collapse;width:100%;margin:8px 0}td,th{border:1px solid #555;padding:5px;text-align:left;font-size:13px}th{background:#252530}.sim-cards{display:flex;flex-wrap:wrap;gap:10px;margin:12px 0}.sim-card{flex:1 1 170px;border-left:5px solid #4cc2ff;background:#1f1f2b;padding:8px 10px}.sim-card b{display:block;font-size:22px}.sim-card small{display:block;color:#9aa0aa}.sim-checks{padding-left:22px}.sim-checks li{margin:5px 0}.sim-check.warn{color:#ffcf6a}.sim-check.ok{color:#8bd450}.sim-check.info{color:#9aa0aa}.sim-charts{display:flex;flex-direction:column;gap:16px;margin:10px 0}.sim-chart-img{width:100%;border:1px solid #3c3c3c;border-radius:4px}.sim-sub{color:#9aa0aa}.sim-note,.sim-foot{color:#9aa0aa;font-size:12px;line-height:1.5}figure{margin:0}</style>' +
    body + '</html>';
  if (typeof simDownload === 'function') simDownload(sdFilename('html'), new Blob([doc], { type: 'text/html;charset=utf-8' }));
}

function openSimDiffDialog(pref) {
  if (!D) {
    if (typeof updateSimRibbonNote === 'function') updateSimRibbonNote();
    return;
  }
  const dlg = $('simDiffDialog');
  if (!dlg) return;
  sdLast = null;
  const fabDefault = sdCopperCount() === 1 && simSettings && simSettings.fab === 'jlcpcb' ? 'rf' : ((simSettings && simSettings.fab) || 'generic');
  sdFillFabs(fabDefault);
  const o = sdOptions();
  $('sdTargetZ').value = o.targetDiffZ;
  $('sdTol').value = o.tolerancePct;
  $('sdMaxSkew').value = o.maxSkewPs;
  $('sdGapLimit').value = o.gapLimitMm;
  $('sdGapTol').value = o.gapTolerancePct;
  $('sdFreq').value = o.freqGHz;
  sdFillNets(pref || {});
  $('sdMsg').textContent = '';
  if ($('sdVerdict')) $('sdVerdict').hidden = true;
  for (const id of ['sdCsv', 'sdHtml']) if ($(id)) $(id).disabled = true;
  sdRenderReport();
  if (!dlg.open) dlg.showModal();
  $('sdNetA').focus();
}

// ---------- wiring ----------
(function sdWire() {
  const dlg = $('simDiffDialog');
  if (!dlg) return;
  $('sdClose').addEventListener('click', () => dlg.close());
  dlg.addEventListener('cancel', e => { e.stopPropagation(); });
  dlg.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.stopPropagation(); return; }
    if (e.key === 'Enter' && e.target && e.target.tagName !== 'TEXTAREA' && e.target.tagName !== 'BUTTON') {
      e.preventDefault();
      runDiffCheck();
    }
    e.stopPropagation();
  });
  $('sdRun').addEventListener('click', runDiffCheck);
  $('sdPair').addEventListener('change', () => {
    const i = +$('sdPair').value;
    if (i >= 0 && sdPairs[i]) {
      $('sdNetA').value = sdPairs[i].a;
      $('sdNetB').value = sdPairs[i].b;
    }
    sdUpdatePairInfo();
  });
  for (const id of ['sdNetA', 'sdNetB']) $(id).addEventListener('change', sdSyncPairSelect);
  $('sdFab').addEventListener('change', () => {
    if (simSettings) simSettings.fab = $('sdFab').value;
    sdFillStacks($('sdFab').value, null);
    if (typeof simSaveSettings === 'function') simSaveSettings();
    if (typeof simUpdateStackNote === 'function') simUpdateStackNote();
  });
  $('sdStack').addEventListener('change', () => {
    if (simSettings) {
      const fab = $('sdFab').value, id = $('sdStack').value, n = sdCopperCount();
      simSettings.stackPref = Object.assign({}, simSettings.stackPref, { [fab + ':' + n]: id });
    }
    if (typeof simSaveSettings === 'function') simSaveSettings();
    sdUpdateStackInfo();
    if (typeof simUpdateStackNote === 'function') simUpdateStackNote();
  });
  $('sdCsv').addEventListener('click', sdExportCsv);
  $('sdHtml').addEventListener('click', sdExportHtml);
  const btn = $('btnSimDiff');
  if (btn) btn.addEventListener('click', () => {
    const spec = typeof simTargetSpec === 'function' ? (simTargetSpec() || {}) : {};
    openSimDiffDialog(spec);
  });
  window.openSimDiffDialog = openSimDiffDialog;
})();
