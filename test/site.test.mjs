import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LiveCensus, pollCensus } from '../src/live.js';
import { createReplay } from '../src/replay.js';
import { connectPresence, sanitizePresence } from '../src/presence.js';
import { claimUrlFor } from '../src/data.js';

const ROOT = fileURLToPath(new URL('../', import.meta.url));

function sampleIndex() {
  return {
    version: 1,
    accepted: [
      {
        id: 'm001', title: 'TM(2,2) full census', tier: 'starter', points: 1, author: 'Loopfunder', isSeed: true,
        states: 2, core_hours: 0.01, digest: 'aaa',
        result: { total_machines: '729', counts: { halted: '127', undecided: '0', 'no-halt-reachable': '512', cycler: '3', 'translated-cycler': '87', 'backward-unhalting': '0', 'tape-invariant': '0' }, best_halting: { steps: 6, marks: 4, code: '1RB1LB_1LA1RH', index: '0' }, undecided_sample: [] },
      },
      {
        id: 'm002', title: 'TM(3,2) full census', tier: 'starter', points: 1, author: 'Loopfunder', isSeed: true,
        states: 3, core_hours: 0.02, digest: 'bbb',
        result: { total_machines: '371293', counts: { halted: '60035', undecided: '27', 'no-halt-reachable': '261632', cycler: '3146', 'translated-cycler': '46419', 'backward-unhalting': '0', 'tape-invariant': '34' }, best_halting: { steps: 21, marks: 5, code: '1RB1RH_0RC1RB_1LC1LA', index: '0' }, undecided_sample: [] },
      },
    ],
    openSlots: [
      { id: 'm004', title: 'TM(4,2) block 1', tier: 'starter', points: 1, agree: 2, states: 4, estimated_core_minutes: 5 },
      { id: 'm005', title: 'TM(4,2) block 2', tier: 'starter', points: 1, agree: 2, states: 4, estimated_core_minutes: 5 },
    ],
    totals: { machines: '372022', halted: '60162', undecided: '27', core_hours: 0.03 },
  };
}

test('spec 27B live state machine handles claimed -> submitted -> accepted, claimed -> released, accepted -> removed, and offline fallback', async () => {
  const live = new LiveCensus();
  live.applyIndex(sampleIndex());

  // claimed -> submitted -> accepted
  live.applyActivity({
    cursor: 'c1',
    live: [{ item_id: 'm004', title: 'TM(4,2) block 1', handle: '~ada', state: 'claimed', since: '2026-12-01T10:00:00Z' }],
    events: [{ seq: 1, at: '2026-12-01T10:00:00Z', kind: 'claimed', item_id: 'm004', title: 'TM(4,2) block 1', handle: '~ada' }],
  });
  assert.equal(live.liveStateFor('m004')?.state, 'claimed');
  assert.equal(live.liveStateFor('m004')?.handle, '~ada');

  live.applyActivity({
    cursor: 'c2',
    live: [{ item_id: 'm004', title: 'TM(4,2) block 1', handle: '~ada', state: 'submitted', since: '2026-12-01T10:05:00Z' }],
    events: [{ seq: 2, at: '2026-12-01T10:05:00Z', kind: 'submitted', item_id: 'm004', title: 'TM(4,2) block 1', handle: '~ada' }],
  });
  assert.equal(live.liveStateFor('m004')?.state, 'submitted');

  live.applyActivity({
    cursor: 'c3',
    live: [],
    events: [{ seq: 3, at: '2026-12-01T10:06:00Z', kind: 'accepted', item_id: 'm004', title: 'TM(4,2) block 1', handle: '~ada' }],
  });
  assert.equal(live.liveStateFor('m004'), null);
  assert.equal(live.creditFor('m004'), '~ada');

  // claimed -> released
  live.applyActivity({
    cursor: 'c4',
    live: [{ item_id: 'm005', title: 'TM(4,2) block 2', handle: '~lin', state: 'claimed', since: '2026-12-01T10:07:00Z' }],
    events: [{ seq: 4, at: '2026-12-01T10:07:00Z', kind: 'claimed', item_id: 'm005', title: 'TM(4,2) block 2', handle: '~lin' }],
  });
  assert.equal(live.liveStateFor('m005')?.state, 'claimed');
  live.applyActivity({
    cursor: 'c5',
    live: [],
    events: [{ seq: 5, at: '2026-12-01T10:12:00Z', kind: 'released', item_id: 'm005', title: 'TM(4,2) block 2', handle: '~lin' }],
  });
  assert.equal(live.liveStateFor('m005'), null);

  // accepted -> removed hides removed unit from visibleIndex
  live.applyActivity({
    cursor: 'c6',
    live: [],
    events: [{ seq: 6, at: '2026-12-01T10:15:00Z', kind: 'removed', item_id: 'm002', title: 'TM(3,2) full census', handle: 'desk' }],
  });
  const vis = live.visibleIndex();
  assert.equal(vis.accepted.some((u) => u.id === 'm002'), false);
  assert.equal(vis.openSlots.some((s) => s.id === 'm002'), true);

  // Offline fallback: desk fails, site index succeeds silently
  const offline = new LiveCensus();
  const fakeFetch = async (url) => {
    if (String(url).includes('loopfunder.com')) throw new Error('offline');
    return { ok: true, json: async () => sampleIndex() };
  };
  await pollCensus(offline, fakeFetch, 1000);
  assert.equal(offline.deskOnline, false);
  assert.equal(offline.index.accepted.length, 2);
  assert.ok(offline.retryAt > 1000);
});

test('spec 27B deterministic replay ordering, removed items, and end state identical to live index', () => {
  const idx = sampleIndex();
  const timeline = {
    project: 'machine-census',
    items: [
      { item_id: 'm002', title: 'TM(3,2)', handle: '~lin', accepted_at: '2026-12-01T10:05:00Z', removed_at: null },
      { item_id: 'm001', title: 'TM(2,2)', handle: '~ada', accepted_at: '2026-12-01T10:01:00Z', removed_at: null },
      { item_id: 'm004', title: 'TM(4,2)', handle: '~kai', accepted_at: '2026-12-01T10:02:00Z', removed_at: '2026-12-01T10:04:00Z' },
    ],
  };
  const replay = createReplay(idx, timeline);
  assert.equal(replay.frame(0).count, 0);
  assert.equal(replay.frame(1).accepted[0].id, 'm001');
  const end = replay.frame(replay.length);
  assert.equal(end.atEnd, true);
  assert.deepEqual(end.accepted.map((u) => u.id), idx.accepted.map((u) => u.id));
  assert.equal(end.machines, idx.totals.machines);
});

test('spec 28B click-to-claim URLs and visitor presence sanitization with fake module', async () => {
  assert.equal(claimUrlFor('m004'), 'https://loopfunder.com/help-build/machine-census?claim=m004');
  assert.equal(claimUrlFor('bad/../id'), 'https://loopfunder.com/help-build/machine-census');

  const cleaned = sanitizePresence([
    { x: 1.8, y: -0.5, handle: '<script>x</script>', slot: 'm004' },
    { x: 0.4, y: 0.6, handle: '~ada', slot: '../evil' },
  ]);
  assert.deepEqual(cleaned, [
    { x: 1, y: 0, handle: 'a visitor', slot: 'm004' },
    { x: 0.4, y: 0.6, handle: '~ada', slot: null },
  ]);

  let cb = null;
  let moved = null;
  let left = false;
  const events = [];
  const client = await connectPresence({
    reducedMotion: true,
    loader: async () => ({
      join: async (_slug, opts) => { cb = opts.onChange; },
      move: (pt) => { moved = pt; },
      leave: () => { left = true; },
    }),
    onChange: (snap) => events.push(snap),
  });
  assert.ok(client);
  cb([{ x: 0.25, y: 0.75, handle: '~ada', slot: 'm004' }]);
  assert.equal(events.at(-1).count, 1);
  assert.equal(events.at(-1).visible, false, 'reduced motion hides markers by default');
  assert.equal(events.at(-1).markers.length, 0);

  client.setHidden(false);
  assert.equal(events.at(-1).visible, true);
  assert.equal(events.at(-1).markers.length, 1);

  client.move({ x: 0.5, y: 0.5, slot: 'm004' });
  assert.deepEqual(moved, { x: 0.5, y: 0.5, slot: 'm004' });
  client.leave();
  assert.equal(left, true);
});

test('public copy rules: no AI vendor/model names, no token, no Sokoban, no money/prizes, no exclamation marks, no SQL', () => {
  const publicFiles = [
    'index.html',
    'README.md',
    'CONTRIBUTING.md',
    'SECURITY.md',
    'desk/words.json',
    ...readdirSync(join(ROOT, 'docs')).filter((f) => f.endsWith('.md')).map((f) => `docs/${f}`),
  ];

  const forbiddenWords = [
    /\b(?:openai|anthropic|claude|chatgpt|gpt-?[0-9]*|gemini|llama|mistral|deepseek|grok|copilot|codex)\b/i,
    /\btoken\b/i,
    /\bsokoban\b/i,
    /\b(?:prize|prizes|bounty|bounties|payout|cash|money|dollar|dollars|usd)\b/i,
  ];

  for (const rel of publicFiles) {
    const raw = readFileSync(join(ROOT, rel), 'utf8');
    // Strip HTML comments/doctype when checking exclamation marks
    const textForBang = rel === 'index.html'
      ? raw.replace(/<!DOCTYPE[^>]*>/gi, '').replace(/<!--[\s\S]*?-->/g, '')
      : raw;
    for (const re of forbiddenWords) {
      assert.equal(re.test(raw), false, `${rel} matched forbidden copy pattern ${re}`);
    }
    assert.equal(textForBang.includes('!'), false, `${rel} must not contain exclamation marks`);
  }

  // Also check every desk item's prose fields
  for (const f of readdirSync(join(ROOT, 'desk', 'items')).filter((x) => x.endsWith('.json'))) {
    const item = JSON.parse(readFileSync(join(ROOT, 'desk', 'items', f), 'utf8'));
    const prose = [item.title, item.brief, item.acceptance, item.detail?.summary, item.detail?.effort?.why, ...(item.detail?.needs ?? [])].join('\n');
    for (const re of forbiddenWords) {
      assert.equal(re.test(prose), false, `desk/items/${f} matched forbidden pattern ${re}`);
    }
    assert.equal(prose.includes('!'), false, `desk/items/${f} must not contain exclamation marks`);
  }

  // Verify zero SQL across src/ and tools/
  const codeDirs = ['src', 'tools/worker'];
  for (const d of codeDirs) {
    for (const f of readdirSync(join(ROOT, d)).filter((x) => x.endsWith('.js') || x.endsWith('.mjs'))) {
      const code = readFileSync(join(ROOT, d, f), 'utf8');
      assert.equal(/\bSELECT\s+.+\s+FROM\b|\bINSERT\s+INTO\b|\bCREATE\s+TABLE\b/i.test(code), false, `${d}/${f} must not contain SQL`);
    }
  }
});
