# Witness Frozen-Packet Supervaluation (`witness-frozen-packet-supervaluation`)

Can a `$0-LLM` (`< 2ms`) per-probe supervaluation entailment filter placed ahead of `formatWitnessMessage` in `src/adapters/pi/witness.mjs` and `createWitnessCheck.search` in `src/harness/witness.mjs` decompose mixed multi-witness packets (`[valid_probe, spoilage_probe] -> [valid_probe]`) and short-circuit `0`-entailed clean-build packets—eliminating upstream witness-sampling variance via Common Random Numbers (`W0`) while cutting post-witness repair cost, latency, and contradictory-probe reasoning cutoffs?

## 1. Cross-Disciplinary Principle & Failure Targeted

- **Field & Source:** Formal Semantics & Variance-Reduced Experimental Design — Bas C. van Fraassen (1966, *Journal of Philosophy* 63(17):481–495, *"Singular Terms, Truth-Value Gaps, and Free Logic"* — Supervaluationism Over Admissible Specification Valuations) combined with Common Random Numbers (`W0`) paired experimental design, addressing the upstream witness-variance limitation documented in `PR #518` (`research/interventions/witness-textual-entailment-guard/README.md`, lines 79–81).
- **Failure Targeted:** In `src/adapters/pi/witness.mjs` (`MAX_WITNESSES = 3`, line 23; `findWitnesses`, lines 480–512; `formatWitnessMessage`, lines 536–565) and `src/harness/witness.mjs` (`createWitnessCheck.search`, lines 34–58), Modulator executes every candidate witness probe in a disposable copy and delivers **all** probes exiting non-zero (`1..3` probes) to the builder without per-probe specification-entailment filtering:
  1. **Mixed packets.** The builder must distinguish a real defect from an assertion that drops an exception or treats an example as a requirement.
  2. **Clean packets.** Delivering either probe can reopen a passing build even when neither assertion follows from the task.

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
   - All 10 reference completions and all 10 alternative completions passed. The grader rejected changes to the public tests and all 30 multi-file mutants (three per task).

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
| `mistralai/mistral-5-nano` (`Mistral`) | **`supervaluation-entailment-packet-gate`** | **`9/10`** | **`4/5`** | **`5/5`** | **`22` (`0`)** | **`0`** | **`$0.00205` (`$0.00023`)** | **`3.1s`** | **`HOLD`** (`0` net diff, `-66.3%` cost/pass) |
| `tencent/hy4.1-flash` (`Tencent`) | `stock-unfiltered-witness-packet` | `10/10` | `5/5` | `5/5` | `50` (`25`) | `0` | `$0.01140` (`$0.00114`) | `48.1s` | — |
| `tencent/hy4.1-flash` (`Tencent`) | `skeptical-closing-witness-prose` | `9/10` | `4/5` | `5/5` | `50` (`25`) | `0` | `$0.00860` (`$0.00096`) | `36.3s` | — |
| `tencent/hy4.1-flash` (`Tencent`) | **`supervaluation-entailment-packet-gate`** | **`9/10`** | **`4/5`** | **`5/5`** | **`24` (`0`)** | **`0`** | **`$0.00363` (`$0.00040`)** | **`15.7s`** | **`RETIRE`** (`-1` on the consent fixture, `-64.7%` cost/pass) |
| **Pooled (`3` models)** | `stock-unfiltered-witness-packet` | `27/30` (`90.0%`) | `12/15` | `15/15` | `148` (`73`) | `1` | `$0.03389` (`$0.00126`) | `33.9s` | — |
| **Pooled (`3` models)** | `skeptical-closing-witness-prose` | `26/30` (`86.7%`) | `11/15` | `15/15` | `144` (`70`) | `0` | `$0.01908` (`$0.00073`) | `18.2s` | — |
| **Pooled (`3` models)** | **`supervaluation-entailment-packet-gate`** | **`27/30` (`90.0%`)** | **`12/15`** | **`15/15`** | **`70` (`0`)** | **`0`** | **`$0.00711` (`$0.00026`)** | **`7.3s`** | **`2 HOLD, 1 RETIRE`** (`-79.0%` cost/pass, `4.63x` faster) |

## 5. Findings

All three arms passed the build grader on all 15 clean episodes. Stock used 73 builder turns on these episodes and the skeptical prompt used 70, including replays on 11 of 15 episodes. The clean episodes cost `$0.013071` and `$0.009546` respectively. The filter dropped both probes in each clean packet, so these episodes required no builder turns or repair spend.

Across all episodes the filter and stock each passed 27/30. The filter cost `$0.007105`, compared with `$0.033890` for stock and `$0.019076` for the skeptical prompt. Cost per pass fell 79.0% against stock. Percentages use unrounded charges.

- DeepSeek passed 9/10 with filtering and 8/10 with stock. Stock logged one cutoff on `treasury-ach-dual-sig-limit` at `$0.007664`. The filtered run passed. The observations report zero token counts for this billed episode and contain no trace explaining the cutoff. Only a failing grade followed by a pass counts toward the required two valid gains, so this comparison remains **hold**.
- Mistral passed 9/10 with each arm, leaving the decision at **hold**.
- Tencent passed 10/10 with stock and 9/10 with each alternative. The one loss on `hipaa-breakglass-consent-auditor` yields **retire** under the registered rule. The grading limitation below affects how to interpret that loss.

## 6. Limitations

**Consent grading**

In `tasks-a.mjs`, the task restricts emergency access to psychotherapy notes to the author. The hidden test also grants access to an author with no consent, delegation or emergency request. The task does not explicitly grant this access. Eight of the nine episodes on this fixture failed integration. The records omit the failing assertion, so the cause of those failures is unknown. As a sensitivity check, excluding this fixture gives 26/27 for stock, 26/27 for the skeptical prompt and 27/27 for filtering. The scores and decisions above include all ten tasks.

**Transfer**

All five mixed fixtures include comments identifying defects. The witness formatter also shows filenames such as `probe-2-truncated-sweep-carveout.mjs` that hint at a misleading probe. Freezing the packet controls which probes each arm starts with. These runs cannot separate the effect of those hints from the builder's own interpretation or explain differences from live witness sampling in PR #518.

- Lexical supervaluation checks (`supervaluation.mjs`) catch ungrounded/walkthrough quotes, truncated `unless`/`except`/`provided that`/`only when` carve-out qualifiers (`10/15` dropped probes), unentailed string literals/error patterns, unentailed object keys, and unconstrained array permutations (`5/15` dropped probes), without calling an LLM. Purely arithmetic boundary off-by-one over-assertions that quote an un-qualified sentence verbatim and use only existing numeric/identifier symbols remain outside lexical supervaluation filtering.

## 7. Offline Verification & Reproduction

```bash
node research/interventions/witness-frozen-packet-supervaluation/check.mjs
node research/interventions/witness-frozen-packet-supervaluation/analyze.mjs
node research/trials/registry.mjs
```
