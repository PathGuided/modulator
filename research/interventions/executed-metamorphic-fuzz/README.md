# Executed T.Y. Chen metamorphic relation fuzzing for oracle-free optimization engines

**Advance `Mistral 5 Nano` (`6/8 → 8/8`, `+2 / 0` valid `F→P` gains over `random-bounds-fuzz` at `0.88×` cost/pass) to a shared-draft holdout replication; hold `Ember 1.1` (`8/8` ceiling), `HY4.1 Flash` (`5/8 → 6/8` vs. active control, `4/8 → 6/8` vs. `hand-unit-gate` at `0.28×` cost/pass), and `DeepSeek V4.1` (`7/8` tie vs. active control at `0.88×` cost/pass, `6/8 → 7/8` vs. `hand-unit-gate`).** Across 96 decoupled post-build finish-gate jobs ($0.137226 total, 227 calls, 0 invalid), executing 100 seeded random `(x, T(x))` pairs against three domain Metamorphic Relations (`MR1` invariance, `MR2` equivariance, `MR3` monotonicity) in `node:vm` reached **29/32 (90.6%)** passes ($0.036189, $0.001248/pass) versus **26/32 (81.3%)** for the matched 100-input `random-bounds-fuzz` active control ($0.036918, $0.001420/pass) and **25/32 (78.1%)** for `hand-unit-gate` ($0.064117, $0.002565/pass), eliminating all 4 manual-arithmetic length cutoffs and all Call-3 false-alarm spoils (`0` spoils vs. `1` under `random-bounds-fuzz` and `3` under `hand-unit-gate`).

## Four catalog questions

1. **What failure did we observe, and where is the evidence?**
   In [`refinement-model-fuzzing`](../refinement-model-fuzzing/README.md), writing a 15–30 line $O(N)$ brute-force `NaiveModel` inside `runTests` cut false-alarm gate triggers from 14/24 to 0/19 on stateful data structures. However, on combinatorial tree crashing, Pareto shuttle dispatch, $s$-$t$ min-cut voltage partitioning, and multi-constraint refueling/routing tasks, an inline brute-force oracle either scales exponentially ($O(2^N)$) or duplicates the solver's own algorithmic complexity. Meanwhile, an earlier unexecuted static-review reminder ([`metamorphic-verification`](../metamorphic-verification/README.md)) hit a 4/4 calibration ceiling without executing generated code. In [`observations.json`](trials/oracle-free-engines/observations.json), standard hand-computed unit tests (`hand-unit-gate`) triggered **11 false alarms across 27 passing Call-1 builds**, **4 Call-2/Call-3 length cutoffs** as models struggled to hand-solve multi-step DP examples, and **3 spoils** (`27/32` Call-1 passes degraded to `25/32` final passes at `$0.064117`). A naive 100-input random fuzzer checking only non-crash and analytical feasibility bounds (`random-bounds-fuzz`) eliminated length cutoffs (`0/32`) and cut spend by 42.4%, **but** still missed feasibility-preserving suboptimal heuristics (`2` escaped defects) and spoiled `1` passing build via an over-tight analytical upper-bound assertion (`Mistral 5 Nano` on `desk-switch-arbitrage-walk`).

2. **Which concept might explain the failure? (Source vs. analogy)**
   - **Formal source:** T. Y. Chen, S. C. Cheung & S. M. Yiu (1998), *"Metamorphic Testing: A New Approach for Generating Next Test Cases"* (Technical Report HKUST-CS98-01; [Chen et al. 2018, *ACM Computing Surveys* 51(1), Article 4](https://doi.org/10.1145/3143561)), and Sergio Segura et al. (2016), *"A Survey on Metamorphic Testing"* ([*IEEE TSE* 42(9), 805–824](https://doi.org/10.1109/TSE.2016.2532875)).
   - **Distinguishing evidence from analogy:** Unlike prose advice, [`grader.mjs`](grader.mjs) executes 100 seeded random `(x, T(x))` pairs in `node:vm` without an external oracle, checking exact algebraic properties of the optimal value function: permutation/relabeling invariance (`MR1`), positive cost-scaling or coordinate-shift equivariance (`MR2`), and monotonic constraint relaxation (`MR3`). Formal theory also predicts an exact **necessity-vs.-sufficiency boundary**: metamorphic relations are *necessary* conditions of the contract; any bug that implements the exact optimum of a **self-consistent sub-specification** preserving those symmetries will satisfy `MR1`, `MR2`, and `MR3` identically and escape detection.

3. **What exactly changes for the agent, at what moment, and what stays fixed?**
   - **Decoupled post-build finish gate ([`prompts.mjs`](prompts.mjs), [`grader.mjs`](grader.mjs)):**
     1. **Call 1 (byte-for-byte identical across all 3 arms):** Synthesizes ONLY `function solve(instance)`.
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
| | `random-bounds-fuzz` | 25 / 32 | 26 / 32 (81.3%) | 75 | 5 / 2 | 6 | 2 / 1 | **0** | — (+2 / 1) | $0.036918 | $0.001420 (1.00×) | — |
| | `metamorphic-relation-fuzz` | 29 / 32 | **29 / 32 (90.6%)** | **73** | 2 / 1 | 7 | 0 / **0** | **0** | **+3 / 0** (**+4 / 0**) | **$0.036189** | **$0.001248** (**0.88×**) | **1 advance, 3 hold** |

### Mechanism decomposition & theoretical boundaries

1. **Decoupled programmatic fuzzing eliminates manual-oracle cutoffs and cuts cost by 51.3%:** Under `hand-unit-gate`, Call 2 consumed heavy reasoning budget attempting to hand-compute multi-step DP answers, causing 4 length cutoffs (`1` HY4.1, `2` DeepSeek, `1` Mistral) and 3 spoils. Both decoupled programmatic fuzzers achieved **0/64 cutoffs** and cut total USD by **42.4%–43.6%**.
2. **Counterfactual Call-1 check on `Mistral 5 Nano` (`advance` to shared-draft holdout):** `Mistral 5 Nano` met every preregistered advancement criterion (`6/8 → 8/8`, `+2 / 0` valid `F→P` gains across `desk-switch-arbitrage-walk` and `cloud-lease-breakfee-cover`, `0.88×` cost/pass). However, recording `call1Pass` (before Call 2 diverges across arms) exposes an essential caveat: on `desk-switch-arbitrage-walk`, both arms passed Call 1 (`0` hidden fails), and `metamorphic-relation-fuzz` won by **preventing `random-bounds-fuzz`'s Call-2 false-alarm spoilage** (`P → F`), whereas on `cloud-lease-breakfee-cover`, `random-bounds-fuzz` drew a rare temperature-`0.2` Call-1 miss (`66/120` hidden fails, which `random-bounds-fuzz` indeed failed to detect) while `metamorphic-relation-fuzz` passed Call 1 directly (`0` Call-3 `F→P` rescues across the 32 `metamorphic-relation-fuzz` jobs; on `HY4.1 Flash`'s `rail-spur-shuttle-convoy`, Call 3 reduced hidden errors from `120/120` to `22/120` without reaching `0`). Before runtime promotion, replicate on frozen shared Call-1 drafts where all arms inspect identical defective candidates.
3. **In-silico demonstration of T.Y. Chen's necessity-vs.-sufficiency boundary:** Across all three arms, `DeepSeek V4.1` failed `station-entryfee-refueling-path` on the exact same `25/120` hidden instances (`0` gate triggers). Its Dijkstra solver checked `city === dst && fuel >= minArrivalFuel` only upon **arriving via a road** (omitting refueling *at* `dst`'s own station after arrival). Because *"shortest refueling path when destination stations are closed on arrival"* is a mathematically self-consistent optimization problem that is still node-relabeling invariant (`MR1`), cost-scaling equivariant (`MR2`), and monotonically non-increasing under road/tank relaxations (`MR3`), relational fuzzing alone cannot falsify it without at least one boundary witness exercising post-arrival refueling at `dst`.

## Limitations and offline reproduction

- Evaluates self-contained synchronous polynomial-time optimization engines (`repeats: 1`, 8 tasks, max 1 repair call) with exact invariant/equivariant/monotonic domain laws. Because Call 1 ran independently per arm at `temperature: 0.2`, Call-1 sampling variance (`25/32` vs. `29/32`) partially confounded final pass counts despite identical Call-1 prompts; future finish-gate trials should share a single frozen Call-1 artifact per `(model, task, repeat)` across verification arms.
- Run offline verification (including 200 small-$N$ exhaustive brute-force oracle proofs) from the repository root with zero network access:

```sh
node research/interventions/executed-metamorphic-fuzz/check.mjs
node research/interventions/executed-metamorphic-fuzz/analyze.mjs
node research/trials/registry.mjs
```
