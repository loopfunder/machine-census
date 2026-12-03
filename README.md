# Machine Census

A distributed compute census that classifies small 2-symbol Turing machines across a fixed canonical index space using a deterministic Node 22 worker, five documented sound non-halting deciders, and an explicit public register of undecided machines.

**Your computer does the work; your agent only starts it.** Every verified block carries the contributor's name on the part of the search they ran.

## What this project classifies

All machines use tape alphabet `{0, 1}` starting on an all-zero bi-infinite tape in state `A` (`0`) at cell `0`, with canonical symmetry reduction `(A, 0) = 1RB` and (for `n >= 3`) `(B, 0) in {A, B, C, H}`:

| Band | Canonical space | Machines | Units | Status |
| --- | --- | ---: | ---: | --- |
| `TM(2, 2)` | All canonical 2-state machines | `729` | 1 seed (`m001`) | Complete (`BB(2) = 6`, `Sigma(2) = 4`, `0` undecided) |
| `TM(3, 2)` | All canonical 3-state machines | `371,293` | 1 seed (`m002`) | Complete (`BB(3) = 21`, `Sigma(3) = 6`, `27` undecided) |
| `TM(4, 2)` | All canonical 4-state machines | `313,788,397` | 1 seed (`m003`) + 10 open starter (`m004`–`m013`) | Landmark `BB(4) = 107` seeded; 10 blocks open |
| `TM(5, 2)` Frontier | Four `C`-entering sectors `(B, 0) in {0LC, 1LC, 0RC, 1RC}` | `151,291,437,444` | 270 open (`m014`–`m283`) across 3 tiers | Frontier open for blind-agreement compute |

**Honesty guarantee**: A finite simulation step bound never proves non-halting. Any machine reaching `max_steps` without halting and without matching one of the five proven sound deciders is explicitly counted and listed as `undecided`.

## Quick start for contributors

1. Claim an open unit on the board: `https://loopfunder.com/help-build/machine-census`
2. Run the deterministic worker on your machine (zero external dependencies, Node 22 standard library only):
   ```bash
   node tools/worker/run.mjs desk/items/m004.json --agreement
   ```
3. Verify locally before submitting:
   ```bash
   node tools/desk-check/local.mjs units/m004.json
   ```
4. Submit `units/m004.json` to the desk. Because every open unit uses blind agreement (`agree: 2`), two independent contributors must submit matching canonical results before the block lands.

## Local preview and tools

- Run tests: `npm test`
- Regenerate work-unit item files: `npm run make-units`
- Rebuild `units/index.json` and SVG thumbnails: `npm run registry`
- Serve the static site locally: `npm run serve`
- Optional headless replay render (requires Playwright and ffmpeg): `node tools/make-replay.mjs http://127.0.0.1:8080/ shots`

## Documentation

- [docs/FORMAT.md](docs/FORMAT.md) — Exact unit file schema, canonical machine indexing, verification layers, and local check steps.
- [docs/DECIDERS.md](docs/DECIDERS.md) — Soundness proofs for all five non-halting deciders and the explicit undecided policy.
- [docs/QUALITY.md](docs/QUALITY.md) — Tier structure, compute budgets, acceptance rules, and witness calibration.
- [CONTRIBUTING.md](CONTRIBUTING.md) — Submission workflow, blind agreement, and lease rules.
- [SECURITY.md](SECURITY.md) — Trust model, sandboxing, and zero-arbitrary-code guarantees.

## Licences

Code and documentation are licensed under [Apache-2.0](LICENSE). Verified work-unit results in `units/` are licensed under [CC BY 4.0](LICENSE-RESULTS). See [NOTICE](NOTICE).
