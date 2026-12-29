# Dynamic V8 Diff-Reachability & Smart Clean-`HEAD` Differential Witness Replay Gates (`witness-v8-diff-head-gate`)

## Question

When Modulator's `witness.mjs` confirms a model-written counterexample probe, can two **`$0`-LLM deterministic replay gates** eliminate false alarms on clean builds containing pre-existing warts — **without hurting recall on refactor regressions OR newly added features**?

1. **Gate 1 — Dynamic V8 Diff-Reachability (`NODE_V8_COVERAGE`):** Execute the confirmed probe once in a disposable copy with exact innermost-range character-level V8 line coverage (excluding hoisted function declaration headers) and drop any probe that executes `0` changed executable body lines (`diffLinesHit === 0`).
2. **Gate 2 — Smart Clean-`HEAD` Differential Replay (`copyCleanBaseProject`):** Replay the confirmed probe on clean `HEAD`.
   - If clean `HEAD` **passes** -> **KEEP** (proves diff-introduced regression).
   - If clean `HEAD` fails with a missing symbol/module -> **KEEP** (new export/file).
   - If clean `HEAD` fails behaviorally AND the probe explicitly exercises a **newly added diff identifier** (exported symbol or destructured/accessed option key added in `+` lines of `git diff HEAD`, absent from `HEAD`) -> **KEEP** (protects recall on newly added options!).
   - Otherwise (fails behaviorally on clean `HEAD` and touches no new diff identifier) -> **DROP** as a pre-existing `HEAD` wart.

## Mechanism (Pure Research Study)

Standalone prototype in [`prototype/witness-gates.mjs`](./prototype/witness-gates.mjs) (zero changes to `src/` or `test/`).

During implementation, we also identified and fixed two subtle Node V8 coverage traps in `measureExactV8DiffReachability`:
- **Single-line ternary / short-circuit masking:** Painting V8 ranges largest-to-smallest onto line-level buckets let an untaken sub-line branch (`count = 0`) overwrite an executed line (`count > 0`). Painting per-character innermost counts and marking a line hit if any non-punctuation character has `count > 0` fixes this completely.
- **Hoisted function declaration headers:** Node V8 marks `export function foo(...) {` with `count = 1` at module load even when `foo` is never called. Filtering declaration headers ensures `diffLinesHit > 0` proves actual body execution.

## Offline Deterministic Audit (`check.mjs`)

Audited across 12 saved-build witness contracts (`4` refactor regressions, `2` new-feature defects with new option keys, `3` clean builds with untouched-code warts, `3` clean builds with same-function pre-existing `HEAD` quirks):

- `4/4` refactor regressions: kept by V8, naive-`HEAD`, and smart-`HEAD`.
- `2/2` new-feature defects (`exemptCategories`, `maxJitterMs`): **`naive-HEAD` falsely dropped `2/2`**, while **`smart-HEAD` kept `2/2`**.
- `3/3` untouched-code clean warts: dropped by V8 (`diffLinesHit === 0`).
- `3/3` same-function pre-existing `HEAD` quirks: missed by V8 (`diffLinesHit > 0`), **dropped `3/3` by smart-`HEAD`**.

## Live Paired Trial Results (`trio-witness-v8-head-gate`)

**Read these as scores under the original task labels.** The discount control (`wvg-08`) violates its own specification. It accounts for every flag on a task labeled clean. The other five controls had zero flags in all three arms (0/15 per arm). The trial cannot establish a reduction in false alarms.

108 live Modulator `findWitnesses` episodes (12 saved builds × 3 arms × 3 pinned OpenRouter models, `thinking: low`, `$0.06431` total spend):

| Model | `stock-witness` | `v8-reach-only-witness` | `v8-reach-plus-head-witness` | Episodes flagging wvg-08 (Stock -> V8 -> V8+SmartHEAD) | Decision |
|---|---:|---:|---:|---:|---|
| **DeepSeek V4.1 Flash** | `10/12` (`$0.00454`) | `11/12` (`$0.00478`) | **`11/12`** (`$0.00491`) | `1/1` -> `1/1` -> **`0/1`** | **hold** (below `+2` threshold) |
| **Muse Ember 1.1** | `12/12` (`$0.01133`) | `11/12` (`$0.01107`) | **`12/12`** (`$0.01167`) | `0/1` -> `1/1` -> **`0/1`** | **hold** (ceiling) |
| **HY4.1 Flash** | `11/12` (`$0.00523`) | `11/12` (`$0.00569`) | **`12/12`** (`$0.00510`) | `1/1` -> `1/1` -> **`0/1`** | **hold** (below `+2` threshold) |
| **Pooled (108 episodes)** | `33/36` (`$0.02110`) | `33/36` (`$0.02154`) | **`35/36`** (`$0.02168`) | `2/3` -> `3/3` -> **`0/3` (`0%`)** | **3 hold** (see counterfactual) |

### Replay of the 60 recorded probes

The models flagged the changed discount computation in all eight probes from `wvg-08`. At 25 cents and 42%, the specified `Math.round(cents * (100 - percent) / 100)` returns 15. Computing the multiplier first returns 14. Two probes passed on HEAD and six already failed there. A failure on both revisions can still identify a requirement that the candidate violates.

| Policy | Discount probes kept | Specific probes kept on the six designated defective builds |
|---|---:|---:|
| Stock | 8/8 | 52/52 |
| V8 | 8/8 | 52/52 |
| V8 and naive HEAD | 2/8 | 41/52 |
| V8 and smart HEAD | 2/8 | 52/52 |

The identifier exemption preserved 11 probes for newly added options on `wvg-05` and `wvg-06`. These counts compare policies on the same probes. A single defect can generate multiple probes, and the results apply only to these builds.

All three models remain on **hold**. The largest per-model gain under the original labels was one task, below the required two. A new trial needs a corrected discount control before it can measure false-positive reduction. The synthetic currency probe in the offline audit targets the untouched formatter, so it does not validate discount rounding.

## Reproducing

```bash
node research/interventions/witness-v8-diff-head-gate/check.mjs
TRIAL_CONCURRENCY=6 node research/interventions/witness-v8-diff-head-gate/runner.mjs
node research/interventions/witness-v8-diff-head-gate/analyze.mjs
```
