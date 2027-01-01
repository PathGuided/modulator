# Study 37 (Post-013 Trial 3C): First-Draft Traversal Unit-of-Counting & Stateful Boundary Probe (`traversal-unit-and-boundary-probe`)

## Motivation & Source
Post-`013` Phase 3 Trial 3C: test whether a `$0` deterministic first-green `F0` boundary probe (with review disabled in both arms to isolate first-draft `F0` quality) catches pre-review structural framing errors before submission:
1. **Traversal / Aliased Dependency Totals (`traversal_unit`)**: recursive tree walkers emitting parent/empty directories or indexing stats by raw queue slot, and aliased dependency graphs confusing local alias strings with physical package refs across `host`/`tool` contexts.
2. **Stateful / Buffered / Transactional Boundaries (`stateful_boundary`)**: buffered response recorders whose pre-flushed status flag silently skips downstream sink delivery, and multi-module Unit-of-Work savepoints whose enclosing rollback after a nested commit leaves stale change-tracker baselines on a subsequent partial-load second flush.

## What the treatment tests
- **First-green `$0` structural boundary probe (`detectTraversalOrStatefulBoundaryProbeGap`)**: the runner checks each recognized passing test command after code or test edits until it sends one advisory. Neither arm uses finish holds or a review round.
- Checks per single test block whether added tests already exercise (a) two leaves under a shared nested parent + an empty/excluded parent or distinct local-alias vs physical-package lookups across `host`/`tool` contexts, or (b) fresh un-flushed downstream sink delivery or nested-commit + outer-rollback + second-flush write-set assertions.
- **Mandatory Negative Controls (`control`)**: pure-computation sliding-window rate math (Node ESM) and semantic version range matching (Python 3) requiring `0/4 (0.0%)` false prompts and `0` regressions.

## Trial Design & Results (`brownfield-traversal-boundary-probe`, `64` episodes, `repeats = 2`, `$0.47589`)
- **`deepseek/deepseek-flash` (`hold`)**:
  - `stock`: **`14/16`** (`checks=88/96`, `trav=4/6`, `state=6/6`, `ctrl=4/4`, `$0.14894`, `103` turns)
  - `traversal-unit-and-boundary-probe`: **`14/16`** (`checks=88/96`, `trav=4/6`, `state=6/6`, `ctrl=4/4`, `trig=10/12`, `matched=9/12`, **`validGains=0`**, **`losses=0`**, **`controlFP=0/4 (0.0%)`**, `$0.15241`, `115` turns)
- **`meta/muse-ember-1.1` (`hold`)**:
  - `stock`: **`16/16`** (`checks=96/96`, `trav=6/6`, `state=6/6`, `ctrl=4/4`, `$0.08615`, `216` turns)
  - `traversal-unit-and-boundary-probe`: **`16/16`** (`checks=96/96`, `trav=6/6`, `state=6/6`, `ctrl=4/4`, `trig=11/12`, `matched=6/12`, **`validGains=0`**, **`losses=0`**, **`controlFP=0/4 (0.0%)`**, `$0.08839`, `205` turns)

## Which advisories reached the intended task?

Of 24 treatment episodes on target tasks, 21 received an advisory (`trig`) and 15 received one that matched the task (`matched`). The [episode log](trials/brownfield-traversal-boundary-probe/episodes.jsonl) records the advisory type in `firedTriggers`. Three alias episodes received tree advice and three rollback episodes received buffered-sink advice. The detector checks the broader tree and sink signals first. A match here measures the type of advice delivered, without assessing whether the task still needed that advice.

DeepSeek scored 2/6 on the alias task in both repeats of each arm. In treatment it received tree advice on the first repeat and no advice on the second. Neither model received the alias-collision advisory, so this trial leaves its effectiveness unresolved.

## Why both models remain on hold

Neither model gained a pass. Ember already passed all 16 stock episodes, and DeepSeek’s only stock failures were the two alias episodes. Keep this probe in research. Before a follow-up trial, check routing against the alias and rollback fixtures and select tasks with more room for improvement. The prototype here preserves the routing used for the recorded trial.
