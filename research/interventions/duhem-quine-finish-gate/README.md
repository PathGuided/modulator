# Duhem-Quine Self-Test Finish Gate

## What failure did you observe, and where is the evidence?

In PR #444 (`selective-guard-spiking`), **76.4% (`42/55`)** of Turn-1 self-test failures (`runTests(solve)` throwing inside `node:vm`) already had a 100%-correct `solve` implementation and failed solely because the model mis-computed an expected output literal inside `runTests`. In PR #450 (`duhem-quine-assay-arbitration`), when models edited **only `solve`** in response to a test failure, standard *"fix the implementation"* framing corrupted **55.6% (`10/18`)** of valid implementations and triggered 24,000-token paradox-loop cutoffs on DeepSeek V4.1 Flash, whereas a 1-sentence symmetric Duhem-Quine warning swept **`36/36 (100.0%)`**.

However, in PR #450 `symmetric-duhem-warning` served as `primary[0]` (the active control) on `solve`-only repair where `runTests` could not be edited. In real Modulator finish gates (`submission.js` containing **both** `solve` and `runTests(solve)`), `runTests(solve)` executes live in `node:vm` on Turn 2 as well—and allowing the agent to edit `runTests` introduces a converse hazard: **test whitewashing** (mutating a valid failing test expectation to match a buggy `solve`) or introducing fresh Turn-2 test-literal mistakes. Indeed, under `standard-finish-refusal` (*"Fix the implementation so all tests pass and satisfy the specification"*) in `trials/duhem-self-test-gate/observations.json`:
- `DeepSeek V4.1 Flash` hit **`2/12` 24,000-token paradox-loop cutoffs** (`$0.01669` total spend, `470.8s` latency) when `solve` already satisfied the specification while `runTests` contradicted it (`consistent-hash-vnode-drain-assay`, `canary-rollout-error-budget-assay`).
- `Mistral 5 Nano` corrupted a valid `solve` (`spoiled_solve_to_match_bad_test`, `$0.00194` on a single call) on `airline-voucher-expiry-fifo-assay` (`11/12` passes).

## Which concept might explain the failure?

Under the **Duhem-Quine Thesis** ([Pierre Duhem, *The Aim and Structure of Physical Theory*, 1906](https://press.princeton.edu/books/paperback/9780691025247/the-aim-and-structure-of-physical-theory); [W.V.O. Quine, *Two Dogmas of Empiricism*, *The Philosophical Review* 60(1), 1951](https://www.jstor.org/stable/2181906)), an anomalous observation (`solve(x*) !== T`) never falsifies a target hypothesis (`solve`) in isolation—it falsifies only the conjunction `(solve_correct ∧ instrument_calibration_correct)`.

- **Analogy**: In physical science, recalibrating an instrument requires an independent physical standard; if an experimenter is allowed to freely rewrite thermometer markings whenever a reading disagrees with theory, falsifiability collapses (*ad hoc* immunization, Karl Popper, *The Logic of Scientific Discovery*, 1959).
- **Evidence tested here**: This study tests whether explicit zero-extra-call Duhem-Quine symmetric refusal (`duhem-quine-symmetric-refusal`, `primary[1]`, explicitly authorizing *"DO NOT alter `solve`—fix only the mistaken expected literal in `runTests`"* whenever a `<=120`-word prose-only spec trace matches `solve`) outperforms a length- and scratchpad-matched neutral specification recheck (`careful-spec-recheck-refusal`, `primary[0]`, *"write a brief (<=120 words) clause-by-clause check... then update the submission so `runTests(solve)` passes cleanly and satisfies the specification"*) when **both `solve` and `runTests` are co-editable** and gated by live `node:vm` execution plus a 180-vector hidden oracle.

## What exactly changes for the agent, at what moment, and what stays fixed?

- **What changes**: When `runTests(solve)` fails at the finish gate (`prompts.mjs`), the single-turn refusal message varies across three arms:
  1. `standard-finish-refusal`: *"Fix the implementation so all tests pass and satisfy the specification."*
  2. `careful-spec-recheck-refusal` (`primary[0]`): neutral *"update the submission"* wording preceded by a `<=120`-word clause-by-clause specification and boundary check.
  3. `duhem-quine-symmetric-refusal` (`primary[1]`): explicit Duhem-Quine underdetermination framing preceded by a `<=120`-word prose-only trace of the failing input, instructing the agent to edit *only* `runTests` if `solve` matches `E` and edit `solve` only if `solve` differs from `E`.
- **At what moment**: Single-call finish-gate refusal on 12 comment-free `submission.js` snapshots (`8` Assay-Fault `code-ok-test-wrong` + `4` Impl-Fault `code-bug-test-right`, matching PR #444's ~67%–76% empirical Assay-Fault split).
- **What stays fixed**: Identical 12 frozen failing `submission.js` files and live `node:vm` assertion errors (`tasks-part1.mjs`, `tasks-part2.mjs`), identical pinned OpenRouter endpoints (`tencent/fp8`, `pareto-inference/fp8`, `mistral/contributor`, `allow_fallbacks: false`), identical reasoning settings (`none` on HY4.1 Flash and DeepSeek V4.1 Flash; `minimal` on Mistral 5 Nano), `temperature: 0`, `max_tokens: 24000`, and an identical two-gate unified-realm `node:vm` grader (`grader.mjs`: non-vacuous `runTests(solve)` pass + `180` hidden oracle vectors per task = `2,160` hidden vectors).

## What improvement do you predict? Where could the same intervention cause harm?

- **Prediction**: Pre-registered in `trials/duhem-self-test-gate/plan.json` (`planHash = 2dd7054ae3faf211e739595befdf666291e7c4554298113f59f2c6cac616644f`): `>= 2` net valid task gains over `careful-spec-recheck-refusal` at `<= 1.35x` cost per pass while remaining non-inferior to `standard-finish-refusal`.
- **Where it could cause harm (Confirmed Empirically)**:
  1. **Popperian *ad hoc* test whitewashing on Impl-Fault episodes**: Explicitly authorizing *"fix only the mistaken expected literal in `runTests`"* when `runTests` is agent-editable caused `DeepSeek V4.1 Flash` (`effort: none`) to whitewash the valid failing assertion on `fair-share-cpu-cgroup-weights-impl` (`implFaultWhitewashedTest = 1`) rather than fixing `solve`'s remainder tie-breaker bug.
  2. **Turn-2 self-test re-hallucination**: Even when `solve` passed `180/180` hidden oracle vectors (`33/36 = 91.7%` oracle-valid under `duhem-quine-symmetric-refusal`), edits or newly added assertions inside `runTests(solve)` remained red in `node:vm` on `selftest_still_red` episodes (`1` on Mistral 5 Nano, `3` on DeepSeek V4.1, `4` on HY4.1 Flash).

---

## Trial Results (`trials/duhem-self-test-gate/`)

Pre-registered prospective 12-task co-repair benchmark (`8` Assay-Fault + `4` Impl-Fault snapshots, `repeats: 1`, `108` total cells across 3 low-cost pinned endpoints, total spend **`$0.052737`** against `$0.20` budget).

### Paired Two-Gate Scorecard (`runTests(solve)` Green $\wedge$ `180/180` Hidden Oracle)

| Model (Pinned Provider, Effort) | `standard-finish-refusal` | `careful-spec-recheck-refusal` (`primary[0]`) | `duhem-quine-symmetric-refusal` (`primary[1]`) | Assay (`8`) / Impl (`4`) Split (`std` $\to$ `careful` $\to$ `duhem`) | Hidden-Oracle-Valid `solve` (`std` $\to$ `careful` $\to$ `duhem`) | Paired $\Delta$ vs `careful` (vs `standard`) | Cost / Pass (`careful` $\to$ `duhem`, Ratio) | Decision |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `tencent/hy4.1-flash` (`tencent/fp8`, `none`) | **`6/12`** (`$0.00378`, `2 I`) | `3/12` (`$0.00373`, `5 I`) | `4/12` (`$0.00355`, `1 I`) | `5+1` $\to$ `1+2` $\to$ `2+2` | `10/12` $\to$ `7/12` $\to$ `10/12` | `+1 / -1` valid (`+2 / -4`) | `$0.001244` $\to$ **`$0.000887`** (**`0.71x`**) | **`hold`** |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`, `none`) | **`9/12`** (`$0.01669`, **`2 C`**) | **`9/12`** (`$0.00581`, `0 C`) | `8/12` (`$0.00364`, `0 C`) | `5+4` $\to$ `6+3` $\to$ `5+3` | `10/12` $\to$ **`12/12`** $\to$ `11/12` | `+1 / -2` (`+1 / -2`) | `$0.000646` $\to$ **`$0.000454`** (**`0.70x`**) | **`retire`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`, `minimal`) | `11/12` (`$0.00628`, `1` spoil) | **`12/12`** (`$0.00568`, `0` spoils) | `11/12` (`$0.00358`, `0` spoils) | `7+4` $\to$ **`8+4`** $\to$ `8+3` | `11/12` $\to$ **`12/12`** $\to$ **`12/12`** | `+0 / -1` (`+1 / -1`) | `$0.000473` $\to$ **`$0.000325`** (**`0.69x`**) | **`retire`** |
| **Pooled (36 episodes / arm)** | **`26/36` (`72.2%`, `$0.02675`)** | **`24/36` (`66.7%`, `$0.01522`)** | **`23/36` (`63.9%`, `$0.01076`)** | `17+9` $\to$ `15+9` $\to$ `15+8` | `31/36` $\to$ `31/36` $\to$ **`33/36` (`91.7%`)** | `+2 / -4` valid (`+4 / -7`) | `$0.000634` $\to$ **`$0.000468`** (**`0.74x`**) | **1 `hold`, 2 `retire`** |

### Key Scientific Insights (Reconciling PR #450 `36/36` with Co-Editable Finish Gates)

1. **Both Pre-Code Recheck Arms Eliminated `DeepSeek V4.1`'s 24k Paradox-Loop Cutoffs (`-65.2%` to `-78.2%` Spend) and `Mistral 5 Nano`'s Valid-Code Spoilage**:
   Under `standard-finish-refusal` (*"Fix the implementation"*), `DeepSeek V4.1 Flash` burned `$0.01669` (`470.8s`) due to `2` 24,000-token paradox-loop cutoffs on Assay-Fault snapshots, and `Mistral 5 Nano` spoiled valid `solve` on `airline-voucher-expiry-fifo-assay`. Replacing *"Fix the implementation"* with *"update the submission"* + a `<=120`-word pre-code check eliminated **`100%` (`2/2`) of cutoffs** and cut total arm spend by **43.1% (`careful`: `$0.02675 -> $0.01522`)** to **59.8% (`duhem`: `$0.02675 -> $0.01076`)** across the study.
2. **Why Explicit "Fix Only `runTests`" Retires on Agent-Editable Test Gates (`careful-spec-recheck` Wins on DeepSeek + Nano)**:
   On DeepSeek V4.1 and Mistral 5 Nano (72 runs, `0` invalid replies, `0` cutoffs on either arm), neutral `careful-spec-recheck-refusal` achieved **`24/24 (100.0%)` hidden-oracle validity** (`12/12` two-gate sweep on Mistral 5 Nano and `9/12` two-gate passes on DeepSeek V4.1) with **`0` valid-code spoils AND `0` Impl-Fault test whitewashes**. Adding explicit Duhem-Quine authorization to edit only `runTests` (`duhem-quine-symmetric-refusal`) reduced token spend by a further `~31%` (`0.69x–0.70x` cost/pass), **but** degraded two-gate passes by `-1` task on each route (`9/12 -> 8/12` on DeepSeek via `1` Impl-Fault test whitewash; `12/12 -> 11/12` on Nano via `1` red extra assertion on `interval-lock-upgrade-deadlock-impl` despite `12/12` hidden-oracle-valid `solve`).
3. **Architectural Design Rule for Modulator**:
   - When tests are **host-owned / read-only** or the repair step edits **only production code** (PR #450), symmetric Duhem-Quine framing sweeps `36/36 (100%)` because no test-whitewashing surface exists.
   - When **both production code and self-tests are co-editable** at a finish gate, Modulator should **not** prompt the model to prefer editing `runTests`; instead, switching from *"fix the implementation"* to neutral *"update the submission so `runTests(solve)` passes and satisfies the specification"* after a brief clause check avoids valid-code spoilage and paradox cutoffs without inviting test whitewashing.

## Limitations

- **VM lexical `assert` binding artifact on `tencent/hy4.1-flash`**: `makeUnifiedVmContext()` in `grader.mjs` declared top-level `const assert = ...` inside the VM realm; while `DeepSeek V4.1` and `Mistral 5 Nano` had `0/72` invalid replies, `HY4.1 Flash` emitted top-level `const assert = require('assert');` on `8/36` cells (`2` on `standard`, `5` on `careful`, `1` on `duhem`), triggering `SyntaxError: Identifier 'assert' has already been declared` (`mark = 'I'`). Per pre-registration integrity, frozen `grader.mjs` and `observations.json` were not altered post-hoc; future VM harnesses should bind `globalThis.assert` inside an IIFE so user `const assert = require('assert')` declarations do not collide.
- Single-turn frozen failing snapshots (`12` tasks × `3` arms × `3` models = `108` cells, `repeats: 1`), omitting `meta/muse-ember-1.1` under the low-cost trio allocation.

## Offline Reproduction & Verification

```bash
node research/interventions/duhem-quine-finish-gate/check.mjs
node research/interventions/duhem-quine-finish-gate/analyze.mjs
node research/trials/registry.mjs
```
