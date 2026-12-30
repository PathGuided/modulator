# Smart Clean-`HEAD` Differential Witness Replay Gate (`witness-v8-diff-head-gate`)

This study follows the [original held pilot](./trials/trio-witness-v8-head-gate/result.json). All live probes and offline fixtures here use JavaScript. Other languages need separate validation of identifier extraction and probe execution.

## Question

When Modulator's `witness.mjs` confirms a model-written counterexample probe against an attached module/feature specification in a brownfield repository, can a **`$0`-LLM Clean-`HEAD` differential replay gate** (zero `NODE_V8_COVERAGE` or Node-only hooks) eliminate false alarms caused by pre-existing `HEAD` bugs — **without suffering the recall loss that naive Clean-`HEAD` gating incurs on newly added features**?

## Mechanism (Pure Research Study, Language-Agnostic)

Standalone prototype in [`prototype/witness-gates.mjs`](./prototype/witness-gates.mjs) (zero changes to `src/` or `test/`, without V8 coverage or loader hooks):

1. **Diff-identifier extraction (`extractNewlyAddedDiffIdentifiers`):** Mechanically parses `+` lines of `git diff -U0 HEAD` for net-new public symbols / destructured option keys / config fields that do not appear in clean `HEAD`.
2. **Clean-`HEAD` worktree replay (`copyCleanBaseProject` + `runProbe`):** Replays every confirmed witness probe on a fresh clean-`HEAD` worktree at `$0` LLM cost:
   - Clean `HEAD` **passes** -> **KEEP** (proves a diff-introduced regression).
   - Clean `HEAD` fails with a missing symbol/module/import/compile error -> **KEEP** (new file or export).
   - Clean `HEAD` fails behaviorally **and** the probe explicitly exercises a **newly added diff identifier** -> **KEEP** (protects recall on newly added options/features).
   - Otherwise **DROP** the probe. The gate compares outcomes and scans the probe text for identifiers. It does not compare failure output or establish that the same assertion failed.

## Methodological Rigor (`check.mjs` + Calibrated Stock Pilot)

- **Strict blinding:** Every episode materializes in a neutral `ws-` temp directory (`mkdtempSync(join(tmpdir(), 'ws-'))`) with neutral commit history (`base`) and neutral IDs (`wvg-01`..`wvg-10`). `check.mjs` enforces zero `item.id`, arm, `fail`, `clean`, `bug`, or `trap` leakage in paths, git history, or specs.
- **Brownfield calibration (`<= 60%` stock pilot):** All 10 repositories are 10-file brownfield services (`src/contracts/`, `src/core/`, `src/services/`, `src/adapters/`, `src/workers/`, `test/`): 2 refactor regressions (`wvg-01`..`wvg-02`), 2 new-feature option defects (`wvg-03`..`wvg-04`), and 6 clean PRs (`wvg-05`..`wvg-10`) where each PR's own diff passes an **independent exhaustive property oracle** in `check.mjs` (e.g., 2,020 integer-exact `(cents, percent)` checks on `wvg-08`), while the attached module spec includes a pre-existing requirement already violated in `HEAD`. A 4-task stock pilot scored **`4/8` (`50%`)** (`$0.01492`) before running the full trial.
- **Invalid vs behavioral failure separation:** Transport errors (`ETIMEDOUT` on 2 Ember runs) are classified as **`I`** (invalid), never `F`.

## Blinded Live Paired Trial Results (`brownfield-blinded-smart-head-witness`)

60 blinded live Modulator `findWitnesses` episodes (10 10-file brownfield contracts × 3 arms × 2 production models: direct `deepseek/deepseek-flash` and pinned `meta/muse-ember-1.1`, `thinking: low`, `$0.09881` total spend):

| Model | `stock-witness` | `naive-head-witness` | `smart-head-witness` | Specific Fail TP (Stock -> Naive -> Smart) | Clean-PR FP (Stock -> Naive -> Smart) | Cost/Pass Ratio (Smart vs Stock) | Decision |
|---|---:|---:|---:|---:|---:|---:|---|
| **`deepseek/deepseek-flash`** | `4/10` (`$0.02179`) | `10/10` (`$0.02486`) | **`9/10`** (`$0.02318`) | `4/4` -> `4/4` -> **`4/4`** | `6/6` -> `0/6` -> **`1/6`** | **`0.47x`** | **advance** |
| **`meta/muse-ember-1.1`** | `4/9` (`1 I`, `$0.00943`) | `8/10` (`$0.00987`) | **`8/9`** (`1 I`, `$0.00968`) | `4/4` -> **`2/4` (-50%!)** -> **`4/4`** | `5/5` -> `0/6` -> **`1/5`** | **`0.51x`** | **advance** |
| **Pooled (60 episodes)** | `8/19` valid (`1 I`) | `18/20` (`2` TP lost) | **`17/19` valid (`1 I`)** | `8/8` -> **`6/8`** -> **`8/8` (`100%`)** | `11/11` -> `0/12` -> **`2/11`** | **`0.50x`** | **2/2 advance** |

### Counterfactual Audit Across All 68 Live Model-Emitted Probes

Because every arm evaluated both Clean-`HEAD` gates on every emitted probe, we also have an exact comparison on a fixed sample across all **68 real witness probes** emitted in the 60 live episodes (`26` specific TPs on defective PRs + `42` pre-existing-`HEAD` FPs on clean PRs):

| Replay Gate Policy | Clean-PR False Alarms Kept (of `42`) | Specific True Positives Kept (of `26`) | FP Reduction | TP Recall |
|---|---:|---:|---:|---:|
| **Stock `witness.mjs`** (no gate) | `42 / 42` | `26 / 26` | `0%` | `100.0%` |
| **Naive Clean-`HEAD` Gate** | `1 / 42` | **`17 / 26`** | `-97.6%` | **`65.4%` (`-9` real PR bugs dropped!)** |
| **Smart Clean-`HEAD` Gate** (new-diff-identifier exemption) | **`6 / 42`** | **`26 / 26`** | **`-85.7%`** | **`100.0%` (`0` real PR bugs dropped!)** |

## Key Findings

1. **The smart gate scored 17/19 valid episodes versus 8/19 for stock.** DeepSeek gained five passes. Ember gained three on tasks with valid verdicts in both arms. Its fourth gain in the registry came from an invalid stock response on wvg-08 followed by a smart pass. On wvg-09 stock failed and the smart response was invalid. The plan counts all assignments, while the table separates invalid responses from behavioral verdicts.
2. **Proves why Naive Clean-`HEAD` gating is unsafe (`-34.6%` TP recall loss):** Across all 68 live emitted probes, dropping any probe that also fails on clean `HEAD` destroyed **`9/26` (`34.6%`)** of genuine specific true positives — and on `meta/muse-ember-1.1` live, `naive-head-witness` dropped **both** new-feature PR bugs (`wvg-03` and `wvg-04`, falling to `2/4` TP).
3. **Smart Clean-`HEAD` preserves `100.0%` TP recall (`26/26`) while cutting clean-PR FP by `-85.7%` (`42 -> 6`):** Exempting probes that exercise net-new diff identifiers kept every single real PR bug (`8/8` live, `26/26` counterfactual).
4. **Honest residual edge case (`wvg-07`, `2/11` clean FP):** On `wvg-07`, both models produced a trailing-slash probe that also mentioned the newly added `lowercase` identifier while failing on the pre-existing `normalizeRoute('/users/')` wart — bypassing the identifier check. Comparing candidate vs `HEAD` failure *output diff* (dropping when `HEAD` and candidate produce identical stdout/stderr AND the failing assertion doesn't invoke the new option) is a clean future refinement.

## Reproducing

```bash
node research/interventions/witness-v8-diff-head-gate/check.mjs
node research/interventions/witness-v8-diff-head-gate/runner.mjs --pilot
TRIAL_CONCURRENCY=4 node research/interventions/witness-v8-diff-head-gate/runner.mjs
node research/interventions/witness-v8-diff-head-gate/analyze.mjs
```
