# Executed T.Y. Chen metamorphic relation fuzzing for oracle-free optimization engines

**Advance Mistral 5 Nano to a shared-draft replication. Hold Ember 1.1, HY4.1 Flash and DeepSeek V4.1.** Across 96 jobs (227 calls, $0.137226), metamorphic fuzzing passed 29/32, random bounds checks 26/32 and hand-written tests 25/32. The arms started with independently sampled drafts. Metamorphic fuzzing retained all 29 initial passes and rescued no failing drafts. Each other arm lost one passing draft on Call 3. Hand-written tests lost two more on Call 2.

## Four catalog questions

1. **What failure did we observe, and where is the evidence?**
   In [`refinement-model-fuzzing`](../refinement-model-fuzzing/README.md), writing a 15–30 line $O(N)$ brute-force `NaiveModel` inside `runTests` cut false-alarm gate triggers from 14/24 to 0/19 on stateful data structures. However, on combinatorial tree crashing, Pareto shuttle dispatch, $s$-$t$ min-cut voltage partitioning, and multi-constraint refueling/routing tasks, an inline brute-force oracle either scales exponentially ($O(2^N)$) or duplicates the solver's own algorithmic complexity. Meanwhile, an earlier unexecuted static-review reminder ([`metamorphic-verification`](../metamorphic-verification/README.md)) hit a 4/4 calibration ceiling without executing generated code. In [`observations.json`](trials/oracle-free-engines/observations.json), standard hand-computed unit tests (`hand-unit-gate`) triggered **11 false alarms across 27 passing Call-1 builds**, **4 Call-2/Call-3 length cutoffs** as models struggled to hand-solve multi-step DP examples, and **3 spoils** (`27/32` Call-1 passes degraded to `25/32` final passes at `$0.064117`). A naive 100-input random fuzzer checking only non-crash and analytical feasibility bounds (`random-bounds-fuzz`) eliminated length cutoffs (`0/32`) and cut spend by 42.4%, **but** still missed feasibility-preserving suboptimal heuristics (`2` escaped defects) and spoiled `1` passing build via an over-tight analytical upper-bound assertion (`Mistral 5 Nano` on `desk-switch-arbitrage-walk`).

2. **Which concept might explain the failure? (Source vs. analogy)**
   - **Formal source:** T. Y. Chen, S. C. Cheung & S. M. Yiu (1998), *"Metamorphic Testing: A New Approach for Generating Next Test Cases"* (Technical Report HKUST-CS98-01; [Chen et al. 2018, *ACM Computing Surveys* 51(1), Article 4](https://doi.org/10.1145/3143561)), and Sergio Segura et al. (2016), *"A Survey on Metamorphic Testing"* ([*IEEE TSE* 42(9), 805–824](https://doi.org/10.1109/TSE.2016.2532875)).
   - **What the trial measures.** The [prompt](prompts.mjs) asks for 100 seeded inputs and three relations per input. The [grader](grader.mjs) executes the generated tests. It does not count how many pairs or relations they exercise. A solver can satisfy the tested symmetries while interpreting a boundary condition differently from the reference.

3. **What exactly changes for the agent, at what moment, and what stays fixed?**
   - **Decoupled post-build finish gate ([`prompts.mjs`](prompts.mjs), [`grader.mjs`](grader.mjs)):**
     1. **Call 1.** Each arm independently generates `function solve(instance)` from the same prompt.
     2. **Call 2 (arm-specific standalone verification harness):** Synthesizes `function runTests(solve)`—either hand-computed unit assertions (`hand-unit-gate`), 5 unit tests + a seeded 100-input random feasibility/bounds fuzzer (`random-bounds-fuzz`), or 5 unit tests + a seeded 100-input random metamorphic fuzzer testing `MR1`, `MR2`, and `MR3` and throwing `{ mr, x, tx, y, ty }` on violation (`metamorphic-relation-fuzz`).
     3. **Host `node:vm` gate (`800ms` timeout) & conditional Call 3:** Executes `runTests(solve)` locally; only if `runTests` throws does Call 3 receive the thrown error/counterexample for 1 repair turn.
   - **What stays fixed:** Identical 8 optimization specifications ([`tasks.mjs`](tasks.mjs)), pinned OpenRouter routes (`allow_fallbacks: false`), temperature `0.2`, `max_tokens: 24000`, `effort: "none"` on `tencent/hy4.1-flash`, fenced JS extraction, and hidden grading against reference solvers cross-verified offline in [`check.mjs`](check.mjs) against 200 small-$N$ exhaustive brute-force enumerations (plus offline proof that all 8 tasks' suboptimal decoys pass 100 random bounds checks while violating `MR1`/`MR2`/`MR3`).

4. **What improvement did we predict, and where can the intervention cause harm?**
   - **Predicted gain:** Zero co-synthesis length cutoffs, lower false-alarm spoilage than hand-computed expectations or ad-hoc analytical bounds, higher catch sensitivity on greedy/incomplete-Pareto heuristics than `random-bounds-fuzz`, and lower cost per pass.
   - **Potential & observed boundary limits:** If an agent writes an invalid metamorphic transformation `T(x)` (e.g. asserting invariance under a transformation that violates a domain constraint), `runTests` triggers a false alarm (`3/8` on Ember and `4/8` on HY4.1 Flash—though **0/7** triggered false alarms spoiled a passing build under `metamorphic-relation-fuzz`). Conversely, self-consistent specification omissions escape all three algebraic MRs.

## Prospective paired results (`trials/oracle-free-engines`)

Frozen plan [`plan.json`](trials/oracle-free-engines/plan.json) (`planHash: 6a88bdb7c50ad60634da75602cc30425ce56c12e623230617b2929a3c6c78ccd`) registered `primary: ["random-bounds-fuzz", "metamorphic-relation-fuzz"]` with [`decisions.mjs`](../../trials/decisions.mjs) criteria (`minNetGains: 2`, `minImprovedTasks: 2`, `maxLosses: 1`, `maxCostPerPassRatio: 1.45`).

| Model (Pinned Route) | Arm | Call-1 Passes / 8 | Final Passes / 8 | Calls | True Catches / Escaped | False Alarms | **Rescues / Spoils** | Cutoffs | Gain / Loss vs `bounds` (`hand`) | Total USD | Cost / Pass (Ratio vs `bounds`) | Decision |
| --- | --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | ---: | ---: | :---: |
| **Meta Muse Ember 1.1** (`meta`) | `hand-unit-gate` | 8 | 8 | 21 | 0 / 0 | 5 | 0 / 0 | 0 | 0 / 0 (—) | $0.017685 | $0.002211 (1.86×) | — |
| | `random-bounds-fuzz` | 7 | 8 | 18 | 1 / 0 | 1 | 1 / 0 | 0 | — (0 / 0) | **$0.009528** | **$0.001191** (1.00×) | — |
| | `metamorphic-relation-fuzz` | 8 | 8 | 19 | 0 / 0 | 3 | 0 / 0 | 0 | 0 / 0 (0 / 0) | $0.009557 | $0.001195 (1.00×) | **hold** |
| **Tencent HY4.1 Flash** (`tencent/fp8`, `none`) | `hand-unit-gate` | 5 | 4 | 23 | 3 / 0 | 4 | 0 / **1** | 1 | 0 / 1 (—) | $0.011121 | $0.002780 (2.95×) | — |
| | `random-bounds-fuzz` | 5 | 5 | 23 | 3 / 0 | 4 | 0 / 0 | 0 | — (+1 / 0) | $0.004706 | $0.000941 (1.00×) | — |
| | `metamorphic-relation-fuzz` | 6 | **6** | **22** | 2 / 0 | 4 | 0 / **0** | 0 | **+1 / 0** (**+2 / 0**) | **$0.004666** | **$0.000778** (**0.83×**) | **hold** |
| **DeepSeek V4.1 Flash** (`pareto-inference/fp8`) | `hand-unit-gate` | 7 | 6 | 16 | 0 / 0 | 0 | 0 / **1** | 2 | 0 / 1 (—) | $0.022817 | $0.003803 (1.69×) | — |
| | `random-bounds-fuzz` | 7 | **7** | 16 | 0 / 1 | 0 | 0 / 0 | 0 | — (+1 / 0) | $0.015769 | $0.002253 (1.00×) | — |
| | `metamorphic-relation-fuzz` | 7 | **7** | 16 | 0 / 1 | **0** | 0 / **0** | 0 | 0 / 0 (+1 / 0) | **$0.013820** | **$0.001974** (**0.88×**) | **hold** |
| **Mistral 5 Nano** (`mistral/contributor`) | `hand-unit-gate` | 7 | 7 | 19 | 1 / 0 | 2 | 1 / **1** | 1 | +1 / 0 (—) | $0.012494 | $0.001785 (1.55×) | — |
| | `random-bounds-fuzz` | 6 | 6 | 18 | 1 / 1 | 1 | 1 / **1** | 0 | — (0 / 1) | **$0.006915** | $0.001153 (1.00×) | — |
| | `metamorphic-relation-fuzz` | 8 | **8** | **16** | 0 / 0 | **0** | 0 / **0** | 0 | **+2 / 0** (+1 / 0) | $0.008146 | **$0.001018** (**0.88×**) | **advance** |
| **Pooled (All 4 Models)** | `hand-unit-gate` | 27 / 32 | 25 / 32 (78.1%) | 79 | 4 / 0 | 11 | 1 / **3** | 4 | 1 / 2 (—) | $0.064117 | $0.002565 (1.81×) | — |
| | `random-bounds-fuzz` | 25 / 32 | 26 / 32 (81.3%) | 75 | 5 / 2 | 6 | 2 / 1 | **0** | — (+2 / 1) | $0.036919 | $0.001420 (1.00×) | — |
| | `metamorphic-relation-fuzz` | 29 / 32 | **29 / 32 (90.6%)** | **73** | 2 / 1 | 7 | 0 / **0** | **0** | **+3 / 0** (**+4 / 0**) | **$0.036190** | **$0.001248** (**0.88×**) | **1 advance, 3 hold** |

### Mechanism decomposition & theoretical boundaries

1. **Cutoffs and cost.** The table counts every lost Call-1 pass as a spoil, including cutoffs before the gate runs. Hand-written tests had three Call-2 cutoffs (HY4.1 and DeepSeek) and one Call-3 cutoff (Mistral). Two Call-2 cutoffs and the Call-3 cutoff lost passing drafts. Neither fuzzing arm had a cutoff. Compared with hand-written tests, metamorphic fuzzing saved 43.6% in total spend and 51.3% per pass.
2. **Mistral’s two gains.** Both arms passed Call 1 on `desk-switch-arbitrage-walk`, then the bounds arm lost its pass on Call 3. On `cloud-lease-breakfee-cover`, the bounds draft already missed 66/120 cases on Call 1 and never triggered a repair. The metamorphic draft passed immediately. Mistral met the advancement threshold (6/8 to 8/8 at 0.88× cost per pass), but comparing the gates requires a replication with shared drafts.
3. **Refueling ambiguity.** The [prompt](tasks-b.mjs) asks for at least `minArrivalFuel` on arrival. The reference allows a purchase at the destination to satisfy that minimum. Disabling purchases there changes 25 of the 120 seeded answers. All three DeepSeek drafts missed 25 cases on Call 1. The counts are consistent with an arrival-only interpretation, but they cannot identify which cases failed or why. The hand-test arm then cut off on Call 2. Specify when the minimum applies before replication.

## Limitations and offline reproduction

- Evaluates self-contained synchronous polynomial-time optimization engines (`repeats: 1`, 8 tasks, max 1 repair call) with exact invariant/equivariant/monotonic domain laws. Because Call 1 ran independently per arm at `temperature: 0.2`, Call-1 sampling variance (`25/32` vs. `29/32`) partially confounded final pass counts despite identical Call-1 prompts; future finish-gate trials should share a single frozen Call-1 artifact per `(model, task, repeat)` across verification arms.
- Run offline verification (including 200 small-$N$ exhaustive brute-force oracle proofs) from the repository root with zero network access:

```sh
node research/interventions/executed-metamorphic-fuzz/check.mjs
node research/interventions/executed-metamorphic-fuzz/analyze.mjs
node research/trials/registry.mjs
```
