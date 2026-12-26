# Blinded code-to-spec back-translation in static patch review

**Retire on Tencent HY4.1 Flash and hold on the other three routes under the registered rule.** Across 222 calls ($0.200828), HY4.1 Flash hit the first-call token limit on all 12 blinded tasks. On DeepSeek V4.1 Flash, back-translation cost 33.4% less than `double-direct` and completed one extra task. That task had an ambiguous contract. Excluding the affected pair, both arms matched all 10 remaining labels. Ember tied on all 12 tasks and Mistral 5 Nano rejected one valid module.

## Observed failure and evidence

When a static reviewer evaluates a specification `S` alongside an implementation `C`, seeing `S` first can bias how ambiguous or multi-helper code is read, while seeing `C` alongside `S` on unconventional implementations can trigger long equivalence-verification loops:

- In [decision sensitivity](../decision-sensitivity/README.md) and [verdict controls](../verdict-controls/README.md), reviewers repeatedly false-approved defective asset patches at >90% confidence when advisory text and file state were presented together, and identical second calls reproduced all eight original mistakes.
- In [independent inventory](../independent-inventory/README.md), extracting obligations before viewing candidate proposals avoided four output-limit cutoffs and cut token spend by 25–47% compared with reading proposals and rules simultaneously.
- In [independent prediction](../independent-prediction/README.md), delaying exposure to `C` on fixed input traces left open whether isolating `C` from `S` helps on open-ended multi-function reviews where no test input is supplied.

## Theoretical concept: analogy versus evidence

We adapt **blind back-translation** from cross-cultural psychometrics and translation quality assurance — [Richard W. Brislin (1970), *Back-Translation for Cross-Cultural Research*](https://doi.org/10.1177/135910457000100301) (*Journal of Cross-Cultural Psychology*, 1(3), 185–216). Brislin observed that bilingual judges shown a source instrument `S` and target translation `T` side-by-side project `S`'s intended meaning onto plausible phrasing in `T`, missing semantic shifts. Having an epistemically blinded translator render `T → S'` without seeing `S`, then comparing `S` against `S'`, breaks source anchoring.

Borrowing Brislin's protocol for static code review is an **analogy, not prior evidence** for coding agents: unlike natural-language translation, summarizing a 180-line multi-helper module without knowing which invariants matter may omit subtle details (causing false rejections in Call 2) or force unguided reasoning models to catalog every possible behavior until exhausting their token cap.

## What changes for the agent, and what stays fixed

The [registered plan](trials/blind-contract-diff/plan.json) pairs a seeded defect (`-bug`) with an intended valid implementation (`-ok`) in each of six domains. The [actual modules](fixtures.mjs) span 82–137 lines with 4–7 named functions including the entry point. The grader expects a single clause for each seeded defect. The rollup pair illustrates a limitation of that assumption.

- **`direct` (1 call, baseline)**: Standard review of `(S, C)` emitting `{"verdict": "accept" | "reject", "clause": "C1".."C6" | null}`.
- **`double-direct` (2 calls, primary active control)**: Call 1 audits `(S, C)` across `C1`–`C6`; Call 2 (fresh context) receives `(S, C)` plus Call 1's sanitized structured draft to emit the final verdict.
- **`back-translate` (2 calls, primary candidate)**:
  - *Moment of blinding (Call 1)*: Receives **only** candidate code `C` (verified in `check.mjs` to contain zero specification text and zero clause labels `C1`–`C6`) and extracts a 7-field JSON as-built behavioral contract `S'` (normalization, state mutations, guard ordering, boundary inequalities, invariants, and output sorting).
  - *Moment of reconciliation (Call 2, fresh context)*: Receives `(S, S', C)`, diffs `C1`–`C6` of `S` against `S'`, verifies any discrepancy directly against `C`, and emits the final `{"verdict", "clause"}`.

All [four pinned OpenRouter routes](../../../docs/current-pinned-providers.md) (`allow_fallbacks: false`), sampling temperature (`0.2`), `max_tokens` (`24,000`), shuffled block schedule, and the treatment-blind grader stay fixed.

## Predictions and potential harms

We predicted `back-translate` would improve paired accuracy over `double-direct` by exposing cross-helper execution order without spec-anchoring. We predicted two potential harms: (1) **unguided extraction blowup** — without `S` to bound relevance, verbose reasoning models might spend their entire output budget documenting every helper branch in Call 1; and (2) **abstraction loss in `S'`** — an imprecise summary in `S'` could bias Call 2 toward false rejection on unconventional `-ok` code despite access to `C`. The logs show cutoffs and a false rejection. They do not identify the underlying reasoning or retain the extracted summary.

## Results

The [scorecard](trials/blind-contract-diff/result.json) and [anonymized observations](trials/blind-contract-diff/observations.json) cover 144 scheduled jobs (222 API calls, **$0.200828** total against a $0.35 budget). The primary registered comparison is **`back-translate` versus `double-direct`** (`minNetGains: 2`, `minImprovedTasks: 2`, `maxLosses: 0`, `maxCostPerPassRatio: 1.35`; retire if `validGains === 0` and `losses >= 2`).

| Model | Arm | Passes / 12 | Bug (`6`) / OK (`6`) | False accept / False reject / Wrong clause | Cutoffs | Arm USD | USD / pass | vs `double-direct` (`+valid / -loss`) | Decision |
| --- | --- | ---: | :---: | :---: | ---: | ---: | ---: | :---: | :---: |
| Ember 1.1 | `direct` | 12 | 6 / 6 | 0 / 0 / 0 | 0 | $0.003015 | $0.000251 | — | — |
| Ember 1.1 | `double-direct` | 12 | 6 / 6 | 0 / 0 / 0 | 0 | $0.006334 | $0.000528 | control | — |
| Ember 1.1 | `back-translate` | 12 | 6 / 6 | 0 / 0 / 0 | 0 | $0.011550 | $0.000963 | +0 / −0 | **hold** |
| HY4.1 Flash | `direct` | 5 | 5 / 0 | 0 / 1 / 0 | 6 | $0.026208 | $0.005242 | — | — |
| HY4.1 Flash | `double-direct` | 3 | 3 / 0 | 0 / 0 / 0 | 9 | $0.042071 | $0.014024 | control | — |
| HY4.1 Flash | `back-translate` | 0 | 0 / 0 | 0 / 0 / 0 | 12 | $0.040953 | — | +0 / −3 | **retire** |
| DeepSeek V4.1 Flash | `direct` | 11 | 6 / 5 | 0 / 0 / 0 | 1 | $0.011860 | $0.001078 | — | — |
| DeepSeek V4.1 Flash | `double-direct` | 11 | 6 / 5 | 0 / 0 / 0 | 1 | $0.025532 | $0.002321 | control | — |
| DeepSeek V4.1 Flash | `back-translate` | 12 | 6 / 6 | 0 / 0 / 0 | 0 | $0.016996 | $0.001416 | +0 / −0 *(+1 C→P)* | **hold** |
| Mistral 5 Nano | `direct` | 12 | 6 / 6 | 0 / 0 / 0 | 0 | $0.001560 | $0.000130 | — | — |
| Mistral 5 Nano | `double-direct` | 12 | 6 / 6 | 0 / 0 / 0 | 0 | $0.004374 | $0.000365 | control | — |
| Mistral 5 Nano | `back-translate` | 11 | 6 / 5 | 0 / 1 / 0 | 0 | $0.010375 | $0.000943 | +0 / −1 | **hold** |

### Sensitivity to the rollup contract

The table reports exact matches to the registered labels. In both `rollup-tree` tasks, C1 asks for a node’s own spend plus **all descendants’ subtree totals**. In a three-node chain with direct spends 0, 0, 1, caps of 10 and no patches, that gives the root 2. Both candidates and the [oracle](oracles.mjs) sum immediate children’s subtree totals and return 1. The oracle checks the intended behavior, so passing it cannot establish that `rollup-tree-ok` satisfies the written C1.

Excluding both tasks gives these matches out of 10 (`passesWithoutRollup`). This diagnostic leaves the original prompts, grades, costs and decisions intact.

| Model | direct | double-direct | back-translate |
| --- | ---: | ---: | ---: |
| Ember 1.1 | 10 | 10 | 10 |
| HY4.1 Flash | 4 | 2 | 0 |
| DeepSeek V4.1 Flash | 9 | 10 | 10 |
| Mistral 5 Nano | 10 | 10 | 9 |

### Observations by route

- HY4.1 Flash reached the 24,000-token cap on every blinded first call. With the specification visible, `direct` matched five of six bug labels at an average of $0.000686 per match. The pattern is consistent with the specification providing a stopping point.
- DeepSeek’s only extra match over `double-direct` was a control cutoff on `rollup-tree-ok`. The registered comparison excludes cutoff recoveries from `validGains`. Across all 12 tasks, spend fell from $0.025532 to $0.016996.
- On `lease-pool-ok`, Mistral 5 Nano accepted in `direct` ($0.000199) and `double-direct` ($0.000391) but rejected under C4 in `back-translate` ($0.001567). The retained observations cannot establish whether the first call misrepresented release cleanup.

## Limitations and offline reproduction

Each cell has one draw on a single-file fixture. Single-call review already matched 11–12 labels on three routes. Larger multi-file trials would be needed to measure false-approval reductions there. A future trial should specify immediate children in C1 and verify that reading on a three-level chain before dispatch.

Verify all 12 module fixtures against independent `node:vm` reference oracles, confirm Call-1 epistemic blinding, and reproduce `result.json` offline from the repository root:

```sh
node research/interventions/back-translation/check.mjs
node research/interventions/back-translation/analyze.mjs
```
