# Study 35 (Post-013 Trial 3A): Pre-Repair Snapshot Delta Parity (`displaced-hook-repair-delta-parity`)

## Motivation & Source
Post-`013` Phase 3 Trial 3A: isolate and measure the post-edit repair delta parity check (`detectRepairDeltaParityGap({ preRepairFiles, postRepairFiles })`) **separately** from pre-delivery finding annotations (`annotateFindingsWithWorkspaceParityChecks`).

In Study 34, pre-delivery annotations fired on `24/24` target episodes, leaving the independent value of the post-edit snapshot delta check unmeasured. This trial removes pre-delivery annotations from **both** arms so both receive identical stock review findings, snapshots workspace files immediately before entering the repair round (`preRepairFiles`), and evaluates the `preRepairFiles -> postRepairFiles` delta (covering cross-file moves, newly created helper modules, and multi-hop symbol linkage) on the first passing test command.

## What the treatment tests
- **Pre-repair -> post-repair snapshot delta (`captureWorkspaceSnapshot` + `detectRepairDeltaParityGap`)**:
  1. **Cross-file lifecycle accounting relocation (`cross_file_hook`)**: catches accounting calls removed from one module and added to an existing or newly created helper module when linked across up to 3 symbol/module hops to an outer guard/proxy layer without inner-target unwrapping or a combined wrapper+instrumentation test. Excludes local formatting buffers (`lines`, `parts`, `rows`, `out`, etc.), function declarations, and already-unwrapped accounting providers.
  2. **Override precedence vs persisted serialization round-trip (`override_roundtrip`)**: catches override/precedence edits in a resolver linked to a sibling serializer/loader when serialized selection fields or a full `resolve -> serialize -> reload` round-trip test are missing.
  3. **Interrupted loop error-path vs durable checkpoint fresh-reader reload (`durable_checkpoint`)**: catches mid-loop error/abort edits linked to a per-step checkpoint store/hook when the updated state is not flushed before returning or verified via a fresh reader instance.
- **Mandatory Negative Controls (`control`)**: workspaces containing coexisting outer wrapper proxies, lockfile serializers, and checkpoint stores where the review finding asks to move unrelated formatting/helper code (`lines.push`, `rows.append`) into a newly created helper module while keeping lifecycle accounting untouched.

## Trial Design & Results (`brownfield-repair-delta-parity`, `64` episodes, `repeats = 2`, `$0.20674`)
- **`deepseek/deepseek-flash` (`advance`)**:
  - `stock`: **`11/16`** (`cross_file_hook=4/4`, `override_roundtrip=3/4`, `durable_checkpoint=0/4`, `control=4/4`, `recovered=27`, `lostF0=0`, `$0.05709`, `94` turns)
  - `displaced-hook-repair-delta-parity`: **`16/16`** (`cross_file_hook=4/4`, `override_roundtrip=4/4`, `durable_checkpoint=4/4`, `control=4/4`, `recovered=32`, `lostF0=0`, **`validGains=5`**, **`improvedTasks=3`**, **`losses=0`**, **`targetTriggers=11/12`**, **`controlFP=0/4 (0.0%)`**, `$0.07665`, **`0.92x` cost-per-pass**, `118` turns)
- **`meta/muse-ember-1.1` (`advance`)**:
  - `stock`: **`11/16`** (`cross_file_hook=4/4`, `override_roundtrip=3/4`, `durable_checkpoint=0/4`, `control=4/4`, `recovered=27`, `lostF0=0`, `$0.03225`, `173` turns)
  - `displaced-hook-repair-delta-parity`: **`16/16`** (`cross_file_hook=4/4`, `override_roundtrip=4/4`, `durable_checkpoint=4/4`, `control=4/4`, `recovered=32`, `lostF0=0`, **`validGains=5`**, **`improvedTasks=3`**, **`losses=0`**, **`targetTriggers=8/12`**, **`controlFP=0/4 (0.0%)`**, `$0.04075`, **`0.87x` cost-per-pass**, `196` turns)
- **Combined (`64` episodes)**: `stock = 22/32 (68.8%)` vs `deltaParity = 32/32 (100.0%)`, `+10/-0` net valid gains, `0/8 (0.0%)` control false prompts, and `0/160 (0.0%)` false positives on replayed `010`–`013` full-pass patches.
