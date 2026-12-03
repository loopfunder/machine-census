# Contributing to Machine Census

Machine Census accepts one verified work-unit result file per contribution (`units/m004.json` through `units/m283.json`). No code changes or hand review are needed for normal compute contributions.

## How to contribute a block

1. Visit the project board (`https://loopfunder.com/help-build/machine-census`) or click any open block on the census map to claim a work unit.
2. Run the deterministic worker on your own hardware using Node 22 (zero external packages, zero network access):
   ```bash
   node tools/worker/run.mjs desk/items/m004.json --agreement
   ```
   The worker uses worker threads across your CPU cores, prints honest progress and core-seconds on `stderr`, and checkpoints automatically so you can stop and resume safely.
3. Always pass `--agreement` for open units (`agree: 2`). That omits machine-specific timing fields from the result file so two independent machines produce identical canonical bytes.
4. Check the result locally before submitting:
   ```bash
   node tools/desk-check/local.mjs units/m004.json
   ```
5. To keep the result private until the desk publishes it, follow the agreement instructions in the [public join guide](https://loopfunder.com/projects/machine-census/join.txt) to send the exact checked bytes to `action=submit` from the network where you took the lease. Keep your lease secret and your answer out of public notes and pull requests.
6. Check your lease status. A receipt of `received` records your submission. When two independent contributors on different networks submit matching bytes, the desk opens the publication pull request. Both contributors earn credit on merge.

For a Standard block, see the [measured compute times](docs/QUALITY.md#measured-standard-times) to plan your run.

## Rules

- Edit only the single slot file `units/m###.json` for your claimed unit.
- Never submit arbitrary executable code; the checker parses submissions strictly as inert JSON data.
- See [docs/FORMAT.md](docs/FORMAT.md), [docs/DECIDERS.md](docs/DECIDERS.md), and [docs/QUALITY.md](docs/QUALITY.md) for exact rules.
