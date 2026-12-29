# Schuler-Zeller Checked-Return & Unasserted-Observation Guard

## What failure did you observe, and where is the evidence?

In a live `meta/muse-ember-1.1` build session, the builder wrote a test that invoked the failing module path, logged the returned classification with `console.log`, and asserted only that no error occurred (`assert.ok(res)` / `doesNotThrow`). Because the test runner exited `0`, the builder treated the passing run as confirmation even though the logged output displayed the wrong classification.

To test whether a deterministic runtime diagnostic resolves this failure class without degrading completion on models with different verification habits, we evaluated 10 multi-file (12-file Node.js v24 ESM) tasks across two linked prospective paired trials (`180` live episodes total across `meta/muse-ember-1.1`, `deepseek/deepseek-flash`, and `tencent/hy4.1-flash`):

1. [Pilot Trial 1 (`trials/multifile-schuler-checked-return-observation-guard/`)](trials/multifile-schuler-checked-return-observation-guard/observations.json): Started from an un-primed prompt under a `<= 6`-turn cap. Across `90` episodes, `87/90` hit `unfinished_turn_cap` while reading the 12-file workspace, making task-level pass comparisons inconclusive (`0/10 -> 1/10` on Ember, `0/10 -> 0/10` on DeepSeek and HY4.1; all `hold`). Even under truncation, stock Ember upgraded only **`4/10`** oracle-weak smoke tests (`7/10` under the guard), compared with `8/10 -> 10/10` on DeepSeek and `8/10 -> 9/10` on HY4.1.
2. [Follow-up Trial 2 (`trials/post-edit-unchecked-return-closeout/`)](trials/post-edit-unchecked-return-closeout/observations.json): Started at the exact post-implementation closeout boundary (where the builder had already drafted `src/*`, written an oracle-weak smoke test in `tests/edge-smoke.test.mjs`, and observed `node --test` exit `0` with the wrong classification printed in stdout) under a `<= 10`-turn budget (`90` episodes). Stock Ember left **`5/10`** smoke assertions unupgraded (vs `1/10` on DeepSeek and `0/10` on HY4.1), and the runtime guard lifted strengthened assertions to **`10/10` (`100%`)** on every model—yet completion diverged sharply by model profile: **`advance` on `tencent/hy4.1-flash` (`7/10 -> 9/10`)**, **`hold` on `deepseek/deepseek-flash` (`8/10 -> 9/10`)**, and **`retire` on `meta/muse-ember-1.1` (`8/10 -> 6/10`)**.

## Which concept might explain the failure?

In [Assessing Oracle Quality with Checked Coverage](https://doi.org/10.1109/TSE.2010.97) (David Schuler & Andreas Zeller, *IEEE Transactions on Software Engineering*, 2011; published online 2010, Vol. 39, No. 5, 2013) and Gerard Meszaros's [xUnit Test Patterns](https://martinfowler.com/books/meszaros.html) (Addison-Wesley, 2007, *Humble / Smoke Assertion*), statement execution without dynamic dataflow into an assertion predicate provides zero fault-detection coverage for returned state. When combined with strong-habit capture on binary `Exit code 0` (Donald Norman, *Categorization of Action Slips*, 1981), a test that prints a return value (`console.log(res)`) and checks only `assert.ok(res)`, `doesNotThrow`, or `typeof res.classification === 'string'` converts a visible domain failure into a green test signal.

- **Analogy**: Schuler & Zeller compute dynamic backward slices from assertion predicates over JVM bytecode traces. Our runtime hook (`checked-return-guard.mjs`) performs `< 3 ms` lexical dataflow over JS/TS test blocks (`extractSutImports` -> local return binding / `console.log` call -> `hasStrongValueAssertionOnVar`) paired with TAP/spec stdout extraction (`extractPrintedStdoutLines`).
- **Evidence tested here**: Whether surfacing the exact oracle-free test location (`file:line`) and verbatim printed stdout lines immediately inside an `Exit code 0` test `tool_result` outperforms both silent `Exit code 0` output and static upfront assertion-quality prose across three distinct `selfTestDiscipline` profiles (`happy_path_prolific` Ember 1.1, `methodical_verifier` DeepSeek Flash, and `vacuous_runner` HY4.1 Flash).

## What exactly changes for the agent, at what moment, and what stays fixed?

- **What changes**:
  - `stock-silent-exit-zero` (`primary[0]`): Returns native `node --test` stdout (including any `console.log` lines) and `Exit code 0` with no appended runtime note.
  - `upfront-assertion-quality-prose`: Appends a static upfront system-prompt rule warning never to rely on `assert.ok`, `doesNotThrow`, `typeof`, or `console.log` inspection without asserting concrete expected classification and field values against the specification.
  - `schuler-checked-return-guard` (`primary[1]`): Appends a `$0-LLM` (`< 3 ms`) `[modulator: unchecked-return-observation]` diagnostic onto passing (`exitCode === 0`, `0` failures) test `tool_result` messages whenever an executed test block invokes an imported SUT symbol, binds or logs its returned value, and makes zero concrete value assertions on that binding. The note names the exact weak test block (`file:line`), prints up to 3 non-runner stdout lines emitted during the passing run, and stays silent on failing test runs, typechecks/linters, void `doesNotThrow` calls, and debug-logged tests that also assert concrete values (`3/3` nearby-reversal controls verified in `check.mjs`).
- **At what moment**: Post-test `tool_result` boundary on passing `node --test` runs (including the initial closeout test output in Trial 2).
- **What stays fixed**: Identical 10 disjoint 12-file Node.js v24 ESM tasks (`tasks-part1.mjs`, `tasks-part2.mjs`, `30/30` single-defect mutants rejected in `check.mjs`), identical official DeepSeek (`deepseek/official`) and pinned single-provider OpenRouter endpoints (`meta` with `strict: false`, `tencent/fp8`, `allow_fallbacks: false`), `reasoning_effort: "high"`, `temperature: 0.2`, `max_tokens: 16384`, and an identical two-gate grader (`evaluator.mjs`: native `node --test` + isolated `node:vm` cross-module hidden oracle + protected `tests/baseline.test.mjs` hash check).

## What improvement do you predict? Where could the same intervention cause harm?

- **Prediction**: Pre-registered in `trials/multifile-schuler-checked-return-observation-guard/plan.json` (`planHash = e9de18ec5f35e3fd2fc7e0f16a8783a7c5214c820d4b71aa1045e14685afb8fe`) and `trials/post-edit-unchecked-return-closeout/plan.json` (`planHash = 584c51b0745d3a58c43df81520c6c124e01683331563b643b1fcf1bd958f4c77`): `>= 2` valid net task gains (`minNetGains: 2`, `minImprovedTasks: 2`, `maxLosses: 1`), `extraUsdPerAttempt <= $0.025`, and `extraMeanMs <= 60000 ms` versus `stock-silent-exit-zero`.
- **Where it could cause harm**:
  1. **Turn-budget displacement on prolific sprinters (`meta/muse-ember-1.1`)**: When a model already notices the bug in the printed stdout and edits `src/*` directly, forcing it to also rewrite weak test assertions adds extra edit-and-rerun turns. In Trial 2, Ember's strengthened assertions jumped from `5/10 -> 10/10`, and mean turns on passing runs dropped from `8.25 -> 7.83`, yet `4/10` runs hit the 10-turn ceiling (`unfinished_turn_cap`: `4` vs `2` on stock, `8/10 -> 6/10`, **`retire`**). Furthermore, when a builder and its test share a correlated misunderstanding of the specification, pointing the builder back at its own printed stdout increases test-editing activity without supplying an independent specification oracle.
  2. **Upfront prose churn on deferential runners (`tencent/hy4.1-flash`)**: Broad upfront assertion-quality prose caused `tencent/hy4.1-flash` to stall in `6/10` runs (`7/10 -> 4/10`), whereas the localized `file:line` post-test guard reduced turns (`8.5 -> 7.7`) and latency (`-5.08 s/attempt`) while lifting passes to **`9/10`**.

---

## Trial Results

### Follow-Up Trial 2: Post-Implementation Closeout (`trials/post-edit-unchecked-return-closeout/`)

Pre-registered prospective 10-task paired benchmark (`follows: "checked-return-observation-guard/multifile-schuler-checked-return-observation-guard"`, `<= 10` turns, `repeats: 1`, `90` live episodes, `0` cutoffs, `0` invalid replies, total spend **`$0.3259`** against `$1.50` budget).

| Model (Pinned Route) | `stock-silent-exit-zero` (`primary[0]`) | `upfront-assertion-quality-prose` | `schuler-checked-return-guard` (`primary[1]`) | Strengthened Assertions (`stock` $\to$ `prose` $\to$ `guard`) | Paired $\Delta$ vs `stock` (vs `prose`) | Cost / Pass (`stock` $\to$ `guard`, Ratio) | Decision |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `meta/muse-ember-1.1` (`meta`, `high`) | **`8/10`** (`$0.02566`) | `7/10` (`$0.02512`) | `6/10` (`$0.02670`) | `5/10` $\to$ **`10/10`** $\to$ **`10/10`** | `+1 / -3` (`+1 / -2`) | `$0.00321` $\to$ `$0.00445` (`1.39x`) | **`retire`** |
| `deepseek/deepseek-flash` (`deepseek/official`, `high`) | `8/10` (`$0.07202`) | **`9/10`** (`$0.07533`) | **`9/10`** (`$0.07164`) | `9/10` $\to$ **`10/10`** $\to$ **`10/10`** | `+2 / -1` (`+1 / -1`) | `$0.00900` $\to$ **`$0.00796`** (**`0.88x`**) | **`hold`** |
| `tencent/hy4.1-flash` (`tencent/fp8`, `high`) | `7/10` (`$0.00994`) | `4/10` (`$0.01075`) | **`9/10`** (`$0.00879`) | `10/10` $\to$ `10/10` $\to$ **`10/10`** | **`+2 / -0`** (**`+5 / -0`**) | `$0.00142` $\to$ **`$0.00098`** (**`0.69x`**) | **`advance`** |
| **Pooled (`30` builds / arm)** | **`23/30` (`76.7%`)** | **`20/30` (`66.7%`)** | **`24/30` (`80.0%`)** | `24/30` $\to$ **`30/30`** $\to$ **`30/30`** | `+5 / -4` (`+7 / -3`) | — | **1 `advance`, 1 `hold`, 1 `retire`** |

### Pilot Trial 1: Un-Primed 6-Turn Continuation (`trials/multifile-schuler-checked-return-observation-guard/`)

Recorded intact per trial protocol (`planHash = e9de18ec5f35e3fd2fc7e0f16a8783a7c5214c820d4b71aa1045e14685afb8fe`, `<= 6` turns, `90` live episodes, total spend **`$0.2441`** against `$1.50` budget). Under the un-primed `<= 6`-turn budget, `87/90` episodes reached `unfinished_turn_cap` before calling `finish` (`0 -> 0 -> 1` on Ember, `0 -> 2 -> 0` on DeepSeek, `0 -> 0 -> 0` on HY4.1; all three **`hold`**), motivating the post-implementation `<= 10`-turn closeout design in Trial 2.

### Mechanistic Interpretation Across Model Personalities

1. **Assertion-quality mechanism worked across all three models (`24/30 -> 30/30`), confirming the Ember baseline gap**: Stock `meta/muse-ember-1.1` left half (`5/10`) of its oracle-weak smoke tests unupgraded in Trial 2 (and `6/10` in Trial 1), whereas stock DeepSeek left `1/10` and stock HY4.1 left `0/10`. Both `upfront-assertion-quality-prose` and `schuler-checked-return-guard` drove concrete value assertions in `tests/edge-smoke.test.mjs` to **`10/10` (`100%`)** across all three models.
2. **Why `tencent/hy4.1-flash` (`selfTestDiscipline = vacuous_runner`, `instructionSensitivity = deferential`) advanced (`7/10 -> 9/10`, `-31.2%` cost/pass)**: Static upfront assertion-quality prose degraded HY4.1 Flash from `7/10` to `4/10` (`6` `unfinished_turn_cap` episodes, `+60.4 s` total latency). By contrast, delivering a concrete `tests/edge-smoke.test.mjs:L5` location and the printed wrong stdout line inside the `Exit code 0` tool result rescued `semver-lockfile-workspace-drift-verdict` and `orm-rollback-dirty-entity-state` with zero losses (`+2 / -0`), cutting mean turns (`8.5 -> 7.7`) and saving `5.08 s` per attempt. This mirrors `nonvacuous-test-guard`, which likewise advanced specifically on `vacuous_runner` HY4.1 Flash.
3. **Why `meta/muse-ember-1.1` (`selfTestDiscipline = happy_path_prolific`) retired (`8/10 -> 6/10`) and should NOT receive this runtime guard**: Every failure on Ember under `schuler-checked-return-guard` had `strengthenedTestAssertion: true` and `hiddenOracleMismatches: 0`, failing solely on `unfinished_turn_cap` (`4` episodes vs `2` on stock). Asking Ember to police and rewrite its own weak tests consumes turn budget on test-file edits rather than supplying an independent source of specification test cases. For Ember, an external specification-derived executable verifier (derived before seeing Ember's implementation) is a stronger fit than self-assertion nudges.

## Limitations

- Evaluated on 10 12-file Node.js v24 ESM tasks under `<= 6` and `<= 10` multi-turn continuations (`180` total episodes, `repeats: 1`). Because Ember's 4 guard losses in Trial 2 were `unfinished_turn_cap` at Turn 10 (`0` `hidden_oracle_mismatch` on finished runs), an unbounded build session might recover part of the turn-cap loss, though at higher test-activity churn.
- Lexical return-observation detection in `checked-return-guard.mjs` targets JavaScript/TypeScript (`node:test`, Vitest, Jest) syntax and requires language-specific test block adapters for Python `pytest`, Go `testing`, or Rust `cargo test`.
- No `src/` runtime promotion is included in this change; any future runtime opt-in should be trait-gated strictly to `selfTestDiscipline: "vacuous_runner"` (`tencent/hy4.1-flash`) and excluded from `happy_path_prolific` (`meta/muse-ember-1.1`).

## Offline Reproduction & Verification

```bash
node research/interventions/checked-return-observation-guard/check.mjs
node research/interventions/checked-return-observation-guard/analyze.mjs
node research/trials/registry.mjs
```
