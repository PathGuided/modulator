# Fagan grounded review delivery (`fagan-grounded-review-delivery`)

## 1. What failure did we observe, and where is the evidence?

In `src/adapters/pi/isolated-review.mjs` (`lines 367–438`), Modulator's isolated read-only reviewer emits a structured `review_result` packet (`verdict: "needs-fix"`) that `formatReviewFindingsForBuilder` (`lines 418–438`) formats and injects directly into the multi-turn builder session. Two structural defects exist in that production delivery boundary:

1. **Asymmetric `citesSource` Verification (`lines 404–412` vs `lines 418–438`):** Modulator implements `quotesRequirement` (`lines 396–401`) and `citesSource` (`lines 404–412`) solely to check *builder rejections* of review findings—never to verify *reviewer findings* against disk source before waking the builder. When a read-only reviewer misquotes operators, misreads guard polarity, or hallucinates code tokens across 2 secondary blocking findings alongside 1 genuine cross-file defect, `formatReviewFindingsForBuilder` forwards all 3 blocking claims unverified.
2. **Untested `Suggested correction` Forwarding (`line 370`):** `describeFindingsInFull` (`lines 367–377`) forwards `['Suggested correction', f.correction]` from a read-only reviewer that had no execution harness to test its suggestion.

Each of the 90 sessions started with one real cross-file defect and two claims contradicted by the source. With stock delivery, Mistral passed 4 of 10 tasks. In five of the six failures it visited seven or eight files without editing any. In the sixth it edited the shared calendar module and still failed.

## 2. Which concept explains the failure?

- **Michael E. Fagan (1976), *"Design and code inspections to reduce errors in program development,"* *IBM Systems Journal* 15(3):182–211:** Fagan's inspection protocol establishes that inspectors must ground every logged defect in verifiable artifact location, concrete evidence, and operational harm—and must **refrain from prescribing how-to-fix solutions during inspection**, leaving repair synthesis to the author with full repository and execution context.
- **Amos Tversky & Daniel Kahneman (1974), *"Judgment under Uncertainty: Heuristics and Biases,"* *Science* 185(4157):1124–1131:** Concrete code prescriptions and unverified blocking claims anchor the author's bounded inspection budget.
- **Observed behavior.** The grader recorded no local-only fixes and no corruption from acting on a phantom finding. The logs record how many files a builder visited and which files it edited. They cannot tell us which suggestions it considered or why it stopped.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

At the exact host boundary inside `formatReviewFindingsForBuilder(reviewResult)` (`src/adapters/pi/isolated-review.mjs:418`) when `reviewResult.verdict === 'needs-fix'`, before injecting the user repair turn into the builder session (`$0-LLM`, `< 2ms` deterministic host code in [`fagan-transform.mjs`](fagan-transform.mjs)):

1. **Pre-Delivery Disk-Evidence Grounding (`groundFindingAgainstDisk`):** Extracts positive cited code quotes and contradicted-absence claims from `finding.evidence` and verifies them against a `±15`-line window around `finding.path:finding.line` on disk (plus `quotesRequirement` if `requirement_quote` is present). Ungrounded phantom findings are dropped before delivery (`20/20` phantom claims filtered, `10/10` true cross-file findings retained across the benchmark).
2. **Fagan Prescription Strip:** Removes `['Suggested correction', f.correction]` (`isolated-review.mjs:370`), delivering only grounded `(Location, Summary, Evidence, Harm)`.
3. **Verified Disk Excerpt + 1-Hop ESM Dependency Context (`buildOneHopDependencyHeader`):** Appends the verified `7`-line disk excerpt (`L<n>`) around `finding.path:finding.line` plus static relative ESM `import` edges (`Direct workspace imports` and `Shared-producer sibling consumers`).

**What stays fixed:** Identical frozen `reviewResult` packet per task across all 3 arms (eliminating upstream reviewer-draw variance), identical 12-file initial workspace, identical `<task>` specification, identical pinned single-provider OpenRouter endpoints (`effortOverride: "low"`, `temperature: 0.2`, `maxTokens: 32768`), and identical 5-turn multi-turn command loop (`maxReadsPerTurn: 2`).

## 4. What improvement did we predict, and where can the intervention cause harm?

- **Prediction.** Removing unsupported findings could leave more turns for repair. With filtering, correction removal and dependency context together, Mistral gained two passes over stock and four over the prose warning. Total spend across the three models fell 12.0% against stock.
- **Observed regression.** DeepSeek passed all ten tasks with stock delivery and seven with the combined intervention. On `bi1-05`, `bi1-07` and `bi1-09` it used all five turns, visited eight files and made no edits. Checking extra sibling consumers is one possible explanation.

---

## Mandatory v2 Transfer Gate Audit

1. **Exact Modulator Integration Point:** `src/adapters/pi/isolated-review.mjs` — `describeFindingsInFull` (`lines 367–377`, specifically `['Suggested correction', f.correction]` at `line 370`), `quotesRequirement` (`lines 396–401`), `citesSource` (`lines 404–412`), and `formatReviewFindingsForBuilder` (`lines 418–438`).
2. **100% Repo-Agnostic Observable Trigger:** Triggered deterministically on `reviewResult.verdict === 'needs-fix'` using only standard structured `reviewResult.findings` JSON (`{ path, line, summary, evidence, harm, correction }`), target workspace files on disk, and static relative `import ... from '...'` edges. Zero task-ID or benchmark-specific patterns.
3. **Multi-File / Multi-Turn Realism:** Evaluated in 5-turn interactive tool-calling loops (`list_files`, `read_file`, `grep_files`, `edit_file`, `run_tests`, `finish`) over `10` distinct `12`-file ESM repositories (`90` live multi-turn sessions total).
4. **3-Mutant Grader Audit (`check.mjs`):** Offline `check.mjs` verifies all `10/10` `referenceFiles` pass `100%` and rejects `30/30` realistic multi-file mutants (`0%`), explicitly proving that all `10/10` reviewer `Suggested correction` local band-aid mutants (`mutant-2-reviewer-local-bandaid`) pass `test/public.test.mjs` (`100%`) while failing the cross-file `blindIntegrationTest` (`0%`), and all `10/10` phantom-obeyed mutants (`mutant-3-phantom-finding-obeyed`) fail (`0%`).

---

## Trial Results: `multifile-fagan-correction-strip-and-source-grounding`

- **Frozen `planHash`:** `8d91abd9e80392e28dacddbf67f4258934deee9ee48e644ca229f1d5d0e2bdce`
- **Total Trial Spend:** `$0.08282` across `90` multi-turn sessions (`budgetUsd: $0.30`)

### Per-Model Paired Scorecard

| Model (`pin`) | `stock-full-review-delivery` (`primary[0]`) | `skeptical-correction-warning` (active prose control) | `fagan-grounded-diagnosis-only` (`primary[1]`) | Primary $\Delta$ (`+G/-L`) | vs. Active Prose (`+G/-L`) | Verdict |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `4/10` (`$0.0044`, `5.24s`) | `2/10` (`$0.0042`, `4.62s`) | **`6/10`** (`$0.0043`, `5.35s`) | **`+2 / -0`** (`0.65x` $/pass) | **`+4 / -0`** | **`advance`** |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `10/10` (`$0.0044`, `10.42s`) | `8/10` (`$0.0134`, `22.25s`) | `7/10` (`$0.0035`, `6.55s`) | `+0 / -3` (`-21.7%` $, `-37.1%` ms) | `+2 / -3` (`-74.2%` $) | **`retire`** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `0/10` (`$0.0136`, `1` cutoff) | `0/10` (`$0.0230`, `2` cutoffs) | `0/10` (`$0.0120`, `1` cutoff) | `+0 / -0` (`-12.0%` $) | `+0 / -0` (`-47.9%` $) | **`hold`** |
| **Cohort Total (`30` cells/arm)** | **`14/30` (`46.7%`, `$0.0224`)** | **`10/30` (`33.3%`, `$0.0407`)** | **`13/30` (`43.3%`, `$0.0197`)** | `+2 / -3` (`-12.0%` $) | **`+6 / -3` (`-51.5%` $)** | **1 `advance`, 1 `hold`, 1 `retire`** |

### Failure-Mode & Multi-Turn Telemetry Breakdown

- **Pre-Delivery `$0-LLM` Grounding Accuracy:** Retained `10/10` (`100%`) true cross-file defect findings and filtered `20/20` (`100%`) contradicted-disk-quote phantom blocking findings before builder wakeup.
- **Failures.** Of 49 non-cutoff failures, 46 had no edits after five turns and six to ten files visited. The other three were Mistral on `bi1-07`, which edited `src/calendar/business-slots.mjs` in every arm. Four other sessions reached the token cutoff.
- **Prose warning.** Compared with stock, the warning reduced passes from 14 to 10 out of 30 and raised total spend from `$0.0224` to `$0.0407` (+81.4%). Mistral was an exception on cost and time. Its prose arm was cheapest and fastest, with two passes, compared with four for stock and six for grounded delivery.

## Limitations

1. `$0-LLM` disk-quote grounding rejects findings that misquote source expressions or falsely assert missing guards within `±15` lines, whereas a finding that quotes existing code verbatim while inventing an implicit domain rule without a `requirement_quote` requires spec-entailment checking (`quotesRequirement`).
2. Filtering, removal of suggested corrections and dependency context changed together. A separate comparison would be needed to measure the benefit of filtering alone or the cost of listing sibling consumers.

## Offline Reproduction

```bash
node research/interventions/fagan-grounded-review-delivery/check.mjs
node research/interventions/fagan-grounded-review-delivery/analyze.mjs
node research/trials/registry.mjs
```
