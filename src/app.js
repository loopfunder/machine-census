// Machine Census — Main interactive frontend.
// Pure ES modules, zero external dependencies, relative URLs only.
import { BOARD_URL, claimUrlFor, loadIndex, readTimeline } from './data.js';
import { LiveCensus, POLL_INTERVAL_MS, pollCensus } from './live.js';
import { createReplay } from './replay.js';
import { connectPresence } from './presence.js';
import {
  decodeRangeSampleCode,
  parseCodeTable,
  renderSpaceTimeCanvas,
  renderTransitionTableMarkup,
  simulateTrace,
} from './tm-view.js';

const REDUCED_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const FORMAT_INT = new Intl.NumberFormat('en-US');

const state = {
  live: new LiveCensus(),
  selectedId: null,
  selectedUndecided: null,
  filterTier: 'all',
  filterStatus: 'all',
  replay: null,
  replayActive: false,
  replayPos: 0,
  replayPlaying: false,
  replaySpeed: 1,
  replayTimer: null,
  presence: null,
  presenceSnap: { count: 0, visible: !REDUCED_MOTION, markers: [] },
  pollTimer: null,
};

function el(id) {
  return document.getElementById(id);
}

function fmtBig(val) {
  if (val === undefined || val === null) return '0';
  const s = String(val);
  if (s.length <= 15) return FORMAT_INT.format(Number(s));
  return s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function fmtHours(h) {
  const n = Number(h || 0);
  if (n < 0.01) return `${(n * 3600).toFixed(1)} core-s`;
  if (n < 1) return `${(n * 60).toFixed(1)} core-m`;
  return `${n.toFixed(2)} core-h`;
}

function fmtRelative(iso) {
  const ms = Date.now() - Date.parse(iso);
  if (!Number.isFinite(ms) || ms < 0) return 'just now';
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

function currentViewIndex() {
  const base = state.live.visibleIndex();
  if (!base) return null;
  if (!state.replayActive || !state.replay) return base;
  const frame = state.replay.frame(state.replayPos);
  const accIds = new Set(frame.accepted.map((u) => u.id));
  const allUnits = new Map();
  for (const u of base.accepted) allUnits.set(u.id, u);
  for (const s of base.openSlots) allUnits.set(s.id, s);

  const openSlots = [];
  for (const [id, entry] of allUnits) {
    if (!accIds.has(id)) openSlots.push(entry);
  }
  openSlots.sort((a, b) => a.id.localeCompare(b.id, 'en'));
  return {
    ...base,
    accepted: frame.accepted,
    openSlots,
    totals: {
      ...base.totals,
      machines: frame.machines,
      halted: frame.halted,
      undecided: frame.undecided,
      core_hours: frame.core_hours,
      accepted_units: frame.count,
      open_units: openSlots.length,
    },
  };
}

function renderTotals(view) {
  el('stat-machines').textContent = fmtBig(view.totals.machines);
  el('stat-space').textContent = `of ${fmtBig(view.totals.space_machines)} enumerated`;
  el('stat-blocks').textContent = `${view.totals.accepted_units} / ${view.totals.total_units}`;
  el('stat-halted').textContent = fmtBig(view.totals.halted);
  el('stat-undecided').textContent = fmtBig(view.totals.undecided);
  el('stat-core').textContent = fmtHours(view.totals.core_hours);
}

function renderLandmarks(view) {
  const container = el('landmarks-grid');
  container.textContent = '';
  const acceptedByStates = new Map([[2, []], [3, []], [4, []], [5, []]]);
  for (const u of view.accepted) {
    acceptedByStates.get(u.states)?.push(u);
  }

  for (const band of view.bands) {
    const acc = acceptedByStates.get(band.states) ?? [];
    let bestH = null;
    let bestM = null;
    let classified = 0n;
    let undec = 0n;
    for (const u of acc) {
      classified += BigInt(u.result.total_machines);
      undec += BigInt(u.result.counts.undecided);
      if (u.result.best_halting && (!bestH || u.result.best_halting.steps > bestH.steps)) {
        bestH = u.result.best_halting;
      }
      if (u.result.best_marks && (!bestM || u.result.best_marks.marks > bestM.marks)) {
        bestM = u.result.best_marks;
      }
    }
    const total = BigInt(band.machines_total);
    const pct = total > 0n ? Number((classified * 10000n) / total) / 100 : 0;
    const isComplete = acc.length === band.total_units;
    const reproduced = bestH && band.landmark.status === 'known' && bestH.steps === band.landmark.bb;

    const card = document.createElement('article');
    card.className = `landmark-card${isComplete ? ' is-complete' : ''}${band.states === 5 ? ' is-frontier' : ''}`;

    const head = document.createElement('div');
    head.className = 'landmark-head';
    const h3 = document.createElement('h3');
    h3.textContent = `TM(${band.states}, 2)`;
    const badge = document.createElement('span');
    badge.className = `badge ${band.states === 5 ? 'badge-frontier' : (reproduced ? 'badge-lit' : 'badge-known')}`;
    badge.textContent = band.states === 5
      ? 'Frontier'
      : (isComplete ? 'Reproduced 100%' : (reproduced ? 'Record lit' : 'In progress'));
    head.append(h3, badge);

    const nums = document.createElement('p');
    nums.className = 'landmark-nums';
    nums.textContent = bestH
      ? `Observed max ${bestH.steps} steps, ${bestM?.marks ?? bestH.marks} marks (known BB(${band.states}) = ${fmtBig(band.landmark.bb)})`
      : `Awaiting first block (known BB(${band.states}) = ${fmtBig(band.landmark.bb)})`;

    const meta = document.createElement('p');
    meta.className = 'landmark-meta';
    meta.textContent = `${acc.length}/${band.total_units} blocks (${pct.toFixed(2)}%) · ${fmtBig(undec)} undecided`;

    const bar = document.createElement('div');
    bar.className = 'progress-track';
    const fill = document.createElement('div');
    fill.className = 'progress-fill';
    fill.style.width = `${Math.max(acc.length > 0 ? 2 : 0, Math.min(100, pct))}%`;
    bar.append(fill);

    card.append(head, nums, meta, bar);
    container.append(card);
  }
}

function renderMap(view) {
  const container = el('census-map');
  container.textContent = '';

  const acceptedMap = new Map(view.accepted.map((u) => [u.id, u]));
  const openMap = new Map(view.openSlots.map((s) => [s.id, s]));
  const all = [...view.accepted.map((u) => ({ ...u, _accepted: true })), ...view.openSlots.map((s) => ({ ...s, _accepted: false }))]
    .sort((a, b) => a.id.localeCompare(b.id, 'en'));

  const knownUnits = all.filter((u) => !u.is_frontier);
  const frontierUnits = all.filter((u) => u.is_frontier);

  const renderGroup = (title, subtitle, units, groupClass) => {
    const sec = document.createElement('section');
    sec.className = `map-group ${groupClass}`;

    const hdr = document.createElement('div');
    hdr.className = 'map-group-head';
    const h3 = document.createElement('h3');
    h3.textContent = title;
    const sub = document.createElement('p');
    sub.className = 'muted';
    sub.textContent = subtitle;
    hdr.append(h3, sub);
    sec.append(hdr);

    const grid = document.createElement('div');
    grid.className = 'tile-grid';
    grid.setAttribute('role', 'list');

    for (const u of units) {
      const liveInfo = state.replayActive ? null : state.live.liveStateFor(u.id);
      const isAcc = acceptedMap.has(u.id);
      const isFresh = !state.replayActive && state.live.fresh.has(u.id);

      if (state.filterTier !== 'all' && u.tier !== state.filterTier) continue;
      if (state.filterStatus === 'accepted' && !isAcc) continue;
      if (state.filterStatus === 'open' && isAcc) continue;
      if (state.filterStatus === 'live' && !liveInfo) continue;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.setAttribute('role', 'listitem');
      btn.dataset.id = u.id;
      btn.className = [
        'tile',
        `tier-${u.tier}`,
        isAcc ? 'is-accepted' : 'is-open',
        liveInfo ? `is-live-${liveInfo.state}` : '',
        isFresh ? 'is-fresh' : '',
        state.selectedId === u.id ? 'is-selected' : '',
      ].filter(Boolean).join(' ');

      const stateText = isAcc
        ? `Accepted (${u.author})`
        : liveInfo
          ? `${liveInfo.state} by ${liveInfo.handle}`
          : `Open ${u.tier} slot`;
      btn.title = `${u.id}: ${u.title} — ${stateText}`;
      btn.setAttribute('aria-label', `${u.id}, ${u.title}, ${stateText}`);

      const idSpan = document.createElement('span');
      idSpan.className = 'tile-id';
      idSpan.textContent = u.id;

      const tagSpan = document.createElement('span');
      tagSpan.className = 'tile-sub';
      if (isAcc) {
        tagSpan.textContent = u.isSeed ? `n=${u.states}` : u.author;
      } else if (liveInfo) {
        tagSpan.textContent = liveInfo.state === 'claimed' ? liveInfo.handle : 'checking';
      } else {
        tagSpan.textContent = u.tier === 'starter' ? '5m' : u.tier === 'standard' ? '1h' : '8h';
      }

      btn.append(idSpan, tagSpan);
      btn.addEventListener('click', () => selectUnit(u.id));
      btn.addEventListener('focus', () => reportPresencePoint(btn, u.id));
      btn.addEventListener('pointerenter', () => reportPresencePoint(btn, u.id));
      grid.append(btn);
    }

    if (grid.children.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = 'No blocks match the current filter in this region.';
      sec.append(empty);
    } else {
      sec.append(grid);
    }
    container.append(sec);
  };

  renderGroup(
    'Known Benchmark Space: TM(2,2), TM(3,2), and TM(4,2)',
    'Complete canonical spaces reproducing BB(2) = 6, BB(3) = 21, and Brady BB(4) = 107 across 314,160,419 machines.',
    knownUnits,
    'group-known',
  );

  // Explicit Frontier Line divider
  const divider = document.createElement('div');
  divider.id = 'frontier-line';
  divider.className = 'frontier-line';
  divider.setAttribute('role', 'separator');
  divider.innerHTML = '<span>Frontier Line · TM(5,2) 4 Canonical C-Entering Sectors (151,291,437,444 Machines)</span>';
  container.append(divider);

  renderGroup(
    '5-State Frontier: TM(5,2) Sectors (B,0) in {0LC, 1LC, 0RC, 1RC}',
    '270 open blocks across starter (5 core-min), standard (1 core-hr), and showcase (8 core-hr) tiers with blind agreement.',
    frontierUnits,
    'group-frontier',
  );

  renderPresenceOverlay();
}

function renderPresenceOverlay() {
  const layer = el('presence-layer');
  const countEl = el('presence-count');
  const toggleBtn = el('presence-toggle');
  if (!layer || !countEl || !toggleBtn) return;

  const snap = state.presenceSnap;
  countEl.textContent = snap.count === 1 ? '1 person here' : `${snap.count} people here`;
  toggleBtn.textContent = snap.visible ? 'Hide visitors' : 'Show visitors';
  toggleBtn.setAttribute('aria-pressed', String(snap.visible));

  layer.textContent = '';
  if (!snap.visible) return;
  for (const m of snap.markers) {
    const dot = document.createElement('div');
    dot.className = 'presence-dot';
    dot.style.left = `${(m.x * 100).toFixed(1)}%`;
    dot.style.top = `${(m.y * 100).toFixed(1)}%`;
    dot.title = m.slot ? `${m.handle} looking at ${m.slot}` : m.handle;
    const lbl = document.createElement('span');
    lbl.textContent = m.handle;
    dot.append(lbl);
    layer.append(dot);
  }
}

function reportPresencePoint(node, slotId) {
  if (!state.presence) return;
  const stage = el('map-section');
  if (!stage || !node) return;
  const sRect = stage.getBoundingClientRect();
  const nRect = node.getBoundingClientRect();
  if (sRect.width <= 0 || sRect.height <= 0) return;
  const x = (nRect.left + nRect.width / 2 - sRect.left) / sRect.width;
  const y = (nRect.top + nRect.height / 2 - sRect.top) / sRect.height;
  state.presence.move({ x, y, slot: slotId });
}

function renderActivityStrip() {
  const strip = el('activity-strip');
  const list = el('activity-list');
  if (!strip || !list) return;
  list.textContent = '';

  const liveEntries = [...state.live.live.values()];
  const recent = [...state.live.events].reverse().slice(0, 8);

  if (liveEntries.length === 0 && recent.length === 0) {
    const li = document.createElement('li');
    li.className = 'muted';
    li.textContent = state.live.deskOnline
      ? 'No blocks in flight right now. Click any open block on the map to claim it for your machine.'
      : 'Showing published local census data. Live desk activity connects automatically when online.';
    list.append(li);
    return;
  }

  for (const row of liveEntries) {
    const li = document.createElement('li');
    li.className = `activity-item live-${row.state}`;
    const verb = row.state === 'claimed' ? 'claimed' : 'being checked';
    li.textContent = `${row.item_id} ${verb} by ${row.handle} (${fmtRelative(row.since)})`;
    list.append(li);
  }
  for (const ev of recent) {
    const li = document.createElement('li');
    li.className = `activity-item ev-${ev.kind}`;
    const verb = ev.kind === 'accepted' ? 'placed by' : `${ev.kind} by`;
    li.textContent = `${ev.item_id} ${verb} ${ev.handle} (${fmtRelative(ev.at)})`;
    list.append(li);
  }
}

function renderInspector(view) {
  const panel = el('detail-panel');
  if (!panel) return;

  if (state.selectedUndecided) {
    const row = state.selectedUndecided;
    renderMachineDetailPanel(panel, {
      heading: `Undecided machine #${row.index}`,
      subtitle: `TM(${row.states}, 2) from block ${row.unit_id} · reached step bound ${row.max_steps} without halting or matching any sound decider`,
      code: row.code,
      badge: 'Undecided',
      metaLines: [
        `Canonical index: ${row.index}`,
        `Transition code: ${row.code}`,
        `State at bound (${row.max_steps} steps): ${'ABCDE'[row.last_state] ?? row.last_state}`,
        `Tape span at bound: [${row.min_pos}, ${row.max_pos}] (${row.marks_at_bound} marks)`,
        `Reported by: ${row.author} in ${row.unit_id}`,
        'Honesty rule: finite simulation never proves non-halting. This machine remains open for deeper deciders.',
      ],
      backAction: () => {
        state.selectedUndecided = null;
        renderInspector(view);
      },
    });
    return;
  }

  const id = state.selectedId || view.accepted[0]?.id || view.openSlots[0]?.id;
  if (!id) return;
  const accepted = view.accepted.find((u) => u.id === id);
  const open = view.openSlots.find((s) => s.id === id);
  const unit = accepted || open;
  if (!unit) return;

  panel.textContent = '';
  const liveInfo = state.replayActive ? null : state.live.liveStateFor(unit.id);

  const top = document.createElement('div');
  top.className = 'detail-top';

  const thumb = document.createElement('img');
  thumb.className = 'detail-thumb';
  thumb.width = 160;
  thumb.height = 160;
  const hasPublishedThumb = Boolean(state.live.index?.accepted?.some((u) => u.id === unit.id));
  thumb.src = hasPublishedThumb ? `./thumbs/${unit.id}.svg` : `./thumbs/slot-${unit.id}.svg`;
  thumb.alt = `Visual preview of ${unit.id}`;

  const info = document.createElement('div');
  info.className = 'detail-info';

  const h3 = document.createElement('h3');
  h3.textContent = `${unit.id} · ${unit.title}`;

  const badges = document.createElement('div');
  badges.className = 'detail-badges';
  const b1 = document.createElement('span');
  b1.className = `badge tier-badge-${unit.tier}`;
  b1.textContent = `${unit.tier} · ${unit.points} pt${unit.points === 1 ? '' : 's'}`;
  const b2 = document.createElement('span');
  b2.className = 'badge';
  b2.textContent = accepted ? `Placed by ${state.live.creditFor(unit.id) || unit.author}` : (liveInfo ? `${liveInfo.state} by ${liveInfo.handle}` : 'Open slot · agree: 2');
  badges.append(b1, b2);

  const summary = document.createElement('p');
  summary.textContent = unit.detail?.summary || '';

  const effort = document.createElement('p');
  effort.className = 'muted';
  effort.textContent = accepted
    ? `Compute recorded: ${fmtHours(unit.core_hours)} · Range [${fmtBig(unit.range.start_index)}, ${fmtBig(unit.range.end_index)}) · step bound ${unit.range.max_steps}`
    : `${unit.detail?.effort?.why || ''} Range [${fmtBig(unit.range.start_index)}, ${fmtBig(unit.range.end_index)}).`;

  info.append(h3, badges, summary, effort);
  top.append(thumb, info);
  panel.append(top);

  if (accepted) {
    const countsGrid = document.createElement('dl');
    countsGrid.className = 'counts-grid';
    const labels = [
      ['Total machines', unit.result.total_machines],
      ['Halted', unit.result.counts.halted],
      ['No halt reachable', unit.result.counts['no-halt-reachable']],
      ['Cycler', unit.result.counts.cycler],
      ['Translated cycler', unit.result.counts['translated-cycler']],
      ['Backward unhalting', unit.result.counts['backward-unhalting']],
      ['Tape invariant', unit.result.counts['tape-invariant']],
      ['Undecided (explicit)', unit.result.counts.undecided],
    ];
    for (const [k, v] of labels) {
      const dt = document.createElement('dt');
      dt.textContent = k;
      const dd = document.createElement('dd');
      dd.textContent = fmtBig(v);
      countsGrid.append(dt, dd);
    }
    panel.append(countsGrid);

    const champ = unit.result.best_halting;
    if (champ) {
      const box = document.createElement('div');
      box.className = 'tm-inspector';
      const title = document.createElement('h4');
      title.textContent = `Longest halting champion in ${unit.id}: ${champ.code} (${champ.steps} steps, ${champ.marks} marks, index #${champ.index})`;
      box.append(title);
      appendMachineVisual(box, champ.code, Math.min(140, champ.steps + 2));
      panel.append(box);
    }
  } else {
    const actions = document.createElement('div');
    actions.className = 'claim-box';

    const link = document.createElement('a');
    link.className = 'btn btn-primary';
    link.href = claimUrlFor(unit.id);
    link.textContent = 'Claim this spot';
    link.rel = 'noopener';

    const how = document.createElement('p');
    how.className = 'muted';
    how.textContent = 'How it works: claim this unit on the desk, paste one command into your agent, and your computer runs the deterministic worker locally before submitting the small verified result.';

    const cmd = document.createElement('pre');
    cmd.className = 'code-line';
    cmd.textContent = `node tools/worker/run.mjs desk/items/${unit.id}.json --agreement`;

    actions.append(link, how, cmd);
    panel.append(actions);

    const sampleIdx = (BigInt(unit.range.start_index) + BigInt(unit.range.end_index)) / 2n;
    const sampleCode = decodeRangeSampleCode(unit.states, sampleIdx.toString());
    const box = document.createElement('div');
    box.className = 'tm-inspector';
    const title = document.createElement('h4');
    title.textContent = `Sample machine from ${unit.id} range: ${sampleCode} (index #${sampleIdx.toString()})`;
    box.append(title);
    appendMachineVisual(box, sampleCode, 60);
    panel.append(box);
  }
}

function appendMachineVisual(container, code, maxSteps) {
  const wrap = document.createElement('div');
  wrap.className = 'tm-visual-wrap';

  const canvas = document.createElement('canvas');
  canvas.width = 420;
  canvas.height = 180;
  canvas.className = 'tm-canvas';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', `Space-time tape trace for machine ${code}`);

  const trace = simulateTrace(code, maxSteps);
  if (trace) renderSpaceTimeCanvas(canvas, trace);

  const tableWrap = document.createElement('div');
  tableWrap.className = 'tm-table-wrap';
  const parsed = parseCodeTable(code);
  tableWrap.innerHTML = renderTransitionTableMarkup(parsed);

  const caption = document.createElement('p');
  caption.className = 'muted tm-caption';
  if (trace) {
    caption.textContent = trace.halted
      ? `Halted at step ${trace.stepsShown} with ${trace.marksAtEnd} marks on tape (span [${trace.minX}, ${trace.maxX}]).`
      : `First ${trace.stepsShown} steps shown (still active at preview bound; span [${trace.minX}, ${trace.maxX}]).`;
  }
  tableWrap.append(caption);

  wrap.append(canvas, tableWrap);
  container.append(wrap);
}

function renderMachineDetailPanel(panel, opts) {
  panel.textContent = '';
  const hdr = document.createElement('div');
  hdr.className = 'detail-badges';
  const back = document.createElement('button');
  back.type = 'button';
  back.className = 'btn btn-secondary';
  back.textContent = 'Back to block detail';
  back.addEventListener('click', opts.backAction);
  const badge = document.createElement('span');
  badge.className = 'badge badge-undecided';
  badge.textContent = opts.badge;
  hdr.append(back, badge);

  const h3 = document.createElement('h3');
  h3.textContent = opts.heading;
  const sub = document.createElement('p');
  sub.className = 'muted';
  sub.textContent = opts.subtitle;

  const ul = document.createElement('ul');
  ul.className = 'meta-list';
  for (const line of opts.metaLines) {
    const li = document.createElement('li');
    li.textContent = line;
    ul.append(li);
  }

  const box = document.createElement('div');
  box.className = 'tm-inspector';
  appendMachineVisual(box, opts.code, 120);

  panel.append(hdr, h3, sub, box, ul);
}

function renderUndecidedRegister(view) {
  const tbody = el('undecided-tbody');
  const note = el('undecided-note');
  if (!tbody || !note) return;
  tbody.textContent = '';

  const rows = [];
  for (const u of view.accepted) {
    for (const r of u.result.undecided_sample ?? []) {
      rows.push({
        unit_id: u.id,
        states: u.states,
        max_steps: u.range.max_steps,
        author: u.author,
        ...r,
      });
    }
  }

  note.textContent = `${fmtBig(view.totals.undecided)} total undecided machines across accepted blocks (${rows.length} explicit rows published below). Reaching max_steps never proves non-halting.`;

  if (rows.length === 0) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 6;
    td.className = 'muted';
    td.textContent = 'No undecided rows in the currently visible blocks.';
    tr.append(td);
    tbody.append(tr);
    return;
  }

  for (const row of rows.slice(0, 64)) {
    const tr = document.createElement('tr');
    const cells = [
      row.unit_id,
      `TM(${row.states},2)`,
      row.index,
      row.code,
      `[${row.min_pos}, ${row.max_pos}] (${row.marks_at_bound} marks)`,
    ];
    for (const c of cells) {
      const td = document.createElement('td');
      td.textContent = String(c);
      tr.append(td);
    }
    const tdAct = document.createElement('td');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-small';
    btn.textContent = 'Inspect';
    btn.addEventListener('click', () => {
      state.selectedUndecided = row;
      renderInspector(currentViewIndex());
      el('detail-panel')?.scrollIntoView({ behavior: REDUCED_MOTION ? 'auto' : 'smooth', block: 'nearest' });
    });
    tdAct.append(btn);
    tr.append(tdAct);
    tbody.append(tr);
  }
}

function selectUnit(id, updateHash = true) {
  state.selectedId = id;
  state.selectedUndecided = null;
  if (updateHash && window.location.hash !== `#${id}`) {
    window.history.replaceState(null, '', `#${id}`);
  }
  renderAll();
}

function renderReplayControls() {
  const panel = el('replay-panel');
  if (!panel) return;
  panel.hidden = !state.replayActive;
  if (!state.replayActive || !state.replay) return;

  const frame = state.replay.frame(state.replayPos);
  const scrub = el('replay-scrub');
  scrub.max = String(state.replay.length);
  scrub.value = String(state.replayPos);
  el('replay-status').textContent = `Step ${state.replayPos} / ${state.replay.length} · ${frame.count} blocks · ${fmtBig(frame.machines)} machines${frame.date ? ` · ${frame.date.slice(0, 10)}` : ''}`;
  el('replay-play').textContent = state.replayPlaying ? 'Pause' : 'Play';
  panel.dataset.ready = 'true';
}

function stopReplayTimer() {
  if (state.replayTimer) {
    clearInterval(state.replayTimer);
    state.replayTimer = null;
  }
  state.replayPlaying = false;
}

function startReplayPlayback() {
  if (!state.replay) return;
  stopReplayTimer();
  if (state.replayPos >= state.replay.length) state.replayPos = 0;
  state.replayPlaying = true;
  const stepMs = Math.max(40, Math.round(state.replay.durationMs / Math.max(1, state.replay.length) / state.replaySpeed));
  state.replayTimer = setInterval(() => {
    if (state.replayPos >= state.replay.length) {
      stopReplayTimer();
      renderReplayControls();
      return;
    }
    state.replayPos++;
    renderAll();
  }, stepMs);
  renderReplayControls();
}

async function enterReplayMode() {
  const base = state.live.visibleIndex();
  if (!base) return;
  let timeline = null;
  try {
    timeline = await readTimeline();
  } catch {
    timeline = { project: 'machine-census', items: [] };
  }
  state.replay = createReplay(base, timeline);
  state.replayActive = true;
  state.replayPos = 0;
  stopReplayTimer();
  renderAll();
}

function exitReplayMode() {
  stopReplayTimer();
  state.replayActive = false;
  state.replay = null;
  renderAll();
}

function renderAll() {
  const view = currentViewIndex();
  if (!view) return;
  renderTotals(view);
  renderLandmarks(view);
  renderMap(view);
  renderActivityStrip();
  renderInspector(view);
  renderUndecidedRegister(view);
  renderReplayControls();
}

function bindEvents() {
  el('filter-tier')?.addEventListener('change', (e) => {
    state.filterTier = e.target.value;
    renderAll();
  });
  el('filter-status')?.addEventListener('change', (e) => {
    state.filterStatus = e.target.value;
    renderAll();
  });
  el('btn-replay')?.addEventListener('click', () => enterReplayMode());
  el('replay-back')?.addEventListener('click', () => exitReplayMode());
  el('replay-play')?.addEventListener('click', () => {
    if (state.replayPlaying) {
      stopReplayTimer();
      renderReplayControls();
    } else {
      startReplayPlayback();
    }
  });
  el('replay-scrub')?.addEventListener('input', (e) => {
    stopReplayTimer();
    state.replayPos = Number(e.target.value) || 0;
    renderAll();
  });
  el('replay-speed')?.addEventListener('change', (e) => {
    state.replaySpeed = Number(e.target.value) || 1;
    if (state.replayPlaying) startReplayPlayback();
  });
  el('presence-toggle')?.addEventListener('click', () => {
    if (state.presence) {
      state.presence.setHidden(!state.presence.isHidden());
    } else {
      state.presenceSnap.visible = !state.presenceSnap.visible;
      renderPresenceOverlay();
    }
  });

  window.addEventListener('hashchange', () => {
    const id = window.location.hash.replace(/^#/, '');
    if (/^m[0-9]{3}$/.test(id)) selectUnit(id, false);
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    } else {
      pollCensus(state.live, fetch, Date.now(), renderAll);
      state.pollTimer = setInterval(() => pollCensus(state.live, fetch, Date.now(), renderAll), POLL_INTERVAL_MS);
    }
  });
}

async function init() {
  bindEvents();
  el('board-link').href = BOARD_URL;
  try {
    const index = await loadIndex();
    state.live.applyIndex(index, Date.now());
  } catch (err) {
    el('census-map').textContent = `Could not load units/index.json: ${err.message}`;
    return;
  }

  const hashId = window.location.hash.replace(/^#/, '');
  if (/^m[0-9]{3}$/.test(hashId)) {
    state.selectedId = hashId;
  } else {
    state.selectedId = state.live.index?.accepted?.[2]?.id || state.live.index?.accepted?.[0]?.id || 'm001';
  }

  renderAll();

  const params = new URLSearchParams(window.location.search);
  if (params.get('replay') === '1') {
    await enterReplayMode();
  }

  // Start background live activity polling
  pollCensus(state.live, fetch, Date.now(), renderAll);
  state.pollTimer = setInterval(() => {
    if (!document.hidden) pollCensus(state.live, fetch, Date.now(), renderAll);
  }, POLL_INTERVAL_MS);

  // Spec 28B visitor presence (fails silently offline)
  state.presence = await connectPresence({
    reducedMotion: REDUCED_MOTION,
    onChange: (snap) => {
      state.presenceSnap = snap;
      renderPresenceOverlay();
    },
  });
  renderPresenceOverlay();
}

init();
