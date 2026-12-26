# Hoare/Lamport brute-force refinement differential fuzzing

Can replacing hand-computed example assertions at a coding agent's `finish` gate with a **15–30 line unoptimized brute-force specification oracle (`NaiveModel`) + seeded 150-trace random differential fuzzer** catch multi-step representation bugs while eliminating oracle-hallucination false alarms?

## Four catalog questions

1. **What failure did we observe, and where is the evidence?**
   When affordable models implement optimized `O(log N)` / amortized `O(1)` stateful data structures (coalescing interval maps, pinned TTL byte caches, non-commutative lazy segment trees, FIFO limit order books, expiring top-`K` ledgers, versioned KV stores, bitset MEX trees, Euler-tour subtree capacity trees), standard finish-gate unit tests (`unit-test-gate`) passed only **16/32 (50.0%)** across our 4 pinned models and repaired only **1** defective Turn-1 build. Worse, instructing the builder to write 12 adversarial multi-step hand-computed tests (`adversarial-hand-tests`, `plan.primary[0]`) exposed a severe **oracle-hallucination pathology**: models miscomputed expected outputs on their own 6–10 step assertions, triggering **14 false alarms across 24 already-correct Turn-1 implementations (58.3% false-alarm rate)** and **spoiling 2 working implementations** (`1` on `tencent/hy4.1-flash`, `1` on `deepseek/deepseek-v4.1-flash-1214`) during Turn-2 "repairs" that corrupted valid code or asymptotic complexity to match wrong hand-calculated test expectations ([`observations.json`](trials/stateful-structures/observations.json)).

2. **Which concept might explain the failure? (Source vs. analogy)**
   - **Formal source:** C.A.R. Hoare (1972), *"Proof of Correctness of Data Representations"* (*Acta Informatica* 1, 271–281), and Leslie Lamport (1994), *"The Temporal Logic of Actions"* (*ACM TOPLAS* 16(3), 872–923) on **abstraction/refinement mappings** from a concrete optimized state machine to a simple abstract state specification, operationalized at runtime via William M. McKeeman (1998), *"Differential Testing for Software"* (*Digital Technical Journal* 10(1), 100–107).
   - **Distinguishing evidence from analogy:** Bounded 150-trace random differential fuzzing is falsification, not a formal proof over unbounded states. However, an abstract `O(N)` brute-force `NaiveModel` on small domains (`N <= 20`, 15–30 lines of flat array/map scans) has near-zero indexing or tag-composition complexity and requires **zero multi-step mental arithmetic** from the LLM. Executing 150 seeded 20-step traces (~3,000 transitions) inside `node:vm` takes `<150ms` and costs **0 extra LLM calls** when `Impl` refines `NaiveModel`, while emitting a concrete minimal diverging trace whenever a multi-step invariant breaks.

3. **What exactly changes for the agent, at what moment, and what stays fixed?**
   - **Trigger moment:** Self-test generation (`function runTests(Impl)`) inside a 2-turn Modulator `finish` gate (Turn 2 repair fires once in the same conversation *only* if `runTests(Impl)` throws in `node:vm` within `500ms`).
   - **What changes ([`prompts.mjs`](prompts.mjs)):** Only the self-test instruction for `runTests(Impl)` varies across `unit-test-gate` (standard unit tests), `adversarial-hand-tests` (at least 12 hand-computed 6–10 step adversarial tests), and `naive-refinement-fuzz` (a 15–30 line `O(N)` `class NaiveModel` + deterministic LCG PRNG running 150 multi-step traces asserting step-by-step `Object.is` equivalence).
   - **What stays fixed:** Identical class APIs and specifications, identical VM finish-gate timeout (`500ms`) and 1-turn repair prompt, identical pinned OpenRouter providers (`allow_fallbacks: false`), temperature `0.2`, `max_tokens: 24000`, fenced JS extraction, and an independent arm-blind grader ([`grader.mjs`](grader.mjs)).

4. **What improvement did we predict, and where can the intervention cause harm?**
   - **Predicted gain:** Higher true-defect catch sensitivity on multi-step state transitions, near-zero false-alarm rate (eliminating Turn-2 spoilage and wasted repair calls), and lower total USD / cost per pass than 12 verbose hand-computed tests.
   - **Potential harm:** If a specification lacks a clean small-domain brute-force oracle, or if the model writes a bug in `NaiveModel` or runs overly large domains inside `runTests` (exceeding the `500ms` gate timeout), differential fuzzing could trigger false alarms. On models that already reach `8/8` under `adversarial-hand-tests` (`Ember 1.1`, `Mistral 5 Nano`), 1 repair turn may not always suffice to fix a deep structural bug caught by the fuzzer (`coalescing-interval-map` on Ember) or avoid an occasional Turn-1 length cutoff (`versioned-snapshot-kv` on Mistral).

## Independent two-gate grader (functional oracle + asymptotic anti-cheat)

Every final submission in [`tasks.mjs`](tasks.mjs) must pass **both** gates in [`grader.mjs`](grader.mjs) to earn `P`:
1. **Hidden 200-trace differential oracle:** 200 unseen seeded traces (~8,000 interleaved operations per task, including edge coordinates up to `10^9`, permuted parent indices, `FOK`/`POST_ONLY` order rejections, and rollback invalidations).
2. **Large-`N` asymptotic complexity benchmark (`<= 160ms` in `node:vm`):** Prevents an agent from disguising an `O(N)`-per-operation `NaiveModel` as `Impl`. [`check.mjs`](check.mjs) deterministically verifies offline across all 8 tasks that our `O(log N)` reference implementations complete the benchmark in **`6.5ms–24.8ms` (`< 30ms`)** while functionally bug-free `O(N)` naive cheats time out and are rejected (`8/8` rejected).

## Prospective paired results (`trials/stateful-structures`)

Plan [`plan.json`](trials/stateful-structures/plan.json) (`planHash: fc781a1501bcc83cde3c5317e8477f40218cf526266859bd8a0ba3ddc32a4e0b`) scheduled **96 jobs** (**145 total OpenRouter calls**, **$0.243885 USD** total spend vs. `$0.42` budget). Primary comparison: `naive-refinement-fuzz` vs. `adversarial-hand-tests`.

| Model (Pinned Route) | Arm | Turn-1 Passes / 8 | Final Passes / 8 | Calls | True Catches / Escaped | **False Alarms** | **Rescues / Spoils** | Cutoffs | Gain / Loss vs `adversarial` | Total USD | Cost / Pass | Decision |
| --- | --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | ---: | ---: | :---: |
| **Meta Muse Ember 1.1** (`meta`) | `unit-test-gate` | 6 | 6 | 13 | 2 / 0 | 3 | 0 / 0 | 0 | 0 / 2 | $0.023407 | $0.003901 | — |
| | `adversarial-hand-tests` | 6 | 8 | 14 | 2 / 0 | 4 | 2 / 0 | 0 | — | $0.028000 | $0.003500 | — |
| | `naive-refinement-fuzz` | 4 | 7 | 12 | **4 / 0** | **0** | **3 / 0** | 0 | 0 / 1 | **$0.014982** | **$0.002140** | **hold** |
| **Tencent HY4.1 Flash** (`tencent/fp8`, `none`) | `unit-test-gate` | 1 | 1 | 16 | 7 / 0 | 1 | 0 / 0 | 0 | 0 / 1 | $0.010826 | $0.010826 | — |
| | `adversarial-hand-tests` | 3 | 2 | 16 | 5 / 0 | 3 | 0 / 1 | 0 | — | $0.014995 | $0.007498 | — |
| | `naive-refinement-fuzz` | 1 | **4** | 15 | **7 / 0** | **0** | **3 / 0** | 0 | **+2 / 0** | **$0.007851** | **$0.001963** | **advance** |
| **DeepSeek V4.1 Flash** (`pareto-inference/fp8`) | `unit-test-gate` | 6 | 6 | 8 | 0 / 1 | 0 | 0 / 0 | 1 | 1 / 1 | $0.027332 | $0.004555 | — |
| | `adversarial-hand-tests` | 7 | 6 | 10 | 0 / 1 | 2 | 0 / 1 | 0 | — | $0.034520 | $0.005753 | — |
| | `naive-refinement-fuzz` | **8** | **8** | **8** | **0 / 0** | **0** | **0 / 0** | 0 | **+2 / 0** | **$0.022799** | **$0.002850** | **advance** |
| **Mistral 5 Nano** (`mistral/contributor`) | `unit-test-gate` | 2 | 3 | 11 | 2 / 1 | 1 | 1 / 0 | 4 | 0 / 5 | $0.022045 | $0.007348 | — |
| | `adversarial-hand-tests` | 8 | 8 | 13 | 0 / 0 | 5 | 0 / 0 | 0 | — | $0.021756 | $0.002719 | — |
| | `naive-refinement-fuzz` | 6 | 7 | 9 | **1 / 0** | **0** | **1 / 0** | 1 | 0 / 1 | **$0.015373** | **$0.002196** | **hold** |
| **Pooled (All 4 Models)** | `unit-test-gate` | 15 / 32 | 16 / 32 (50.0%) | 48 | 11 / 2 | 5 | 1 / 0 | 5 | 1 / 9 | $0.083610 | $0.005226 | — |
| | `adversarial-hand-tests` | 24 / 32 | 24 / 32 (75.0%) | 53 | 7 / 1 | **14** | 2 / **2** | 0 | — | $0.099271 | $0.004136 | — |
| | `naive-refinement-fuzz` | 19 / 32 | **26 / 32 (81.3%)** | **44** | **12 / 0** | **0** | **7 / 0** | 1 | **+4 / 2** | **$0.061005** | **$0.002346** | **2 advance, 2 hold** |

### Mechanistic takeaways

- **0.0% false alarms (`0/19`) vs. 58.3% false alarms (`14/24`) in adversarial hand tests:** Across all 32 `naive-refinement-fuzz` builds, not a single correct Turn-1 implementation was falsely flagged by the model's `NaiveModel` fuzzer (`0` false alarms, `0` spoiled passes). Under `adversarial-hand-tests`, models miscalculated expected outputs on 14 of 24 already-correct Turn-1 builds, burning unnecessary Turn-2 calls and actively **spoiling** working implementations on both HY4.1 Flash and DeepSeek V4.1 Flash.
- **100% catch sensitivity on non-cutoff defects (`12/12` caught, `0` escaped) and 3.5x Turn-2 rescues (`7` vs. `2`):** Every single defective Turn-1 implementation under `naive-refinement-fuzz` was caught by the 150-trace differential fuzzer (`4/4` on Ember, `7/7` on HY4.1 Flash, `1/1` on Mistral), and **7 of 12 (58.3%)** were repaired into full 200-trace + `<160ms` asymptotic-complexity passes in a single repair turn.
- **43.2% lower pooled cost per pass (`$0.002346` vs. `$0.004136`):** A compact 20-line `NaiveModel` + 15-line seeded loop requires far fewer completion tokens than 12 hand-written multi-step test scripts and avoids false-alarm repair turns, reducing total spend on **every single model** (`-47.7%` HY4.1 Flash, `-46.5%` Ember, `-34.0%` DeepSeek, `-29.4%` Mistral).
- **Pre-registered advancement:** Both **`tencent/hy4.1-flash`** (`2/8 → 4/8`, `+2` net gains, `0` losses, `-73.8%` cost/pass) and **`deepseek/deepseek-v4.1-flash-1214`** (`6/8 → 8/8`, `+2` net gains, `0` losses, `-50.5%` cost/pass; co-writing `NaiveModel` eliminated the 2 complexity/spoil regressions seen in `adversarial-hand-tests`) cleared every registered criterion (`status: "promising"` → **`advance`**). `Ember 1.1` (`7/8`, `-38.9%` cost/pass) and `Mistral 5 Nano` (`7/8`, `-19.2%` cost/pass, `7/7` on non-cutoff builds) are recorded as **`hold`**.

## Limitations

- Evaluates self-contained synchronous stateful data structures where a 15–30 line `O(N)` reference model is directly expressible from the contract; tasks dominated by external I/O, UI layout, or unspecified heuristics do not admit a trivial `NaiveModel`.
- Caps repair at 1 turn (`turns <= 2`) and single repeat (`repeats: 1`) across 8 tasks per model and arm.

## Offline reproduction

Run from the repository root (or from this directory) with zero network access:

```sh
node research/interventions/refinement-model-fuzzing/check.mjs
node research/interventions/refinement-model-fuzzing/analyze.mjs
node research/trials/registry.mjs
```
