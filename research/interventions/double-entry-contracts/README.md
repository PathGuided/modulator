# Should stateful modules wire a double-entry trial-balance check into every mutating method?

**Hold on `meta/muse-ember-1.1` (`7/8` → `8/8`, 0 silent-drift escapes, +4.7% cost/pass vs active control); retire single-turn co-synthesis on `tencent/hy4.1-flash`, `deepseek/deepseek-v4.1-flash-1214`, and `mistralai/mistral-5-nano`.** Across 96 paired stateful engine builds (143 OpenRouter calls, $0.263935 total), wiring `assertTrialBalance()` into every mutating method eliminated **100% of post-gate silent state-drift escapes** (`0/32` versus `4/32` on `smoke-gate` and `3/32` on `extended-return-tests`) and passed 40-sequence oracle verification on **12 of 12** completed reasoning-model builds (`8/8` Ember, `2/2` DeepSeek, `2/2` Mistral). However, asking verbose chain-of-thought models to co-synthesize the engine, `assertTrialBalance()`, and 10 multi-step scenarios inside one 24,000-token completion caused **6/8 reasoning-length cutoffs** on both DeepSeek V4.1 Flash and Mistral 5 Nano (`15/32` passes overall vs `21/32` on both controls), while non-reasoning HY4.1 Flash authored defective inline assertions that quadrupled unexpected runtime throws (`1` → `4`).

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

**Independent grading.** Final `createEngine` implementations are graded offline against an independent reference oracle over 40 multi-step adversarial and seeded-random sequences (~1,100 state transitions and summary conservation checks per task), ignoring internal helper properties while requiring exact return equivalence, atomic rollback on rejected calls, and zero uncaught exceptions.

**Predicted gain and potential harm.** We predicted fewer post-gate silent-drift escapes than both controls. We explicitly predicted two potential harms: (1) **false-positive self-aborts** (Ariane-5 failure mode) when a buggy `assertTrialBalance()` left wired into mutators throws on valid inputs, and (2) **single-turn output/reasoning exhaustion** from co-generating engine code, invariant checks, and 10 multi-step scenarios in one completion. Both predicted harms occurred cleanly on specific routes.

## Prospective results (`trials/stateful-engines`)

The [frozen plan](trials/stateful-engines/plan.json) (`planHash`: `005053ba80d0a9cb916eb89c131cd853125c9154316e5d7153c27bf08fbf3efa`) ran 96 paired assignments across all four pinned OpenRouter endpoints. Structured grades and call receipts are stored in [`observations.json`](trials/stateful-engines/observations.json) and [`result.json`](trials/stateful-engines/result.json).

| Model (`pin`) | `smoke-gate` | `extended-return-tests` | `double-entry-trial-balance` | Primary gains / losses | Cutoffs (`S / E / D`) | Post-gate drift escapes (`S / E / D`) | Verdict |
| --- | ---: | ---: | ---: | :---: | :---: | :---: | --- |
| `meta/muse-ember-1.1` (`meta`) | 7/8 ($0.01179) | 7/8 ($0.02129) | **8/8** ($0.02549) | +1 / −0 | `0 / 0 / 0` | `1 / 1 / 0` | **hold** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | 2/8 ($0.00721) | 3/8 ($0.01346) | **3/8** ($0.01375) | +1 (`C→P`) / −1 | `0 / 1 / 0` | `1 / 0 / 0` | **retire** |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | **7/8** ($0.02312) | 6/8 ($0.04299) | 2/8 ($0.04822) | +1 (`C→P`) / −5 | `0 / 2 / 6` | `1 / 0 / 0` | **retire** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | **5/8** ($0.01401) | **5/8** ($0.01994) | 2/8 ($0.02265) | +0 / −3 | `2 / 1 / 6` | `1 / 2 / 0` | **retire** |
| **Total (96 builds, $0.26394)** | **21/32** | **21/32** | **15/32** | **+3 / −9** | **`2 / 4 / 12`** | **`4 / 3 / 0`** | 1 hold, 3 retire |

### Key diagnostic findings

1. **Zero silent-drift escapes on completed reasoning builds (12/12 passed 40-sequence oracle):** Across all four models, `smoke-gate` allowed 4 defective engines past `runSelfTests` + smoke checks (`tiered-pin-cache` on Ember, `shared-lock-waitgraph` on HY4.1, `visibility-retry-queue` on DeepSeek, `subscription-seat-packs` on Mistral), and `extended-return-tests` still allowed 3 silent-drift escapes (`subscription-seat-packs` on Ember, `tiered-pin-cache` and `subscription-seat-packs` on Mistral). Under `double-entry-trial-balance`, **0 of 32** builds escaped the finish gate with silent state drift, and **100% (12/12)** of non-cutoff builds on Ember (`8/8`), DeepSeek (`2/2`), and Mistral (`2/2`) passed all 40 hidden sequences.
2. **Concise reasoning reaches 8/8 on `meta/muse-ember-1.1` (held on ceiling):** Ember 1.1 kept output+reasoning compact (65,843 tokens across 14 calls, 0 cutoffs), catching Turn-1 invariant violations via the VM gate on 6 of 8 tasks and repairing 5 of them on Turn 2 to achieve `8/8` (`$0.00319/pass` vs `$0.00304/pass` on `extended-return-tests`, +4.7%). Because `extended-return-tests` already scored `7/8`, the `+1` net gain falls short of the registered `minNetGains: 2` threshold (`hold`).
3. **Single-turn co-synthesis CoT exhaustion on DeepSeek V4.1 Flash and Mistral 5 Nano:** DeepSeek scored `7/8` with `0` cutoffs on `smoke-gate` ($0.02312), dropped to `6/8` (`2` cutoffs) when co-generating 10 scenarios in `extended-return-tests`, and suffered `6/8` cutoffs at 24,000 tokens when co-generating `createEngine` + `assertTrialBalance()` + 10 scenarios in `double-entry-trial-balance` (214,520 output tokens). Mistral 5 Nano showed the identical pattern (`2` → `1` → `6` cutoffs, 184,636 output tokens). Verbose CoT models mentally trace `assertTrialBalance()` across all 10 scenarios before closing the code block, exhausting a 24k single-turn cap.
4. **False-positive inline assertion throws on `tencent/hy4.1-flash`:** Without reasoning tokens (`effort: none`), HY4.1 Flash reduced value mismatches from `5` (`smoke-gate`) and `3` (`extended-return-tests`) down to `1`, but defective `assertTrialBalance()` predicates left inside mutating methods drove `unexpectedThrows` from `1` up to `4`, keeping net passes at `3/8` (`retire`).

## Limitations and next steps

- **Bundled single-turn prompt design:** Requiring `createEngine`, `assertTrialBalance()`, and 10 multi-step scenarios in one completion confounded invariant utility with single-turn generation length on verbose-CoT models. A follow-up study should split synthesis (`Turn 1: createEngine`) from verification (`Turn 2: external/dev-gated assertTrialBalance(engine)`), and strip or gate assertions after finish-gate passage so defective self-checks cannot self-abort valid runtime calls.
- **High Ember baseline (`7/8`):** Testing Ember 1.1's two-phase trial-balance verification requires harder multi-file stateful subsystems where baseline pass rates sit at 30–60%.

## Offline reproduction

```sh
node research/interventions/double-entry-contracts/check.mjs
node research/interventions/double-entry-contracts/analyze.mjs
node research/trials/registry.mjs
```
