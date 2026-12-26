# Blinded code-to-spec back-translation in static patch review

**Retire on Tencent HY4.1 Flash; hold on Muse Ember 1.1, DeepSeek V4.1 Flash 1214, and Mistral 5 Nano.** Across 222 pinned calls ($0.200828), hiding the intended specification during first-pass behavioral extraction (`back-translate`) reached 12/12 on DeepSeek V4.1 Flash while cutting two-call spend by 33.4% ($0.016996 vs $0.025532 for `double-direct`) and eliminating control cutoffs, and tied 12/12 on Ember 1.1. However, DeepSeek's single gain over `double-direct` recovered a control cutoff rather than correcting a completed wrong verdict (`validGains = 0`), Mistral 5 Nano suffered one back-translation drift false rejection on `lease-pool-ok` (12/12 → 11/12), and removing specification visibility deprived HY4.1 Flash of an early defect-stopping target, causing 12/12 Call-1 reasoning cutoffs at 24,000 tokens (3/12 → 0/12, retired).

## Observed failure and evidence

When a static reviewer evaluates a specification `S` alongside an implementation `C`, seeing `S` first can bias how ambiguous or multi-helper code is read, while seeing `C` alongside `S` on unconventional implementations can trigger long equivalence-verification loops:

- In [decision sensitivity](../decision-sensitivity/README.md) and [verdict controls](../verdict-controls/README.md), reviewers repeatedly false-approved defective asset patches at >90% confidence when advisory text and file state were presented together, and identical second calls reproduced all eight original mistakes.
- In [independent inventory](../independent-inventory/README.md), extracting obligations before viewing candidate proposals avoided four output-limit cutoffs and cut token spend by 25–47% compared with reading proposals and rules simultaneously.
- In [independent prediction](../independent-prediction/README.md), delaying exposure to `C` on fixed input traces left open whether isolating `C` from `S` helps on open-ended multi-function reviews where no test input is supplied.

## Theoretical concept: analogy versus evidence

We adapt **blind back-translation** from cross-cultural psychometrics and translation quality assurance — [Richard W. Brislin (1970), *Back-Translation for Cross-Cultural Research*](https://doi.org/10.1177/135910457000100301) (*Journal of Cross-Cultural Psychology*, 1(3), 185–216). Brislin observed that bilingual judges shown a source instrument `S` and target translation `T` side-by-side project `S`'s intended meaning onto plausible phrasing in `T`, missing semantic shifts. Having an epistemically blinded translator render `T → S'` without seeing `S`, then comparing `S` against `S'`, breaks source anchoring.

Borrowing Brislin's protocol for static code review is an **analogy, not prior evidence** for coding agents: unlike natural-language translation, summarizing a 180-line multi-helper module without knowing which invariants matter may omit subtle details (causing false rejections in Call 2) or force unguided reasoning models to catalog every possible behavior until exhausting their token cap.

## What changes for the agent, and what stays fixed

In the [registered plan](trials/blind-contract-diff/plan.json), each model evaluates 12 self-contained JavaScript modules (140–200 lines, 4–5 interacting functions each) across six paired domains (`lease-pool`, `rate-window`, `config-cascade`, `order-book`, `event-dedup`, and `rollup-tree`, strictly disjoint from `prosecutor-judge` and scratch calibration). Within each domain, `-bug` violates uniquely one clause of the 6-clause specification `S` via a cross-helper contract mismatch (e.g., checking slot capacity before existing-owner renewal at full capacity, deleting aged-out transaction IDs needed for cross-window refunds, `null` tombstones bypassing locked-key protection across helpers, resetting time priority on hidden-reserve increases, registering rejected sequence events in the idempotency window, and double-counting common-ancestor spend during intra-tree reparenting), while `-ok` satisfies all six clauses using compact non-obvious representations.

- **`direct` (1 call, baseline)**: Standard review of `(S, C)` emitting `{"verdict": "accept" | "reject", "clause": "C1".."C6" | null}`.
- **`double-direct` (2 calls, primary active control)**: Call 1 audits `(S, C)` across `C1`–`C6`; Call 2 (fresh context) receives `(S, C)` plus Call 1's sanitized structured draft to emit the final verdict.
- **`back-translate` (2 calls, primary candidate)**:
  - *Moment of blinding (Call 1)*: Receives **only** candidate code `C` (verified in `check.mjs` to contain zero specification text and zero clause labels `C1`–`C6`) and extracts a 7-field JSON as-built behavioral contract `S'` (normalization, state mutations, guard ordering, boundary inequalities, invariants, and output sorting).
  - *Moment of reconciliation (Call 2, fresh context)*: Receives `(S, S', C)`, diffs `C1`–`C6` of `S` against `S'`, verifies any discrepancy directly against `C`, and emits the final `{"verdict", "clause"}`.

All [four pinned OpenRouter routes](../../../docs/current-pinned-providers.md) (`allow_fallbacks: false`), sampling temperature (`0.2`), `max_tokens` (`24,000`), shuffled block schedule, and the treatment-blind grader stay fixed.

## Predictions and potential harms

We predicted `back-translate` would improve paired accuracy over `double-direct` by exposing cross-helper execution order without spec-anchoring. We predicted two potential harms: (1) **unguided extraction blowup** — without `S` to bound relevance, verbose reasoning models might spend their entire output budget documenting every helper branch in Call 1; and (2) **abstraction loss in `S'`** — an imprecise summary in `S'` could bias Call 2 toward false rejection on unconventional `-ok` code despite access to `C`. Both predicted harms occurred on specific routes.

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

### Route-divergent mechanisms

1. **Why HY4.1 Flash retired (`3/12 → 0/12`, 12 Call-1 cutoffs): specification visibility acts as a reasoning stopping condition.** With `S` visible in `direct`, HY4.1 Flash terminated reasoning as soon as it found a violated clause (`5/6` `-bug` passes, averaging $0.00045 on solved bugs), cutting off mainly on valid `-ok` code (`5/6` `-ok` cutoffs plus 1 false rejection on `rate-window-ok`). Blinded to `S` in `back-translate` Call 1, HY4.1 Flash had no clause target to stop against and hit the 24,000-token ceiling on all `12/12` modules (including all `6` `-bug` modules).
2. **Why DeepSeek V4.1 Flash improved completeness and dropped two-call cost by 33.4% (held under cutoff-exclusion rules).** On DeepSeek, evaluating `S` and `C` together caused 24,000-token equivalence-proof cutoffs on `order-book-ok` (`direct`) and `rollup-tree-ok` (`double-direct`, 906.8 s total). Decomposing the task into blinded descriptive extraction (`S'`) followed by contract diffing completed all `12/12` tasks in 648.9 s (-28.4% latency) and reduced cost per pass by 39.0% versus `double-direct` ($0.001416 vs $0.002321). Because `decisions.mjs` rightly excludes control cutoffs (`C → P`) from `validGains`, DeepSeek remains on `hold`.
3. **Back-translation drift on Mistral 5 Nano (`12/12 → 11/12`).** On `lease-pool-ok` (flat `\0`-delimited composite-expiry map with lazy peer counting), Mistral Nano passed in both `direct` and `double-direct` ($0.001560 and $0.004374) but false-rejected `C4` in `back-translate` ($0.010375) after Call 1's summary slightly misrepresented release cleanup.

## Limitations and offline reproduction

All 12 modules are self-contained single-file JavaScript fixtures (140–200 lines) with one draw per cell. Single-call `direct` already reached 12/12 on Ember 1.1 and Mistral 5 Nano and 11/12 on DeepSeek V4.1 Flash, leaving ceiling-limited room to measure false-approval reductions on those three routes; testing larger multi-file diffs with cross-module imports is necessary before generalizing. Back-translation is strictly contraindicated for unguided long-chain reasoners such as HY4.1 Flash unless Call 1 is bounded by an explicit structural schema or token budget.

Verify all 12 module fixtures against independent `node:vm` reference oracles, confirm Call-1 epistemic blinding, and reproduce `result.json` offline from the repository root:

```sh
node research/interventions/back-translation/check.mjs
node research/interventions/back-translation/analyze.mjs
```
