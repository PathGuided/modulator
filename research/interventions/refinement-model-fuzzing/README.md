# Hoare/Lamport brute-force refinement differential fuzzing

Can replacing hand-computed example assertions at a coding agent's `finish` gate with a **15–30 line unoptimized brute-force specification oracle (`NaiveModel`) + seeded 150-trace random differential fuzzer** catch multi-step representation bugs while eliminating oracle-hallucination false alarms?

## Four catalog questions

1. **What failure did we observe, and where is the evidence?**
   The standard unit-test gate passed **16/32** builds. With hand-written adversarial tests, the gate requested repairs on **14 of 24** first submissions that passed the independent grader. Two of those repairs lost a pass, one each on HY4.1 Flash and DeepSeek V4.1 Flash. The [observations](trials/stateful-structures/observations.json) record the trigger and grades. We cannot tell which assertions failed or whether the tests or implementations were wrong.

2. **Which concept might explain the failure? (Source vs. analogy)**
   - **Formal source:** C.A.R. Hoare (1972), *"Proof of Correctness of Data Representations"* (*Acta Informatica* 1, 271–281), and Leslie Lamport (1994), *"The Temporal Logic of Actions"* (*ACM TOPLAS* 16(3), 872–923) on **abstraction/refinement mappings** from a concrete optimized state machine to a simple abstract state specification, operationalized at runtime via William M. McKeeman (1998), *"Differential Testing for Software"* (*Digital Technical Journal* 10(1), 100–107).
   - **Distinguishing evidence from analogy:** Bounded 150-trace random differential fuzzing is falsification, not a formal proof over unbounded states. A small-domain reference implementation can compute expected values directly. That could reduce errors in hand-computed expectations. The reference itself can also be wrong.

3. **What exactly changes for the agent, at what moment, and what stays fixed?**
   - **Trigger moment:** The finish gate runs the submitted self-tests with a 500 ms timeout. A failed gate allows one repair. Compilation errors, missing tests and timeouts can also fail the gate.
   - **What changes ([`prompts.mjs`](prompts.mjs)):** Only the self-test instruction for `runTests(Impl)` varies across `unit-test-gate` (standard unit tests), `adversarial-hand-tests` (at least 12 hand-computed 6–10 step adversarial tests), and `naive-refinement-fuzz` (a 15–30 line `O(N)` `class NaiveModel` + deterministic LCG PRNG running 150 multi-step traces asserting step-by-step `Object.is` equivalence).
   - **What stays fixed:** Identical class APIs and specifications, identical VM finish-gate timeout (`500ms`) and 1-turn repair prompt, identical pinned OpenRouter providers (`allow_fallbacks: false`), temperature `0.2`, `max_tokens: 24000`, fenced JS extraction, and an independent arm-blind grader ([`grader.mjs`](grader.mjs)).

4. **What improvement did we predict, and where can the intervention cause harm?**
   - **Predicted gain:** Higher true-defect catch sensitivity on multi-step state transitions, near-zero false-alarm rate (eliminating Turn-2 spoilage and wasted repair calls), and lower total USD / cost per pass than 12 verbose hand-computed tests.
   - **Potential harm:** If a specification lacks a clean small-domain brute-force oracle, or if the model writes a bug in `NaiveModel` or runs overly large domains inside `runTests` (exceeding the `500ms` gate timeout), differential fuzzing could trigger false alarms. On models that already reach `8/8` under `adversarial-hand-tests` (`Ember 1.1`, `Mistral 5 Nano`), 1 repair turn may not always suffice to recover a failed grade (`coalescing-interval-map` on Ember) or avoid an occasional Turn-1 length cutoff (`versioned-snapshot-kv` on Mistral).

## What the grader measured

A pass required agreement with a separate oracle on 200 seeded traces per task and completion of a large-input benchmark within 160 ms. The benchmark checks time and execution errors. Only the functional traces compare return values.

**Historical coverage gap.** The original generator selected operations and order sides from repeating low bits. All 200 order-book traces were one-sided, so the 3,380 order submissions never matched. The 8,000 subtree operations omitted `subtreeMinHeadroom`. One of DeepSeek’s two qualifying gains was the order book, where the hand-test submission failed the timing gate. Matching correctness remains unverified for that gain.

For new offline checks, [the generator](tasks.mjs) uses higher bits on those two tasks. [The verifier](check.mjs) checks that the traces exercise a successful fill-or-kill trade followed by a notional query and include minimum-headroom queries. To reproduce the original stream, use `gradeSubmission(task, code, { recordedTraces: true })`. The saved observations contain grades and call metadata only. The original submissions were unavailable for regrading, so all scores and decisions below use the original traces.

## Prospective paired results (`trials/stateful-structures`)

Plan [`plan.json`](trials/stateful-structures/plan.json) (`planHash: fc781a1501bcc83cde3c5317e8477f40218cf526266859bd8a0ba3ddc32a4e0b`) scheduled **96 jobs** (**145 total OpenRouter calls**, **$0.243885 USD** total spend vs. `$0.42` budget). Primary comparison: `naive-refinement-fuzz` vs. `adversarial-hand-tests`.

| Model (Pinned Route) | Arm | Turn-1 Passes / 8 | Final Passes / 8 | Calls | Triggered / Missed on Fail | **Triggered on Pass** | **Rescues / Spoils** | Cutoffs | Gain / Loss vs `adversarial` | Total USD | Cost / Pass | Decision |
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

### Interpreting the results

- **Repair triggers.** The fuzzing gate triggered on 0/19 first submissions that passed the recorded grader, versus 14/24 with hand tests. It triggered on all 12 non-cutoff first submissions that failed, and 7 subsequently passed. The hand-test arm recovered 2 passes and lost 2. These counts measure agreement with the grader. For example, Tencent’s first order book passed the functional checks and failed the timing check. The trigger alone cannot establish that a fuzzer found a functional defect.
- **Cost.** Pooled cost per pass fell 43.2% ($0.004136 to $0.002346). The fuzzing arm used 44 calls versus 53 for hand tests.
- **Decision rule.** Tencent and DeepSeek met the preregistered thresholds on the original traces. Recheck matching and headroom on fresh submissions before relying on those grades. The [registry](../../trials/decisions.mjs) classifies Ember and Mistral as `harmful` because each had one loss and no valid gain. The [plan](trials/stateful-structures/plan.json) calls for retirement in that case. The scorecard records `hold` for both, a deviation from that rule.

## Limitations

- Evaluates self-contained synchronous stateful data structures where a 15–30 line `O(N)` reference model is directly expressible from the contract; tasks dominated by external I/O, UI layout, or unspecified heuristics do not admit a trivial `NaiveModel`.
- Caps repair at 1 turn (`turns <= 2`) and single repeat (`repeats: 1`) across 8 tasks per model and arm.

## Offline reproduction

Run from the repository root with zero network access:

```sh
node research/interventions/refinement-model-fuzzing/check.mjs
node research/interventions/refinement-model-fuzzing/analyze.mjs
node research/trials/registry.mjs
```
