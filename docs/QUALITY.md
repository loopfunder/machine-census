# Quality Floor and Tier Sizing

Machine Census is a deterministic work-unit project on `kit-units`. Every work unit has one mathematically exact answer for its index range, enforced automatically without hand review.

## Tier structure

Open units (`m004`–`m283`, 280 total) are split across three cost tiers with points proportional to compute cost:

| Tier | Open units | Share | Nominal CPU effort | Slices | Points | Agreement |
| --- | ---: | ---: | --- | ---: | ---: | --- |
| `starter` | 118 (`m004`–`m121`) | 42.1% | About 5 core-minutes on CPU | 64 | 1 | `agree: 2` |
| `standard` | 108 (`m122`–`m229`) | 38.6% | See measured Standard times below | 512 | 12 | `agree: 2` |
| `showcase` | 54 (`m230`–`m283`) | 19.3% | About 8 core-hours on CPU | 4,096 | 96 | `agree: 2` |

### Measured Standard times

All 512 slices of m123, m124 and m223 used about 1.6 to 2.3 CPU minutes per unit on an Apple M3 Max. On a laptop with an Intel Core i7-11370H, timings for 16 sampled slices per unit projected 2.2 to 6.3 CPU minutes across six Standard units. The Windows estimates cover computation only. Actual elapsed time depends on the unit, available cores and load. The worker reports progress during your run. Desk verification and the wait for an independent matching answer take additional time.

Three seed units (`m001`–`m003`) are verified and included on day one so the census starts with real results for `TM(2, 2)`, `TM(3, 2)`, and the Brady `BB(4)` landmark slice of `TM(4, 2)`.

## Acceptance floor enforced by the checker

Every submitted file `units/m###.json` must pass all three layers:

1. **Layer 1 (Schema, arithmetic, witnesses, running digest)**:
   - Strict UTF-8 JSON, `<= 65,536` bytes, non-executable mode `100644`, exact 8 keys.
   - `unit_id` matches the claimed slot; `worker_version` matches the base branch (`1.0.0`); `range` matches `desk/items/<id>.json` from the base checkout verbatim.
   - All seven class counts sum exactly to `end_index - start_index`.
   - `best_halting` and `best_marks` are re-simulated independently to prove they genuinely belong to `[start_index, end_index)` and halt in exact `steps` and `marks`.
   - Up to 8 rows of `undecided_sample` are re-simulated independently to prove they genuinely reach `max_steps` as `undecided`.
   - `slice_digests` decodes as canonical base64 of `8 * slice_count` bytes, and `digest` matches the 256-bit running SHA-256 commitment.
2. **Layer 2 (Unpredictable spot check inside 15 s)**:
   - Re-runs a slice chosen deterministically from `(base_commit_sha, unit_id)` and rejects if its 64-bit truncated SHA-256 digest differs or exceeds the 15-second verification budget.
3. **Layer 3 (Blind agreement)**:
   - Two independent contributors on different networks must submit bit-for-bit identical canonical `--agreement` bytes.

## Passing versus rejected examples

- **Passing**: `units/m001.json` produced by `node tools/worker/run.mjs desk/items/m001.json` reproduces all 729 canonical `TM(2, 2)` machines (`127` halted, max `6` steps, `4` marks, `0` undecided), passes Layer 1 witness re-simulation, and matches Layer 2 spot-check slice digest in under 10 ms.
- **Rejected (lying worker)**: modifying `counts.halted` by `+1` fails Layer 1 (`sum of class counts does not equal total_machines`); forging any slice digest while preserving the result fails Layer 2 (`spot check failed on slice #...`); inflating `best_halting.steps` fails Layer 1 witness re-simulation; substituting a halting machine into `undecided_sample` fails Layer 1 undecided re-simulation; submitting a file for `m001` into slot `m002` fails slot identity; submitting with `worker_version: "0.0.1"` fails version check.

## Local verification

```bash
node tools/desk-check/local.mjs units/m004.json
npm test
```
