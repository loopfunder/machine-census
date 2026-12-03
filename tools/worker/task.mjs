// Machine Census — Deterministic small 2-symbol Turing machine classifier and
// work-unit task module for kit-units.
// Node 22 standard library only. Zero network, zero randomness, zero arbitrary code.
// All arithmetic is exact integer / BigInt. Finite simulation NEVER claims non-halting:
// any machine reaching max_steps without halting or being proved non-halting by one
// of the five documented sound deciders is explicitly recorded as "undecided".
import { performance } from 'node:perf_hooks';
import { BudgetExceededError, TIER_SPEC } from './lib.mjs';

export const WORKER_VERSION = '1.0.0';
export const DEFAULT_MAX_STEPS = 4096;
export const UNDECIDED_SAMPLE_CAP = 32;
export const DECIDER_KINDS = Object.freeze([
  'no-halt-reachable',
  'cycler',
  'translated-cycler',
  'backward-unhalting',
  'tape-invariant',
]);
export const ALL_CLASSES = Object.freeze(['halted', ...DECIDER_KINDS, 'undecided']);

const STATE_NAMES = 'ABCDE';
const DECIMAL_RE = /^(?:0|[1-9][0-9]*)$/;

// Known published Busy Beaver landmarks (for site display and verification context).
export const KNOWN_LANDMARKS = Object.freeze({
  2: Object.freeze({
    states: 2,
    total: '729',
    bb: 6,
    sigma: 4,
    champion: '1RB1LB_1LA1RH',
    status: 'known',
    note: 'Complete canonical TM(2,2) space (Rado 1962)',
  }),
  3: Object.freeze({
    states: 3,
    total: '371293',
    bb: 21,
    sigma: 6,
    champion: '1RB1RH_1LB0RC_1LC1LA',
    status: 'known',
    note: 'Complete canonical TM(3,2) space (Lin and Rado 1965)',
  }),
  4: Object.freeze({
    states: 4,
    total: '313788397',
    bb: 107,
    sigma: 13,
    champion: '1RB1LB_1LA0LC_1RH1LD_1RD0RA',
    status: 'known',
    note: 'Complete canonical TM(4,2) space (Brady 1983)',
  }),
  5: Object.freeze({
    states: 5,
    total: '151291437444',
    bb: 47176870,
    sigma: 4098,
    champion: '1RB1LC_1RC1RB_1RD0LE_1LA1LD_1RH0LA',
    status: 'frontier',
    note: 'Four canonical 3-state-entering sectors of TM(5,2): (B,0) in {0LC, 1LC, 0RC, 1RC}',
  }),
});

export const B0_LABELS = Object.freeze([
  '0LA', '1LA', '0RA', '1RA',
  '0LB', '1LB', '0RB', '1RB',
  '0LC', '1LC', '0RC', '1RC',
  '1RH',
]);

// Canonical TM(n, 2) space size:
// - (A,0) = 1RB (fixed by L/R reflection + state relabelling)
// - For n >= 3, (B,0) has 13 choices (states A, B, C or HALT, eliminating C<->D<->E swap on step 1)
// - For n === 2, (B,0) has 9 choices (states A, B or HALT)
// - Remaining (2n - 2) transitions each have (4n + 1) choices.
export function canonicalSpaceSize(states) {
  if (!Number.isSafeInteger(states) || states < 2 || states > 5) {
    throw new Error(`unsupported state count: ${states}`);
  }
  const base = BigInt(4 * states + 1);
  const b0 = BigInt(states >= 3 ? 13 : 9);
  return b0 * (base ** BigInt(2 * states - 2));
}

export function transitionCodeToParts(code, states, isB0 = false) {
  const haltCode = isB0 && states >= 3 ? 12 : 4 * states;
  if (code === haltCode) {
    return { write: 1, move: 1, next: -1 };
  }
  return {
    write: code & 1,
    move: (code & 2) ? 1 : -1,
    next: code >> 2,
  };
}

export function formatTransition(write, move, next) {
  if (next === -1) return '1RH';
  return `${write}${move === 1 ? 'R' : 'L'}${STATE_NAMES[next]}`;
}

export function parseTransition(str, states) {
  if (typeof str !== 'string' || str.length !== 3) {
    throw new Error(`invalid transition: ${str}`);
  }
  if (str === '1RH') return { write: 1, move: 1, next: -1 };
  const write = str[0] === '0' ? 0 : str[0] === '1' ? 1 : -1;
  const move = str[1] === 'L' ? -1 : str[1] === 'R' ? 1 : 0;
  const next = STATE_NAMES.indexOf(str[2]);
  if (write < 0 || move === 0 || next < 0 || next >= states) {
    throw new Error(`invalid transition for n=${states}: ${str}`);
  }
  return { write, move, next };
}

// Decode a BigInt index in [0, canonicalSpaceSize(states)) into a flat 2*states table.
export function decodeMachine(states, indexInput) {
  const idx = typeof indexInput === 'bigint' ? indexInput : BigInt(indexInput);
  const limit = canonicalSpaceSize(states);
  if (idx < 0n || idx >= limit) {
    throw new Error(`machine index ${idx} out of range for TM(${states},2)`);
  }
  const base = BigInt(4 * states + 1);
  const b0 = BigInt(states >= 3 ? 13 : 9);
  const len = 2 * states;
  const table = new Array(len);
  table[0] = { write: 1, move: 1, next: 1 }; // (A,0) = 1RB

  const freeSlots = [];
  for (let i = 1; i < len; i++) {
    if (i !== 2) freeSlots.push(i);
  }
  let x = idx;
  for (let k = freeSlots.length - 1; k >= 0; k--) {
    const code = Number(x % base);
    x /= base;
    table[freeSlots[k]] = transitionCodeToParts(code, states, false);
  }
  const code0 = Number(x % b0);
  table[2] = transitionCodeToParts(code0, states, true);
  return table;
}

export function formatMachineCode(states, indexInput) {
  const table = decodeMachine(states, indexInput);
  const groups = [];
  for (let q = 0; q < states; q++) {
    const t0 = table[q * 2];
    const t1 = table[q * 2 + 1];
    groups.push(formatTransition(t0.write, t0.move, t0.next) + formatTransition(t1.write, t1.move, t1.next));
  }
  return groups.join('_');
}

export function encodeMachineCode(states, codeStr) {
  const groups = String(codeStr).split('_');
  if (groups.length !== states || groups.some((g) => g.length !== 6)) {
    throw new Error(`invalid TM(${states},2) code: ${codeStr}`);
  }
  const table = [];
  for (const g of groups) {
    table.push(parseTransition(g.slice(0, 3), states));
    table.push(parseTransition(g.slice(3, 6), states));
  }
  if (table[0].write !== 1 || table[0].move !== 1 || table[0].next !== 1) {
    throw new Error(`canonical space requires (A,0)=1RB, got ${groups[0].slice(0, 3)}`);
  }
  const base = BigInt(4 * states + 1);
  const b0Halt = states >= 3 ? 12 : 4 * states;
  const tB0 = table[2];
  if (states >= 3 && tB0.next >= 3) {
    throw new Error(`canonical space requires (B,0) in {A,B,C,H}, got ${groups[1].slice(0, 3)}`);
  }
  const code0 = tB0.next === -1 ? b0Halt : (tB0.next << 2) | (tB0.move === 1 ? 2 : 0) | tB0.write;
  let x = BigInt(code0);
  for (let i = 1; i < 2 * states; i++) {
    if (i === 2) continue;
    const t = table[i];
    const c = t.next === -1 ? 4 * states : (t.next << 2) | (t.move === 1 ? 2 : 0) | t.write;
    x = x * base + BigInt(c);
  }
  return x;
}

const MAX_EXTENT_RECORDS = 16;

// Reusable scratch buffers for zero-allocation hot-loop simulation.
export function createScratch(maxSteps = DEFAULT_MAX_STEPS) {
  return {
    maxSteps,
    tape: new Uint8Array(2 * maxSteps + 5),
    offset: maxSteps + 2,
    ctlVisited: new Uint8Array(32 * 6),
    ctlQueue: new Int32Array(32 * 6),
    write: new Uint8Array(12),
    move: new Int8Array(12),
    next: new Int8Array(12),
    seenConfigs: new Set(),
    rLen: new Int32Array(6),
    lLen: new Int32Array(6),
    rHead: Array.from({ length: 6 }, () => new Int32Array(MAX_EXTENT_RECORDS)),
    rMinP: Array.from({ length: 6 }, () => new Int32Array(MAX_EXTENT_RECORDS)),
    rMinSince: Array.from({ length: 6 }, () => new Int32Array(MAX_EXTENT_RECORDS)),
    rSnap: Array.from({ length: 6 }, () => new Array(MAX_EXTENT_RECORDS)),
    lHead: Array.from({ length: 6 }, () => new Int32Array(MAX_EXTENT_RECORDS)),
    lMaxP: Array.from({ length: 6 }, () => new Int32Array(MAX_EXTENT_RECORDS)),
    lMaxSince: Array.from({ length: 6 }, () => new Int32Array(MAX_EXTENT_RECORDS)),
    lSnap: Array.from({ length: 6 }, () => new Array(MAX_EXTENT_RECORDS)),
  };
}

function decodeIntoScratch(states, idxBig, scratch) {
  const base = BigInt(4 * states + 1);
  const b0 = BigInt(states >= 3 ? 13 : 9);
  const b0Halt = states >= 3 ? 12 : 4 * states;
  const haltCode = 4 * states;
  const len = 2 * states;
  const { write, move, next } = scratch;
  write[0] = 1;
  move[0] = 1;
  next[0] = 1;

  let x = idxBig;
  for (let t = len - 1; t >= 1; t--) {
    if (t === 2) continue;
    const code = Number(x % base);
    x /= base;
    if (code === haltCode) {
      write[t] = 1;
      move[t] = 1;
      next[t] = -1;
    } else {
      write[t] = code & 1;
      move[t] = (code & 2) ? 1 : -1;
      next[t] = code >> 2;
    }
  }
  const code0 = Number(x % b0);
  if (code0 === b0Halt) {
    write[2] = 1;
    move[2] = 1;
    next[2] = -1;
  } else {
    write[2] = code0 & 1;
    move[2] = (code0 & 2) ? 1 : -1;
    next[2] = code0 >> 2;
  }
}

// Decider 1: Static (state, symbol) reachability.
// Soundness: starting from state A with only symbol 0 on the tape, we compute the
// monotone closure of reachable states and writable symbols. If no reachable
// (state, symbol) transitions to HALT, no execution can ever halt.
function decideNoHaltReachable(states, write, next) {
  let symMask = 1; // bit 0 = symbol 0
  let stateMask = 1; // bit 0 = state A
  let changed = true;
  while (changed) {
    changed = false;
    for (let s = 0; s < states; s++) {
      if (!(stateMask & (1 << s))) continue;
      for (let sym = 0; sym < 2; sym++) {
        if (!(symMask & (1 << sym))) continue;
        const t = (s << 1) | sym;
        const ns = next[t];
        if (ns === -1) return false;
        const wBit = 1 << write[t];
        if (!(symMask & wBit)) {
          symMask |= wBit;
          changed = true;
        }
        const sBit = 1 << ns;
        if (!(stateMask & sBit)) {
          stateMask |= sBit;
          changed = true;
        }
      }
    }
  }
  return true;
}

// Decider 4: Complete finite-depth backward unreachability from all HALT transitions.
// Soundness: starts from every (q, sym) partial configuration triggering HALT and
// enumerates ALL valid one-step predecessor partial configurations up to maxDepth.
// If the entire predecessor tree dies out (0 surviving nodes) without ever matching
// the initial all-zero state A and without hitting maxFrontier, no halting trace exists.
function decideBackwardUnhalting(states, write, move, next, maxDepth = 10, maxFrontier = 48) {
  let frontier = [];
  for (let q = 0; q < states; q++) {
    for (let s = 0; s < 2; s++) {
      if (next[(q << 1) | s] === -1) {
        if (q === 0 && s === 0) return false;
        frontier.push({ q, head: 0, cells: new Map([[0, s]]) });
      }
    }
  }
  if (frontier.length === 0) return true;

  const rev = Array.from({ length: states }, () => []);
  for (let pq = 0; pq < states; pq++) {
    for (let ps = 0; ps < 2; ps++) {
      const t = (pq << 1) | ps;
      const nq = next[t];
      if (nq >= 0) rev[nq].push({ pq, ps, w: write[t], mv: move[t] });
    }
  }

  for (let d = 0; d < maxDepth; d++) {
    const nextF = [];
    for (const cfg of frontier) {
      for (const tr of rev[cfg.q]) {
        const prevHead = cfg.head - tr.mv;
        const expectedWrite = cfg.cells.get(prevHead);
        if (expectedWrite !== undefined && expectedWrite !== tr.w) continue;
        const nc = new Map(cfg.cells);
        nc.set(prevHead, tr.ps);
        if (tr.pq === 0) {
          let allZero = true;
          for (const v of nc.values()) {
            if (v !== 0) {
              allZero = false;
              break;
            }
          }
          if (allZero) return false;
        }
        nextF.push({ q: tr.pq, head: prevHead, cells: nc });
        if (nextF.length > maxFrontier) return false;
      }
    }
    if (nextF.length === 0) return true;
    frontier = nextF;
  }
  return false;
}

// Decider 5: 1-neighbor abstract tape-language closure (Closed Tape Language).
// Abstract state: (q, L, l1, cur, r1, R) where l1 = tape[head-1], cur = tape[head],
// r1 = tape[head+1], L = 1 iff symbol 1 may appear at <= head-2 (0 always allowed),
// R = 1 iff symbol 1 may appear at >= head+2 (0 always allowed).
// Soundness: over-approximates every concrete transition from a reached concrete
// configuration. If no reachable abstract state triggers HALT, concrete execution never halts.
function decideTapeInvariant(states, write, next, move, scratch, initState, initL, initL1, initCur, initR1, initR) {
  const { ctlVisited, ctlQueue } = scratch;
  ctlVisited.fill(0, 0, 32 * states);
  let qHead = 0;
  let qTail = 0;
  const start = (((((initState << 1) | initL) << 1) | initL1) << 1 | initCur) << 2 | (initR1 << 1) | initR;
  ctlVisited[start] = 1;
  ctlQueue[qTail++] = start;

  while (qHead < qTail) {
    const id = ctlQueue[qHead++];
    const R = id & 1;
    const r1 = (id >> 1) & 1;
    const cur = (id >> 2) & 1;
    const l1 = (id >> 3) & 1;
    const L = (id >> 4) & 1;
    const q = id >> 5;
    const t = (q << 1) | cur;
    const ns = next[t];
    if (ns === -1) return false;
    const w = write[t];
    const mv = move[t];
    if (mv === 1) {
      const nL = L | l1;
      for (let nr1 = 0; nr1 <= R; nr1++) {
        const nid = (((((ns << 1) | nL) << 1) | w) << 1 | r1) << 2 | (nr1 << 1) | R;
        if (!ctlVisited[nid]) {
          ctlVisited[nid] = 1;
          ctlQueue[qTail++] = nid;
        }
      }
    } else {
      const nR = R | r1;
      for (let nl1 = 0; nl1 <= L; nl1++) {
        const nid = (((((ns << 1) | L) << 1) | nl1) << 1 | l1) << 2 | (w << 1) | nR;
        if (!ctlVisited[nid]) {
          ctlVisited[nid] = 1;
          ctlQueue[qTail++] = nid;
        }
      }
    }
  }
  return true;
}

function checkTapeInvariantFromTape(states, write, next, move, scratch, state, head, minP, maxP) {
  const { tape } = scratch;
  let L = 0;
  let R = 0;
  for (let x = minP; x <= head - 2; x++) {
    if (tape[x]) { L = 1; break; }
  }
  for (let x = head + 2; x <= maxP; x++) {
    if (tape[x]) { R = 1; break; }
  }
  const l1 = head - 1 >= minP ? tape[head - 1] : 0;
  const r1 = head + 1 <= maxP ? tape[head + 1] : 0;
  return decideTapeInvariant(states, write, next, move, scratch, state, L, l1, tape[head], r1, R);
}

// Classify one canonical TM(states, 2) machine deterministically.
// Returns { kind, steps, marks, lastState, minPos, maxPos }.
export function classifyMachine(states, indexInput, { maxSteps = DEFAULT_MAX_STEPS, scratch = null } = {}) {
  const idx = typeof indexInput === 'bigint' ? indexInput : BigInt(indexInput);
  const sc = scratch && scratch.maxSteps >= maxSteps ? scratch : createScratch(maxSteps);
  decodeIntoScratch(states, idx, sc);
  const {
    write, move, next, tape, offset, seenConfigs,
    rLen, lLen, rHead, rMinP, rMinSince, rSnap, lHead, lMaxP, lMaxSince, lSnap,
  } = sc;

  if (decideNoHaltReachable(states, write, next)) {
    return { kind: 'no-halt-reachable', steps: 0, marks: 0, lastState: 0, minPos: 0, maxPos: 0 };
  }

  let head = offset;
  let state = 0;
  let minP = head;
  let maxP = head;
  let marks = 0;
  tape[head] = 0;
  seenConfigs.clear();
  rLen.fill(0, 0, states);
  lLen.fill(0, 0, states);

  let outcome = null;

  for (let step = 0; step < maxSteps; step++) {
    const sym = tape[head];
    const t = (state << 1) | sym;
    const w = write[t];
    if (w !== sym) {
      tape[head] = w;
      marks += w ? 1 : -1;
    }
    const ns = next[t];
    const mv = move[t];
    head += mv;
    state = ns;

    if (ns === -1) {
      outcome = { kind: 'halted', steps: step + 1, marks, lastState: -1, minPos: minP - offset, maxPos: maxP - offset };
      break;
    }

    // Track exact minimum/maximum head excursion since each saved extent record in O(1).
    if (mv === -1) {
      for (let s = 0; s < states; s++) {
        const nRec = rLen[s];
        if (nRec > 0) {
          const arr = rMinSince[s];
          for (let k = 0; k < nRec; k++) if (head < arr[k]) arr[k] = head;
        }
      }
    } else {
      for (let s = 0; s < states; s++) {
        const nRec = lLen[s];
        if (nRec > 0) {
          const arr = lMaxSince[s];
          for (let k = 0; k < nRec; k++) if (head > arr[k]) arr[k] = head;
        }
      }
    }

    // Decider 3: Translated Cycler at strict tape extent records.
    if (head > maxP) {
      maxP = head;
      tape[head] = 0;
      seenConfigs.clear();
      const nRec = rLen[state];
      const rh = rHead[state];
      const rm = rMinP[state];
      const rms = rMinSince[state];
      const rs = rSnap[state];
      for (let k = nRec - 1; k >= 0; k--) {
        const ph = rh[k];
        const dx = head - ph;
        const L = rms[k];
        const pm = rm[k];
        const snap = rs[k];
        let ok = true;
        for (let x = L; x <= ph; x++) {
          const prevVal = x >= pm ? snap[x - pm] : 0;
          if (tape[x + dx] !== prevVal) {
            ok = false;
            break;
          }
        }
        if (ok) {
          outcome = { kind: 'translated-cycler', steps: step + 1, marks, lastState: state, minPos: minP - offset, maxPos: maxP - offset };
          break;
        }
      }
      if (outcome) break;
      if (nRec < MAX_EXTENT_RECORDS) {
        rh[nRec] = head;
        rm[nRec] = minP;
        rms[nRec] = head;
        rs[nRec] = tape.slice(minP, head + 1);
        rLen[state] = nRec + 1;
      }
    } else if (head < minP) {
      minP = head;
      tape[head] = 0;
      seenConfigs.clear();
      const nRec = lLen[state];
      const lh = lHead[state];
      const lm = lMaxP[state];
      const lms = lMaxSince[state];
      const ls = lSnap[state];
      for (let k = nRec - 1; k >= 0; k--) {
        const ph = lh[k];
        const dx = ph - head;
        const R = lms[k];
        const pm = lm[k];
        const snap = ls[k];
        let ok = true;
        for (let x = ph; x <= R; x++) {
          const prevVal = x <= pm ? snap[x - ph] : 0;
          if (tape[x - dx] !== prevVal) {
            ok = false;
            break;
          }
        }
        if (ok) {
          outcome = { kind: 'translated-cycler', steps: step + 1, marks, lastState: state, minPos: minP - offset, maxPos: maxP - offset };
          break;
        }
      }
      if (outcome) break;
      if (nRec < MAX_EXTENT_RECORDS) {
        lh[nRec] = head;
        lm[nRec] = maxP;
        lms[nRec] = head;
        ls[nRec] = tape.slice(head, maxP + 1);
        lLen[state] = nRec + 1;
      }
    } else if (maxP - minP <= 43) {
      // Decider 2: Exact Configuration Cycler using a collision-free 53-bit integer key
      // (3 bits state + 6 bits relative head + 44 bits exact tape window; cleared on extent change).
      let bits = 0;
      for (let x = minP; x <= maxP; x++) bits = bits * 2 + tape[x];
      const key = (state * 64 + (head - minP)) * 17592186044416 + bits;
      if (seenConfigs.has(key)) {
        outcome = { kind: 'cycler', steps: step + 1, marks, lastState: state, minPos: minP - offset, maxPos: maxP - offset };
        break;
      }
      seenConfigs.add(key);
    }

    // Early sound proof checks at step 32 to avoid unnecessary simulation of provable non-halters.
    if (step === 31) {
      if (decideBackwardUnhalting(states, write, move, next, 8, 32)) {
        outcome = { kind: 'backward-unhalting', steps: step + 1, marks, lastState: state, minPos: minP - offset, maxPos: maxP - offset };
        break;
      }
      if (checkTapeInvariantFromTape(states, write, next, move, sc, state, head, minP, maxP)) {
        outcome = { kind: 'tape-invariant', steps: step + 1, marks, lastState: state, minPos: minP - offset, maxPos: maxP - offset };
        break;
      }
    }
  }

  if (!outcome) {
    if (decideBackwardUnhalting(states, write, move, next, 12, 64)) {
      outcome = { kind: 'backward-unhalting', steps: maxSteps, marks, lastState: state, minPos: minP - offset, maxPos: maxP - offset };
    } else if (checkTapeInvariantFromTape(states, write, next, move, sc, state, head, minP, maxP)) {
      outcome = { kind: 'tape-invariant', steps: maxSteps, marks, lastState: state, minPos: minP - offset, maxPos: maxP - offset };
    } else {
      // Honest explicit undecided outcome: finite simulation NEVER proves non-halting.
      outcome = { kind: 'undecided', steps: maxSteps, marks, lastState: state, minPos: minP - offset, maxPos: maxP - offset };
    }
  }

  tape.fill(0, minP, maxP + 1);
  return outcome;
}

// Compute one strided slice of a work unit.
// Striding balances work across slices so Layer 2 spot checks stay fast and predictable.
export function computeSlice(spec, sliceIndex, { deadline = Infinity } = {}) {
  const { states, start_index, end_index, max_steps } = spec.range;
  const sliceCount = spec.slice_count;
  const start = BigInt(start_index);
  const end = BigInt(end_index);
  const stride = BigInt(sliceCount);

  const counts = {};
  for (const k of ALL_CLASSES) counts[k] = 0n;
  let total = 0n;
  let bestHalting = null;
  let bestMarks = null;
  const undecidedSample = [];

  const sc = createScratch(max_steps);
  let iter = 0;

  for (let idx = start + BigInt(sliceIndex); idx < end; idx += stride) {
    if ((iter & 2047) === 0 && performance.now() > deadline) {
      throw new BudgetExceededError('too large to verify: spot-check time budget exceeded');
    }
    iter++;

    const r = classifyMachine(states, idx, { maxSteps: max_steps, scratch: sc });
    counts[r.kind] += 1n;
    total += 1n;

    if (r.kind === 'halted') {
      if (
        !bestHalting ||
        r.steps > bestHalting.steps ||
        (r.steps === bestHalting.steps && r.marks > bestHalting.marks) ||
        (r.steps === bestHalting.steps && r.marks === bestHalting.marks && idx < BigInt(bestHalting.index))
      ) {
        bestHalting = { index: idx.toString(), code: formatMachineCode(states, idx), steps: r.steps, marks: r.marks };
      }
      if (
        !bestMarks ||
        r.marks > bestMarks.marks ||
        (r.marks === bestMarks.marks && r.steps > bestMarks.steps) ||
        (r.marks === bestMarks.marks && r.steps === bestMarks.steps && idx < BigInt(bestMarks.index))
      ) {
        bestMarks = { index: idx.toString(), code: formatMachineCode(states, idx), steps: r.steps, marks: r.marks };
      }
    } else if (r.kind === 'undecided' && undecidedSample.length < UNDECIDED_SAMPLE_CAP) {
      undecidedSample.push({
        index: idx.toString(),
        code: formatMachineCode(states, idx),
        last_state: r.lastState,
        min_pos: r.minPos,
        max_pos: r.maxPos,
        marks_at_bound: r.marks,
      });
    }
  }

  const serializedCounts = {};
  for (const k of ALL_CLASSES) serializedCounts[k] = counts[k].toString();

  return {
    total_machines: total.toString(),
    counts: serializedCounts,
    best_halting: bestHalting,
    best_marks: bestMarks,
    undecided_sample: undecidedSample,
  };
}

export function foldSlices(_spec, orderedSliceOutputs) {
  const counts = {};
  for (const k of ALL_CLASSES) counts[k] = 0n;
  let total = 0n;
  let bestHalting = null;
  let bestMarks = null;
  const allUndecided = [];

  for (const slice of orderedSliceOutputs) {
    total += BigInt(slice.total_machines);
    for (const k of ALL_CLASSES) counts[k] += BigInt(slice.counts[k]);

    const bh = slice.best_halting;
    if (bh) {
      if (
        !bestHalting ||
        bh.steps > bestHalting.steps ||
        (bh.steps === bestHalting.steps && bh.marks > bestHalting.marks) ||
        (bh.steps === bestHalting.steps && bh.marks === bestHalting.marks && BigInt(bh.index) < BigInt(bestHalting.index))
      ) {
        bestHalting = bh;
      }
    }

    const bm = slice.best_marks;
    if (bm) {
      if (
        !bestMarks ||
        bm.marks > bestMarks.marks ||
        (bm.marks === bestMarks.marks && bm.steps > bestMarks.steps) ||
        (bm.marks === bestMarks.marks && bm.steps === bestMarks.steps && BigInt(bm.index) < BigInt(bestMarks.index))
      ) {
        bestMarks = bm;
      }
    }

    for (const row of slice.undecided_sample) {
      allUndecided.push(row);
    }
  }

  allUndecided.sort((a, b) => {
    const ai = BigInt(a.index);
    const bi = BigInt(b.index);
    return ai < bi ? -1 : ai > bi ? 1 : 0;
  });
  const undecidedSample = allUndecided.slice(0, UNDECIDED_SAMPLE_CAP);
  const serializedCounts = {};
  for (const k of ALL_CLASSES) serializedCounts[k] = counts[k].toString();

  return {
    total_machines: total.toString(),
    counts: serializedCounts,
    best_halting: bestHalting,
    best_marks: bestMarks,
    undecided_truncated: counts.undecided > BigInt(UNDECIDED_SAMPLE_CAP),
    undecided_sample: undecidedSample,
  };
}

function validateWitness(label, w, states, start, end, maxSteps) {
  if (!w || typeof w !== 'object' || Array.isArray(w)) return `${label} must be an object`;
  const allowed = new Set(['index', 'code', 'steps', 'marks']);
  for (const k of Object.keys(w)) if (!allowed.has(k)) return `${label} has unknown key ${k}`;
  if (typeof w.index !== 'string' || !DECIMAL_RE.test(w.index)) return `${label}.index must be a decimal integer string`;
  const idx = BigInt(w.index);
  if (idx < start || idx >= end) return `${label}.index ${w.index} is outside unit range`;
  const expectedCode = formatMachineCode(states, idx);
  if (w.code !== expectedCode) return `${label}.code does not match index ${w.index}`;
  if (!Number.isSafeInteger(w.steps) || w.steps < 1 || w.steps > maxSteps) {
    return `${label}.steps must be an integer in 1..${maxSteps}`;
  }
  if (!Number.isSafeInteger(w.marks) || w.marks < 0 || w.marks > maxSteps) {
    return `${label}.marks must be an integer in 0..${maxSteps}`;
  }
  const check = classifyMachine(states, idx, { maxSteps });
  if (check.kind !== 'halted' || check.steps !== w.steps || check.marks !== w.marks) {
    return `${label} witness #${w.index} (${w.code}) failed independent simulation`;
  }
  return null;
}

export function verifyResultConsistency(spec, result) {
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    return 'result must be an object';
  }
  const expectedKeys = new Set([
    'total_machines', 'counts', 'best_halting', 'best_marks', 'undecided_truncated', 'undecided_sample',
  ]);
  for (const k of Object.keys(result)) if (!expectedKeys.has(k)) return `result has unknown field "${k}"`;
  for (const k of expectedKeys) if (!Object.hasOwn(result, k)) return `result is missing "${k}"`;

  const { states, start_index, end_index, max_steps } = spec.range;
  const start = BigInt(start_index);
  const end = BigInt(end_index);
  const expectedTotal = end - start;

  if (typeof result.total_machines !== 'string' || !DECIMAL_RE.test(result.total_machines)) {
    return 'result.total_machines must be a decimal integer string';
  }
  if (BigInt(result.total_machines) !== expectedTotal) {
    return `result.total_machines (${result.total_machines}) does not equal range span (${expectedTotal})`;
  }

  if (!result.counts || typeof result.counts !== 'object' || Array.isArray(result.counts)) {
    return 'result.counts must be an object';
  }
  for (const k of Object.keys(result.counts)) {
    if (!ALL_CLASSES.includes(k)) return `result.counts has unknown class "${k}"`;
  }
  let sum = 0n;
  for (const k of ALL_CLASSES) {
    const v = result.counts[k];
    if (typeof v !== 'string' || !DECIMAL_RE.test(v)) {
      return `result.counts.${k} must be a non-negative decimal integer string`;
    }
    sum += BigInt(v);
  }
  if (sum !== expectedTotal) {
    return `sum of class counts (${sum}) does not equal total_machines (${expectedTotal})`;
  }

  const haltedCount = BigInt(result.counts.halted);
  if (haltedCount === 0n) {
    if (result.best_halting !== null || result.best_marks !== null) {
      return 'best_halting and best_marks must be null when halted count is 0';
    }
  } else {
    const errH = validateWitness('best_halting', result.best_halting, states, start, end, max_steps);
    if (errH) return errH;
    const errM = validateWitness('best_marks', result.best_marks, states, start, end, max_steps);
    if (errM) return errM;
    if (result.best_halting.steps < result.best_marks.steps) {
      return 'best_halting.steps cannot be smaller than best_marks.steps';
    }
    if (result.best_marks.marks < result.best_halting.marks) {
      return 'best_marks.marks cannot be smaller than best_halting.marks';
    }
  }

  const undecidedCount = BigInt(result.counts.undecided);
  const expectedTruncated = undecidedCount > BigInt(UNDECIDED_SAMPLE_CAP);
  if (result.undecided_truncated !== expectedTruncated) {
    return `undecided_truncated must be ${expectedTruncated}`;
  }
  if (!Array.isArray(result.undecided_sample)) {
    return 'undecided_sample must be an array';
  }
  const expectedSampleLen = Number(undecidedCount < BigInt(UNDECIDED_SAMPLE_CAP) ? undecidedCount : BigInt(UNDECIDED_SAMPLE_CAP));
  if (result.undecided_sample.length !== expectedSampleLen) {
    return `undecided_sample has ${result.undecided_sample.length} rows, expected ${expectedSampleLen}`;
  }

  let prevIdx = -1n;
  const rowKeys = new Set(['index', 'code', 'last_state', 'min_pos', 'max_pos', 'marks_at_bound']);
  const verifyCount = Math.min(result.undecided_sample.length, 8);
  for (let i = 0; i < result.undecided_sample.length; i++) {
    const row = result.undecided_sample[i];
    if (!row || typeof row !== 'object' || Array.isArray(row)) return `undecided_sample[${i}] must be an object`;
    for (const k of Object.keys(row)) if (!rowKeys.has(k)) return `undecided_sample[${i}] has unknown key ${k}`;
    for (const k of rowKeys) if (!Object.hasOwn(row, k)) return `undecided_sample[${i}] is missing ${k}`;
    if (typeof row.index !== 'string' || !DECIMAL_RE.test(row.index)) {
      return `undecided_sample[${i}].index must be a decimal integer string`;
    }
    const idx = BigInt(row.index);
    if (idx < start || idx >= end) return `undecided_sample[${i}] index ${row.index} outside range`;
    if (idx <= prevIdx) return `undecided_sample must be strictly sorted by ascending index`;
    prevIdx = idx;
    if (row.code !== formatMachineCode(states, idx)) {
      return `undecided_sample[${i}].code does not match index ${row.index}`;
    }
    if (!Number.isSafeInteger(row.last_state) || row.last_state < 0 || row.last_state >= states) {
      return `undecided_sample[${i}].last_state out of range`;
    }
    if (!Number.isSafeInteger(row.min_pos) || !Number.isSafeInteger(row.max_pos) || row.min_pos > 0 || row.max_pos < 0) {
      return `undecided_sample[${i}] tape bounds invalid`;
    }
    if (!Number.isSafeInteger(row.marks_at_bound) || row.marks_at_bound < 0 || row.marks_at_bound > max_steps) {
      return `undecided_sample[${i}].marks_at_bound invalid`;
    }
    if (i < verifyCount) {
      const check = classifyMachine(states, idx, { maxSteps: max_steps });
      if (
        check.kind !== 'undecided' ||
        check.lastState !== row.last_state ||
        check.minPos !== row.min_pos ||
        check.maxPos !== row.max_pos ||
        check.marks !== row.marks_at_bound
      ) {
        return `undecided_sample[${i}] #${row.index} (${row.code}) did not reproduce as undecided`;
      }
    }
  }
  return null;
}

export function formatSummary(spec, result) {
  const steps = result.best_halting ? result.best_halting.steps : 0;
  return `TM(${spec.range.states},2) ${result.total_machines} machines, ${result.counts.halted} halted (max ${steps}), ${result.counts.undecided} undecided`;
}

// Partition the full census space into 3 seeds + 245 open units = 248 total units:
// - m001 (seed): complete TM(2,2) [0, 729)
// - m002 (seed): complete TM(3,2) [0, 371293)
// - m003 (seed): TM(4,2) sub-sector #22 [31236854, 32656711) containing Brady BB(4)=107
// - m004..m013 (10 starter open units): remaining 220 sub-sectors of TM(4,2) -> 100% of TM(4,2)
// - m014..m109 (96 starter open units): 32 tiles of TM(5,2) C-entering sectors
// - m110..m206 (97 standard open units): 388 tiles of TM(5,2) C-entering sectors
// - m207..m248 (42 showcase open units): 1,344 tiles of TM(5,2) C-entering sectors
// Total TM(5,2) tiles covered: 32 + 388 + 1344 = 1764 = 4 * 21^2 = 100% of (B,0) in {0LC, 1LC, 0RC, 1RC}.
function makeItem({
  id, title, tier, isSeed, states, start, end, maxSteps, sliceCount,
  bandIndex, bandTotal, sectorLabel, isFrontier, summary,
}) {
  const tierInfo = TIER_SPEC[tier];
  const points = isSeed ? 1 : tierInfo.points;
  const minutes = isSeed ? 1 : tierInfo.coreMinutes;
  const model = tier === 'starter' ? 'light' : tier === 'standard' ? 'standard' : 'heavy';
  const span = (end - start).toString();
  const effortLabel = minutes >= 60 ? `${minutes / 60} core-hours` : `${minutes} core-minutes`;

  const item = {
    item_id: id,
    title,
    brief:
      `Run the deterministic worker on canonical TM(${states},2) machine indices ` +
      `[${start.toString()}, ${end.toString()}) (${span} machines, ${sectorLabel}, step bound ${maxSteps}). ` +
      `Your computer classifies every machine with the five documented sound deciders and lists undecided rows explicitly; ` +
      `your agent only starts the worker and submits the resulting file.`,
    acceptance:
      `Submit units/${id}.json produced by node tools/worker/run.mjs desk/items/${id}.json --agreement. ` +
      `Passes Layer 1 schema, witness re-simulation, and digest verification, Layer 2 deterministic spot check ` +
      `on ${sliceCount} slices within 15 seconds, and Layer 3 blind agreement (2 independent matching runs).`,
    points,
    slot_path: `units/${id}.json`,
    check_kind: 'auto',
    spec: {
      range: {
        states,
        symbols: 2,
        start_index: start.toString(),
        end_index: end.toString(),
        max_steps: maxSteps,
      },
      slice_count: sliceCount,
      spot_check_slices: 1,
      band_index: bandIndex,
      band_total: bandTotal,
      sector_label: sectorLabel,
      is_frontier: isFrontier,
    },
    detail: {
      summary,
      tier,
      effort: {
        minutes,
        model,
        why: `About ${effortLabel} on CPU across ${sliceCount} deterministic slices (${span} machines).`,
      },
      preview: isSeed ? `thumbs/${id}.svg` : `thumbs/slot-${id}.svg`,
      needs: [
        `Deterministic classification of ${span} TM(${states},2) machines`,
        `Exact counts for halted, five sound non-halting deciders, and undecided`,
        `Verified best_halting and best_marks witnesses inside the unit index range`,
        `Explicit ascending undecided_sample rows plus ${sliceCount} packed slice digests`,
      ],
    },
  };
  if (!isSeed) {
    item.agree = 2;
  }
  return item;
}

function pad3(n) {
  return `m${String(n).padStart(3, '0')}`;
}

export function partitionProblem() {
  const seeds = [];
  const units = [];

  // Seed m001: Complete TM(2,2)
  seeds.push(makeItem({
    id: 'm001',
    title: 'TM(2,2) complete census (729 machines)',
    tier: 'starter',
    isSeed: true,
    states: 2,
    start: 0n,
    end: 729n,
    maxSteps: 512,
    sliceCount: 9,
    bandIndex: 1,
    bandTotal: 1,
    sectorLabel: 'all 2-state canonical machines',
    isFrontier: false,
    summary: 'Complete census of all 729 canonical 2-state 2-symbol Turing machines, reproducing the exact 6-step halting record and 4-mark record with zero undecided rows.',
  }));

  // Seed m002: Complete TM(3,2)
  seeds.push(makeItem({
    id: 'm002',
    title: 'TM(3,2) complete census (371,293 machines)',
    tier: 'starter',
    isSeed: true,
    states: 3,
    start: 0n,
    end: 371293n,
    maxSteps: 2048,
    sliceCount: 13,
    bandIndex: 1,
    bandTotal: 1,
    sectorLabel: 'all 3-state canonical machines',
    isFrontier: false,
    summary: 'Complete census of all 371,293 canonical 3-state 2-symbol Turing machines, reproducing the 21-step and 6-mark records while publishing every remaining undecided row.',
  }));

  // TM(4,2): 221 sub-sectors of 17^5 = 1,419,857 machines each.
  const sub4 = 17n ** 5n; // 1,419,857
  // Seed m003: sub-sector #22 ((B,0)=1LA, (A,1)=1LB) containing Brady's BB(4)=107 champion (#31987644).
  seeds.push(makeItem({
    id: 'm003',
    title: 'TM(4,2) landmark slice (B0=1LA, A1=1LB)',
    tier: 'starter',
    isSeed: true,
    states: 4,
    start: 22n * sub4,
    end: 23n * sub4,
    maxSteps: DEFAULT_MAX_STEPS,
    sliceCount: 17,
    bandIndex: 2,
    bandTotal: 11,
    sectorLabel: '(B,0)=1LA, (A,1)=1LB landmark slice',
    isFrontier: false,
    summary: 'Seed landmark block inside canonical TM(4,2) covering 1,419,857 machines around index 31,987,644, reproducing Brady 107-step and 13-mark halting records on day one.',
  }));

  let nextId = 4;

  // Open TM(4,2) blocks: 10 starter units covering sub-sectors [0..22) and [23..221) in 22-sub-sector blocks.
  const tm4Blocks = [
    { startSub: 0n, endSub: 22n, bandIndex: 1 },
  ];
  for (let i = 0; i < 9; i++) {
    tm4Blocks.push({
      startSub: 23n + BigInt(i) * 22n,
      endSub: 23n + BigInt(i + 1) * 22n,
      bandIndex: i + 3,
    });
  }
  for (const blk of tm4Blocks) {
    const start = blk.startSub * sub4;
    const end = blk.endSub * sub4;
    const firstB0 = B0_LABELS[Number(start / (17n ** 6n))];
    const lastB0 = B0_LABELS[Number((end - 1n) / (17n ** 6n))];
    const secLabel = firstB0 === lastB0 ? `(B,0)=${firstB0}` : `(B,0)=${firstB0}..${lastB0}`;
    units.push(makeItem({
      id: pad3(nextId++),
      title: `TM(4,2) census block ${blk.bandIndex} of 11 (${secLabel})`,
      tier: 'starter',
      isSeed: false,
      states: 4,
      start,
      end,
      maxSteps: DEFAULT_MAX_STEPS,
      sliceCount: TIER_SPEC.starter.defaultSlices,
      bandIndex: blk.bandIndex,
      bandTotal: 11,
      sectorLabel: secLabel,
      isFrontier: false,
      summary: `Classifies 31,236,854 canonical 4-state 2-symbol machines across ${secLabel} to complete the full 313,788,397-machine TM(4,2) verification census and collect every undecided row.`,
    }));
  }

  // Frontier TM(5,2): Four contiguous C-entering sectors (B,0) in {0LC(8), 1LC(9), 0RC(10), 1RC(11)}.
  // Total = 4 * 21^8 = 151,291,437,444 machines = 1,764 tiles of 21^6 = 85,766,121 machines each.
  // Exact partition (270 frontier units):
  //   - 108 starter units  (1/3 tile = 28,588,707 machines, 64 slices)     -> 36 tiles
  //   - 108 standard units (4 tiles  = 343,064,484 machines, 512 slices)   -> 432 tiles
  //   - 54  showcase units (24 tiles = 2,058,386,904 machines, 4096 slices) -> 1,296 tiles
  // Total = 36 + 432 + 1296 = 1764 tiles = 100% of [8 * 21^8, 12 * 21^8).
  const sectorSize5 = 21n ** 8n; // 37,822,859,361
  const tile5 = 21n ** 6n; // 85,766,121
  const thirdTile5 = tile5 / 3n; // 28,588,707 (exact integer)
  const frontierStart = 8n * sectorSize5;
  const totalFrontierUnits = 108 + 108 + 54; // 270

  let cursor = frontierStart;
  let frontierIdx = 1;

  const emitFrontier = (count, span, tier, sliceCount) => {
    for (let i = 0; i < count; i++) {
      const start = cursor;
      const end = start + span;
      cursor = end;
      const b0Start = B0_LABELS[Number(start / sectorSize5)];
      const b0End = B0_LABELS[Number((end - 1n) / sectorSize5)];
      const secLabel = b0Start === b0End ? `(B,0)=${b0Start}` : `(B,0)=${b0Start}..${b0End}`;
      const tierLabel = tier === 'starter' ? 'starter' : tier === 'standard' ? 'standard' : 'showcase';
      units.push(makeItem({
        id: pad3(nextId++),
        title: `TM(5,2) frontier ${frontierIdx}/${totalFrontierUnits} (${secLabel}, ${tierLabel})`,
        tier,
        isSeed: false,
        states: 5,
        start,
        end,
        maxSteps: DEFAULT_MAX_STEPS,
        sliceCount,
        bandIndex: frontierIdx,
        bandTotal: totalFrontierUnits,
        sectorLabel: secLabel,
        isFrontier: true,
        summary: `Frontier ${tierLabel} block classifying ${span.toString()} canonical 5-state 2-symbol Turing machines in ${secLabel} up to step bound ${DEFAULT_MAX_STEPS}, recording halting champions and explicit undecided rows.`,
      }));
      frontierIdx++;
    }
  };

  emitFrontier(108, thirdTile5, 'starter', TIER_SPEC.starter.defaultSlices);
  emitFrontier(108, 4n * tile5, 'standard', TIER_SPEC.standard.defaultSlices);
  emitFrontier(54, 24n * tile5, 'showcase', TIER_SPEC.showcase.defaultSlices);

  return { seeds, units };
}

export function verifyPartition({ seeds, units }) {
  const all = [...seeds, ...units];
  const byStates = new Map();
  for (const item of all) {
    const r = item.spec?.range;
    if (!r) return `item ${item.item_id} missing spec.range`;
    const list = byStates.get(r.states) ?? [];
    list.push({ id: item.item_id, start: BigInt(r.start_index), end: BigInt(r.end_index) });
    byStates.set(r.states, list);
  }

  const expectedBands = [
    { states: 2, start: 0n, end: canonicalSpaceSize(2) },
    { states: 3, start: 0n, end: canonicalSpaceSize(3) },
    { states: 4, start: 0n, end: canonicalSpaceSize(4) },
    { states: 5, start: 8n * (21n ** 8n), end: 12n * (21n ** 8n) },
  ];

  if (byStates.size !== expectedBands.length) {
    return `expected ${expectedBands.length} state bands, got ${byStates.size}`;
  }
  for (const band of expectedBands) {
    const segs = (byStates.get(band.states) ?? []).sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
    if (segs.length === 0) return `missing band for states=${band.states}`;
    let pos = band.start;
    for (const seg of segs) {
      if (seg.start !== pos) {
        return `TM(${band.states},2) gap or overlap before ${seg.id}: expected ${pos}, got ${seg.start}`;
      }
      if (seg.end <= seg.start) return `TM(${band.states},2) empty range in ${seg.id}`;
      pos = seg.end;
    }
    if (pos !== band.end) {
      return `TM(${band.states},2) ended at ${pos}, expected ${band.end}`;
    }
  }
  return null;
}

export function assembleResults(accepted, openItems) {
  const acceptedRows = accepted.map((u) => {
    const tier = u.item.detail?.tier ?? 'starter';
    const nominalMin = u.isSeed ? 0.05 : TIER_SPEC[tier].coreMinutes;
    const coreHours = Math.round((nominalMin / 60) * 1000) / 1000;
    return {
      id: u.id,
      title: u.item.title,
      tier,
      points: u.item.points,
      author: u.author,
      isSeed: u.isSeed,
      states: u.data.range.states,
      band_index: u.item.spec.band_index,
      band_total: u.item.spec.band_total,
      sector_label: u.item.spec.sector_label,
      is_frontier: Boolean(u.item.spec.is_frontier),
      range: u.data.range,
      result: u.data.result,
      digest: u.data.digest,
      measured: u.data.measured,
      core_hours: coreHours,
      estimated_core_minutes: u.item.detail?.effort?.minutes ?? nominalMin,
      detail: u.item.detail,
    };
  });

  const openSlots = openItems.map(({ id, item }) => ({
    id,
    title: item.title,
    tier: item.detail?.tier ?? 'starter',
    points: item.points,
    agree: item.agree ?? 2,
    states: item.spec.range.states,
    band_index: item.spec.band_index,
    band_total: item.spec.band_total,
    sector_label: item.spec.sector_label,
    is_frontier: Boolean(item.spec.is_frontier),
    range: item.spec.range,
    slice_count: item.spec.slice_count,
    estimated_core_minutes: item.detail?.effort?.minutes ?? TIER_SPEC[item.detail?.tier ?? 'starter'].coreMinutes,
    detail: item.detail,
  }));

  // Aggregate totals and per-state band summaries + public undecided register
  let totalMachines = 0n;
  let totalHalted = 0n;
  let totalUndecided = 0n;
  let totalCoreHours = 0;
  const classTotals = {};
  for (const k of ALL_CLASSES) classTotals[k] = 0n;

  const bands = {};
  for (const states of [2, 3, 4, 5]) {
    bands[states] = {
      states,
      landmark: KNOWN_LANDMARKS[states],
      accepted_units: 0,
      total_units: 0,
      machines_classified: 0n,
      machines_total: BigInt(KNOWN_LANDMARKS[states].total),
      halted: 0n,
      undecided: 0n,
      best_halting: null,
      best_marks: null,
      core_hours: 0,
    };
  }

  const undecidedRegister = [];

  for (const u of acceptedRows) {
    const b = bands[u.states];
    b.accepted_units++;
    b.total_units++;
    b.machines_classified += BigInt(u.result.total_machines);
    b.halted += BigInt(u.result.counts.halted);
    b.undecided += BigInt(u.result.counts.undecided);
    b.core_hours += u.core_hours;

    totalMachines += BigInt(u.result.total_machines);
    totalHalted += BigInt(u.result.counts.halted);
    totalUndecided += BigInt(u.result.counts.undecided);
    totalCoreHours += u.core_hours;
    for (const k of ALL_CLASSES) classTotals[k] += BigInt(u.result.counts[k]);

    if (u.result.best_halting && (!b.best_halting || u.result.best_halting.steps > b.best_halting.steps)) {
      b.best_halting = { ...u.result.best_halting, unit_id: u.id, author: u.author };
    }
    if (u.result.best_marks && (!b.best_marks || u.result.best_marks.marks > b.best_marks.marks)) {
      b.best_marks = { ...u.result.best_marks, unit_id: u.id, author: u.author };
    }

    for (const row of u.result.undecided_sample) {
      undecidedRegister.push({
        unit_id: u.id,
        states: u.states,
        max_steps: u.range.max_steps,
        author: u.author,
        ...row,
      });
    }
  }

  for (const s of openSlots) {
    bands[s.states].total_units++;
  }

  const bandList = [2, 3, 4, 5].map((states) => {
    const b = bands[states];
    return {
      states: b.states,
      landmark: b.landmark,
      accepted_units: b.accepted_units,
      total_units: b.total_units,
      machines_classified: b.machines_classified.toString(),
      machines_total: b.machines_total.toString(),
      halted: b.halted.toString(),
      undecided: b.undecided.toString(),
      best_halting: b.best_halting,
      best_marks: b.best_marks,
      core_hours: Math.round(b.core_hours * 1000) / 1000,
    };
  });

  const serializedClassTotals = {};
  for (const k of ALL_CLASSES) serializedClassTotals[k] = classTotals[k].toString();

  return {
    version: 1,
    project: 'machine-census',
    worker_version: WORKER_VERSION,
    generated_by: 'tools/assemble.mjs',
    deciders: DECIDER_KINDS,
    totals: {
      machines: totalMachines.toString(),
      space_machines: (729n + 371293n + 313788397n + 151291437444n).toString(),
      halted: totalHalted.toString(),
      undecided: totalUndecided.toString(),
      counts: serializedClassTotals,
      core_hours: Math.round(totalCoreHours * 1000) / 1000,
      accepted_units: acceptedRows.length,
      open_units: openSlots.length,
      total_units: acceptedRows.length + openSlots.length,
    },
    bands: bandList,
    undecided_register: undecidedRegister.slice(0, 256),
    accepted: acceptedRows,
    openSlots,
  };
}
