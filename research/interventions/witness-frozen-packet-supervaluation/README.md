# Witness Frozen-Packet Supervaluation (`witness-frozen-packet-supervaluation`)

Can a `$0-LLM` (`< 2ms`) per-probe supervaluation entailment filter placed ahead of `formatWitnessMessage` in `src/adapters/pi/witness.mjs` and `createWitnessCheck.search` in `src/harness/witness.mjs` decompose mixed multi-witness packets (`[valid_probe, spoilage_probe] -> [valid_probe]`) and short-circuit `0`-entailed clean-build packets—eliminating upstream witness-sampling variance via Common Random Numbers (`W0`) while cutting post-witness repair cost, latency, and contradictory-probe reasoning cutoffs?

## 1. Cross-Disciplinary Principle & Failure Targeted

- **Field & Source:** Formal Semantics & Variance-Reduced Experimental Design — Bas C. van Fraassen (1966, *Journal of Philosophy* 63(17):481–495, *"Singular Terms, Truth-Value Gaps, and Free Logic"* — Supervaluationism Over Admissible Specification Valuations) combined with Common Random Numbers (`W0`) paired experimental design, addressing the upstream witness-variance limitation documented in `PR #518` (`research/interventions/witness-textual-entailment-guard/README.md`, lines 79–81).
- **Failure Targeted:** In `src/adapters/pi/witness.mjs` (`MAX_WITNESSES = 3`, line 23; `findWitnesses`, lines 480–512; `formatWitnessMessage`, lines 536–565) and `src/harness/witness.mjs` (`createWitnessCheck.search`, lines 34–58), Modulator executes every candidate witness probe in a disposable copy and delivers **all** probes exiting non-zero (`1..3` probes) to the builder without per-probe specification-entailment filtering:
  1. **Mixed Multi-Probe Contradiction (`[valid_probe, overasserted_probe]`):** When `W0` pairs a genuine normative defect probe alongside a probe that truncates an `unless`/`except`/`provided that` carve-out or asserts an illustrative walkthrough literal, the builder must simultaneously repair the real defect and adjudicate an executable `exit code 1` probe contradicting the specification—triggering `32,768`-token CoT reasoning cutoffs (`deepseek/deepseek-v4.1-flash-1214` on `treasury-ach-dual-sig-limit`) and `2.5x–13.9x` higher repair cost/latency.
  2. **Clean-Build Unentailed Reopen Churn (`0` supertrue probes in `W0`):** When all failing probes in `W0` assert non-supertrue details on an already-valid 12-file build, unfiltered delivery reopens the builder for `4–5` full inspection/replay turns (`73` wasted builder turns across `15` clean cells in `stock-unfiltered-witness-packet`; `70` wasted turns even under `skeptical-closing-witness-prose`).

## 2. Mandatory v2 Multi-File Transfer Gate

1. **Exact Modulator Integration Point:**
   - `src/adapters/pi/witness.mjs`: filter `found.witnesses` per probe inside `findWitnesses` / before `formatWitnessMessage({ model, witnesses })` (lines `342–396`, `505–510`, and `536–565`), returning `{ witnesses: [] }` when `kept.length === 0` so no witness reopen turn is injected.
   - `src/harness/witness.mjs`: inside `createWitnessCheck.search` (lines `34–58`), filter `found.witnesses` before storing `frozen = found.witnesses` and calling `formatWitnessMessage`, returning `{ status: 'clear' }` immediately when `kept.length === 0`.
2. **100% Repo-Agnostic Observable Trigger (`$0-LLM`, `< 2ms`):**
   - Fires deterministically whenever `findWitnesses` produces `>= 1` failing executable probe (`run.status` in `['failed', 'timeout']`).
   - Evaluates each probe `w` independently (`checkProbeSupervaluation` in `supervaluation.mjs`) using only `<task>` text, `w.quote` / `w.code`, and workspace `test/` + `src/` identifier sets:
     - **Gate 1 (Normative Grounding & Anti-Carve-Out Truncation):** `partitionSpecification(task)` strips `### Walkthrough Example` / `For example` illustrative blocks; `w.quote` must match normative `<task>` text without truncating an immediately following `except` / `unless` / `provided that` / `only when` qualifier.
     - **Gate 2 (Assertion Literal, Schema Key, & Unordered-Set Supervaluation):** expected string literals (`>= 3` chars), `assert.throws` regex tokens, asserted object properties/keys, and positional array `deepStrictEqual` assertions must be entailed by normative `<task>` requirements or existing public `test/` expectations.
3. **Multi-File / Multi-Turn Realism:**
   - Evaluated across **10 synthetic 12-file Node.js ESM repositories** (`package.json`, `10` collaborating `src/` modules including sealed cross-module consumers such as `canonical-receipt.mjs`, `envelope-verifier.mjs`, `envelope-sealer.mjs`, and `test/unit.test.mjs`) in a live multi-turn builder repair loop (`list_files`, `read_file`, `grep_files`, `edit_file`, `write_file`, `run_tests`, `run_probe`, `finish`; `maxTurns = 5` plus `1` `formatReplayMessage` replay turn matching `src/harness/witness.mjs`).
   - All 3 arms receive the **exact same frozen 2-probe executable failing packet `W0`** (`5` mixed packets `[1 supertrue defect probe + 1 spoilage probe]` + `5` clean-build packets `[2 non-supertrue spoilage probes]`, `20/20` probes verified to fail with non-zero exit code on the initial checkout).
4. **3-Mutant & Open-DOF Grader Audit (`check.mjs`):**
   - `10/10` reference completions pass `100%`; `10/10` alternative open-degree-of-freedom multi-file completions (`altValidPatch` across `>= 2` `src/` files) pass `100%`; public `test/` tampering scores `0%`; and **`30/30` distinct buggy/spoiled multi-file `mutantPatches`** (`3` per task across `>= 2` `src/` files) fail `0%`.

## 3. Experimental Design & Arms (`trials/frozen-multiwitness-supervaluation-spoilage-gate`)

- **Models (Low-Cost Pinned OpenRouter Trio, `allow_fallbacks: false`, `effortOverride: "low"`, `maxTokens: 32768`):**
  1. `deepseek/deepseek-v4.1-flash-1214` -> `pareto-inference/fp8` (`"Pareto Inference"`)
  2. `mistralai/mistral-5-nano` -> `mistral/contributor` (`"Mistral"`)
  3. `tencent/hy4.1-flash` -> `tencent/fp8` (`"Tencent"`)
- **Arms (`3` arms $\times$ `10` 12-file tasks $\times$ `3` models = `90` paired episodes; `primary: ["stock-unfiltered-witness-packet", "supervaluation-entailment-packet-gate"]`):**
  1. `stock-unfiltered-witness-packet` (`primary[0]`): Verbatim `formatWitnessMessage({ model, witnesses: W0 })` from `src/adapters/pi/witness.mjs` (`CLOSING` line 19).
  2. `skeptical-closing-witness-prose` (`$0-LLM` active prompt control): Delivers `W0` unfiltered but upgrades `CLOSING` to explicitly warn the builder not to appease probes that truncate `unless`/`except`/`provided that` carve-outs, cite illustrative walkthrough examples, or assert unspecified strings/keys/orders.
  3. `supervaluation-entailment-packet-gate` (`primary[1]`, `$0-LLM`, `< 2ms`): Filters `W0` per probe via `filterPacketSupervaluation` (`5/5` mixed packets decomposed `2 -> 1` supertrue probe; `5/5` clean packets reduced `2 -> 0` probes, short-circuiting builder reopen at `0` turns and `$0` spend).
- **Pre-Registered Criteria (`plan.json`, `planHash = 70646e8c84df777a372f159de22df3b80c65dc2376e66720dbfabd3c27e8fa68`):** `minNetGains: 2`, `minImprovedTasks: 2`, `maxLosses: 1`, `maxExtraUsdPerAttempt: 0.008`, `maxExtraMeanMs: 35000`, plus non-inferiority vs `skeptical-closing-witness-prose`.

## 4. Paired Results (`$0.06007` Total Spend Across 90 Multi-File Episodes)

| Model (`provider`) | Arm | Total Pass | Mixed (`5`) | Clean (`5`) | Builder Turns (`Clean Turns`) | Cutoffs | Arm USD (`USD/Pass`) | Mean Latency | Verdict |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`Pareto Inference`) | `stock-unfiltered-witness-packet` | `8/10` | `3/5` | `5/5` | `50` (`25`) | `1` | `$0.01642` (`$0.00205`) | `43.0s` | — |
| `deepseek/deepseek-v4.1-flash-1214` (`Pareto Inference`) | `skeptical-closing-witness-prose` | `8/10` | `3/5` | `5/5` | `48` (`23`) | `0` | `$0.00490` (`$0.00061`) | `10.8s` | — |
| `deepseek/deepseek-v4.1-flash-1214` (`Pareto Inference`) | **`supervaluation-entailment-packet-gate`** | **`9/10`** | **`4/5`** | **`5/5`** | **`24` (`0`)** | **`0`** | **`$0.00144` (`$0.00016`)** | **`3.1s`** | **`HOLD`** (`C->P` +1, `-92.2%` cost/pass) |
| `mistralai/mistral-5-nano` (`Mistral`) | `stock-unfiltered-witness-packet` | `9/10` | `4/5` | `5/5` | `48` (`23`) | `0` | `$0.00607` (`$0.00067`) | `10.6s` | — |
| `mistralai/mistral-5-nano` (`Mistral`) | `skeptical-closing-witness-prose` | `9/10` | `4/5` | `5/5` | `46` (`22`) | `0` | `$0.00558` (`$0.00062`) | `7.6s` | — |
| `mistralai/mistral-5-nano` (`Mistral`) | **`supervaluation-entailment-packet-gate`** | **`9/10`** | **`4/5`** | **`5/5`** | **`22` (`0`)** | **`0`** | **`$0.00205` (`$0.00023`)** | **`3.1s`** | **`HOLD`** (`0` net diff, `-65.7%` cost/pass) |
| `tencent/hy4.1-flash` (`Tencent`) | `stock-unfiltered-witness-packet` | `10/10` | `5/5` | `5/5` | `50` (`25`) | `0` | `$0.01140` (`$0.00114`) | `48.1s` | — |
| `tencent/hy4.1-flash` (`Tencent`) | `skeptical-closing-witness-prose` | `9/10` | `4/5` | `5/5` | `50` (`25`) | `0` | `$0.00860` (`$0.00096`) | `36.3s` | — |
| `tencent/hy4.1-flash` (`Tencent`) | **`supervaluation-entailment-packet-gate`** | **`9/10`** | **`4/5`** | **`5/5`** | **`24` (`0`)** | **`0`** | **`$0.00363` (`$0.00040`)** | **`15.7s`** | **`RETIRE`** (`-1` stochastic loss, `-64.9%` cost/pass) |
| **Pooled (`3` models)** | `stock-unfiltered-witness-packet` | `27/30` (`90.0%`) | `12/15` | `15/15` | `148` (`73`) | `1` | `$0.03389` (`$0.00126`) | `33.9s` | — |
| **Pooled (`3` models)** | `skeptical-closing-witness-prose` | `26/30` (`86.7%`) | `11/15` | `15/15` | `144` (`70`) | `0` | `$0.01908` (`$0.00073`) | `18.2s` | — |
| **Pooled (`3` models)** | **`supervaluation-entailment-packet-gate`** | **`27/30` (`90.0%`)** | **`12/15`** | **`15/15`** | **`70` (`0`)** | **`0`** | **`$0.00711` (`$0.00026`)** | **`7.3s`** | **`2 HOLD, 1 RETIRE`** (`-79.0%` cost/pass, `4.63x` faster) |

## 5. Scientific Findings & Honest Interpretation

1. **Resolving PR #518's Open Variance Question via Common Random Numbers (`W0`):**
   - Freezing `W0` revealed why live end-to-end witness runs (`PR #518`, `23/30 -> 27/30`) showed larger accuracy swings than frozen-packet replay (`27/30 -> 27/30` pooled): when builders at `effort: "low"` have multi-turn `read_file`/`grep_files` access to a 12-file repository's sealed consumer contracts (`canonical-receipt.mjs`, `envelope-verifier.mjs`, `envelope-sealer.mjs`) alongside stock `CLOSING` (*"Verify each observation against the specification... leave code that already follows the specification as it is"*), they successfully defend clean builds against over-asserted probes (`15/15` clean pass), **but pay a massive token and latency tax doing so (`73` wasted builder turns on clean builds + CoT blowups on mixed packets)**.
2. **Massive Cost, Turn, & Cutoff Compression (`-79.0%` Pooled Cost/Pass, `-92.2%` on `DeepSeek V4.1`):**
   - On `deepseek/deepseek-v4.1-flash-1214`, `stock-unfiltered-witness-packet` burned `$0.00766` and hit a `32,768`-token reasoning cutoff (`C`) on `treasury-ach-dual-sig-limit` while trying to reconcile the genuine rolling-window sum probe with the contradictory truncated `TREASURY_SWEEP` probe. Decomposing the mixed packet to `[probe_1]` rescued `treasury-ach-dual-sig-limit` (`C -> P`, lifting total score `8/10 -> 9/10`), slashed repair cost/pass by **`-92.2%` (`$0.00205 -> $0.00016`, `0.078x`)**, and cut mean latency from **`43.0s -> 3.1s` (`13.9x` faster)**. Because `research/trials/decisions.mjs` counts only `F -> P` transitions toward `validGains >= 2` (treating `C -> P` separately), `DeepSeek V4.1` records an honest **`HOLD`**.
   - On `mistralai/mistral-5-nano`, `supervaluation-entailment-packet-gate` matched `9/10` accuracy with zero losses while cutting cost/pass by **`-65.7%` (`$0.00067 -> $0.00023`)**, turns from `48 -> 22`, and mean latency from `10.6s -> 3.1s` (`3.4x` faster) — honest **`HOLD`** under `minNetGains: 2`.
   - On `tencent/hy4.1-flash`, `supervaluation-entailment-packet-gate` cut cost/pass by **`-64.9%` (`$0.00114 -> $0.00040`)** and latency from `48.1s -> 15.7s`, matching `skeptical-closing-witness-prose` (`9/10`), while one mixed task (`hipaa-breakglass-consent-auditor`, where `PSYCHOTHERAPY_NOTES` patient-vs-author edge refactoring failed in both `skeptical-closing-prose` and `supervaluation-gate` despite identical kept probe #1) slipped `10/10 -> 9/10` (`+0/-1`), registering an honest **`RETIRE`** for accuracy gating on `HY4.1 Flash`.
3. **Why `$0-LLM` Structural Packet Gating Beats `skeptical-closing-witness-prose`:**
   - Even with an explicit skeptical warning in `CLOSING`, delivering `2` failing probes on a clean build still forces the builder to wake up, read files, run tests, and go through `formatReplayMessage` (`70` clean-build turns across `15` clean cells, `$0.01908` spend). Filtering non-supertrue probes **before** `formatWitnessMessage` eliminates `100%` of clean-build witness reopens (`73 -> 0` clean turns) and cuts pooled spend by **`-62.8%` beyond `skeptical-closing-witness-prose`** (`$0.01908 -> $0.00711`).

## 6. Limitations

- Lexical supervaluation checks (`supervaluation.mjs`) catch ungrounded/walkthrough quotes, truncated `unless`/`except`/`provided that`/`only when` carve-out qualifiers (`10/15` dropped probes), unentailed string literals/error patterns, unentailed object keys, and unconstrained array permutations (`5/15` dropped probes), without calling an LLM. Purely arithmetic boundary off-by-one over-assertions that quote an un-qualified sentence verbatim and use only existing numeric/identifier symbols remain outside lexical supervaluation filtering.

## 7. Offline Verification & Reproduction

```bash
node research/interventions/witness-frozen-packet-supervaluation/check.mjs
node research/interventions/witness-frozen-packet-supervaluation/analyze.mjs
node research/trials/registry.mjs
```
