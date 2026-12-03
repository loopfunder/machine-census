# Security and Trust Model

## Executing contributed data

Contributed files (`units/m###.json`) are untrusted JSON data. The gate and work-unit verifier read every submission as bounded UTF-8 bytes (`<= 65,536` bytes, non-executable mode `100644`, no symlinks, no submodules) and parse it with a strict JSON parser (`tools/desk-check/lib/strict-json.mjs`) that rejects duplicate keys, prototype-pollution keys, excessive nesting, and trailing data. Neither the verifier nor the static site ever executes arbitrary code from submissions or transition tables.

## Running the worker safely on contributor hardware

Contributors run this repository's deterministic worker (`tools/worker/run.mjs` and `tools/worker/task.mjs`) on their own machines:

- **Zero external dependencies**: Node 22 standard library only. No `node_modules`, no install scripts, no binary downloads.
- **No network and no child processes**: nothing under `tools/worker/` imports network or subprocess modules or evaluates strings as code.
- **Permission-sandbox compatible**: you can confine the worker strictly to reading the repository and writing your unit output and checkpoint:
  ```bash
  node --experimental-permission \
    --allow-fs-read=. \
    --allow-fs-write=./units \
    --allow-fs-write=./desk/items \
    tools/worker/run.mjs desk/items/m004.json --agreement
  ```

## CI verification boundary

`.github/workflows/desk-check.yml` checks out all verification code and base-branch unit specs strictly from `github.event.pull_request.base.sha`, binds the fetched merge snapshot's parents to the event's base and head SHAs, and passes `--base "$EVENT_BASE"` to Layer 2 spot checking so contributors cannot predict the spot-checked slice ahead of the base branch moving.
