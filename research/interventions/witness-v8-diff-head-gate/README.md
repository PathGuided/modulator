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

108 live Modulator `findWitnesses` episodes (12 saved builds × 3 arms × 3 pinned OpenRouter models, `thinking: low`, `$0.06431` total spend):

| Model | `stock-witness` | `v8-reach-only-witness` | `v8-reach-plus-head-witness` | Clean-Build FP (Stock -> V8 -> V8+SmartHEAD) | Decision |
|---|---:|---:|---:|---:|---|
| **DeepSeek V4.1 Flash** | `10/12` (`$0.00454`) | `11/12` (`$0.00478`) | **`11/12`** (`$0.00491`) | `1/6` -> `1/6` -> **`0/6`** | **hold** (below `+2` threshold) |
| **Muse Ember 1.1** | `12/12` (`$0.01133`) | `11/12` (`$0.01107`) | **`12/12`** (`$0.01167`) | `0/6` -> `1/6` -> **`0/6`** | **hold** (ceiling) |
| **HY4.1 Flash** | `11/12` (`$0.00523`) | `11/12` (`$0.00569`) | **`12/12`** (`$0.00510`) | `1/6` -> `1/6` -> **`0/6`** | **hold** (below `+2` threshold) |
| **Pooled (108 episodes)** | `33/36` (`$0.02110`) | `33/36` (`$0.02154`) | **`35/36`** (`$0.02168`) | `2/18` -> `3/18` -> **`0/18` (`0%`)** | **3 hold** (see counterfactual) |

### Zero-Variance Counterfactual Audit Across All 60 Live Model-Emitted Probes

Because every arm evaluated all gates on every emitted probe, we have an exact, zero-sampling-noise measurement across all **60 real model-written witness probes** (`52` specific true positives on failing builds + `8` false alarms on clean builds):

| Replay Gate Policy | Clean-Build False Alarms Kept (of `8` emitted) | Specific True Positives Kept (of `52` emitted) | FP Reduction | TP Recall |
|---|---:|---:|---:|---:|
| **Stock `witness.mjs`** (no gate) | `8 / 8` | `52 / 52` | `0%` | `100.0%` |
| **V8 Diff-Reachability Only** | `8 / 8` | `52 / 52` | `0%` | `100.0%` |
| **V8 + Naive Clean-`HEAD` Gate** | `2 / 8` | **`41 / 52`** | **`-75%`** | **`78.8%` (`-11` real bugs dropped!)** |
| **V8 + Smart Clean-`HEAD` Gate** | **`2 / 8`** | **`52 / 52`** | **`-75%`** | **`100.0%` (`0` real bugs dropped!)** |

## Key Findings

1. **Naive clean-`HEAD` gating is unsafe (`-21.2%` recall loss):** Across the 60 live probes, blindly requiring `passesCleanHead === true` dropped **`11/52` (`21.2%`)** genuine, specific true positives (all on the newly added option tasks `wvg-05` and `wvg-06`).
2. **Smart clean-`HEAD` gating (new-diff-identifier exemption) eliminates the tradeoff:** Checking whether a probe exercises any newly added diff identifier preserved **`52/52` (`100.0%`)** of genuine true positives while STILL cutting clean-build false alarms by **`-75%` (`8 -> 2`)** — achieving **`0/18` clean-build false alarms** in the live `v8-reach-plus-head-witness` arm across all 3 models!
3. **Why live false alarms bypassed V8 reachability:** On `wvg-08-clean-untouched-sibling-currency`, all 3 witness models ignored untouched `currency.mjs` and instead attacked the *modified* `applyPercentDiscount(1075, 6)` for pre-existing IEEE-754 floating-point rounding (`1010` vs `1011`). Because those probes executed the edited lines (`diffLinesHit = 2`), V8 reachability alone passed them through, whereas **smart clean-`HEAD` replay caught that clean `HEAD` already returned `1010` and filtered `6/8` of them automatically at `$0` LLM cost** (the remaining `2/8` genuinely differed from `HEAD` by 1 ULP under IEEE-754 reassociation).
4. **Why per-model decisions are `hold`:** Even though `v8-reach-plus-head-witness` achieved `35/36` (`0/18` clean FP, `$0` extra LLM cost) and beat stock on DeepSeek (`10 -> 11`) and HY4.1 (`11 -> 12`), individual model gains were `+1` (below the pre-registered `minNetGains: 2` bar) because clean stock FP rates on these 6 clean tasks were only `0–1/6`. On dirtier brownfield repos with higher witness FP rates (like `evident-casework-witness`, where raw clean FP hit `11/12` in raw Casework!), the `-75%` FP cut with `100%` TP recall is high-leverage and essentially free.

## Reproducing

```bash
node research/interventions/witness-v8-diff-head-gate/check.mjs
TRIAL_CONCURRENCY=6 node research/interventions/witness-v8-diff-head-gate/runner.mjs
node research/interventions/witness-v8-diff-head-gate/analyze.mjs
```
