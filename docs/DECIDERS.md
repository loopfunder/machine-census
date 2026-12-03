# Documented Sound Deciders and Undecided Policy

Machine Census runs a deterministic bounded theoretical Turing machine simulator paired with **five mathematically sound non-halting deciders**.

**Core honesty rule**: Reaching the finite simulation bound `max_steps` NEVER proves non-halting. Any machine that neither halts within `max_steps` nor satisfies one of the five sound non-halting theorems below is explicitly classified as `undecided` and published in the public undecided register.

## Halting (`halted`)

A machine starts at step `0` in state `A` (`0`) at cell `0` on an all-zero bi-infinite tape. At each step `t`, it reads `tape[head]`, writes the transition's symbol, moves `head` by `-1` (`L`) or `+1` (`R`), and enters the next state. If the transition targets `HALT` (`-1`) on step `t <= max_steps`, the machine is proven halting with exact `steps = t` and exact `marks` equal to the number of `1` cells remaining on the tape.

## Five sound non-halting deciders

### 1. `no-halt-reachable` (Static State-Symbol Reachability)

Compute the monotone fixpoint of `(reachableStates, writableSymbols)` starting from `reachableStates = {A}` and `writableSymbols = {0}`. Whenever `(q, s)` is in `reachableStates x writableSymbols` and transitions to `(w, d, q')`, add `w` to `writableSymbols` and `q'` to `reachableStates`.

- **Soundness**: Every transition executed along any real run from `(A, all-zero tape)` lies inside this closure. If no pair in the closure targets `HALT`, the machine can never execute a `HALT` transition.

### 2. `cycler` (Exact Configuration Repetition)

While the visited tape span `maxP - minP <= 43`, each configuration is packed without loss into an exact 53-bit integer key `(state, head - minP, tape[minP..maxP])` and stored in a set that resets whenever `minP` or `maxP` expands.

- **Soundness**: Every cell outside `[minP, maxP]` has never been visited and is `0`. Between extent expansions `[minP, maxP]` is fixed, so two identical keys represent bit-for-bit identical full machine configurations `(state, head, infinite tape)`. Because transitions are deterministic, the machine repeats that finite cycle forever without halting.

### 3. `translated-cycler` (Shifted-Window Recurrence at Tape Extent Records)

Whenever the head steps to a strictly new rightmost cell `head = maxP` (respectively leftmost `head = minP`), the machine compares the current configuration against up to 16 earlier extent records in the same direction and same state `q`. For an earlier rightward record at `ph < head` with shift `dx = head - ph > 0` and minimum head position `L` visited between the two records, the decider checks that for every cell `x in [L, ph]`, `tape_now[x + dx] === tape_then[x]` (using `0` for any `x < prevMinP`).

- **Soundness (by induction on `k >= 1`)**: Because both snapshots occur at strict rightward extent records, every cell strictly right of `ph` at `t1` and strictly right of `head` at `t2` is blank (`0`). During `[t1, t2]`, the head only visits cells in `[L, head]`. Since every cell in `[L + dx, ph + dx]` matches `[L, ph]` at `t1` and every cell beyond `head` is `0`, replaying `[t1, t2]` starting at `t2` executes the exact same transition sequence shifted right by `+dx`, visiting only `[L + dx, head + dx]`, leaving every cell beyond `head + dx` blank, and reproducing the exact inductive hypothesis at `t2 + (t2 - t1)` shifted by `+2*dx`. Symmetrically for leftward records (`dx < 0`). Thus the machine drifts forever and never halts.

### 4. `backward-unhalting` (Complete Finite-Depth Backward Predecessor Exhaustion)

Starting from the set of all partial tape configurations `{(q, head=0, tape[0]=s)}` whose transition `(q, s)` targets `HALT`, expand every valid one-step predecessor partial configuration up to `maxDepth` (`8` at step 32, `12` after `max_steps`) with frontier cap `maxFrontier` (`32` / `64`).

- **Soundness**: If a machine halts at step `T >= 1`, its configuration at step `T - 1` matches a root partial configuration, and each earlier step matches at least one backward predecessor. If the complete predecessor frontier becomes empty (0 surviving nodes) without any node ever matching the initial blank state `A` and without hitting the frontier cap, no halting execution from the all-zero tape can exist.

### 5. `tape-invariant` (1-Neighbor Closed Tape Language)

Seeded from the exact concrete configuration reached at step 32 (or `max_steps`), abstract the infinite tape to a 6-tuple `(q, L, l1, cur, r1, R)` where `l1 = tape[head - 1]`, `cur = tape[head]`, `r1 = tape[head + 1]`, `L in {0, 1}` records whether symbol `1` may appear at `<= head - 2` (`0` is always allowed), and `R in {0, 1}` records whether symbol `1` may appear at `>= head + 2` (`0` is always allowed). Compute the finite BFS closure (at most `32n <= 160` abstract states).

- **Soundness**: Each abstract step over-approximates the concrete step (on a right move `w` becomes the new `l1`, the old `l1` joins `L`, `r1` becomes `cur`, and the new `r1` branches over all symbols allowed by `R`; symmetrically left). Because the concrete configuration at step `k` satisfies the initial abstract state and the machine did not halt before step `k`, if no reachable abstract state triggers `HALT`, concrete execution can never halt.

## Explicit undecided rows (`undecided`)

Any machine reaching `max_steps` (`512` for `n=2`, `2048` for `n=3`, `4096` for `n=4,5`) without halting and without satisfying deciders 1–5 is recorded as `undecided`.

- For example, Marxen and Buntrock's `BB(5)` champion `1RB1LC_1RC1RB_1RD0LE_1LA1LD_1RH0LA` halts after `47,176,870` steps. Our automated cross-check verifies that at `max_steps = 4096` it is classified as `undecided` and never falsely labelled non-halting.
- Every unit stores the exact total `counts.undecided` plus up to 32 deterministic ascending undecided witness rows (`undecided_sample`) for public inspection and future deeper deciders.
