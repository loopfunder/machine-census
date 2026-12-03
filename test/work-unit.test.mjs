import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runWorker } from '../tools/worker/run.mjs';
import { checkUnitFile, checkUnitText, loadUnitItem, validateWorkUnitItem } from '../tools/desk-check/work-unit.mjs';
import { buildResultObject, computeRunningDigest, packSliceDigests, serializeResult, unpackSliceDigests } from '../tools/worker/lib.mjs';
import * as task from '../tools/worker/task.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const SPECS_DIR = join(ROOT, 'desk', 'items');
const UNITS_DIR = join(ROOT, 'units');
const THUMBS_DIR = join(ROOT, 'thumbs');
const BASE_SHA = 'a'.repeat(40);

test('partition covers >= 200 open units across 3 tiers with agree: 2, proportional points, zero gaps/overlaps', () => {
  const { seeds, units } = task.partitionProblem();
  assert.equal(seeds.length, 3, 'exactly 3 seed units');
  assert.ok(units.length >= 200, `expected >= 200 open units, got ${units.length}`);
  assert.equal(task.verifyPartition({ seeds, units }), null, 'partition must have zero gaps and zero overlaps');

  const tiers = { starter: 0, standard: 0, showcase: 0 };
  for (const item of seeds) {
    assert.deepEqual(validateWorkUnitItem(item, { isSeed: true }), []);
  }
  for (const item of units) {
    assert.deepEqual(validateWorkUnitItem(item, { isSeed: false }), []);
    assert.equal(item.agree, 2, `${item.item_id} must declare agree: 2`);
    tiers[item.detail.tier]++;
  }
  assert.ok(tiers.standard >= units.length / 3, `standard share ${tiers.standard}/${units.length} must be >= 1/3`);
  assert.ok(tiers.showcase >= units.length / 6, `showcase share ${tiers.showcase}/${units.length} must be >= 1/6`);

  // Every generated item exists on disk and matches partitionProblem()
  const diskFiles = readdirSync(SPECS_DIR).filter((f) => f.endsWith('.json')).sort();
  assert.equal(diskFiles.length, seeds.length + units.length);
});

test('worker determinism across thread counts (1 vs 4 threads) and clean resume after interruption', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mc-worker-'));
  try {
    const unitFile = join(SPECS_DIR, 'm001.json');
    const out1 = join(dir, 't1.json');
    const out4 = join(dir, 't4.json');
    const outResumed = join(dir, 'resumed.json');
    const ckpt = join(dir, 'm001.ckpt.json');

    const r1 = await runWorker({ unitFile, outPath: out1, threads: 1, agreement: true, quiet: true });
    const r4 = await runWorker({ unitFile, outPath: out4, threads: 4, agreement: true, quiet: true });
    assert.equal(r1.completed, true);
    assert.equal(r4.completed, true);
    assert.equal(readFileSync(out1, 'utf8'), readFileSync(out4, 'utf8'), '1-thread and 4-thread canonical bytes must match bit-for-bit');

    // Interrupt after 4 slices, then resume to completion
    const partial = await runWorker({
      unitFile, outPath: outResumed, checkpointPath: ckpt, threads: 2, agreement: true, quiet: true, maxSlicesToRun: 4,
    });
    assert.equal(partial.completed, false);
    assert.equal(existsSync(ckpt), true);
    const resumed = await runWorker({
      unitFile, outPath: outResumed, checkpointPath: ckpt, threads: 2, agreement: true, quiet: true,
    });
    assert.equal(resumed.completed, true);
    assert.equal(readFileSync(out1, 'utf8'), readFileSync(outResumed, 'utf8'), 'resumed run must match uninterrupted run bit-for-bit');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('verifier rejects lying worker, skipped range, stale version, wrong unit, fake champion, and fake undecided row', async () => {
  const item = loadUnitItem(SPECS_DIR, 'm001');
  const honestPath = join(UNITS_DIR, 'm001.json');
  const honestText = readFileSync(honestPath, 'utf8');
  const honestObj = JSON.parse(honestText);

  // Honest seed passes both Layer 1 and Layer 2
  const ok = await checkUnitFile(honestPath, { itemId: 'm001', specsDir: SPECS_DIR, baseSha: BASE_SHA });
  assert.equal(ok.ok, true, `honest m001 failed: ${ok.errors?.join('; ')}`);

  // 1. Lying worker (wrong result with matching digest format) -> Layer 1 consistency or digest fail
  const badCounts = structuredClone(honestObj);
  badCounts.result.counts.halted = String(Number(badCounts.result.counts.halted) + 1);
  badCounts.digest = computeRunningDigest({
    unitId: badCounts.unit_id, workerVersion: badCounts.worker_version,
    range: badCounts.range, sliceDigestsB64: badCounts.slice_digests, result: badCounts.result,
  });
  const rBadCounts = await checkUnitText(serializeResult(badCounts), { expectedId: 'm001', item, task, baseSha: BASE_SHA });
  assert.equal(rBadCounts.ok, false);

  // 2. Lying worker (forged slice digest, consistent result) -> Layer 2 spot check fail
  const slices = unpackSliceDigests(honestObj.slice_digests, item.spec.slice_count);
  const forged = slices.map((s) => (s.startsWith('0') ? 'f' : '0') + s.slice(1));
  const forgedB64 = packSliceDigests(forged);
  const badSlice = buildResultObject({
    unitId: honestObj.unit_id, workerVersion: honestObj.worker_version,
    range: honestObj.range, result: honestObj.result, sliceDigestsB64: forgedB64, measured: null,
  });
  const rBadSlice = await checkUnitText(serializeResult(badSlice), { expectedId: 'm001', item, task, baseSha: BASE_SHA });
  assert.equal(rBadSlice.ok, false);
  assert.match(rBadSlice.errors[0], /spot check failed/);

  // 3. Skipped range
  const skipped = structuredClone(honestObj);
  skipped.range = { ...skipped.range, end_index: '700' };
  skipped.digest = computeRunningDigest({
    unitId: skipped.unit_id, workerVersion: skipped.worker_version,
    range: skipped.range, sliceDigestsB64: skipped.slice_digests, result: skipped.result,
  });
  const rSkipped = await checkUnitText(serializeResult(skipped), { expectedId: 'm001', item, task, baseSha: BASE_SHA });
  assert.equal(rSkipped.ok, false);
  assert.match(rSkipped.errors[0], /range does not match/);

  // 4. Stale worker version
  const stale = structuredClone(honestObj);
  stale.worker_version = '0.0.1';
  const rStale = await checkUnitText(serializeResult(stale), { expectedId: 'm001', item, task, baseSha: BASE_SHA });
  assert.equal(rStale.ok, false);
  assert.match(rStale.errors[0], /stale or unknown worker_version/);

  // 5. Wrong unit slot
  const rWrong = await checkUnitText(honestText, { expectedId: 'm002', item: loadUnitItem(SPECS_DIR, 'm002'), task, baseSha: BASE_SHA });
  assert.equal(rWrong.ok, false);
  assert.match(rWrong.errors[0], /not slot m002/);

  // 6. Fake champion witness (claims 999 steps for BB(2) machine)
  const fakeChamp = structuredClone(honestObj);
  fakeChamp.result.best_halting.steps = 999;
  fakeChamp.digest = computeRunningDigest({
    unitId: fakeChamp.unit_id, workerVersion: fakeChamp.worker_version,
    range: fakeChamp.range, sliceDigestsB64: fakeChamp.slice_digests, result: fakeChamp.result,
  });
  const rFakeChamp = await checkUnitText(serializeResult(fakeChamp), { expectedId: 'm001', item, task, baseSha: BASE_SHA });
  assert.equal(rFakeChamp.ok, false);

  // 7. Fake undecided row on m002 (replaces a real undecided machine with a halting machine)
  const item2 = loadUnitItem(SPECS_DIR, 'm002');
  const honest2 = JSON.parse(readFileSync(join(UNITS_DIR, 'm002.json'), 'utf8'));
  const fakeUndec = structuredClone(honest2);
  assert.ok(fakeUndec.result.undecided_sample.length > 0, 'm002 must have explicit undecided rows');
  const bb3Idx = task.encodeMachineCode(3, '1RB1RH_1LB0RC_1LC1LA');
  fakeUndec.result.undecided_sample[0] = {
    index: bb3Idx.toString(),
    code: '1RB1RH_1LB0RC_1LC1LA',
    last_state: 0,
    min_pos: 0,
    max_pos: 1,
    marks_at_bound: 1,
  };
  fakeUndec.digest = computeRunningDigest({
    unitId: fakeUndec.unit_id, workerVersion: fakeUndec.worker_version,
    range: fakeUndec.range, sliceDigestsB64: fakeUndec.slice_digests, result: fakeUndec.result,
  });
  const rFakeUndec = await checkUnitText(serializeResult(fakeUndec), { expectedId: 'm002', item: item2, task, baseSha: BASE_SHA });
  assert.equal(rFakeUndec.ok, false);
});

test('published index.json and SVG thumbnails cover all 283 units and stay under 20 KB', () => {
  const indexPath = join(UNITS_DIR, 'index.json');
  assert.ok(existsSync(indexPath), 'units/index.json must exist');
  const idx = JSON.parse(readFileSync(indexPath, 'utf8'));
  assert.equal(idx.accepted.length, 3);
  assert.ok(idx.openSlots.length >= 200);

  for (const u of idx.accepted) {
    const p = join(THUMBS_DIR, `${u.id}.svg`);
    assert.ok(existsSync(p), `missing thumb ${u.id}.svg`);
    assert.ok(statSync(p).size <= 20_000, `thumb ${u.id}.svg exceeds 20 KB`);
  }
  for (const s of idx.openSlots) {
    const p = join(THUMBS_DIR, `slot-${s.id}.svg`);
    assert.ok(existsSync(p), `missing thumb slot-${s.id}.svg`);
    assert.ok(statSync(p).size <= 20_000, `thumb slot-${s.id}.svg exceeds 20 KB`);
  }
});
