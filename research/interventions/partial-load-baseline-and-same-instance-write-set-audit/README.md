# Partial-Load Comparison Baseline & Same-Instance Read-After-Write Write-Set Audit (Study 23)

Standalone `$0` diff + test-falsification audit motivated by **Microbenchmark 009 DeepSeek Flash (`run-2026-12-31`, `Modulator b76d882b`)** (`MikroORM 4->5/6`, Section 3).

## Problem & Trace Grounding

1. **Wholesale comparison-baseline overwrite on rollback:** Transactional rollback journals often snapshot both the entity dirty-checking comparison baseline (`originalData` / `committedData` / `baselineSnapshot`) and loaded/hydrated field tracking (`loadedProperties` / `hydratedFields` / `fieldMask`). When `modify A.f1 -> flush -> lazy-load A.f2 -> rollback` runs, restoring the pre-load baseline wholesale drops `f2` from the comparison baseline while `f2` stays loaded in memory — so the **next flush** treats the read-only lazy load as a dirty mutation and piggybacks `f2` onto `A`'s `UPDATE` statement!
2. **Split-entity statement-count tests miss piggybacked dirty columns:** Writing a test that mutates object `A`, reads a *different* object `B`, and checks only `updateQueries.length === 1` stays green even when `f2` is spuriously piggybacked onto `A`'s single `UPDATE`. A **same-instance read-after-write** test inspecting the actual emitted write payload / column set (paired with a positive post-rollback edit control) falsifies the bug immediately.

## Mechanism (`prototype/partial-load-write-set-audit.mjs`)

Pure `$0` static/structural check (QuickJS-safe, Rust-lifetime-safe, zero LLM calls, zero mandatory finish holds, zero benchmark/task identifiers, max `1` delivery on first green):
1. **High-specificity production precondition:** Fires when modified rollback/savepoint/journal code touches **both** a dirty-checking comparison baseline (`originalEntityData` / `originalData` / `committedData` / `baselineSnapshot` / `initialState`) **and** partial-load/hydration tracking (`loadedProperties` / `loadedFields` / `hydratedFields` / `fieldMask` / `populated`), **and** overwrites the comparison baseline wholesale without per-key reconciliation against newly loaded unmodified fields.
2. **Structural test falsification check (`same_instance_read_after_write_payload_check`):** Clears only when rollback tests verify:
   - same-instance `mutate f1 -> flush -> lazy-load f2 on SAME x -> rollback -> flush`,
   - actual emitted write payload / column-set inspection (not merely `length === 1`) confirming `f2` is excluded, AND
   - a paired positive control editing `x.f2` after rollback and verifying `f2` IS emitted on the next flush.

The live hook inspects changed production files and both tracked and untracked test changes. The matcher recognizes direct field assignments, explicit loads by object or by the same manager and record ID, and single-line assertions on named flush results. It covers the TypeScript example and the Node, Python and Go oracle forms below. Indirect helpers, aliases and other assertion styles can leave the advisory active. Only the workspace tests and hidden oracles execute code.

## Offline Gate (`node research/interventions/partial-load-baseline-and-same-instance-write-set-audit/check.mjs`)

- The gate checks the prototype and tasks for a fixed list of benchmark tokens and the initial changes for bug markers.
- **14 synthetic fixtures across 5 languages (TS/JS, Python, Go, Java, Rust):** `TP=7 FP=0 TN=7 FN=0` (`100.0%` precision & recall), including `MikroORM 008`-shaped per-key diff restoration staying silent and split-entity `length === 1` tests staying flagged.
- **8 executable multi-file brownfield workspaces (11–12 files per target and four per control, Node/Python/Go):** `6/6` broken targets flagged live via `cwd` and fail the hidden oracle while F0 split-entity tests pass; `2/2` controls (selective per-key diff; simple atomic rollback) stay `100%` silent and pass the oracle.
- The gate also checks that changing the loaded entity, omitting either payload assertion or skipping the deliberate edit keeps the advisory active. Adding each target’s oracle as an untracked test clears it.
- **39 real archived runs (`009 + 006/008 + 005`):**
  - **Target `MikroORM 009`:** Fires `same_instance_read_after_write_payload_check` on **both** `F0` and `Final` (even with the split-entity read test present!). Also flags failing `MikroORM 005`.
  - **Passing design validation (`MikroORM 008`):** Stays **`clean`** on both `F0` and `Final` (selective per-key baseline restoration).
  - **Zero false positives** across the 36 unrelated runs and the passing comparison above (0/37).

## Recorded paired trial (`trials/brownfield-blinded-partial-load-write-set-audit/result.json`)

The trial recorded 32 episodes across eight workspaces, two arms and two models. It cost $0.12964, with at most one advisory per episode, no finish holds, no cutoffs and no invalid episodes.

The original hook read only `git diff HEAD`. The split-entity tests were untracked, so the recorded gains measure the advisory on the production changes. They do not establish how often the revised matcher suppresses a prompt when a sufficient test already exists. The two controls also identified themselves in `SPEC.md`. Their results give limited evidence about false prompts on unseen workspaces. The original plan, episodes and scorecard are preserved.

| Model | Stock | Treatment | Targets Fixed | Discriminating Tests Authored (Fail F0, Pass Repaired) | Controls Preserved | Control FP | Turns | Spend | Cost / Pass | Verdict |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| `deepseek/deepseek-flash` | `2/8` | **`8/8`** (`+6` net, `0` reg) | `0/6 -> 6/6` | **`0/6 -> 6/6`** | `2/2` | **`0/2` (`0%`)** | `59 -> 54` (`-8%`) | `$0.02901 -> $0.04150` | `$0.01451 -> $0.00519` (`-64%`) | **`advance`** |
| `meta/muse-ember-1.1` | `7/8` | **`8/8`** (`+1` net, `0` reg) | `5/6 -> 6/6` | **`3/6 -> 6/6`** | `2/2` | **`0/2` (`0%`)** | `119 -> 119` (`0%`) | `$0.03087 -> $0.02826` (`-8%`) | `$0.00441 -> $0.00353` (`-20%`) | **`hold`** *(ceiling-capped, 0 drag)* |

## Recommendation

DeepSeek Flash met the advance criteria. It passed six more tasks with no regressions. Spend rose 43% while cost per pass fell 64%. Ember spent 8% less but gained only one pass, below the two-task threshold. Keep Ember on hold. Validate the revised test matcher on new cases before wider use.
