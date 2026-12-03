// Pure browser-side deterministic Turing machine table parser and bounded
// space-time diagram renderer. Strictly interprets canonical 2-symbol transition
// tables as inert data — never executes arbitrary code.
const STATE_NAMES = 'ABCDE';
const STATE_COLORS = ['#38bdf8', '#f59e0b', '#a78bfa', '#fb7185', '#34d399'];

export function parseCodeTable(code) {
  if (typeof code !== 'string') return null;
  const groups = code.split('_');
  if (groups.length < 2 || groups.length > 5) return null;
  const states = groups.length;
  const table = [];
  for (let q = 0; q < states; q++) {
    const g = groups[q];
    if (g.length !== 6) return null;
    for (let s = 0; s < 2; s++) {
      const tri = g.slice(s * 3, s * 3 + 3);
      if (tri === '1RH') {
        table.push({ write: 1, move: 1, next: -1, label: '1RH' });
      } else {
        const write = tri[0] === '0' ? 0 : tri[0] === '1' ? 1 : -1;
        const move = tri[1] === 'L' ? -1 : tri[1] === 'R' ? 1 : 0;
        const next = STATE_NAMES.indexOf(tri[2]);
        if (write < 0 || move === 0 || next < 0 || next >= states) return null;
        table.push({ write, move, next, label: tri });
      }
    }
  }
  return { states, table };
}

export function decodeRangeSampleCode(states, indexStr) {
  let x = BigInt(indexStr);
  const base = BigInt(4 * states + 1);
  const b0 = BigInt(states >= 3 ? 13 : 9);
  const b0Halt = states >= 3 ? 12 : 4 * states;
  const haltCode = 4 * states;
  const len = 2 * states;
  const labels = new Array(len);
  labels[0] = '1RB';
  for (let t = len - 1; t >= 1; t--) {
    if (t === 2) continue;
    const c = Number(x % base);
    x /= base;
    labels[t] = c === haltCode ? '1RH' : `${c & 1}${(c & 2) ? 'R' : 'L'}${STATE_NAMES[c >> 2]}`;
  }
  const c0 = Number(x % b0);
  labels[2] = c0 === b0Halt ? '1RH' : `${c0 & 1}${(c0 & 2) ? 'R' : 'L'}${STATE_NAMES[c0 >> 2]}`;
  const groups = [];
  for (let q = 0; q < states; q++) groups.push(labels[q * 2] + labels[q * 2 + 1]);
  return groups.join('_');
}

export function simulateTrace(code, maxSteps = 120) {
  const parsed = parseCodeTable(code);
  if (!parsed) return null;
  const { states, table } = parsed;
  const tape = new Map();
  let head = 0;
  let state = 0;
  let minX = 0;
  let maxX = 0;
  let halted = false;
  const rows = [];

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
    rows.push({ step, state, head, ones });
    const sym = tape.get(head) ?? 0;
    const tr = table[state * 2 + sym];
    if (tr.write === 0) tape.delete(head);
    else tape.set(head, tr.write);
    head += tr.move;
    if (tr.next === -1) {
      halted = true;
      const finalOnes = [];
      for (const [k, v] of tape) if (v === 1) finalOnes.push(k);
      rows.push({ step: step + 1, state: -1, head, ones: finalOnes });
      if (head < minX) minX = head;
      if (head > maxX) maxX = head;
      break;
    }
    state = tr.next;
  }
  return { states, table, rows, minX, maxX, halted, stepsShown: rows.length - 1, marksAtEnd: tape.size };
}

export function renderSpaceTimeCanvas(canvas, trace) {
  if (!canvas || !trace) return;
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  ctx.fillStyle = '#09101d';
  ctx.fillRect(0, 0, w, h);

  const cols = Math.max(15, trace.maxX - trace.minX + 3);
  const startX = Math.floor((trace.minX + trace.maxX - cols + 1) / 2);
  const rowCount = Math.max(1, trace.rows.length);
  const padX = 12;
  const padY = 10;
  const cellW = (w - padX * 2) / cols;
  const cellH = Math.max(2, Math.min(8, (h - padY * 2) / rowCount));

  // Subtle origin guide line
  const originX = padX + (0 - startX) * cellW + cellW / 2;
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(originX, padY);
  ctx.lineTo(originX, padY + rowCount * cellH);
  ctx.stroke();

  for (let r = 0; r < trace.rows.length; r++) {
    const y = padY + r * cellH;
    const row = trace.rows[r];
    ctx.fillStyle = '#14b8a6';
    for (const pos of row.ones) {
      const c = pos - startX;
      if (c < 0 || c >= cols) continue;
      ctx.fillRect(padX + c * cellW, y, Math.max(1.5, cellW - 0.6), Math.max(1.5, cellH - 0.5));
    }
    const hc = row.head - startX;
    if (hc >= 0 && hc < cols) {
      ctx.fillStyle = row.state === -1 ? '#f8fafc' : STATE_COLORS[row.state % STATE_COLORS.length];
      ctx.fillRect(padX + hc * cellW, y, Math.max(2, cellW - 0.4), Math.max(1.8, cellH - 0.3));
    }
  }
}

export function renderTransitionTableMarkup(parsed) {
  if (!parsed) return '';
  const rows = [];
  for (let q = 0; q < parsed.states; q++) {
    const t0 = parsed.table[q * 2].label;
    const t1 = parsed.table[q * 2 + 1].label;
    rows.push(
      `<tr><th scope="row">${STATE_NAMES[q]}</th><td><code>${t0}</code></td><td><code>${t1}</code></td></tr>`,
    );
  }
  return `<table class="tm-table" aria-label="Transition table"><thead><tr><th>State</th><th>Read 0</th><th>Read 1</th></tr></thead><tbody>${rows.join('')}</tbody></table>`;
}
