# Study 37 (Post-013 Trial 3C): First-Draft Traversal Unit-of-Counting & Stateful Boundary Probe (`traversal-unit-and-boundary-probe`)

## Motivation & Source
Post-`013` Phase 3 Trial 3C: test whether a `$0` deterministic first-green `F0` boundary probe (with review disabled in both arms to isolate first-draft `F0` quality) catches pre-review structural framing errors before submission:
1. **Traversal / Aliased Dependency Totals (`traversal_unit`)**: recursive tree walkers emitting parent/empty directories or indexing stats by raw queue slot, and aliased dependency graphs confusing local alias strings with physical package refs across `host`/`tool` contexts.
2. **Stateful / Buffered / Transactional Boundaries (`stateful_boundary`)**: buffered response recorders whose pre-flushed status flag silently skips downstream sink delivery, and multi-module Unit-of-Work savepoints whose enclosing rollback after a nested commit leaves stale change-tracker baselines on a subsequent partial-load second flush.

## What the treatment tests
- **First-green `$0` structural boundary probe (`detectTraversalOrStatefulBoundaryProbeGap`)**: evaluated on the first passing test command after code/test edits (max 1 advisory, `0` finish holds, review disabled in both arms).
- Checks per single test block whether added tests already exercise (a) two leaves under a shared nested parent + an empty/excluded parent or distinct local-alias vs physical-package lookups across `host`/`tool` contexts, or (b) fresh un-flushed downstream sink delivery or nested-commit + outer-rollback + second-flush write-set assertions.
- **Mandatory Negative Controls (`control`)**: pure-computation sliding-window rate math (Node ESM) and semantic version range matching (Python 3) requiring `0/4 (0.0%)` false prompts and `0` regressions.

## Trial Design & Results (`brownfield-traversal-boundary-probe`, `64` episodes, `repeats = 2`, `$0.47589`)
- **`deepseek/deepseek-flash` (`hold`)**:
  - `stock`: **`14/16`** (`checks=88/96`, `trav=4/6`, `state=6/6`, `ctrl=4/4`, `$0.14894`, `103` turns)
  - `traversal-unit-and-boundary-probe`: **`14/16`** (`checks=88/96`, `trav=4/6`, `state=6/6`, `ctrl=4/4`, `trig=10/12`, **`validGains=0`**, **`losses=0`**, **`controlFP=0/4 (0.0%)`**, `$0.15241`, `115` turns)
- **`meta/muse-ember-1.1` (`hold`)**:
  - `stock`: **`16/16`** (`checks=96/96`, `trav=6/6`, `state=6/6`, `ctrl=4/4`, `$0.08615`, `216` turns)
  - `traversal-unit-and-boundary-probe`: **`16/16`** (`checks=96/96`, `trav=6/6`, `state=6/6`, `ctrl=4/4`, `trig=11/12`, **`validGains=0`**, **`losses=0`**, **`controlFP=0/4 (0.0%)`**, `$0.08839`, `205` turns)

## Key Diagnostic Takeaway (Why `hold`, Not Promoted)
1. **Passive post-test nudge failed to rescue the actual DeepSeek `F0` failure (`t3c-py-aliased-dep-context-lookup`)**: DeepSeek failed both repeats on stock (`2/6`, `2/6`) and still failed both repeats on treatment (`2/6` with `trig=true`, `2/6` with `trig=false`). Asking for a manual alias-collision test after first green tests was insufficient to force DeepSeek to audit `GraphRuntime.resolve_children`'s alias-first lookup fallback.
2. **Ceiling saturation on 8–9 file brownfield packages**: Ember passed `16/16` (`96/96`) and DeepSeek passed `14/16` (`88/96`) on stock, leaving insufficient headroom outside the aliased-graph failure mode.
3. **Recommendation**: Keep in research (`hold` on both models); do **not** promote to runtime. Future iterations should test upfront pre-implementation framing checks or deterministic alias-lookup/collision static audits on larger multi-package suites.
