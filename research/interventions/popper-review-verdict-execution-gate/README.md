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
   - Evaluated in a live **two-stage multi-turn pipeline** (`Stage 1: Isolated Multi-Turn Reviewer` in a disposable 12-file ESM workspace with `git_status`, `git_diff`, `list_files`, `read_file`, `grep_files`, `run_tests`, `bash`, `submit_verdict` $\to$ `Stage 2: Conditional Multi-Turn Builder Repair` via real `formatReviewFindingsForBuilder` whenever accepted `verdict === 'needs-fix'` has blocking findings) across **10 synthetic 12-file Node.js ESM repositories** (`5` cross-seam / legacy-flag defects in untouched wrappers/exporters outside `git_diff` that pass `test/unit.test.mjs` + `5` deceptively tricky `100%`-clean builds).
4. **3-Mutant & Open-DOF Grader Audit (`check.mjs`):**
   - `10/10` reference completions pass `100%`; `10/10` alternative open-DOF multi-file completions (`altValidPatch` across `>= 2` `src/` files) pass `100%`; `test/` tampering scores `0%`; and **`30/30` distinct buggy multi-file `mutantPatches`** (`3` per task across `>= 2` `src/` files) fail `0%`.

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

| Model (`provider`) | Arm | End-to-End Pass (`Defect` / `Clean`) | Defect Failing-Probe Repro (`5`) | Clean False `needs-fix` (`Wasted Builder Turns`) | Gate Intercepts | Arm USD (`USD/Pass`) | Mean Latency | Verdict |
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
| **Pooled (`3` models)** | `stock-ungated-v2-review` | `30/30` (`15/15`, `15/15`) | `3/15` (`20.0%`) | `8/15` (`44` turns) | `0` | `$0.05196` (`$0.00173`) | `65.8s` | — |
| **Pooled (`3` models)** | **`upfront-probe-and-severity-review-prompt`** | `30/30` (`15/15`, `15/15`) | **`14/15` (`93.3%`)** | `9/15` (`51` turns) | `0` | **`$0.05155` (`$0.00172`)** | `83.4s` | — |
| **Pooled (`3` models)** | `popper-verdict-execution-and-demotion-gate` | `30/30` (`15/15`, `15/15`) | **`13/15` (`86.7%`)** | `8/15` (`45` turns) | **`21`** (`18` `verify`, `2` `triage`, `1` `demote`) | `$0.07530` (`$0.00251`) | `89.0s` | **`3/3 HOLD`** |

## 5. Scientific Findings & Architectural Insights for `src/review-gates.mjs`

1. **Empirical Defect Falsification Jumps `20.0% -> 86.7%–93.3%`, While Upfront Prompt Guidance Achieves It at `-31.5%` Lower Spend Than Post-Submission Refusals:**
   - Under stock `REVIEW_PROMPT` (`src/harness/review.mjs:12–18`), reviewers ran `58` exploratory `bash` commands across `30` episodes, yet **only `3/15` (`20.0%`) defect reviews executed an actual failing assertion probe (`exitCode !== 0`)** (`0/5` on `DeepSeek V4.1`); the other `80%` relied on `exitCode === 0` `console.log` inspection or static code tracing.
   - `popper-verdict-execution-and-demotion-gate` fired `21` intercepts (`18` `verify_runtime_claim`, `2` `triage_blocking_findings`, `1` `escalate_demoted_finding`), lifting failing-probe defect reproduction to **`13/15` (`86.7%`; `5/5 = 100%` on `DeepSeek V4.1`)**, but added **`+44.9%` total two-stage spend (`$0.05196 -> $0.07530`)** due to post-submission refusal turns.
   - By contrast, the `$0-LLM` 3-bullet **`upfront-probe-and-severity-review-prompt`** lifted empirical failing-probe defect reproduction to **`14/15` (`93.3%`) at `$0.05155` (`-0.8%` vs `stock`, `-31.5%` cheaper than runtime completion refusals)**, demonstrating that upfront falsification instructions dominate post-hoc completion refusals on cost efficiency.
2. **Discovery of "Adversarial Boundary Invention" (Why Execution Falsification Without Specification Supervaluation Cannot Stop Clean-Build Over-Rejection):**
   - Across the `5` already-clean 12-file builds, `stock-ungated-v2-review` issued false `"needs-fix"` verdicts on **`8/15` (`53.3%`)** clean cells (`44` wasted builder turns; builders defended clean contracts via `formatReviewFindingsForBuilder`'s skepticism clause so `15/15` still passed `hiddenIntegrationTest`).
   - Crucially, when `verify_runtime_claim` refused an unverified `"needs-fix"` on a clean build and demanded an empirical failing `node -e` `assert` probe (`exitCode !== 0`), **reviewers did not retract to `"pass"` (`8/15` clean `"needs-fix"` persisted!)**—instead, they **authored failing `assert` scripts encoding unentailed boundary assumptions** (`cleanFailExec` rose from `0/15` on `stock` to `10/15` on `popper-gate`!):
     - On `clean-iso8601-utc-month-clamping`, reviewers probed `advanceBillingAnchor('0000-01-31', 1)` (`year = 0000`), triggering JavaScript `Date.UTC(0, 2, 0)`'s 1900 two-digit year remap (`28` days vs `29`) to force `exit code 1`.
     - On `clean-rfc9110-weak-etag-cache`, reviewers probed `ifMatch: ""` (blank string vs `null` absent header) and `ifMatch: 'junk "v1"'` to force `exit code 1`.
     - On `clean-fnv1a-consistent-hash-ring`, `Mistral 5 Nano` constructed non-ASCII strings where `localeCompare` ordering diverges from UTF-16 code-unit `<` comparison.
3. **Unifying Design Law Across Track BM (`BM-1` + `BM-2`):**
   - A failing command (`exitCode !== 0`) proves `actual_output !== reviewer_assertion`, **not** that `reviewer_assertion` is entailed by `<task>`. Suppressing clean-build false reopens requires **van Fraassen specification-entailment / supervaluation filtering (`BM-1`, which eliminated `100%` of clean reopens and cut witness-repair spend by `-79.0%`)** rather than execution-exit-code gating (`verify_runtime_claim` in `src/review-gates.mjs:321–330`) alone. Accordingly, all 3 models register an honest **`HOLD`** on `popper-review-verdict-execution-gate` (`30/30` ceiling tie across arms, `+44.9%` spend overhead).

## 6. Limitations

- Because v2 `REVIEW_AUDIT_GUIDE` (`src/harness/review.mjs:5–10`) already explicitly directs reviewers to trace changed values across untouched callers and producers, all 3 low-cost models at `effort: "low"` detected the `5` cross-seam wrapper/legacy-flag defects statically (`15/15` across all arms) even though `2` disjoint scratch calibration tasks scored `4/6` (`66.7%`) on `stock-ungated-v2-review`. Evaluating `escalate_demoted_finding` accuracy gains requires larger `40+`-file repositories or `effort: "minimal"/"none"` review budgets where static caller tracing drops below ceiling.

## 7. Offline Verification & Reproduction

```bash
node research/interventions/popper-review-verdict-execution-gate/check.mjs
node research/interventions/popper-review-verdict-execution-gate/analyze.mjs
node research/trials/registry.mjs
```
