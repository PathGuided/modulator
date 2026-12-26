# Duhem-Quine Self-Test Finish Gate

## What failure did you observe, and where is the evidence?

In [selective-guard-spiking](../selective-guard-spiking/README.md), **42 of 53 (79.2%)** failed first-turn self-test gates that reached a second turn already passed all 22 hidden oracle vectors. Two other jobs hit the length limit before repair. The records do not establish why each self-test failed.

In [duhem-quine-assay-arbitration](../duhem-quine-assay-arbitration/README.md), only `solve` was editable. On 18 tasks with valid code and faulty tests, standard repair returned eight correct and six incorrect solutions. Two replies hit the length limit and two lacked extractable JavaScript. The symmetric warning passed all 36 tasks across both fault types.

Here, the model can change both `solve` and `runTests`. It could make a test pass while leaving a bug in `solve`. We compare three research prompts on frozen submissions. The [observations](trials/duhem-self-test-gate/observations.json) for the standard prompt show two problems.
- DeepSeek V4.1 Flash hit the 24,000-token limit twice, on `consistent-hash-vnode-drain-assay` and `canary-rollout-error-budget-assay`. The starting implementations passed all hidden vectors.
- On `airline-voucher-expiry-fifo-assay`, Mistral 5 Nano returned code that passed its self-tests and failed the hidden oracle. The starting implementation passed the oracle.

## Which concept might explain the failure?

Under the **Duhem-Quine Thesis** ([Pierre Duhem, *The Aim and Structure of Physical Theory*, 1906](https://press.princeton.edu/books/paperback/9780691025247/the-aim-and-structure-of-physical-theory); [W.V.O. Quine, *Two Dogmas of Empiricism*, *The Philosophical Review* 60(1), 1951](https://www.jstor.org/stable/2181906)), an anomalous observation (`solve(x*) !== T`) never falsifies a target hypothesis (`solve`) in isolation—it falsifies only the conjunction `(solve_correct ∧ instrument_calibration_correct)`.

- **Analogy**: In physical science, recalibrating an instrument requires an independent physical standard; if an experimenter is allowed to freely rewrite thermometer markings whenever a reading disagrees with theory, falsifiability collapses (*ad hoc* immunization, Karl Popper, *The Logic of Scientific Discovery*, 1959).
- **Evidence tested here**. Does explicitly asking the model to decide which part to edit improve repairs over a neutral specification check when both code and tests are editable? Both prompts request at most 120 words of analysis before code.

## What exactly changes for the agent, at what moment, and what stays fixed?

- **What changes**: When `runTests(solve)` fails at the finish gate (`prompts.mjs`), the single-turn refusal message varies across three arms:
  1. `standard-finish-refusal`: *"Fix the implementation so all tests pass and satisfy the specification."*
  2. `careful-spec-recheck-refusal` (`primary[0]`): neutral *"update the submission"* wording preceded by a `<=120`-word clause-by-clause specification and boundary check.
  3. `duhem-quine-symmetric-refusal` (`primary[1]`): explicit Duhem-Quine underdetermination framing preceded by a `<=120`-word prose-only trace of the failing input, instructing the agent to edit *only* `runTests` if `solve` matches `E` and edit `solve` only if `solve` differs from `E`.
- **Timing**. Each call starts from one of 12 comment-free `submission.js` snapshots. Eight have faulty tests and four have faulty implementations. We chose this split for the benchmark.
- **What stays fixed**: Identical 12 frozen failing `submission.js` files and live `node:vm` assertion errors (`tasks-part1.mjs`, `tasks-part2.mjs`), identical pinned OpenRouter endpoints (`tencent/fp8`, `pareto-inference/fp8`, `mistral/contributor`, `allow_fallbacks: false`), identical reasoning settings (`none` on HY4.1 Flash and DeepSeek V4.1 Flash; `minimal` on Mistral 5 Nano), `temperature: 0`, `max_tokens: 24000`, and an identical two-gate unified-realm `node:vm` grader (`grader.mjs`: non-vacuous `runTests(solve)` pass + `180` hidden oracle vectors per task = `2,160` hidden vectors).

## What improvement do you predict? Where could the same intervention cause harm?

- **Prediction**: Pre-registered in `trials/duhem-self-test-gate/plan.json` (`planHash = 2dd7054ae3faf211e739595befdf666291e7c4554298113f59f2c6cac616644f`): `>= 2` net valid task gains over `careful-spec-recheck-refusal` at `<= 1.35x` cost per pass while remaining non-inferior to `standard-finish-refusal`.
**Two ways a repair can fail**
1. On `fair-share-cpu-cgroup-weights-impl`, DeepSeek’s symmetric reply passed its own tests and failed the hidden oracle. The neutral reply passed the oracle and failed its own tests. Both received `F`. The field `implFaultWhitewashedTest` counts a green self-test with a failed oracle on an implementation fault. The observations do not show which lines changed.
2. In the symmetric arm, 33 of 36 implementations passed the oracle. Ten of those still failed their self-tests (`selftest_still_red`), including six on HY4.1 Flash, three on DeepSeek V4.1 and one on Mistral 5 Nano.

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

### What changed on paired tasks

Both recheck prompts avoided the two DeepSeek length cutoffs and the Mistral failure on the airline task seen with the standard prompt. Across all models, spend fell from $0.02675 with the standard prompt to $0.01522 with the neutral check and $0.01076 with the symmetric prompt.

The neutral check passed the oracle on all 24 DeepSeek and Mistral tasks. Compared with that check, the symmetric prompt cost 28.7–31.2% less per two-gate pass across the three models. It lost one net pass on each of DeepSeek and Mistral.

- **DeepSeek (9 to 8 passes)** gained `airline-voucher-expiry-fifo-assay` and lost `hierarchical-cgroup-burst-swap-assay` and `canary-rollout-error-budget-assay`. Both losses passed the oracle and failed self-tests. The [reference fixes](tasks-part1.mjs) change two expectations each, while the prompt refers to a single mistaken literal.
- **Mistral (12 to 11 passes)** lost `interval-lock-upgrade-deadlock-impl`. The implementation passed the oracle and the self-test failed.

No route met the criteria to advance the symmetric prompt. For further trials on editable tests, keep the neutral check as a comparison. The earlier 36/36 result involved different tasks and only allowed changes to `solve`.

## Limitations

- The plan describes a length-matched control. The symmetric prompt actually used 66 more input tokens on Mistral, 67 on HY4.1 and 69 on DeepSeek for every paired task. The comparison includes both wording and length differences.
- **VM lexical `assert` binding artifact on `tencent/hy4.1-flash`**: `makeUnifiedVmContext()` in `grader.mjs` declared top-level `const assert = ...` inside the VM realm; while `DeepSeek V4.1` and `Mistral 5 Nano` had `0/72` invalid replies, `HY4.1 Flash` emitted top-level `const assert = require('assert');` on `8/36` cells (`2` on `standard`, `5` on `careful`, `1` on `duhem`), triggering `SyntaxError: Identifier 'assert' has already been declared` (`mark = 'I'`). Per pre-registration integrity, frozen `grader.mjs` and `observations.json` were not altered post-hoc; future VM harnesses should bind `globalThis.assert` inside an IIFE so user `const assert = require('assert')` declarations do not collide.
- Single-turn frozen failing snapshots (`12` tasks × `3` arms × `3` models = `108` cells, `repeats: 1`), omitting `meta/muse-ember-1.1` under the low-cost trio allocation.

## Offline Reproduction & Verification

```bash
node research/interventions/duhem-quine-finish-gate/check.mjs
node research/interventions/duhem-quine-finish-gate/analyze.mjs
node research/trials/registry.mjs
```
