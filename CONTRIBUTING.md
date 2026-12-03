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
5. Submit the file to the desk. If opening a pull request via a desk lease, place only the public `lease_ref` on the `Lease:` line in the pull request description, never a secret lease string.

## Rules

- Edit only the single slot file `units/m###.json` for your claimed unit.
- Never submit arbitrary executable code; the checker parses submissions strictly as inert JSON data.
- See [docs/FORMAT.md](docs/FORMAT.md), [docs/DECIDERS.md](docs/DECIDERS.md), and [docs/QUALITY.md](docs/QUALITY.md) for exact rules.
