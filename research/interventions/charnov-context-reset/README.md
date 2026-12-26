# Should a stuck repair loop leave a polluted thread with only falsified diffs and test outcomes?

**Advance zero-LLM fact-only context reset on `tencent/hy4.1-flash` (`7/10` → `10/10`, −26.4% cost per pass); hold on `meta/muse-ember-1.1`, `deepseek/deepseek-v4.1-flash-1214`, and `mistralai/mistral-5-nano`.** Across 120 prospective Turn-3 bug repairs ($0.053948 total, 0 cutoffs), stripping prior assistant rationales while retaining compact unified diffs and exact failing test outputs solved **39/40** tasks versus **35/40** when continuing inside the 5-message repair thread (`continue-polluted`) and **38/40** on an amnesic fresh restart (`blank-restart`), while reducing Turn-3 input tokens by **26.2%** across all four routes.

## Failure observed and prior evidence

In iterative edit-test loops, two failed repair attempts fill the conversation window with confident diagnostic prose and incremental patches built around an early framing. Earlier repository studies saw related persistence failures: [post-witness surgical relays](../heterotic-fresh-context-repair/README.md) motivated moving repair out of fixated builder sessions, while [cognitive-forcing diagnosis prompts](../diagnosis-reset/README.md) hit a ceiling on multiple-choice probe selection without testing code synthesis.

In our Turn-3 code-repair baseline (`continue-polluted`), four of the five total failures across `tencent/hy4.1-flash` and `deepseek/deepseek-v4.1-flash-1214` passed `bugReport`, `E1`, and `E2` yet failed untouched contract clauses (`latentOnlyFailures = 4`): anchored on `trap2Code`, the model applied a narrow local tweak for `E2` without re-auditing the rest of the module against the specification. Conversely, wiping the session clean (`blank-restart`) eliminated all four latent-clause oversights (`latentOnlyFailures = 0`) by forcing a fresh read of the specification and original module, but suffered two edge-case failures (`trapFailures = 2`) where the fresh session lacked the empirical counterexamples discovered in Turns 1 and 2.

## Borrowed mechanism: analogy versus evidence

We combine two concepts as an engineering design analogy rather than a claim about internal model cognition:

- **Patch-leaving under diminishing returns ([Eric Charnov, 1976, *Optimal Foraging, the Marginal Value Theorem*](https://doi.org/10.1016/0040-5809(76)90040-X)):** When marginal progress inside a depleted local patch drops below the expected return of traveling to a fresh patch, an optimal forager leaves the patch rather than continuing local exploitation.
- **Breaking mechanization of thought ([Abraham Luchins, 1942, *Mechanization in Problem Solving: The Effect of Einstellung*](https://psycnet.apa.org/record/1943-00081-001)):** Prior steps establish a mental set (*Einstellung*) that blinds problem solvers to simpler direct formulations.

The analogy suggests a specific host-level question: when leaving a degraded conversation after two failed patches, can a **$0-LLM deterministic host projection** carry forward the empirical falsifiers (what diff was tried and which test input/output falsified it) while discarding 100% of the assistant's prior reasoning prose?

## What changes for the agent and what stays fixed

At Turn 3—after Attempt 1 cleared `bugReport` but failed `E1`, and Attempt 2 cleared `E1` but failed `E2`—all three arms in [`tasks.mjs`](tasks.mjs) use the identical model route, sampling parameters (`temperature: 0.2`, `max_tokens: 24000`), output contract (single fenced JavaScript block), and independent `node:vm` hidden verification suite:

- **`continue-polluted` (primary control):** Standard 5-message multi-turn history `[user(spec + buggyCode + bugReport), assistant(Trap-1 rationale + trap1Code), user(PASS bugReport / FAIL E1), assistant(Trap-2 rationale + trap2Code), user(PASS bugReport, E1 / FAIL E2)]`.
- **`blank-restart` (amnesic reset control):** Fresh single-turn prompt containing only `spec + buggyCode + bugReport`, with zero record of Attempts 1–2 or `E1`/`E2`.
- **`charnov-fact-reset` (candidate):** Fresh single-turn prompt containing `spec + buggyCode + bugReport` plus a deterministically extracted **Falsified-Attempt Fact Table** generated via line-level LCS diffs (`extractCompactDiff`) and raw test-runner failure lines (`E1`, `E2`), stripping 100% of prior assistant prose and full-file repetitions. Only this arm explicitly asks the model to re-examine the full specification without anchoring on prior attempts. The trial measures that instruction together with the fact table.

**Predicted gain and potential harm.** We predicted fewer latent-contract oversights than `continue-polluted`, fewer repeated edge-case traps than `blank-restart`, and lower Turn-3 input token usage than `continue-polluted`. Harm could occur if an intermediate refactor inside `trap2Code` contained useful partial work that the fresh session fails to reconstruct from compact diff hunks alone (observed once on DeepSeek `gitignore-rule-evaluator`).

## Prospective results (`trials/einstellung-repair`)

The [frozen plan](trials/einstellung-repair/plan.json) (`planHash`: `f525e6046500e862a22d2b4470dd9b1b1caf03cc19aa581d23516afb1c854adf`) evaluated 10 disjoint systems modules (`semver-caret-precedence`, `mvcc-snapshot-reader`, `drr-fair-packet-scheduler`, `gitignore-rule-evaluator`, `watermark-window-aggregator`, `dag-critical-slack`, `rbac-scoped-inheritance`, `http-content-negotiation`, `piece-table-undo-buffer`, `rolling-circuit-breaker`) across all four pinned OpenRouter endpoints. Anonymized grades and usage receipts are recorded in [`observations.json`](trials/einstellung-repair/observations.json) and [`result.json`](trials/einstellung-repair/result.json).

| Model (`pin`) | `continue-polluted` | `blank-restart` | `charnov-fact-reset` | Primary gains / losses | Input token delta vs polluted | Cost/pass delta vs polluted | Verdict |
| --- | ---: | ---: | ---: | :---: | ---: | ---: | --- |
| `meta/muse-ember-1.1` (`meta`) | 10/10 ($0.00454) | 10/10 ($0.00418) | **10/10** ($0.00439) | +0 / −0 | −26.6% | −3.3% | **hold** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | 7/10 ($0.00165) | 9/10 ($0.00147) | **10/10** ($0.00174) | **+3 / −0** | −26.2% | **−26.4%** | **advance** |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | 8/10 ($0.00735) | 9/10 ($0.00700) | **9/10** ($0.00900) | +2 / −1 | −25.9% | +8.9% | **hold** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | 10/10 ($0.00480) | 10/10 ($0.00446) | **10/10** ($0.00338) | +0 / −0 | −26.2% | **−29.6%** | **hold** |
| **Total (120 calls, $0.05395)** | **35/40** | **38/40** | **39/40** | **+5 / −1** | **−26.2%** | — | 1 advance, 3 hold |

### Key diagnostic findings

1. **Non-reasoning fast generation benefits sharply (`tencent/hy4.1-flash`):** In `continue-polluted`, HY4.1 Flash failed `semver-caret-precedence` (`E2` trap), `gitignore-rule-evaluator` (latent `\#`/`temp/` clause), and `watermark-window-aggregator` (latent retraction-to-zero clause). Amnesic `blank-restart` cleared `semver-caret-precedence` and `gitignore-rule-evaluator` (`9/10`) but tripped on `watermark-window-aggregator`'s empty-window late-update edge case (`E2`). `charnov-fact-reset` solved all `10/10` tasks while cutting Turn-3 input tokens from 26,122 to 19,282 (−26.2%) and cost per pass from $0.000236 to $0.000174 (−26.4%), meeting every registered advancement threshold.
2. **Eliminating latent-invariant tunnel vision (`latentOnlyFailures`: 4 → 0):** Across all four models, `continue-polluted` produced 4 failures where the Turn-3 patch satisfied `bugReport + E1 + E2` but left an unmentioned spec defect from `buggyCode` intact (2 on HY4.1 Flash, 2 on DeepSeek V4.1 Flash: cycle detection on `dag-critical-slack` and no-op redo preservation on `piece-table-undo-buffer`). Both reset arms reduced `latentOnlyFailures` to **0/40**. On DeepSeek, `charnov-fact-reset` recovered both latent-clause tasks (+2) but lost `gitignore-rule-evaluator` (−1, net +1), holding below `minNetGains: 2`.
3. **Ceiling accuracy with lower reasoning overhead on `mistralai/mistral-5-nano`:** Both Meta Ember 1.1 and Mistral 5 Nano solved 10/10 across all three arms. On Mistral 5 Nano, presenting the compact fact table instead of a 5-turn dialogue reduced total completion+reasoning tokens from 31,088 (`continue-polluted`) and 33,411 (`blank-restart`) to 21,592, cutting billed cost by 29.6% against `continue-polluted` and 24.1% against `blank-restart`, though accuracy ceiling requires a `hold` under our pre-registered net-gain rule.

## Limitations and next steps

- **Historical grading:** The original grader accepted a missing return as `null` for the SemVer no-match and HTTP exclusion cases. The current grader distinguishes them. The observations retain grades without candidate code, so we cannot tell whether any recorded pass depended on this behavior. The results and decisions above use the original grades.

- **Controlled Turn-3 entry state:** Turns 1 and 2 were fixed realistic trap trajectories verified by `check.mjs` so every arm faced identical falsified attempts. Free-running multi-turn sessions where each model generates its own Turn-1 and Turn-2 mistakes are needed before changing runtime defaults on `tencent/hy4.1-flash`.
- **Single-file modules:** All 10 tasks are self-contained 40–75 line JavaScript modules; multi-file repository debugging may require retaining file-read discovery facts alongside diff-to-failure rows in the fact table.

## Offline reproduction

```sh
node research/interventions/charnov-context-reset/check.mjs
node research/interventions/charnov-context-reset/analyze.mjs
node research/trials/registry.mjs
```
