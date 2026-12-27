# Vacuous-Zero & Masked-Pipe Test Guard (Popper-Mayo Severe Non-Vacuous Verification)

## 1. What failure did you observe, and where is the evidence?

In multi-file repositories, coding agents routinely run scoped or piped shell test commands that return **`Exit code 0` with zero visible failures while real workspace tests remain broken** ("Silent False-Green Verification"). Inspecting Modulator's production test-observation pipeline reveals **two distinct gaps** where false-green runs slip past verification without alerting the builder:

1. **Vacuous `0`-Test Runs Credited as `passed = true` (`src/adapters/pi/observations.mjs:2652-2657`):**
   - When an agent runs a mismatched test selector (`node --test --test-name-pattern="prorateSubscription"` when tests are named `"uses 366-day leap divisor..."`, or `node --test src/orders/discount-engine.mjs` pointing at an implementation module rather than `tests/*.test.mjs`), `node --test` prints `ℹ tests 0 / ℹ pass 0 / ℹ fail 0` and exits `0`.
   - In [`src/adapters/pi/observations.mjs`](../../../src/adapters/pi/observations.mjs) (`extractTestRunObservation`, `lines 2652–2657`), because `failedCases.length === 0`, `succeeded === true`, and `conclusive === true`, `else if (conclusive) { passed = succeeded; }` records **`passed = true`**! Downstream [`src/detectors/universal-build.mjs`](../../../src/detectors/universal-build.mjs) (`tests_green` at `lines 603–668` and `edits_unchecked` at `lines 738–760`) credits a `0`-test run as a clean verification pass.
2. **Pipeline-Masked Exit Codes Silently Dropped While Printing `Exit code 0` (`observations.mjs:2548-2553, 2658-2660` + `session.mjs:285`):**
   - When an agent pipes or chains a test runner (`node --test 2>&1 | head -n 5`, `node --test 2>&1 | tail -n 4`, `node --test 2>&1 | grep "TypeError" || true`, or `node --test; echo "---done---"`), `exitCodeDecides` (`observations.mjs:2548-2553`) returns `false` and `extractTestRunObservation` (`lines 2658–2660`) sets **`passed = null`** with **zero tool-result warning**, while [`src/harness/session.mjs`](../../../src/harness/session.mjs) (`line 285`) appends **`Exit code 0`** from `head`/`tail`/`echo`!
   - Although `session.mjs:24` defines `CHECK_HINT` (*"A check counts only when its exit code is the command's: run it alone or join checks with `&&`, without `;` or pipes."*), upfront static prose cannot alert an agent at the exact moment a piped command hides failing suites alphabetically sorted at `tests/z-*.test.mjs`.

In our 90-episode trial (`trials/multifile-mayo-nonvacuous-unmasked-test-guard/`) across 10 12-file ESM repositories (`5` `vacuous_zero` tasks + `5` `masked_pipe` tasks, each starting from a realistic false-green checkpoint turn):
- On the 5 `masked_pipe` tasks (`Tasks 6–10`), `tencent/hy4.1-flash` passed only **`1/5` (`20%`)** under `stock-silent-false-green` and collapsed to **`0/5` (`0%`)** under `upfront-check-hint-prose` (`3/10 -> 2/10` overall).

## 2. Which concept might explain the failure?

- **Karl Popper (1959), *The Logic of Scientific Discovery* & Deborah G. Mayo (2018), *Statistical Inference as Severe Testing: How to Get Beyond the Statistics Wars* (Cambridge University Press — The Severity Requirement):** Agreement between a claim $H$ ("my multi-file edit satisfies the specification") and a test outcome $e$ (`Exit code 0`) counts as genuine evidence for $H$ **if and only if** the test procedure had high severity—meaning it would with high probability have surfaced an error (`Exit code != 0` or visible `✖`) if $H$ were false. Both a vacuous `0`-test selector ($\Pr(\text{fail} \mid \neg H) = 0$) and a shell pipeline masking `$?` and slicing out `✖` lines have **zero severity**, so `Exit code 0` carries zero epistemic warrant.

*Distinguishing analogy from evidence:* Mayo's severity criterion motivates rejecting `0`-test runs (`passed: false` / `vacuous: true`) and surfacing explicit tool-result diagnostics on masked exit codes (`passed === null && analysis.checksMasked`); whether a `$0-LLM` (`< 2ms`) runtime guard outperforms both stock `Exit code 0` and upfront `CHECK_HINT` prose is decided strictly by the paired 90-episode trial below.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

### Mandatory v2 Multi-File Transfer Gate

1. **Exact Modulator Integration Point:**
   - [`src/adapters/pi/observations.mjs`](../../../src/adapters/pi/observations.mjs) (`exitCodeDecides` at `lines 2548–2553` and `extractTestRunObservation` at `lines 2576–2675`), [`src/harness/session.mjs`](../../../src/harness/session.mjs) (`CHECK_HINT` at `line 24`, `enableProtocol` at `line 89`, `Exit code 0` assembly at `line 285`), [`src/detectors/universal-build.mjs`](../../../src/detectors/universal-build.mjs) (`tests_green` at `lines 603–668` and `edits_unchecked` at `lines 738–760`), and [`packs/universal/pack.json`](../../../packs/universal/pack.json) (`green-checkpoint` at `lines 364–385` and `verify-after-edit` at `lines 410–430`).
2. **100% Repo-Agnostic Observable Trigger (`$0-LLM`, `< 2ms`):**
   - Fires on `tool_result` of a recognized test-runner shell command (`node --test`, `npm test`, `pytest`, `cargo test`, `go test`, etc. — explicitly excluding silent `0`-line typecheckers/compilers where empty stdout denotes success) when `exitCode === 0` and `failedCases.length === 0`:
     1. **Pipeline-Masked Exit Status (`analysis.checksMasked === true`):** Sets `countsAsVerifiedGreen = false` and appends `[modulator: masked-test-exit-code]` naming the exact masking operator (`| head`, `| tail`, `| grep ... || true`, `; echo`) and requiring an unpiped test run.
     2. **Vacuous `0`-Test Execution (`ℹ tests 0` or `0` executed test cases parsed):** Refuses to set `passed = true` (`countsAsVerifiedGreen = false`) and appends `[modulator: vacuous-test-run (0 tests executed)]` listing the workspace's declared `tests/*.test.*` suites and test names (`extractDeclaredTests`, `< 2ms`).
   - Also arms a 1-shot `finish` hold if the builder attempts to finish after editing source files without at least one unmasked, `> 0`-test green run. Verified offline in [`check.mjs`](./check.mjs): `0` false positives on genuine `> 0`-test green runs across all `10/10` workspaces.
3. **Multi-File / Multi-Turn Realism:**
   - Evaluated in a multi-turn tool loop (`read_file`, `grep_files`, `edit_file`, `run_shell_test`, `finish`, `<= 6` turns, up to 4 batched actions/turn) across **10 synthetic 12-file ESM repositories** ([`evaluator.mjs`](./evaluator.mjs), [`nonvacuous-test-guard.mjs`](./nonvacuous-test-guard.mjs), [`tasks-part1.mjs`](./tasks-part1.mjs), [`tasks-part2.mjs`](./tasks-part2.mjs)), where every task requires coordinated fixes across two interacting `src/` modules (`modB` + `modC`) verified by two test suites (`tests/a-*.test.mjs` and `tests/z-*.test.mjs`) plus an independent hidden cross-module behavioral oracle.
4. **3-Mutant Grader Audit (`check.mjs`):**
   - Verified offline in [`check.mjs`](./check.mjs): `10/10` checkpoint commands produce genuine false-green `Exit code 0` outputs with `0` visible `✖` markers while unmasked `node --test` fails (`exitCode === 1`); `10/10` multi-file reference patches pass `100%` with `0` guard false positives; `10/10` unit-test tampering patches fail `0%`; and `30/30` realistic multi-file mutants (`10` false-green unedited finishes, `10` `modB`-only partial fixes, and `10` `modC`-only partial fixes) fail `0%`.

### Arms Evaluated

- **`stock-silent-false-green` (`primary[0]`):** Stock `observations.mjs:2656` + `session.mjs:285` behavior (`Exit code 0` with no warning on `0`-test runs or masked pipes).
- **`upfront-check-hint-prose` (`$0-LLM` system-prompt active control):** Prepends Modulator's exact `CHECK_HINT` (`session.mjs:24`) plus an explicit non-vacuous test reminder (*"Always verify that your test command executes at least 1 real test case (never 0 matching tests) before finishing."*).
- **`mayo-severe-nonvacuous-test-guard` (`primary[1]`, `$0-LLM`, `< 2ms`):** Runtime `[modulator: vacuous-test-run]` (with declared suite/test-name directory) and `[modulator: masked-test-exit-code]` `tool_result` diagnostics + 1-shot non-vacuous `finish` hold.

What stays fixed across all three arms: identical 12-file workspaces, initial false-green checkpoint transcripts, tool schemas, turn cap (`6`), `temperature: 0.2`, `effort: "low"`, and pinned OpenRouter provider routing (`allow_fallbacks: false`).

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Predicted improvement:** Higher multi-file repair completion and lower reasoning-token waste on endpoints fooled by masked pipelines (`| head`, `| tail`, `|| true`, `; echo`) or `0`-test selectors, outperforming static upfront `CHECK_HINT` prose.
- **Nearby reversal / failure regimes:**
  1. **Silent-On-Success Compilers & Typecheckers (`tsc --noEmit`, `eslint` default formatter, `cargo check`):** Typecheckers and linters intentionally emit `0` test checkmarks (`✔`) when passing (`Exit code 0`). Applying `0`-test vacuous rejection to `analysis.isTypecheck` or build/lint commands would cause `100%` false-positive rejections; production integration MUST scope vacuous-`0` detection strictly to `analysis.testRunSegments.length > 0 && !analysis.isTypecheck`.
  2. **Single-Action Sequential Explorers Under Tight Turn Budgets (`DeepSeek V4.1 Flash`):** When an endpoint issues strictly `1` tool call per turn (`mean 1.0` action/turn) under a tight 6-turn cap, listing declared test files in `[modulator: vacuous-test-run]` can tempt the agent to spend 1–2 extra turns reading `tests/*.test.mjs` before editing both `src/` modules, increasing `uneditedExhausted` (`1 -> 3` on `DeepSeek V4.1`).

---

## Empirical Results (`trials/multifile-mayo-nonvacuous-unmasked-test-guard/`)

Pre-registered `planHash`: `a1e1ce01daa077f58e9535e8a54116500a88b8db8f6d1fcf2896f012b03696ef` (`90` multi-turn episodes = `3` arms $\times$ `10` 12-file ESM tasks $\times$ `3` pinned low-cost endpoints at `effort: "low"`, total trial spend **`$0.033546`** vs `$0.30` budget; disjoint 2-task scratch calibration scored `2/6 = 33.3%` with `0` cutoffs).

### Paired Pass Rates, Subfamily Split (`Vacuous 0` vs `Masked Pipe`), Cost, and Decisions

| Model (Pinned Provider) | `stock-silent-false-green` (Vacuous / Masked) | `upfront-check-hint-prose` (Vacuous / Masked) | `mayo-severe-nonvacuous-test-guard` (Vacuous / Masked) | Valid `F->P` / `P->F` vs Stock | Valid `F->P` / `P->F` vs Prose | Cost/Pass Ratio vs Stock | Extra USD / Attempt | Decision |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `4/10` (`3/5` / `1/5`, `$0.00318`) | `3/10` (`2/5` / `1/5`, `$0.00293`) | `2/10` (`1/5` / `1/5`, `$0.00283`) | `+0 / -2` | `+1 / -3` | `1.78x` | `-$0.00004` | **`retire`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `9/10` (`4/5` / `5/5`, `$0.00332`, `$0.00037/pass`) | `8/10` (`3/5` / `5/5`, `$0.00357`, `$0.00045/pass`) | **`9/10`** (`4/5` / `5/5`, **`$0.00327`**, **`$0.00036/pass`**) | `+1 / -1` | `+2 / -1` | **`0.98x`** | **`-$0.00001`** | **`hold`** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `3/10` (`2/5` / `1/5`, `$0.00474`, `$0.00158/pass`) | `2/10` (`2/5` / **`0/5`**, `$0.00343`, `$0.00172/pass`) | **`5/10`** (`2/5` / **`3/5`**, `$0.00628`, **`$0.00126/pass`**) | **`+3 / -1` (`+2` net)** | **`+3 / -0`** | **`0.79x` (`-20.6%`)** | `+$0.00015` | **`advance`** |
| **3-Model Cohort Total** | **`16/30` (`53.3%`)** | **`13/30` (`43.3%`)** | **`16/30` (`53.3%`)** | **`+4 / -4`** | **`+6 / -4`** | — | `+$0.00004` | **`1 advance, 1 hold, 1 retire`** |

### Verification Behavior, Reasoning-Token Compression, and Latency Telemetry

| Model | Arm | Mean Turns | Guard Alerts Fired | Partial-Repair Failures | Unedited Turn-Cap Exhaustions | Reasoning Tokens | Elapsed Latency |
| --- | --- | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek-v4.1-flash-1214` | `stock-silent-false-green` | `5.9` | `0` | `5` | `1` | `2,127` | `78.5s` |
| `deepseek-v4.1-flash-1214` | `upfront-check-hint-prose` | `6.0` | `0` | `4` | `1` | `1,365` | `72.0s` |
| `deepseek-v4.1-flash-1214` | `mayo-severe-nonvacuous-test-guard` | `6.0` | `10` | `3` | `3` | `868` (`-59.2%`) | `63.3s` (`-19.4%`) |
| `mistral-5-nano` | `stock-silent-false-green` | `5.7` | `0` | `1` | `0` | `3,596` | `52.3s` |
| `mistral-5-nano` | `upfront-check-hint-prose` | `5.8` | `0` | `1` | `1` | `4,737` (`+31.7%`) | `57.1s` |
| `mistral-5-nano` | `mayo-severe-nonvacuous-test-guard` | `5.9` | `10` | `1` | `0` | **`2,605` (`-27.6%` vs stock, `-45.0%` vs prose)** | **`51.1s`** |
| `hy4.1-flash` | `stock-silent-false-green` | `6.0` | `0` | `4` | `3` | `23,177` | `273.9s` |
| `hy4.1-flash` | `upfront-check-hint-prose` | `6.0` | `0` | `4` | `4` | `14,690` | `1,027.3s` |
| `hy4.1-flash` | `mayo-severe-nonvacuous-test-guard` | **`5.4`** | `10` | **`2` (`-50%`)** | **`2`** | **`11,553` (`-50.2%` vs stock)** | **`263.6s` (`-3.8%`)** |

### Key Scientific Insights

1. **Runtime `[modulator: masked-test-exit-code]` Diagnostics Rescue Pipeline-Masked False Greens Where Static `CHECK_HINT` Prose Fails (`0/5 -> 3/5` on `HY4.1 Flash`, `ADVANCE`):**
   - Placing `CHECK_HINT` in the system prompt (`upfront-check-hint-prose`) degraded every single model in the cohort (`16/30 -> 13/30`: `4 -> 3` on `DeepSeek`, `9 -> 8` on `Mistral`, and `3 -> 2` [`0/5` on masked pipes!] on `HY4.1 Flash`).
   - By contrast, attaching the `$0-LLM` `[modulator: masked-test-exit-code]` diagnostic directly onto the masked `Exit code 0` tool result lifted `HY4.1 Flash` from `1/5` (`stock`) and `0/5` (`prose`) to **`3/5` on masked-pipe tasks** (`5/10` overall, `+3 / -1` vs stock and **`+3 / -0` vs prose**), **halved reasoning tokens (`23,177 -> 11,553`, `-50.2%`)**, cut partial-repair failures `-50%` (`4 -> 2`), reduced mean turns (`6.0 -> 5.4`), and lowered cost/pass to **`0.79x` (`-20.6%` lower)** vs stock (`0.73x` vs prose)!
2. **Reasoning-Token Compression on High-Baseline Multi-Call Endpoints (`Mistral 5 Nano`):**
   - On `Mistral 5 Nano` (`9/10` baseline ceiling), `upfront-check-hint-prose` inflated reasoning tokens **`+31.7%`** (`3,596 -> 4,737`) and slipped to `8/10`, whereas `mayo-severe-nonvacuous-test-guard` preserved **`9/10`** while cutting reasoning tokens **`-27.6%` vs stock** (`-45.0%` vs prose) at lower total USD (`$0.00332 -> $0.00327`, `hold`).
3. **Why Single-Action `DeepSeek V4.1` Retired Under a 6-Turn Cap (`4/10 -> 2/10`):**
   - Because `DeepSeek V4.1` emitted `1.0` tool call per turn, printing the declared `tests/*.test.mjs` directory inside `[modulator: vacuous-test-run]` caused it to spend 1–2 extra turns reading test files (`uneditedExhausted: 1 -> 3`), running out of turns on 2 `vacuous_zero` tasks (`3/5 -> 1/5`). Keeping the `vacuous-test-run` note concise (naming the exact `node --test` command without enumerating all suite titles on single-action routes) avoids distracting turn-constrained builders.

## Limitations

- Evaluated across 10 synthetic 12-file Node `node --test` ESM workspaces under a 6-turn cap (`effort: "low"`).
- Production deployment in `extractTestRunObservation` (`src/adapters/pi/observations.mjs:2656`) must parse `0`-test summaries across polyglot runners (`node:test` `ℹ tests 0`, `pytest` `collected 0 items` / exit code `5`, `cargo test` `running 0 tests`, `go test` `[no test files]`, `jest`/`vitest` `No tests found`) while explicitly exempting `analysis.isTypecheck` and linters.

## Offline Reproduction Commands

```bash
node research/interventions/vacuous-zero-and-masked-test-guard/check.mjs
node research/interventions/vacuous-zero-and-masked-test-guard/analyze.mjs
node research/trials/registry.mjs
```
