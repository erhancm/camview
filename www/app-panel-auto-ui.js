'use strict';
// Panel dialog: Auto-arrange and Fill panel actions over mixed members
// (wire PanelAuto to Panel.layout). Both pack the member blocks and then
// apply the chosen positions as manual at/rot settings; Fill also picks how
// many copies of each board to include to fill the fab profile's largest
// panel.

// Shared plan context: design boxes, board data and the layout board map.
function panelAutoPrep() {
  if (!panelOn || !panelP || !panelSettings) return null;
  const boxes = panelDesignBoxes(), g = panelP.gaps;
  let bd, pick;
  try { bd = panelBoardData(); pick = bd.fids[panelSettings.fid.pick] || bd.fids[0]; } catch (e) { return null; }
  let bdMap = {};
  try { bdMap = panelLayoutBoard(bd, pick) || {}; } catch (e) { bdMap = {}; }
  return { boxes, g, bd, pick, bdMap };
}

// Gap/rail setups to compare: current one, the other rail orientation, and
// the profile's shared V-score or minimum mill gap when they differ.
function panelAutoOptionSets(g) {
  const frameLabel = { tb: 'rails top/bottom', lr: 'rails left/right', frame: 'rails on all sides', none: 'no rails' };
  const frames = [panelSettings.frame];
  if (panelSettings.frame === 'tb') frames.push('lr');
  else if (panelSettings.frame === 'lr') frames.push('tb');
  const pairs = [[g.gapX, g.gapY]];
  if (panelSettings.method === 'vcut') {
    if (g.gapX > 1e-6 || g.gapY > 1e-6) pairs.push([0, 0]);
  } else {
    const mn = Math.max(0, panelP.rules.millGapMin || 0);
    const ax = Math.max(g.gapX, mn), ay = Math.max(g.gapY, mn);
    if (Math.abs(ax - g.gapX) > 1e-6 || Math.abs(ay - g.gapY) > 1e-6) pairs.push([ax, ay]);
  }
  const fid = panelP.marks && panelP.marks.params && panelP.marks.params.fid;
  const out = [];
  for (const [gx, gy] of pairs) for (const frame of frames) {
    let sEff;
    try { sEff = Panel.normalize(Object.assign({}, panelSettings, { gapX: gx, gapY: gy, frame })); } catch (e) { continue; }
    const e = Panel.effective(sEff, panelP.rules);
    // same auto rail growth as Panel.layout when a profile-width rail carries fiducials
    if (fid && fid.sides !== 'none') {
      const fidRails = e.rail.t > 0 && e.rail.b > 0 ? ['t', 'b'] : e.rail.l > 0 && e.rail.r > 0 ? ['l', 'r'] : [];
      const need = Math.ceil(fid.edge + fid.clear / 2 - 1e-6);
      for (const k of fidRails) if (sEff.rail[k] == null && e.rail[k] < need) e.rail[k] = need;
    }
    const notes = [];
    if (Math.abs(gx - g.gapX) > 1e-6 || Math.abs(gy - g.gapY) > 1e-6) {
      notes.push(panelSettings.method === 'vcut' ? 'no board gap (shared V-score)' : `minimum mill gap ${fmtMM(gx)}/${fmtMM(gy)} mm`);
    }
    if (frame !== panelSettings.frame) notes.push(frameLabel[frame] || frame);
    out.push({
      gapX: gx, gapY: gy, frame,
      padL: e.rail.l + (e.rail.l ? e.railGap : 0),
      padB: e.rail.b + (e.rail.b ? e.railGap : 0),
      padR: e.rail.r + (e.rail.r ? e.railGap : 0),
      padT: e.rail.t + (e.rail.t ? e.railGap : 0),
      note: notes.join(', '),
    });
  }
  return out;
}

function panelAutoMemberSpecs(boxes, bdMap) {
  const out = [];
  for (const m of panelSettings.members) {
    const b = boxes[m.design];
    if (!b) return null;
    const D = bdMap[m.design];
    out.push({ id: m.id, rot: m.rot, mir: !!m.mir, bb: b, copies: m.copies, overhang: D && D.overhang ? D.overhang : null });
  }
  return out;
}

// Normalized settings for a PanelAuto plan: members at the planned positions
// and rotations, plus any copies and gap/frame option the plan chose.
function panelAutoWithPlan(plan) {
  const by = new Map(plan.placements.map(p => [p.id, p]));
  const copiesBy = new Map((plan.copies || []).map(c => [c.id, c.copies]));
  const opt = plan.option || {}, g = panelP.gaps;
  const patch = {
    members: panelSettings.members.map(m => {
      const p = by.get(m.id), c = copiesBy.get(m.id);
      return Object.assign({}, m,
        c != null ? { copies: c } : {},
        p ? { rot: p.rot, at: { x: p.x, y: p.y } } : {});
    }),
    routEnds: {}, rout: Object.assign({}, panelSettings.rout, { sectBits: {} }),
  };
  if (opt.gapX != null && Math.abs(opt.gapX - g.gapX) > 1e-9) patch.gapX = opt.gapX;
  if (opt.gapY != null && Math.abs(opt.gapY - g.gapY) > 1e-9) patch.gapY = opt.gapY;
  if (opt.frame && opt.frame !== panelSettings.frame) patch.frame = opt.frame;
  return Panel.normalize(Object.assign({}, panelSettings, patch));
}

function panelAutoErrors(Q) { return Q.findings.filter(f => f.level === 'error').length; }
function panelAutoWarns(Q) { return Q.findings.filter(f => f.level === 'warn').length; }

// Normalized finding templates (numbers stripped): adding copies repeats the
// board's own errors and warnings, but must not create a new kind of problem.
function panelAutoFindingKey(f) { return f.level + '|' + String(f.text).replace(/\d+(?:\.\d+)?/g, '#'); }
function panelAutoFindingKeys(Q) {
  return new Set(Q.findings.filter(f => f.level !== 'info').map(panelAutoFindingKey));
}
function panelAutoHasNewError(Q, baseKeys) {
  return Q.findings.some(f => f.level === 'error' && !baseKeys.has(panelAutoFindingKey(f)));
}

function panelAutoApply(plan, boxes, bd, pick, base, mode) {
  const cand = panelAutoWithPlan(plan);
  const Q = Panel.layout(boxes, cand, panelLayoutBoard(bd, pick));
  const ok = mode === 'fill'
    ? !panelAutoHasNewError(Q, base.tpl)
    : panelAutoErrors(Q) <= base.err && panelAutoWarns(Q) <= base.warn;
  return { cand, Q, ok };
}

// Pack the mixed member blocks: compare orders, quarter-turns and widths with
// PanelAuto, apply the best layout as manual at/rot positions, then re-run the
// normal layout and DRC (a layout that adds errors or warnings falls back to
// no turns).
function panelAutoArrange() {
  if (!panelOn || !panelP || !panelSettings || panelSettings.members.length < 2) return;
  const prep = panelAutoPrep();
  if (!prep) return;
  const specs = panelAutoMemberSpecs(prep.boxes, prep.bdMap);
  if (!specs) { panelAutoLayoutNote = 'Auto-arrange skipped: no board outline available.'; syncPanelUI(); return; }
  const opts = panelAutoOptionSets(prep.g);
  const g = prep.g;
  const basePadX = g.rail.l + (g.rail.l ? g.railGap : 0) + (g.rail.r ? g.railGap : 0) + g.rail.r;
  const basePadY = g.rail.b + (g.rail.b ? g.railGap : 0) + (g.rail.t ? g.railGap : 0) + g.rail.t;
  const base = { err: panelAutoErrors(panelP), warn: panelAutoWarns(panelP), tpl: panelAutoFindingKeys(panelP) };
  let chosen = null, rejected = 0;
  for (const allowRot of [true, false]) {
    const plan = PanelAuto.arrange({
      members: specs, allowRot, options: opts,
      alternatives: 8,
      gapX: g.gapX, gapY: g.gapY, padX: basePadX, padY: basePadY,
      method: panelSettings.method, panelMin: panelP.rules.panelMin, panelMax: panelP.rules.panelMax,
    });
    if (!plan) continue;
    const plans = [plan].concat(plan.alternatives || []);
    for (let i = 0; i < plans.length; i++) {
      let res;
      try { res = panelAutoApply(plans[i], prep.boxes, prep.bd, prep.pick, base, 'arrange'); } catch (e) { rejected++; continue; }
      if (res.ok) { chosen = { plan: plans[i], cand: res.cand, alternate: i }; break; }
      rejected++;
    }
    if (chosen) break;
  }
  if (!chosen) {
    panelAutoLayoutNote = rejected ? 'Auto-arrange skipped: every compact layout added a design-rule error or warning to the current state.' : 'Auto-arrange skipped: no board outline available.';
    syncPanelUI();
    return;
  }
  panelSettings = chosen.cand;
  panelAutoLayoutNote = 'Auto-arranged' + (chosen.alternate ? ' (alternative layout)' : '') + ': ' + chosen.plan.reason + '. Drag a board to adjust it.';
  relayoutPanel(true);
}

// Fill the fab profile's largest panel: PanelAuto.fill picks how many copies
// of each board type fit, then places them. Errors must not rise; warnings can
// scale with the extra copies.
function panelAutoFill() {
  if (!panelOn || !panelP || !panelSettings || !panelSettings.members.length) return;
  const prep = panelAutoPrep();
  if (!prep) return;
  const specs = panelAutoMemberSpecs(prep.boxes, prep.bdMap);
  if (!specs) { panelAutoLayoutNote = 'Fill panel skipped: no board outline available.'; syncPanelUI(); return; }
  const opts = panelAutoOptionSets(prep.g);
  const g = prep.g;
  const basePadX = g.rail.l + (g.rail.l ? g.railGap : 0) + (g.rail.r ? g.railGap : 0) + g.rail.r;
  const basePadY = g.rail.b + (g.rail.b ? g.railGap : 0) + (g.rail.t ? g.railGap : 0) + g.rail.t;
  const base = { err: panelAutoErrors(panelP), warn: panelAutoWarns(panelP), tpl: panelAutoFindingKeys(panelP) };
  let chosen = null, rejected = 0;
  for (const allowRot of [true, false]) {
    const plan = PanelAuto.fill({
      members: specs, allowRot, options: opts,
      alternatives: 8,
      gapX: g.gapX, gapY: g.gapY, padX: basePadX, padY: basePadY,
      method: panelSettings.method, panelMin: panelP.rules.panelMin, panelMax: panelP.rules.panelMax,
    });
    if (!plan) continue;
    const plans = [plan].concat(plan.alternatives || []);
    for (let i = 0; i < plans.length; i++) {
      let res;
      try { res = panelAutoApply(plans[i], prep.boxes, prep.bd, prep.pick, base, 'fill'); } catch (e) { rejected++; continue; }
      if (res.ok) { chosen = { plan: plans[i], cand: res.cand, alternate: i }; break; }
      rejected++;
    }
    if (chosen) break;
  }
  if (!chosen) {
    panelAutoLayoutNote = rejected ? 'Fill panel skipped: every filled layout added a design-rule error to the current state.' : 'Fill panel skipped: no board outline available, or the fab maximum panel is too small for one copy of every board.';
    syncPanelUI();
    return;
  }
  const names = new Map(panelSettings.members.map(m => [m.id, m.design === 'primary' ? 'this board' : (panelDesignTitle(m.design) || m.design)]));
  const label = chosen.plan.copies.map(c => `${c.copies} × ${names.get(c.id) || c.id}`).join(' + ');
  panelSettings = chosen.cand;
  panelAutoLayoutNote = 'Filled panel' + (chosen.alternate ? ' (alternative layout)' : '') + ': ' + label + ' · ' + chosen.plan.reason + '. Drag a board to adjust it.';
  relayoutPanel(true);
}
