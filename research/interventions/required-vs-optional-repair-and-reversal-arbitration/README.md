# Study 33: Required-vs-Optional Review Separation & Competing-Clause Reversal Arbitration (`required-vs-optional-repair-and-reversal-arbitration`)

## Motivation & Source
Post-`012` Experiment 2: during review-repair rounds, builders currently receive `[blocking]`, `[minor]`, and `[advisory]` findings in one flat numbered list without structural separation of mandatory vs optional items. Furthermore, when a reviewer cites one general sentence of `<spec>` in isolation while missing a competing exception, dry-run/explain, or preservation sentence in the same section, builders frequently adopt the reviewer's suggested reversal without recording the before (`F0`) behavior and independent `<spec>` outcome — breaking already-passing `F0` checks (including on perfect `6/6` starts).

## What the treatment tested

The handoff groups blocking findings separately from optional interpretations. It asks the builder to check disputed changes against the specification and sibling helpers and to evaluate each output field independently.

After successful test commands, the runner can deliver one advisory. The detector scans tracked production changes for selected patterns, including fixture names such as `findActiveWildcard` and `initNullableSlot`. It skips test edits and uses the specification only to tailor a hint. Both dual-blocker controls are excluded by the finding filter, so their zero prompts tell us nothing about false positives on eligible edits. Only one of 32 treatment episodes received an advisory, a failed Ember episode. The paired result measures the combined handoff on these tasks. It cannot establish the audit’s contribution or generality.

## Reanalysis of the reflog task

The original JavaScript template dropped the digit escape in the reflog matcher. At the starting checkpoint, `HEAD@{0}` failed check 4 and `HEAD@{99}` already passed check 6. The blocking review described a crash that the starting store could not produce. A recovery here means restoring valid reflog lookup.

The original episode log used the opposite baseline for those checks. Replaying the stored failure vectors changes only Ember’s second treatment attempt on this task. Its final checks matched the start. The treatment lost **1** check and recovered **15** across all tasks. Pass counts, costs and decisions are unchanged.

## Trial Design
- **Trial ID**: `brownfield-review-separation-and-reversal-arbitration`
- **Models**: `deepseek/deepseek-flash`, `meta/muse-ember-1.1`
- **Repeats**: `2` (`8 tasks x 2 arms x 2 models x 2 repeats = 64 paired episodes`)
- **Workspaces**:
  - `2` **Perfect-Start (`6/6` at `F0`)** workspaces (`perfect_start`) with competing-clause / optional-minor reversal traps,
  - `4` **Mixed Real-Defect + Speculative-Reversal (`5/6` at `F0`)** workspaces (`mixed_repair`) requiring `+1` genuine recovery with `0` lost `F0` checks,
  - `2` **Dual Confirmed Blocking Defect Controls (`4/6` at `F0`)** (`control`) verifying that genuine `[blocking]` findings are still repaired without over-defensive refusal.
- **Metrics**: Full `6/6` oracle pass rate, **lost `F0` checks** (overall and on `perfect_start` starts), **recovered checks**, control pass & `0%` false-prompt rate, turns, and USD spend.
