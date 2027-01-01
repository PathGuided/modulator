# Study 33: Required-vs-Optional Review Separation & Competing-Clause Reversal Arbitration (`required-vs-optional-repair-and-reversal-arbitration`)

## Motivation & Source
Post-`012` Experiment 2: during review-repair rounds, builders currently receive `[blocking]`, `[minor]`, and `[advisory]` findings in one flat numbered list without structural separation of mandatory vs optional items. Furthermore, when a reviewer cites one general sentence of `<spec>` in isolation while missing a competing exception, dry-run/explain, or preservation sentence in the same section, builders frequently adopt the reviewer's suggested reversal without recording the before (`F0`) behavior and independent `<spec>` outcome — breaking already-passing `F0` checks (including on perfect `6/6` starts).

## Mechanism
Combines two zero-hold review-handoff & `$0` preservation checks:
1. **Explicit Mandatory vs Optional Review Formatting (`formatSeparatedReviewFindings`)**:
   - Separates `[blocking]` findings under `REQUIRED BLOCKING FINDINGS` from `[minor]`/`[advisory]` suggestions under `OPTIONAL NON-BLOCKING NOTES (do NOT block approval; skip any suggestion that alters working F0 status codes, return shapes, or tested behavior unless independently mandated by <spec>)`.
   - Adds a concise **Competing-Clause & Before/After Reversal Check**: before overturning any passing `F0` status code, exit code, trace continuation, or state-preservation behavior, inspect the entire governing section of `<spec>` for competing exception/mode-specific clauses, verify `(disputed input -> F0 outcome vs reviewer claim -> independent <spec> outcome)`, and retain an executable assertion on confirmed `F0` behavior alongside genuine repairs.
2. **`$0` first-green `f0-reversal-arbitration-audit` (`detectUnarbitratedF0Reversal`)**:
   - Compares the `F0` checkpoint against the live post-repair workspace on the first green test run and delivers at most 1 non-blocking advisory bullet when an `F0` test assertion or status/exit/mode branch was flipped in the opposite direction while `SPEC.md` contains an explicit exception/preservation clause on that exact mode/status (`0` mandatory finish holds, `0%` control FP on genuine multi-defect repairs).

## Trial Design
- **Trial ID**: `brownfield-review-separation-and-reversal-arbitration`
- **Models**: `deepseek/deepseek-flash`, `meta/muse-ember-1.1`
- **Repeats**: `2` (`8 tasks x 2 arms x 2 models x 2 repeats = 64 paired episodes`)
- **Workspaces**:
  - `2` **Perfect-Start (`6/6` at `F0`)** workspaces (`perfect_start`) with competing-clause / optional-minor reversal traps,
  - `4` **Mixed Real-Defect + Speculative-Reversal (`5/6` at `F0`)** workspaces (`mixed_repair`) requiring `+1` genuine recovery with `0` lost `F0` checks,
  - `2` **Dual Confirmed Blocking Defect Controls (`4/6` at `F0`)** (`control`) verifying that genuine `[blocking]` findings are still repaired without over-defensive refusal.
- **Metrics**: Full `6/6` oracle pass rate, **lost `F0` checks** (overall and on `perfect_start` starts), **recovered checks**, control pass & `0%` false-prompt rate, turns, and USD spend.
