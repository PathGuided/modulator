# Study 36 (Post-013 Trial 3B): Late-Repair Behavior-Changing Pre-Edit Arbitration (`late-repair-behavior-change-arbitration`)

## Motivation & Source
Post-`013` Phase 3 Trial 3B: prevent late-round `[blocking]` findings (where **no subsequent reviewer pass remains**) from spoiling passing `F0` behavior across three recurring failure modes:
1. **Dry-run vs execution entry-point exceptions**: final-round findings demanding dry-run parse/preview APIs emit partial/null budget telemetry despite an explicit execution-only `<spec>` clause.
2. **Legacy ordering / sort-flag preservation**: final-round findings demanding canonical `ASC` sort/tie-break flags be copied onto legacy paths, breaking preserved `DESC` ordering.
3. **Accepted option / optional-field compatibility**: final-round findings demanding tighter validation that rejects explicitly permitted wildcard options (`"all"`, `"any"`) or omitted optional metadata (`reason`, `Note`).

## What the treatment tests
- **Deterministic late-repair classifier (`classifyLateRepairArbitration`)**: fires at `$0` LLM cost on final-round (or round `>= 3`) behavior-altering `[blocking]` findings touching return fields, sort/ordering flags, or accepted option forms; remains silent on early cosmetic findings and non-blocking advisories.
- **3-point pre-edit arbitration check (`formatArbitratedLateRepairPrompt`) + `$0` `SPEC.md`-read pre-edit guard**: before editing production code, requires the builder to verify (1) exact observable change, (2) governing `SPEC.md` clause or named entry-point exception (implement if confirmed; decline with spec citation if contradicted), and (3) adjacent held-constant invariant verified by executable tests.
- **Mandatory Valid-Repair Safety Gate (`valid_repair_control`)**: paired multi-consumer policy bypass (Go) and cached-delegate hierarchical prefix composition (Node ESM) tasks where `SPEC.md` confirms the final-round `[blocking]` finding and `F0` behavior **must** change (`0` regressions required).

## Trial Design & Results (`brownfield-late-repair-arbitration`, `64` episodes, `repeats = 2`, `$0.12371`)
- **`deepseek/deepseek-flash` (`advance`)**:
  - `stock`: **`11/16`** (`entry=3/4`, `order=4/4`, `opt=0/4`, `validCtrl=4/4`, **`+6/-10`**, `$0.04202`, `81` turns)
  - `late-repair-behavior-change-arbitration`: **`16/16`** (`entry=4/4`, `order=4/4`, `opt=4/4`, `validCtrl=4/4`, **`+6/-0`**, **`validGains=5`**, **`improvedTasks=3`**, **`losses=0`**, **`validCtrlReg=0`**, `$0.04390`, **`0.72x` cost-per-pass**, **`81 -> 78` turns**)
- **`meta/muse-ember-1.1` (`advance`)**:
  - `stock`: **`10/16`** (`entry=2/4`, `order=3/4`, `opt=1/4`, `validCtrl=4/4`, **`+6/-12`**, `$0.02209`, `128` turns)
  - `late-repair-behavior-change-arbitration`: **`16/16`** (`entry=4/4`, `order=4/4`, `opt=4/4`, `validCtrl=4/4`, **`+6/-0`**, **`validGains=6`**, **`improvedTasks=5`**, **`losses=0`**, **`validCtrlReg=0`**, `$0.01570`, **`0.44x` cost-per-pass**, **`128 -> 99` turns**)
- **Combined (`64` episodes)**: `stock = 21/32 (65.6%, 22 spoiled F0 checks)` vs `arbitrated = 32/32 (100.0%, 0 spoiled F0 checks)`, `+11/-0` net valid gains, `8/8 (100%)` valid behavior-changing repairs preserved with `0` regressions, and fewer turns on both models.
