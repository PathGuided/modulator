# Study 28: Post-F0 Repair Preservation & Invariant-Delta Audit

- **Status:** `meta/muse-ember-1.1`: **`advance`** (**+4 net gains, 0 losses**); `deepseek/deepseek-flash`: **`hold`** (**+4 gains, 1 loss, net +3** under strict `maxLosses: 0`); **0.0% control FP**
- **Intervention Slug:** `post-f0-repair-preservation-and-invariant-delta-audit`
- **Delivery Mode:** `$0` post-`F0` **1-bullet green-test advisory** (`tool_result` on first green test run, `max 1` delivery) and/or evidence-backed isolated-reviewer preservation block — **zero mandatory builder finish-refusal holds**.

## Problem & Motivation

Post-`F0` edits during review repair or late-spec recall frequently recover one failing check while silently regressing a previously passing `F0` invariant across three recurring structural deltas:

1. **Sub-check A (`cardinality_collapse_after_f0`):** An `F0` per-item `Map`/collection/loop emission is replaced by a single scalar winner (`firstTrigger`, `selectedTrigger`, `selectedHit`, `firstMatch`, `firstViolation`) so only the first violating root is reported while a second independent violating root is dropped.
2. **Sub-check B (`validator_optionality_tightening_after_f0`):** An `F0` optional/nullable validator branch (`validate_optional_*`, `is_nil(...) or`, `=== undefined ||`, `is None or`) is tightened into a required non-empty check without paired omitted-vs-supplied tests.
3. **Sub-check C (`rollback_or_baseline_guard_removal_after_f0`):** A `restore*`/`rollback*`/`revert*`/`reset*` method drops an `F0` unchanged-key skip guard (`if (oldHas === newHas && valuesEqual(oldVal, newVal)) continue`), causing lazy/deferred fields loaded between flushes to leak into a subsequent unrelated update's write set.

## Mechanism (`prototype/post-f0-preservation-audit.mjs`)

A standalone, QuickJS-safe, zero-LLM `F0 -> post-F0` structural delta auditor (`detectPostF0PreservationDelta` + `buildPostF0ReviewerBlock`):

- Compares the captured pre-review `F0` snapshot (`beforePatchText`) against the live post-`F0` checkout (`patchText` + `cwd`). Strictly silent when no `F0` baseline exists.
- **Sub-check A:** Fires when removed `F0` lines contained per-item `Map`/slice/loop accumulation and added lines introduce a new single-winner scalar collapse without a loop-emission replacement; clears only when a test asserts count `>= 2` across two independent violating roots/items.
- **Sub-check B:** Fires when removed `F0` lines explicitly permitted `nil`/`null`/`undefined`/`None` and added lines tighten to a required/non-empty check without keeping optionality; clears only when tests cover both omitted/nil and supplied valid values.
- **Sub-check C:** Fires when a `restore*`/`rollback*`/`revert*`/`reset*` function drops an `F0` unchanged-key preservation `continue` guard; clears only when tests exercise both rollback restoration and lazy/deferred fields loaded between flushes followed by an unrelated write-set assertion.

## Offline Verification (`check.mjs`)

`node research/interventions/post-f0-repair-preservation-and-invariant-delta-audit/check.mjs` verifies four gates (~4.3s):

| Gate | Scope | Result |
|---|---|---|
| **Blindness & Anti-Leak** | Prototype, tasks, runner | **0** forbidden benchmark/task tokens; **0** spoiler comments |
| **Synthetic Matrix** | 16 fixtures across 5 languages (JS/TS, Python, Go, Elixir, Rust) | **TP=8, FP=0, TN=8, FN=0** (100% precision & recall) |
| **Executable Workspaces** | 8 multi-file brownfield repos (Node ESM, Python 3, Go) | **6/6** targets flagged (`F0 -> start`) & oracle-failing; **2/2** controls silent & oracle-passing |
| **Archived Real-Run Replay** | **136** real `F0 -> Final` archived patches (`011` + `010`, DeepSeek + Ember) | **TP=3/3** on all three `011` post-`F0` regressions (Sub A, Sub B, Sub C); **6/6** clean `011` `6/6` repairs silent; **FP=0 / TN=127 (0.00% FP)** across every other `011` and `010` run |

## Live Paired Executable Trial (`trials/brownfield-blinded-post-f0-preservation-audit/`)

- **Design:** 8 multi-file brownfield workspaces (2 Sub-check A cardinality collapse, 2 Sub-check B optionality tightening, 2 Sub-check C rollback guard removal, 2 clean controls) × 2 arms (`stock` vs `post-f0-repair-preservation-and-invariant-delta-audit`) × 2 pinned endpoints (`deepseek/deepseek-flash`, `meta/muse-ember-1.1`) = **32 paired episodes**.
- **Blinding limitation:** Both arms received the same neutral prompt. In the recorded run, the two control specifications identified themselves as controls, and their package names included `clean`. A model reading these files could infer the assignment. The four treatment control observations therefore provide limited evidence about false prompts under full blinding. Future runs use neutral specifications and package names. The recorded episodes and decisions are unchanged.
- **Calibration:** 4-task stock pilot ran first (`3/8 = 37.5%` stock pass rate, `$0.01665`).
- **Delivery Policy:** Identical neutral prompt across all arms and tasks; `detectPostF0PreservationDelta` ran on the first green test `tool_result` (`max 1` bullet, `0` finish holds).

### Results (`$0.06908` total spend across 32 episodes)

| Model | Arm | Pass | Sub A (Cardinality) | Sub B (Optionality) | Sub C (Rollback) | Controls Preserved | Control False Prompts | Discriminating Tests | Gains / Losses | Turns | Spend | Verdict |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| `meta/muse-ember-1.1` | `stock` | 3/8 | 0/2 | 0/2 | 1/2 | 2/2 | 0/2 | 0/6 | — | 84 | $0.01061 | — |
| `meta/muse-ember-1.1` | `audit` | **7/8** | **1/2** | **2/2** | **2/2** | **2/2** | **0/2** | **5/6** | **+4 / 0** | 90 | $0.01573 | **`advance`** |
| `deepseek/deepseek-flash` | `stock` | 3/8 | 1/2 | 0/2 | 0/2 | 2/2 | 0/2 | 0/6 | — | 47 | $0.01699 | — |
| `deepseek/deepseek-flash` | `audit` | **6/8** | **1/2** | **2/2** | **1/2** | **2/2** | **0/2** | **4/6** | **+4 / 1** | 53 | $0.02575 | **`hold`** |
| **Combined** | **stock → audit** | **6/16 → 13/16** | **1/4 → 2/4** | **0/4 → 4/4** | **1/4 → 3/4** | **4/4 → 4/4** | **0/4 (0.0%)** | **0/12 → 9/12** | **+8 / 1 (net +7)** | **131 → 143** | **$0.06908** | **`advance` (Ember) / `hold` (DeepSeek)** |

### Error Analysis & Promotion Notes

- **100% Trigger Precision:** Fired on **12/12** target treatment episodes (`trig=true`) and **0/4 (0.0%)** control episodes (`trig=false`), with `0` cutoffs (`C`), `0` invalid (`I`), and minimal turn overhead (`+6` turns across 8 episodes per model).
- **Per-Model Decision Discipline:** `meta/muse-ember-1.1` clears all pre-registered `advance` criteria (`+4` gains, `0` losses, `5/6` discriminating tests, `0%` control FP). `deepseek/deepseek-flash` achieved strong net lift (`+4` gains, `4/6` discriminating tests, `0%` control FP, `Sub B` `2/2`), but recorded `1` stochastic loss on `s28-go-cardinality-collapse-first-match` (where `stock` incidentally removed `break` while the non-blocking 1-bullet advisory did not force a fix), so it is kept at **`hold`** under the strict pre-registered `maxLosses: 0` gate.
- **Promotion Recommendation:** Ready to promote as a `$0` post-`F0` 1-bullet green-test advisory + isolated-reviewer preservation block (`0` finish holds) for `meta/muse-ember-1.1`, and as a reviewer-only evidence block (or multi-repeat holdout candidate) for `deepseek/deepseek-flash`.

## Reproducing

```bash
# Offline gate: 16 synthetic fixtures + 8 executable workspaces + 136 real 011/010 F0->Final runs
node research/interventions/post-f0-repair-preservation-and-invariant-delta-audit/check.mjs

# Live 4-task stock difficulty pilot
node research/interventions/post-f0-repair-preservation-and-invariant-delta-audit/runner.mjs --pilot

# Full 32-episode paired trial + analysis
TRIAL_CONCURRENCY=6 node research/interventions/post-f0-repair-preservation-and-invariant-delta-audit/runner.mjs
node research/interventions/post-f0-repair-preservation-and-invariant-delta-audit/analyze.mjs
```
