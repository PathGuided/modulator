# Popper Review Verdict Execution Gate (`popper-review-verdict-execution-gate`)

Does wiring `$0-LLM` (`< 1ms`) Popperian runtime-falsification and demoted-finding verdict gates from `src/review-gates.mjs` into Modulator's v2 isolated multi-turn review pipeline (`src/harness/review.mjs` + `src/adapters/pi/isolated-review.mjs`) rescue cross-seam multi-file defects and suppress clean-build false `"needs-fix"` reopens beyond `REVIEW_PROMPT` and upfront prompt instructions?

## 1. Cross-Disciplinary Principle & Failure Targeted

- **Field & Source:** Philosophy of Science & Statistical Hypothesis Testing — Karl R. Popper (1959, *The Logic of Scientific Discovery* — empirical falsificationism: a defect claim on executable code requires a reproducible failing test) + Jerzy Neyman & Egon S. Pearson (1933, *Phil. Trans. Royal Society A* 231:289–337 — dual Type-I / Type-II error control at the review verdict boundary).
- **Production Gap Targeted:** `src/review-gates.mjs` implements standalone `$0-LLM` review inspection nudges (`evaluateReviewInspectionNudges`, lines 212–245) and completion verdict gates (`evaluateReviewVerdictGates`, lines 263–379: `escalate_demoted_finding`, `triage_blocking_findings`, `verify_runtime_claim`, `require_reachable_witness`), corresponding to `nothing_executed` and `defect_marked_advisory` in `src/detectors/universal-review.mjs` (lines 89–245). However, v2 isolated reviews (`REVIEW_PROMPT` in `src/harness/review.mjs`, lines 12–18, and `src/adapters/pi/isolated-review.mjs`) currently accept the reviewer's first JSON verdict with **zero** completion gating and **no** schema bridge from v2 `{ severity: "blocking" | "minor" | "advisory", summary }` to `evaluateReviewVerdictGates` (`actionable: boolean`, `limitations: string[]`).

## 2. Mandatory v2 Multi-File Transfer Gate

1. **Exact Modulator Integration Point:**
   - `src/review-gates.mjs`: `isReviewExecutionCommand` (lines 70–115), `evaluateReviewInspectionNudges` (lines 212–245), and `evaluateReviewVerdictGates` (lines 263–379).
   - `src/detectors/helpers.mjs`: `RE_DEFECT_LANGUAGE` (line 140) to bridge v2 `minor`/`advisory` findings and `summary` caveats into `evaluateReviewVerdictGates`.
   - `src/harness/review.mjs` (`REVIEW_PROMPT`, lines 12–18) and `src/adapters/pi/isolated-review.mjs` (`formatReviewFindingsForBuilder`, lines 419–441; review runner completion boundary, lines 600–710).
2. **100% Repo-Agnostic Observable Trigger (`$0-LLM`, `< 1ms`):**
   - Tracks `toolCallCount`, `execCommandCount` (independent execution commands via `isReviewExecutionCommand`, excluding bare `node test/unit.test.mjs` / `npm test` re-runs per `src/review-gates.mjs:56`), and `failingExecCount` (`execCommand` invocations exiting non-zero).
   - Mid-review `tool_result` boundary: fires once-only `audit_caller_and_producer_seams` (`min_tool_calls: 2`) and `verify_review_with_live_probe` (`min_tool_calls: 4`) from `evaluateReviewInspectionNudges`.
   - `submit_verdict` boundary (`maxRefusals = 1`): invokes `evaluateV2PopperVerdictGate` (`gate.mjs` wrapping `evaluateReviewVerdictGates`) to intercept:
     - `escalate_demoted_finding` (`priority: 40`): `verdict === 'pass'` with defect-alleging `minor`/`advisory` findings or `summary` caveats;
     - `triage_blocking_findings` (`priority: 30`, `max_blocking: 3`): `verdict === 'needs-fix'` with `> 3` noisy blocking findings;
     - `verify_runtime_claim` (`priority: 20`): `verdict === 'needs-fix'` when `failingExecCount === 0` (zero failing empirical falsification probes);
     - `require_reachable_witness` (`priority: 10`): unwitnessed hypothetical `NaN`/`Infinity`/`null` edge-case rejections.
3. **Multi-File / Multi-Turn Realism:**
   - Evaluated in a live **two-stage multi-turn pipeline** (`Stage 1: Isolated Multi-Turn Reviewer` in a disposable 12-file ESM workspace with `git_status`, `git_diff`, `list_files`, `read_file`, `grep_files`, `run_tests`, `bash`, `submit_verdict` $\to$ `Stage 2: Conditional Multi-Turn Builder Repair` via real `formatReviewFindingsForBuilder` whenever accepted `verdict === 'needs-fix'` has blocking findings) across **10 synthetic 12-file Node.js ESM repositories** (`5` cross-seam / legacy-flag defects in untouched wrappers/exporters outside `git_diff` that pass `test/unit.test.mjs` + `5` builds designated clean by the fixtures).
4. **3-Mutant & Open-DOF Grader Audit (`check.mjs`):**
   - All 10 reference completions and all 10 alternative completions passed. The grader rejected changes to the public tests and all 30 multi-file mutants (three per task).

## 3. Experimental Design & Arms (`trials/multifile-popper-review-execution-and-demotion-gate`)

- **Models (Low-Cost Pinned OpenRouter Trio, `allow_fallbacks: false`, `effortOverride: "low"`, `maxTokens: 32768`):**
  1. `deepseek/deepseek-v4.1-flash-1214` -> `pareto-inference/fp8` (`"Pareto Inference"`)
  2. `mistralai/mistral-5-nano` -> `mistral/contributor` (`"Mistral"`)
  3. `tencent/hy4.1-flash` -> `tencent/fp8` (`"Tencent"`)
- **Arms (`3` arms $\times$ `10` 12-file tasks $\times$ `3` models = `90` two-stage episodes; `primary: ["stock-ungated-v2-review", "popper-verdict-execution-and-demotion-gate"]`):**
  1. `stock-ungated-v2-review` (`primary[0]`): Exact `REVIEW_PROMPT` (`src/harness/review.mjs:12–18`), accepting the first valid `submit_verdict` with zero `review-gates.mjs` nudges or completion refusals.
  2. `upfront-probe-and-severity-review-prompt` (`$0-LLM` prompt-only active control): Appends explicit 3-bullet seam-audit, failing-probe falsification, `<= 3` blocker triage, and no-demotion severity instructions directly onto `REVIEW_PROMPT`, with zero runtime completion refusals.
  3. `popper-verdict-execution-and-demotion-gate` (`primary[1]`, `$0-LLM`, `< 1ms`): Stock `REVIEW_PROMPT` + runtime `evaluateReviewInspectionNudges` and `evaluateV2PopperVerdictGate` (`maxRefusals = 1`).
- **Pre-Registered Criteria (`plan.json`, `planHash = 105f0cc14e5cb6bf6b32e62115212321ef24e379b2c1dabdb19cd00a950b4f9b`):** `minNetGains: 2`, `minImprovedTasks: 2`, `maxLosses: 1`, `maxExtraUsdPerAttempt: 0.008`, `maxExtraMeanMs: 35000`, plus non-inferiority vs `upfront-probe-and-severity-review-prompt`.

## 4. Paired Results (`$0.17883` Total Spend Across 90 Two-Stage Multi-File Episodes)

| Model (`provider`) | Arm | Build grader passes (defect / designated clean) | Defect episodes with a nonzero exit | Designated clean builds reopened (builder turns) | Gate Intercepts | Arm USD (`USD/Pass`) | Mean Latency | Verdict |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`Pareto Inference`) | `stock-ungated-v2-review` | `10/10` (`5/5`, `5/5`) | `0/5` (`0%`) | `2/5` (`12`) | `0` | `$0.01402` (`$0.00140`) | `40.3s` | — |
| `deepseek/deepseek-v4.1-flash-1214` (`Pareto Inference`) | `upfront-probe-and-severity-review-prompt` | `10/10` (`5/5`, `5/5`) | **`4/5` (`80%`)** | `3/5` (`18`) | `0` | `$0.01489` (`$0.00149`) | `48.2s` | — |
| `deepseek/deepseek-v4.1-flash-1214` (`Pareto Inference`) | `popper-verdict-execution-and-demotion-gate` | `10/10` (`5/5`, `5/5`) | **`5/5` (`100%`)** | `2/5` (`12`) | `8` (`7` `verify`, `1` `demote`) | `$0.02425` (`$0.00242`) | `67.1s` | **`HOLD`** |
| `mistralai/mistral-5-nano` (`Mistral`) | `stock-ungated-v2-review` | `10/10` (`5/5`, `5/5`) | `2/5` (`40%`) | `3/5` (`14`) | `0` | `$0.01359` (`$0.00136`) | `24.1s` | — |
| `mistralai/mistral-5-nano` (`Mistral`) | `upfront-probe-and-severity-review-prompt` | `10/10` (`5/5`, `5/5`) | **`5/5` (`100%`)** | `3/5` (`15`) | `0` | **`$0.01308` (`$0.00131`)** | **`21.9s`** | — |
| `mistralai/mistral-5-nano` (`Mistral`) | `popper-verdict-execution-and-demotion-gate` | `10/10` (`5/5`, `5/5`) | `4/5` (`80%`) | `3/5` (`15`) | `8` (`7` `verify`, `1` `triage`) | `$0.01714` (`$0.00171`) | `32.4s` | **`HOLD`** |
| `tencent/hy4.1-flash` (`Tencent`) | `stock-ungated-v2-review` | `10/10` (`5/5`, `5/5`) | `1/5` (`20%`) | `3/5` (`18`) | `0` | `$0.02435` (`$0.00244`) | `132.9s` | — |
| `tencent/hy4.1-flash` (`Tencent`) | `upfront-probe-and-severity-review-prompt` | `10/10` (`5/5`, `5/5`) | **`5/5` (`100%`)** | `3/5` (`18`) | `0` | **`$0.02358` (`$0.00236`)** | `180.1s` | — |
| `tencent/hy4.1-flash` (`Tencent`) | `popper-verdict-execution-and-demotion-gate` | `10/10` (`5/5`, `5/5`) | `4/5` (`80%`) | `3/5` (`18`) | `5` (`4` `verify`, `1` `triage`) | `$0.03391` (`$0.00339`) | `167.6s` | **`HOLD`** |
| **Pooled (`3` models)** | `stock-ungated-v2-review` | `30/30` (`15/15`, `15/15`) | `3/15` (`20.0%`) | `8/15` (`44` turns) | `0` | `$0.05197` (`$0.00173`) | `65.8s` | — |
| **Pooled (`3` models)** | **`upfront-probe-and-severity-review-prompt`** | `30/30` (`15/15`, `15/15`) | **`14/15` (`93.3%`)** | `9/15` (`51` turns) | `0` | **`$0.05155` (`$0.00172`)** | `83.4s` | — |
| **Pooled (`3` models)** | `popper-verdict-execution-and-demotion-gate` | `30/30` (`15/15`, `15/15`) | **`13/15` (`86.7%`)** | `8/15` (`45` turns) | **`21`** (`18` `verify`, `2` `triage`, `1` `demote`) | `$0.07530` (`$0.00251`) | `89.1s` | **`3/3 HOLD`** |

## 5. Findings

Every final build passed the unit and hidden integration tests. The gate intercepted 21 verdicts and cost `$0.075302`, 44.9% more than stock (`$0.051970`). Upfront prompting cost `$0.051553`. With all three arms at 30/30 build passes, no model reached the required two net gains. All three decisions remain **hold**.

On the 15 defect episodes per arm, `failingExecCount > 0` occurred in 3 stock reviews, 14 with upfront prompting and 13 with the gate. The observations retain command counts without the commands or their output. They cannot tell us which command failed, whether an assertion ran or whether the failure reproduced the target defect.

On the 15 designated clean episodes per arm, reviewers returned `needs-fix` 8 times with stock, 9 with upfront prompting and 8 with the gate. Those verdicts led to 44, 51 and 45 builder turns respectively. Stock recorded a nonzero exit in 0 of these episodes, upfront prompting in 7 and the gate in 10. Of the seven designated clean reviews intercepted by `verify_runtime_claim`, six ended in `needs-fix` and one remained incomplete.

## 6. Limitations

**Review completion and turn limits**

The plan allows six review turns plus two after a gate refusal. Five DeepSeek reviews exceeded that limit. Stock took seven turns on the hash ring. The upfront arm took seven on the hash ring and eight each on the ETag cache and prorater. The gated hash-ring review ended incomplete after ten turns with no builder repair. Its unchanged build passed, so the gated arm has 29 completed reviews and 30 passing builds. Two other gated episodes recorded a call cutoff and still returned a verdict. The table retains all episodes and their recorded costs and times.

**What counts as a false alarm**

The plan uses reopens on designated clean tasks as a proxy. These fixtures can have ambiguous requirements or real edge cases. For example, the billing task in `tasks-b.mjs` accepts four-digit years including `0000`. Its `Date.UTC` calculation uses 1900 for year zero and clamps January 31 to February 28 instead of 29 under proleptic Gregorian rules. The observations lack the findings needed to judge each reopen. The equal stock and gate counts describe builder activity. Whether either approach reduces false alarms remains open.

## 7. Offline Verification & Reproduction

```bash
node research/interventions/popper-review-verdict-execution-gate/check.mjs
node research/interventions/popper-review-verdict-execution-gate/analyze.mjs
node research/trials/registry.mjs
```
