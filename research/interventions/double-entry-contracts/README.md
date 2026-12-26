# Should stateful modules wire a double-entry trial-balance check into every mutating method?

**Hold on Ember 1.1 and retire single-turn co-synthesis on HY4.1 Flash, DeepSeek V4.1 Flash and Mistral 5 Nano.** Across 96 builds (143 calls, $0.263935), 15/32 passed the independent oracle with trial-balance checks versus 21/32 in each control. Only 11 candidate builds cleared the finish gate. All 11 passed the oracle. Among builds that cleared the gate in the controls, 4/22 failed the oracle with smoke tests and 3/17 with extended tests.

## Failure observed and prior evidence

Multi-operation stateful modules—order books, arena allocators, tiered caches, lock wait-graphs, hierarchical budgets, retry queues, seat pools, and bidirectional indexes—maintain redundant internal state: cached O(1) counters alongside primary maps, escrowed balances alongside available balances, and forward pointers alongside inverted postings. Short black-box unit tests verify immediate return values while missing silent internal drift (such as buyer price-improvement surplus trapped in `cashLocked`, un-decremented `inFlight` counts after visibility-timeout reaps, or stale tag postings after document merges) that corrupts behavior 15–25 steps later.

Earlier work on [CI shard conservation checks](../conservation-checks/README.md) tested external post-hoc inventory monitors on JSON outputs and found that coarse external balance checks missed legal-looking permutation errors, while [zero-token runtime traps](../zero-token-runtime-traps/README.md) examined host-level trap guards. Neither tested internal per-mutation double-entry invariants authored inside stateful data structures during a finish-gated build loop.

## Borrowed mechanism: analogy versus evidence

We borrow two software and accounting principles as an operational verification design:

- **Double-entry trial balance ([Luca Pacioli, 1494, *Summa de arithmetica, Particularis de Computis et Scripturis*](https://archive.org/details/summadearithmeti00paci)):** Recording conserved quantities across complementary accounts allows an internal trial balance (`assets === liabilities + equity`, `available + escrowed + settled === netInflows`) to detect a 1-unit discrepancy immediately without an external hand-calculated answer key.
- **Class invariants ([Bertrand Meyer, 1992, *Applying "Design by Contract"*, IEEE Computer 25(10)](https://doi.org/10.1109/2.161279)):** Checking representation invariants at the exit of every public mutator localizes state corruption to the exact mutating call that broke conservation or index isomorphism.

The analogy predicts observable verification outcomes at the finish gate; it makes no claim about how models represent accounting concepts internally.

## What changes for the agent and what stays fixed

Across eight disjoint stateful JavaScript engines in [`engines.mjs`](engines.mjs), every arm receives the identical module specification, return-shape contract, sampling configuration (`temperature: 0.2`, `max_tokens: 24000`), and bounded up-to-2-turn `node:vm` finish gate (Turn 2 fires once with the thrown stack trace only if Turn 1's `runSelfTests(createEngine)` or 3 basic smoke checks throw):

- **`smoke-gate` (baseline):** Implement `createEngine` and basic sanity checks in `runSelfTests(createEngine)`.
- **`extended-return-tests` (primary active control):** Implement `createEngine` and 10 multi-step black-box return-value test sequences in `runSelfTests(createEngine)` covering partial operations, resizes, cancellations, expiries, self-edge cases, and error cases.
- **`double-entry-trial-balance` (candidate):** Implement `createEngine` with an internal `assertTrialBalance()` method (checking conserved totals against fresh primary-record sums and bidirectional index reciprocity with zero orphans), invoke `assertTrialBalance()` at the exit of every mutating public method, and run 10 multi-step scenarios in `runSelfTests(createEngine)`.

**Independent grading.** Final `createEngine` implementations are graded offline against an independent reference oracle over 40 multi-step adversarial and seeded-random sequences (~1,100 state transitions and summary conservation checks per task), ignoring internal helper properties while requiring exact return equivalence, atomic rollback on rejected calls, and zero uncaught exceptions. We count oracle passes even when the final gate failed. A post-gate failure is a build that cleared the final gate and then failed the oracle.

**Predicted gain and potential harm.** We expected trial-balance checks to catch state drift earlier. They could also throw on valid operations or push generation past the token limit. The retained grades identify cutoffs, mismatches and exceptions without identifying their causes.

## Prospective results (`trials/stateful-engines`)

The [frozen plan](trials/stateful-engines/plan.json) (`planHash`: `005053ba80d0a9cb916eb89c131cd853125c9154316e5d7153c27bf08fbf3efa`) ran 96 paired assignments across all four pinned OpenRouter endpoints. Structured grades and call receipts are stored in [`observations.json`](trials/stateful-engines/observations.json) and [`result.json`](trials/stateful-engines/result.json).

| Model (`pin`) | `smoke-gate` | `extended-return-tests` | `double-entry-trial-balance` | Primary gains / losses | Cutoffs (`S / E / D`) | Post-gate failures (`S / E / D`) | Verdict |
| --- | ---: | ---: | ---: | :---: | :---: | :---: | --- |
| `meta/muse-ember-1.1` (`meta`) | 7/8 ($0.01179) | 7/8 ($0.02129) | **8/8** ($0.02549) | +1 / −0 | `0 / 0 / 0` | `1 / 1 / 0` | **hold** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | 2/8 ($0.00721) | 3/8 ($0.01346) | **3/8** ($0.01375) | +1 (`C→P`) / −1 | `0 / 1 / 0` | `1 / 0 / 0` | **retire** |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | **7/8** ($0.02312) | 6/8 ($0.04299) | 2/8 ($0.04822) | +1 (`C→P`) / −5 | `0 / 2 / 6` | `1 / 0 / 0` | **retire** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | **5/8** ($0.01401) | **5/8** ($0.01994) | 2/8 ($0.02265) | +0 / −3 | `2 / 1 / 6` | `1 / 2 / 0` | **retire** |
| **Total (96 builds, $0.26394)** | **21/32** | **21/32** | **15/32** | **+3 / −9** | **`2 / 4 / 12`** | **`4 / 3 / 0`** | 1 hold, 3 retire |

### Key diagnostic findings

1. **Gate outcomes.** Smoke tests missed oracle failures on `tiered-pin-cache` (Ember), `org-budget-tree` (HY4.1), `visibility-retry-queue` (DeepSeek) and `subscription-seat-packs` (Mistral). Extended tests missed `subscription-seat-packs` (Ember and Mistral) and `tiered-pin-cache` (Mistral). These five return mismatches and two missed throws do not establish internal state drift. The candidate gate passed 7 Ember, 2 DeepSeek, 2 Mistral and zero HY4.1 builds.
2. **Ember 1.1.** Six of eight candidate builds needed a second turn. Five of those six then cleared the gate. All eight passed the oracle, up from seven with extended tests (+4.7% cost per pass). The gain fell short of the two required to advance.
3. **Cutoffs.** DeepSeek and Mistral each hit the 24,000-token limit on six of eight candidate builds. The two remaining builds on each route passed the oracle. The observations cannot isolate which part of the prompt consumed the budget.
4. **HY4.1 Flash.** Four candidate builds threw unexpectedly on valid inputs, up from one in each control. The stored failure categories do not identify which code threw. Three candidate builds passed the oracle despite failing the final gate.

## Limitations and next steps

- **Historical grading:** The original grader accepted a missing return as `null` when the queue could issue no lease. The current grader distinguishes them. The observations retain grades without candidate code, so we cannot tell whether any recorded pass depended on this behavior. The results and decisions above use the original grades.

- **Bundled single-turn prompt design:** Requiring `createEngine`, `assertTrialBalance()`, and 10 multi-step scenarios in one completion confounded invariant utility with single-turn generation length on verbose-CoT models. A follow-up study should split synthesis (`Turn 1: createEngine`) from verification (`Turn 2: external/dev-gated assertTrialBalance(engine)`), and strip or gate assertions after finish-gate passage so defective self-checks cannot self-abort valid runtime calls.
- **High Ember baseline (`7/8`):** Testing Ember 1.1's two-phase trial-balance verification requires harder multi-file stateful subsystems where baseline pass rates sit at 30–60%.

## Offline reproduction

```sh
node research/interventions/double-entry-contracts/check.mjs
node research/interventions/double-entry-contracts/analyze.mjs
node research/trials/registry.mjs
```
