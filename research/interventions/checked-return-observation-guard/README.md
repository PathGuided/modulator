# Schuler-Zeller Checked-Return & Unasserted-Observation Guard

## What failure did you observe, and where is the evidence?

In a live `meta/muse-ember-1.1` build session, the builder wrote a test that invoked the failing module path, logged the returned classification with `console.log`, and asserted only that no error occurred (`assert.ok(res)` / `doesNotThrow`). Because the test runner exited `0`, the builder treated the passing run as confirmation even though the logged output displayed the wrong classification.

To test whether a deterministic runtime diagnostic resolves this failure class without degrading completion on models with different verification habits, we evaluated 10 multi-file (12-file Node.js v24 ESM) tasks across two linked prospective paired trials (`180` live episodes total across `meta/muse-ember-1.1`, `deepseek/deepseek-flash`, and `tencent/hy4.1-flash`).

The primary outcome is task completion under the grader below. In every arm, including those where the model saw no warning, we count edits to `tests/edge-verification.test.mjs` that leave no lexical warning. The grader calls this proxy `strengthenedTestAssertion` and the scorecards sum it as `strengthenedAssertions`. Even an empty replacement file qualifies. The observations record the flag without the final test text, so these counts cannot establish how many edits added a concrete assertion.

1. [Pilot Trial 1 (`trials/multifile-schuler-checked-return-observation-guard/`)](trials/multifile-schuler-checked-return-observation-guard/observations.json): Started from an un-primed prompt under a `<= 6`-turn cap. Across `90` episodes, `87/90` hit `unfinished_turn_cap`, making task-level pass comparisons inconclusive (`0/10 -> 1/10` on Ember, `0/10 -> 0/10` on DeepSeek and HY4.1; all `hold`). Edits clearing the warning rose from 4/10 to 7/10 on Ember, 8/10 to 10/10 on DeepSeek and 8/10 to 9/10 on HY4.1 with the guard versus stock.
2. [Follow-up Trial 2 (`trials/post-edit-unchecked-return-closeout/`)](trials/post-edit-unchecked-return-closeout/observations.json): The closeout transcript starts after implementation and a passing smoke test that printed the wrong classification. With ten turns available, all 30 guard attempts cleared the warning, compared with 24/30 on stock. Task passes rose on **HY4.1 Flash** (7/10 to 9/10, advance) and **DeepSeek Flash** (8/10 to 9/10, hold) and fell on **Ember** (8/10 to 6/10, retire).

## Which concept might explain the failure?

In [Assessing Oracle Quality with Checked Coverage](https://doi.org/10.1109/TSE.2010.97) (David Schuler & Andreas Zeller, *IEEE Transactions on Software Engineering*, 2011; published online 2010, Vol. 39, No. 5, 2013) and Gerard Meszaros's [xUnit Test Patterns](https://martinfowler.com/books/meszaros.html) (Addison-Wesley, 2007, *Humble / Smoke Assertion*), statement execution without dynamic dataflow into an assertion predicate provides zero fault-detection coverage for returned state. When combined with strong-habit capture on binary `Exit code 0` (Donald Norman, *Categorization of Action Slips*, 1981), a test that prints a return value (`console.log(res)`) and checks only `assert.ok(res)`, `doesNotThrow`, or `typeof res.classification === 'string'` converts a visible domain failure into a green test signal.

- **Analogy**: Schuler & Zeller compute dynamic backward slices from assertion predicates over JVM bytecode traces. Our runtime hook (`checked-return-guard.mjs`) uses lexical patterns over JS/TS test blocks (`extractSutImports` -> local return binding / `console.log` call -> `hasStrongValueAssertionOnVar`) paired with TAP/spec stdout extraction (`extractPrintedStdoutLines`).
- We compared a test location and a short stdout excerpt shown after a passing run with ordinary test output and with upfront guidance about assertions.

## What exactly changes for the agent, at what moment, and what stays fixed?

- **What changes**:
  - `stock-silent-exit-zero` (`primary[0]`): Returns native `node --test` stdout (including any `console.log` lines) and `Exit code 0` with no appended runtime note.
  - `upfront-assertion-quality-prose`: Appends a static upfront system-prompt rule warning never to rely on `assert.ok`, `doesNotThrow`, `typeof`, or `console.log` inspection without asserting concrete expected classification and field values against the specification.
  - `schuler-checked-return-guard` (`primary[1]`) appends a `[modulator: unchecked-return-observation]` note to passing test results when the scanner finds a weak return check. It names the test block and includes up to three lines of output. The note requires no model call. The plans target under 3 ms, but the observations do not isolate scanner latency. The three controls in `check.mjs` cover a void call, logging alongside a concrete assertion and a failing test run.
- **At what moment**: Post-test `tool_result` boundary on passing `node --test` runs (including the initial closeout test output in Trial 2).
- **What stays fixed**: Identical 10 disjoint 12-file Node.js v24 ESM tasks (`tasks-part1.mjs`, `tasks-part2.mjs`, `30/30` mutants rejected in `check.mjs`), identical official DeepSeek (`deepseek/official`) and pinned single-provider OpenRouter endpoints (`meta` with `strict: false`, `tencent/fp8`, `allow_fallbacks: false`), `reasoning_effort: "high"`, `temperature: 0.2`, `max_tokens: 16384`, and an identical two-gate grader (`evaluator.mjs`: native `node --test` + isolated `node:vm` cross-module hidden oracle + exact comparison of `tests/baseline.test.mjs` with its original contents).

## What improvement do you predict? Where could the same intervention cause harm?

- **Prediction**: Pre-registered in `trials/multifile-schuler-checked-return-observation-guard/plan.json` (`planHash = e9de18ec5f35e3fd2fc7e0f16a8783a7c5214c820d4b71aa1045e14685afb8fe`) and `trials/post-edit-unchecked-return-closeout/plan.json` (`planHash = 584c51b0745d3a58c43df81520c6c124e01683331563b643b1fcf1bd958f4c77`): `>= 2` valid net task gains (`minNetGains: 2`, `minImprovedTasks: 2`, `maxLosses: 1`), `extraUsdPerAttempt <= $0.025`, and `extraMeanMs <= 60000 ms` versus `stock-silent-exit-zero`.
- **Where it could cause harm**:
  1. Editing and rerunning a test could use turns that a model would otherwise spend completing the repair. A model could also encode the same mistaken interpretation in both its test and its implementation.
  2. Upfront guidance could prompt extra work even when the model already checks the return value.

---

## Trial Results

### Follow-Up Trial 2: Post-Implementation Closeout (`trials/post-edit-unchecked-return-closeout/`)

Pre-registered prospective 10-task paired benchmark (`follows: "checked-return-observation-guard/multifile-schuler-checked-return-observation-guard"`, `<= 10` turns, `repeats: 1`, `90` live episodes, `0` cutoffs, `0` invalid replies, total spend **`$0.3259`** against `$1.50` budget).

| Model (Pinned Route) | `stock-silent-exit-zero` (`primary[0]`) | `upfront-assertion-quality-prose` | `schuler-checked-return-guard` (`primary[1]`) | Edits clearing the warning (`stock` $\to$ `prose` $\to$ `guard`) | Paired $\Delta$ vs `stock` (vs `prose`) | Cost / Pass (`stock` $\to$ `guard`, Ratio) | Decision |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `meta/muse-ember-1.1` (`meta`, `high`) | **`8/10`** (`$0.02566`) | `7/10` (`$0.02512`) | `6/10` (`$0.02670`) | `5/10` $\to$ **`10/10`** $\to$ **`10/10`** | `+1 / -3` (`+1 / -2`) | `$0.00321` $\to$ `$0.00445` (`1.39x`) | **`retire`** |
| `deepseek/deepseek-flash` (`deepseek/official`, `high`) | `8/10` (`$0.07202`) | **`9/10`** (`$0.07533`) | **`9/10`** (`$0.07164`) | `9/10` $\to$ **`10/10`** $\to$ **`10/10`** | `+2 / -1` (`+1 / -1`) | `$0.00900` $\to$ **`$0.00796`** (**`0.88x`**) | **`hold`** |
| `tencent/hy4.1-flash` (`tencent/fp8`, `high`) | `7/10` (`$0.00994`) | `4/10` (`$0.01075`) | **`9/10`** (`$0.00879`) | `10/10` $\to$ `10/10` $\to$ **`10/10`** | **`+2 / -0`** (**`+5 / -0`**) | `$0.00142` $\to$ **`$0.00098`** (**`0.69x`**) | **`advance`** |
| **Pooled (`30` builds / arm)** | **`23/30` (`76.7%`)** | **`20/30` (`66.7%`)** | **`24/30` (`80.0%`)** | `24/30` $\to$ **`30/30`** $\to$ **`30/30`** | `+5 / -4` (`+7 / -3`) | — | **1 `advance`, 1 `hold`, 1 `retire`** |

### Pilot Trial 1: Un-Primed 6-Turn Continuation (`trials/multifile-schuler-checked-return-observation-guard/`)

Recorded intact per trial protocol (`planHash = e9de18ec5f35e3fd2fc7e0f16a8783a7c5214c820d4b71aa1045e14685afb8fe`, `<= 6` turns, `90` live episodes, total spend **`$0.2441`** against `$1.50` budget). Under the un-primed `<= 6`-turn budget, `87/90` episodes reached `unfinished_turn_cap` before calling `finish` (`0 -> 0 -> 1` on Ember, `0 -> 2 -> 0` on DeepSeek, `0 -> 0 -> 0` on HY4.1; all three **`hold`**), motivating the post-implementation `<= 10`-turn closeout design in Trial 2.

### Interpreting the closeout results

1. **Edits and passes diverged.** On stock, the warning cleared after edits in 5/10 Ember, 9/10 DeepSeek and 10/10 HY4.1 attempts. Both prose and the guard reached 30/30 on that measure, with 20 and 24 task passes respectively.
2. **HY4.1 Flash** passed the semver and ORM tasks under the guard after missing them on stock, with no paired losses. Mean turns fell from 8.5 to 7.7, latency fell by 5.08 seconds per attempt and cost per pass fell by 31.2%. Upfront prose had six unfinished attempts and added 60.4 seconds in total versus stock. The trial cannot isolate which part of the note helped. In the Node 24 checkpoint replay, the semver excerpt ends at the dependency name, before the classification in the full output. The reported test starts on line 5 for semver and line 4 for ORM.
3. **Ember** had four unfinished guard attempts and two unfinished stock attempts. Three guard failures were paired losses, and one task failed in both arms. All four unfinished guard attempts cleared the warning, but the grader returned before running the final suite or hidden oracle. The six finished guard attempts passed both. Extra test edits could have displaced completion, though the records do not show where the turns went.

## Limitations

- The trials used one attempt per task, model and arm. The effect of a longer turn budget remains unknown.
- The Node 24 checkpoints use full `node --test` runs. The scanner defaults to all matching files. For a narrower run, callers must supply the executed files in `candidateTestPaths` or risk warnings from unrun files. The scanner cannot establish which individual test blocks ran. Other runners and languages remain unverified.
- This study makes no runtime changes. Only HY4.1 Flash met the threshold for further validation. The data cannot establish whether other models with similar traits would benefit.

## Offline Reproduction & Verification

```bash
node research/interventions/checked-return-observation-guard/check.mjs
node research/interventions/checked-return-observation-guard/analyze.mjs
node research/trials/registry.mjs
```
