#!/usr/bin/env node
// Deterministic SVG thumbnail generator for Machine Census.
// Draws a faithful visual fingerprint of each block's Turing machine space:
// - Accepted blocks (thumbs/<id>.svg): stacked classification bar + space-time tape
//   trace of the block's best halting champion (or first undecided machine).
// - Open slots (thumbs/slot-<id>.svg): slot position inside its state band, tier,
//   and a ghost space-time trace of the opening machine in the slot's index range.
// Node 22 standard library only, no network, light and dark safe, under 20 KB.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeMachine } from './worker/task.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));

const TIER_COLORS = {
  starter: { stroke: '#14b8a6', fill: 'rgba(20,184,166,0.16)', text: '#5eead4' },
  standard: { stroke: '#f59e0b', fill: 'rgba(245,158,11,0.16)', text: '#fcd34d' },
  showcase: { stroke: '#f43f5e', fill: 'rgba(244,63,94,0.16)', text: '#fda4af' },
};

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Compute a small 22-step space-time tape diagram for one concrete TM.
function traceSmall(states, idxBig, maxSteps = 22) {
  const table = decodeMachine(states, idxBig);
  const tape = new Map();
  let head = 0;
  let state = 0;
  const rows = [];
  let minX = -6;
  let maxX = 6;
  for (let step = 0; step < maxSteps; step++) {
    const ones = [];
    for (const [k, v] of tape) {
      if (v === 1) {
        ones.push(k);
        if (k < minX) minX = k;
        if (k > maxX) maxX = k;
      }
    }
    if (head < minX) minX = head;
    if (head > maxX) maxX = head;
    rows.push({ head, ones });
    const sym = tape.get(head) ?? 0;
    const tr = table[state * 2 + sym];
    if (tr.write === 0) tape.delete(head);
    else tape.set(head, tr.write);
    head += tr.move;
    if (tr.next === -1) break;
    state = tr.next;
  }
  return { rows, minX, maxX };
}

export function renderUnitSvg(entry, { accepted = false } = {}) {
  const palette = TIER_COLORS[entry.tier] ?? TIER_COLORS.starter;
  const states = entry.states ?? entry.range.states;
  const sampleIdx = accepted && entry.result?.best_halting
    ? BigInt(entry.result.best_halting.index)
    : BigInt(entry.range.start_index) + (BigInt(entry.range.end_index) - BigInt(entry.range.start_index)) / 2n;

  const { rows, minX, maxX } = traceSmall(states, sampleIdx, 20);
  const cols = Math.max(13, Math.min(25, maxX - minX + 1));
  const startX = Math.floor((minX + maxX - cols + 1) / 2);

  const plotX = 14;
  const plotY = 34;
  const plotW = 132;
  const plotH = 88;
  const cellW = plotW / cols;
  const cellH = plotH / 20;

  const rects = [];
  for (let r = 0; r < rows.length; r++) {
    const y = (plotY + r * cellH).toFixed(1);
    const { head, ones } = rows[r];
    for (const pos of ones) {
      const c = pos - startX;
      if (c < 0 || c >= cols) continue;
      const x = (plotX + c * cellW).toFixed(1);
      rects.push(
        `<rect x="${x}" y="${y}" width="${Math.max(2, cellW - 0.8).toFixed(1)}" height="${Math.max(2, cellH - 0.6).toFixed(1)}" rx="0.8" fill="${palette.stroke}" opacity="${accepted ? '0.88' : '0.42'}"/>`,
      );
    }
    const hc = head - startX;
    if (hc >= 0 && hc < cols) {
      const hx = (plotX + hc * cellW).toFixed(1);
      rects.push(
        `<rect x="${hx}" y="${y}" width="${Math.max(2, cellW - 0.8).toFixed(1)}" height="${Math.max(2, cellH - 0.6).toFixed(1)}" rx="0.8" fill="#f8fafc" opacity="${accepted ? '0.95' : '0.55'}"/>`,
      );
    }
  }

  // Band position bar
  const bandPct = entry.band_total > 0 ? Math.min(1, Math.max(0.04, entry.band_index / entry.band_total)) : 0.5;
  const barW = Math.round(132 * bandPct);

  const tag = entry.is_frontier ? 'FRONTIER' : (entry.isSeed ? 'SEED' : 'KNOWN');
  const footer = accepted
    ? `TM(${states},2) max ${entry.result.best_halting ? entry.result.best_halting.steps : 0}s · ${entry.result.counts.undecided} undec`
    : `TM(${states},2) · ${entry.tier} · ${entry.estimated_core_minutes >= 60 ? `${entry.estimated_core_minutes / 60}h` : `${entry.estimated_core_minutes}m`} CPU`;

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160" width="160" height="160" role="img" aria-label="${escapeXml(entry.id)} ${escapeXml(entry.title)}">`,
    `  <rect x="1" y="1" width="158" height="158" rx="12" fill="#0b1220" stroke="${palette.stroke}" stroke-opacity="${accepted ? '0.85' : '0.45'}" stroke-width="1.5"/>`,
    `  <rect x="8" y="8" width="144" height="20" rx="5" fill="${palette.fill}"/>`,
    `  <text x="14" y="21" font-family="ui-monospace,SFMono-Regular,Menlo,monospace" font-size="10" font-weight="700" fill="#f8fafc">${escapeXml(entry.id)}</text>`,
    `  <text x="146" y="21" text-anchor="end" font-family="ui-monospace,SFMono-Regular,Menlo,monospace" font-size="8.5" font-weight="600" fill="${palette.text}">${tag}</text>`,
    `  <rect x="${plotX}" y="${plotY}" width="${plotW}" height="${plotH}" rx="4" fill="#111c33" stroke="#1e293b" stroke-width="1"/>`,
    `  <g>${rects.join('')}</g>`,
    `  <rect x="14" y="128" width="132" height="4" rx="2" fill="#1e293b"/>`,
    `  <rect x="14" y="128" width="${barW}" height="4" rx="2" fill="${palette.stroke}" opacity="${accepted ? '0.95' : '0.5'}"/>`,
    `  <text x="80" y="148" text-anchor="middle" font-family="ui-monospace,SFMono-Regular,Menlo,monospace" font-size="8.5" fill="#cbd5e1">${escapeXml(footer)}</text>`,
    `</svg>`,
    '',
  ].join('\n');
}

export function writeThumbnails(index, { root = ROOT, check = false } = {}) {
  const dir = join(resolve(root), 'thumbs');
  mkdirSync(dir, { recursive: true });
  let changed = 0;

  const emit = (filename, svg) => {
    const filePath = join(dir, filename);
    const prev = existsSync(filePath) ? readFileSync(filePath, 'utf8') : null;
    if (prev !== svg) {
      if (check) throw new Error(`thumbs/${filename} is out of date`);
      writeFileSync(filePath, svg, { mode: 0o644 });
      changed++;
    }
  };

  for (const unit of index.accepted ?? []) {
    emit(`${unit.id}.svg`, renderUnitSvg(unit, { accepted: true }));
  }
  for (const slot of index.openSlots ?? []) {
    emit(`slot-${slot.id}.svg`, renderUnitSvg(slot, { accepted: false }));
  }
  return { changed, total: (index.accepted?.length ?? 0) + (index.openSlots?.length ?? 0) };
}

if (import.meta.main) {
  const indexPath = join(ROOT, 'units', 'index.json');
  const index = JSON.parse(readFileSync(indexPath, 'utf8'));
  const check = process.argv.includes('--check');
  const res = writeThumbnails(index, { root: ROOT, check });
  console.log(`thumbs: ${res.total} svgs (${res.changed} updated)`);
}
