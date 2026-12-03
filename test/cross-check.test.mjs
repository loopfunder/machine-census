import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DECIDER_KINDS,
  canonicalSpaceSize,
  classifyMachine,
  decodeMachine,
  encodeMachineCode,
  formatMachineCode,
} from '../tools/worker/task.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));

// Deliberately independent, minimal, unoptimized naive Turing machine simulator
// using a plain JS Map tape and zero deciders.
function naiveSimulate(table, maxSteps) {
  const tape = new Map();
  let head = 0;
  let state = 0;
  for (let step = 1; step <= maxSteps; step++) {
    const sym = tape.get(head) ?? 0;
    const tr = table[state * 2 + sym];
    if (tr.write === 0) tape.delete(head);
    else tape.set(head, tr.write);
    head += tr.move;
    if (tr.next === -1) {
      return { halted: true, steps: step, marks: tape.size };
    }
    state = tr.next;
  }
  return { halted: false, steps: maxSteps, marks: tape.size };
}

test('bijective encode/decode round-trip across n=2,3,4,5 and known Busy Beaver champions', () => {
  const known = [
    { n: 2, code: '1RB1LB_1LA1RH', steps: 6, marks: 4 },
    { n: 3, code: '1RB1RH_1LB0RC_1LC1LA', steps: 21, marks: 5 },
    { n: 3, code: '1RB1RH_0RC1RB_1LC1LA', steps: 14, marks: 6 },
    { n: 4, code: '1RB1LB_1LA0LC_1RH1LD_1RD0RA', steps: 107, marks: 13 },
    { n: 5, code: '1RB1LC_1RC1RB_1RD0LE_1LA1LD_1RH0LA', steps: null, marks: null },
  ];
  for (const item of known) {
    const idx = encodeMachineCode(item.n, item.code);
    assert.ok(idx >= 0n && idx < canonicalSpaceSize(item.n), `${item.code} inside canonical space`);
    assert.equal(formatMachineCode(item.n, idx), item.code);
    const decoded = decodeMachine(item.n, idx);
    if (item.steps !== null) {
      const ref = naiveSimulate(decoded, 500);
      assert.equal(ref.halted, true);
      assert.equal(ref.steps, item.steps);
      assert.equal(ref.marks, item.marks);
    }
  }
});

test('independent naive simulator cross-check on all 729 TM(2,2) machines', () => {
  const total = Number(canonicalSpaceSize(2));
  assert.equal(total, 729);
  let halted = 0;
  let maxSteps = 0;
  let maxMarks = 0;
  let undecided = 0;
  for (let i = 0; i < total; i++) {
    const res = classifyMachine(2, BigInt(i), { maxSteps: 200 });
    const ref = naiveSimulate(decodeMachine(2, BigInt(i)), 2000);
    if (res.kind === 'halted') {
      assert.equal(ref.halted, true, `n=2 #${i} claimed halted`);
      assert.equal(res.steps, ref.steps);
      assert.equal(res.marks, ref.marks);
      halted++;
      if (res.steps > maxSteps) maxSteps = res.steps;
      if (res.marks > maxMarks) maxMarks = res.marks;
    } else if (res.kind === 'undecided') {
      undecided++;
    } else {
      assert.ok(DECIDER_KINDS.includes(res.kind), `unknown decider kind ${res.kind}`);
      assert.equal(ref.halted, false, `n=2 #${i} proved ${res.kind} must not halt in 2000 naive steps`);
    }
  }
  assert.equal(maxSteps, 6, 'reproduces exact BB(2)=6');
  assert.equal(maxMarks, 4, 'reproduces exact Sigma(2)=4');
  assert.equal(undecided, 0, 'all 729 TM(2,2) machines decided');
  assert.equal(halted, 127);
});

test('finite step bound NEVER claims non-halting: Brady BB(4) at bound=50 and Marxen-Buntrock BB(5) at bound=4096 must be undecided', () => {
  const bb4Idx = encodeMachineCode(4, '1RB1LB_1LA0LC_1RH1LD_1RD0RA');
  const truncated = classifyMachine(4, bb4Idx, { maxSteps: 50 });
  assert.equal(truncated.kind, 'undecided', 'finite simulation reaching bound=50 must classify BB(4) as undecided, never non-halting');

  const full = classifyMachine(4, bb4Idx, { maxSteps: 500 });
  assert.equal(full.kind, 'halted');
  assert.equal(full.steps, 107);
  assert.equal(full.marks, 13);

  const bb5Idx = encodeMachineCode(5, '1RB1LC_1RC1RB_1RD0LE_1LA1LD_1RH0LA');
  const bb5 = classifyMachine(5, bb5Idx, { maxSteps: 4096 });
  assert.equal(bb5.kind, 'undecided', 'BB(5) halts at 47,176,870 steps so bound=4096 MUST classify it as undecided, never non-halting');
});

test('independent cross-check across >= 400 sampled TM(3,2), TM(4,2), TM(5,2) machines exercising every decider', () => {
  const seenKinds = new Set();
  let checked = 0;

  // Targeted + strided samples across n=3,4,5
  const batches = [
    { n: 3, count: 160, stride: 2311n, maxSteps: 500 },
    { n: 4, count: 160, stride: 1961177n, maxSteps: 500 },
    { n: 5, count: 120, start: 8n * (21n ** 8n), stride: 1260761977n, maxSteps: 500 },
  ];

  // Add targeted witnesses known to exercise backward-unhalting and tape-invariant
  const targeted = [
    { n: 3, idx: encodeMachineCode(3, '1RB0LA_0LA0LC_0LA1RH') }, // backward-unhalting witness
    { n: 3, idx: encodeMachineCode(3, '1RB1RH_0RC1RB_1LC1LA') }, // BB(3)
    { n: 4, idx: encodeMachineCode(4, '1RB1LB_1LA0LC_1RH1LD_1RD0RA') }, // BB(4)
  ];

  for (const item of targeted) {
    const res = classifyMachine(item.n, item.idx, { maxSteps: 500 });
    const ref = naiveSimulate(decodeMachine(item.n, item.idx), 4000);
    seenKinds.add(res.kind);
    if (res.kind === 'halted') {
      assert.equal(ref.halted, true);
      assert.equal(res.steps, ref.steps);
      assert.equal(res.marks, ref.marks);
    } else if (res.kind !== 'undecided') {
      assert.equal(ref.halted, false, `targeted ${item.n}#${item.idx} (${res.kind}) must not halt in 4000 steps`);
    }
    checked++;
  }

  for (const b of batches) {
    const start = b.start ?? 0n;
    const total = canonicalSpaceSize(b.n);
    for (let k = 0; k < b.count; k++) {
      const idx = (start + BigInt(k) * b.stride) % total;
      const res = classifyMachine(b.n, idx, { maxSteps: b.maxSteps });
      const ref = naiveSimulate(decodeMachine(b.n, idx), 4000);
      seenKinds.add(res.kind);
      if (res.kind === 'halted') {
        assert.equal(ref.halted, true);
        assert.equal(res.steps, ref.steps);
        assert.equal(res.marks, ref.marks);
      } else if (res.kind === 'undecided') {
        assert.equal(ref.halted && ref.steps <= b.maxSteps, false, 'undecided machine must not have halted within maxSteps');
      } else {
        assert.equal(ref.halted, false, `n=${b.n} #${idx} classified ${res.kind} halted at ${ref.steps}`);
      }
      checked++;
    }
  }

  assert.ok(checked >= 400, `checked ${checked} >= 400 machines`);
  for (const kind of ['halted', 'no-halt-reachable', 'cycler', 'translated-cycler']) {
    assert.ok(seenKinds.has(kind), `cross-check must exercise ${kind}`);
  }
});

test('three published seed units exist and reproduce exact BB(2)=6, BB(3)=21, BB(4)=107 landmarks', () => {
  const expectations = [
    { id: 'm001', states: 2, total: 729, bestSteps: 6, bestMarks: 4, undecided: 0 },
    { id: 'm002', states: 3, total: 371293, bestSteps: 21, bestMarks: 6 },
    { id: 'm003', states: 4, total: 1419857, bestSteps: 107, bestMarks: 13 },
  ];
  for (const exp of expectations) {
    const file = join(ROOT, 'units', `${exp.id}.json`);
    assert.ok(existsSync(file), `seed file units/${exp.id}.json must exist`);
    const data = JSON.parse(readFileSync(file, 'utf8'));
    assert.equal(data.unit_id, exp.id);
    assert.equal(data.range.states, exp.states);
    assert.equal(Number(data.result.total_machines), exp.total);
    assert.equal(data.result.best_halting.steps, exp.bestSteps);
    assert.equal(data.result.best_marks.marks, exp.bestMarks);
    if (exp.undecided !== undefined) {
      assert.equal(Number(data.result.counts.undecided), exp.undecided);
    }
  }
});
