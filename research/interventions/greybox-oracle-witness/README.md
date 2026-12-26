# Grey-box branch-targeted reference-oracle witness

## 1. What failure did we observe, and where is the evidence?

Prior post-build witness trials in `@pathguided/modulator` exposed an apparent precision-vs-reachability tradeoff between white-box probe witnesses and black-box reference-oracle fuzzers:

1. **Shipped white-box 3-probe witnesses (`--witness self`) hallucinate expected outputs and spoil valid optimized builds:** In [`clean-room-oracle-fuzz`](../clean-room-oracle-fuzz/README.md) (`trials/post-build-witness`), `code-visible-3probe-witness` caught `33/36` bugs (`41/48` total passes) because seeing `CandidateImpl` exposed internal branch conditions, **but** hand-calculated probe assertions triggered false alarms on **`5/12 = 41.7%`** of valid optimized controls. Replicated here on 4 fresh `<35ms` non-standard valid controls, `code-visible-3probe-witness` triggered false alarms on **`11/16 = 68.8%`** of valid runs and **spoiled `3/16 = 18.8%`** of already-correct implementations during unnecessary Call-2 repairs.
2. **Black-box reference-oracle fuzzing eliminates hand-calculated false alarms (`8.3%` -> `6.3%`) but fails to reach narrow internal branch guards:** Blinding the witness to `CandidateImpl` in [`clean-room-oracle-fuzz`](../clean-room-oracle-fuzz/README.md) dropped overall passes from `41/48` to `30/48` (`4/4` `retire`) because uniform random traces missed compound state transitions such as stale lazy-heap lease expiry (`0/4` triggers). Replicated here, `blind-random-oracle-witness` cut false alarms to `1/16 = 6.3%` (`0/16` spoils) but triggered **`0/4`** times on `dag-critical-path-memo-bug` (stale downstream cache after edge removal) and **`0/4`** times on `wrapped-ring-quantile-bug` (ring wraparound before `resizeLimit` shrink).

## 2. Which concept explains the failure?

- **Grey-Box Branch-Guided Fuzzing** — Marcel Böhme, Van-Thuan Pham, and Abhik Roychoudhury (*Coverage-based Greybox Fuzzing as Markov Chain*, *ACM CCS*, 2016, pp. 1032–1043, https://doi.org/10.1145/2976749.2978428): Under a Markov-chain model of state exploration, uniform black-box input sampling spends exponential budget in high-density transition basins and misses low-probability guard transitions; inspecting program structure to steer inputs directly toward uncovered transitions overcomes the reachability bottleneck.
- **Data Representation Refinement & Differential Oracles** — C.A.R. Hoare (*Proof of Correctness of Data Representations*, *Acta Informatica* 1:271–281, 1972, https://doi.org/10.1007/BF00289507), Leslie Lamport (*The Temporal Logic of Actions*, *ACM TOPLAS* 16(3):872–923, 1994, https://doi.org/10.1145/177492.177726), and William M. McKeeman (*Differential Testing for Software*, *Digital Technical Journal* 10(1):100–107, 1998): Separating **input selection** (which may inspect `CandidateImpl`) from **output adjudication** (delegated exclusively to an unoptimized specification model `NaiveOracle` with zero hand-computed literals) removes mental-execution arithmetic errors without sacrificing white-box path visibility.
- **Analogy vs. evidence:** Grey-box fuzzing and differential refinement motivate giving Call 1 read access to `CandidateImpl` strictly for sequence design while enforcing `NaiveOracle` differential assertions, but seeing buggy implementation code could still contaminate `NaiveOracle` synthesis on non-reasoning routes. Prospective paired testing against both `code-visible-3probe-witness` and `blind-random-oracle-witness` is required.

## 3. What changes for the agent, at what moment, and what stays fixed?

At the **post-build witness gate** (evaluating 12 fixed single-class JavaScript stateful builds `CandidateImpl` that already pass smoke unit tests: `8` subtle stateful/indexed `*-bug` builds and `4` valid `<35ms` non-standard `*-ok` controls, strictly disjoint from prior trials and scratch calibration):

- **`code-visible-3probe-witness` (shipped white-box baseline, `primary[0]`):** Call 1 inspects `(Spec, CandidateImpl)` and writes `function runWitness(Impl)` containing up to 3 deterministic counterexample probes with hand-computed assertions.
- **`blind-random-oracle-witness` (black-box differential oracle control):** Call 1 sees **only `(Spec, PublicSignature)`** (blinded to `CandidateImpl`) and writes a 15–35 line brute-force `NaiveOracle` plus `150` seeded `xorshift32` random operation traces inside `function runWitness(Impl)`.
- **`greybox-targeted-oracle-witness` (grey-box differential treatment, `primary[1]`):** Call 1 inspects `(Spec, CandidateImpl)` and writes one standalone `function runWitness(Impl)` containing:
  1. A 15–35 line unoptimized brute-force `class NaiveOracle` derived strictly from `Spec` (**zero hand-computed expected output literals allowed**), and
  2. **5 white-box branch-targeted multi-step operation sequences** aimed at concrete guards in `CandidateImpl` (lazy-deletion heaps, ring wraparound + resize, `_minFreq` jumps, downstream DAG memo invalidation, FEFO revoke/refund restoration) **plus `120` seeded `xorshift32` random sequences**, comparing every step exclusively against `NaiveOracle` and throwing the first concrete divergence JSON.
- **What stays fixed across all 3 arms:** All 12 comment-free candidate builds, the `node:vm` witness sandbox (`700ms` timeout), the arm-blind Call-2 repair rule and prompt (Call 2 runs **only** if `runWitness(CandidateImpl)` compiles and throws, receiving `(Spec, CandidateImpl, thrownDivergence)`), pinned OpenRouter routes (`allow_fallbacks: false`), minimum reasoning effort per route (`minimal` on Muse Ember 1.1 and Mistral 5 Nano; `none` on Tencent HY4.1 Flash and DeepSeek V4.1 Flash 1214), `temperature: 0`, `maxTokens: 24000`, and the two-gate independent grader (`200`-trace hidden specification oracle covering 100% of public methods + `<=160ms` large-`N` complexity benchmark, with the operation-count deviations documented below).

## 4. What improvement do we predict, and where could it cause harm?

- **Prediction:** `greybox-targeted-oracle-witness` will achieve `>=2` net task gains per model over `code-visible-3probe-witness` (`maxLosses: 1`, `maxCostPerPassRatio: 1.35`) and non-inferior passes against `blind-random-oracle-witness`, cutting false alarms and eliminating valid-build spoils while catching narrow internal guard defects missed by black-box random traces.
- **Where it could cause harm:**
  1. **White-box oracle contamination on zero-reasoning routes:** Showing `CandidateImpl` while asking for `NaiveOracle` can cause weaker or `effort: none` models to copy a flawed assumption or write an inaccurate `NaiveOracle` that misleads Call-2 repair.
  2. **Scope boundary:** Domains without a compact 15–35 line brute-force state oracle (parsers, wire codecs, external I/O adapters) require round-trip or metamorphic witnesses instead.

---

## Prospective trial results (`trials/greybox-post-build-witness`)

- **Frozen `planHash`:** `1f0014366146cdb91a20ea9d78fe71a9364892327f9385e66b045e9ea220247d`
- **Schedule:** 4 pinned models × 3 arms × 12 tasks (`8` `*-bug` + `4` `*-ok`) × 1 repeat = **144 jobs** (`236` total LLM calls, `0` cutoffs, `0` invalid replies)
- **Total spend:** **`$0.106408 USD`** (within `$0.38` budget)
- **Registered criteria (`greybox-targeted-oracle-witness` vs `code-visible-3probe-witness`):** `minNetGains: 2`, `minImprovedTasks: 2`, `maxLosses: 1`, `maxCostPerPassRatio: 1.35`, plus non-inferior passes against `blind-random-oracle-witness`

### Per-model paired scorecard

| Model (Pinned Provider) | `code-visible-3probe-witness` | `blind-random-oracle-witness` | `greybox-targeted-oracle-witness` | Primary Gains / Losses (vs `3probe`) | Gains / Losses vs `blind-oracle` | Cost / Pass (`3probe` -> `greybox`) | Decision |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `meta/muse-ember-1.1` (`meta`) | 10/12 (`83.3%`) | 9/12 (`75.0%`) | **11/12 (`91.7%`)** | `+1 / -0` | `+2 / -0` | `$0.00153` -> **`$0.00109` (`0.71x`)** | **`hold`** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | 8/12 (`66.7%`) | **9/12 (`75.0%`)** | 7/12 (`58.3%`) | `+1 / -2` | `+0 / -2` | `$0.00056` -> `$0.00087` (`1.57x`) | **`retire`** |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | 7/12 (`58.3%`) | 8/12 (`66.7%`) | **9/12 (`75.0%`)** | **`+2 / -0`** | `+1 / -0` | `$0.00090` -> `$0.00091` (`1.01x`) | **`advance`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | 10/12 (`83.3%`) | 9/12 (`75.0%`) | **12/12 (`100.0%`)** | **`+2 / -0`** | **`+3 / -0`** | `$0.00139` -> **`$0.00120` (`0.87x`)** | **`advance`** |
| **Pooled (48 jobs / arm)** | **35/48 (`72.9%`)** | **35/48 (`72.9%`)** | **39/48 (`81.3%`)** | **`+6 / -2` (`+4` net)** | **`+6 / -2` (`+4` net)** | **`$0.00114` -> `$0.00104` (`0.92x`)** | **2 `advance`, 1 `hold`, 1 `retire`** |

### Mechanistic witness diagnostics (32 buggy candidates + 16 valid optimized controls per arm)

| Arm | Callable Witnesses | Triggers on Bugs (`8` bugs × 4) | Bug Rescues (`8` bugs × 4) | False Alarms on Valid Controls (`4` ok × 4) | Valid Controls Spoiled (`4` ok × 4) | Cutoffs / Invalid | Total Calls | Total USD (`USD / pass`) |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `code-visible-3probe-witness` | **48/48 (`100.0%`)** | 26/32 (`81.3%`) | 22/32 (`68.8%`) | 11/16 (`68.8%`) | 3/16 (`18.8%`) | 0 / 0 | 85 | `$0.03992` (`$0.00114`) |
| `blind-random-oracle-witness` | **48/48 (`100.0%`)** | 23/32 (`71.9%`) | 19/32 (`59.4%`) | **1/16 (`6.3%`)** | **0/16 (`0.0%`)** | 0 / 0 | **72** | **`$0.02576` (`$0.00074`)** |
| `greybox-targeted-oracle-witness` | 47/48 (`97.9%`) | **29/32 (`90.6%`)** | **23/32 (`71.9%`)** | 2/16 (`12.5%`) | **0/16 (`0.0%`)** | 0 / 0 | 79 | `$0.04073` (`$0.00104`) |

### Key mechanistic findings

1. **Closing both halves of the reachability-precision gap:**
   - **False-alarm & spoilage elimination vs. shipped white-box 3-probe (`11/16 -> 2/16` false alarms; `3/16 -> 0/16` spoils):** `code-visible-3probe-witness` triggered false alarms on `68.8%` of valid optimized controls and corrupted **3 valid builds** (`xor-potential-dsu-graph-ok` on Muse Ember 1.1 and DeepSeek V4.1 Flash; `triple-fenwick-ramp-sum-ok` on HY4.1 Flash). Replacing hand-computed assertions with `NaiveOracle` cut false alarms **5.5×** (`12.5%`) and preserved **`16/16` (`100%`)** valid optimized builds across all 4 models.
   - **White-box guard reachability vs. black-box random oracle fuzzing (`23/32 -> 29/32` bug triggers):** In `dag-critical-path-memo-bug`, `removeDependency(beforeId, afterId)` deletes the edge and then starts invalidation at `beforeId`. The traversal can no longer follow that edge to clear cached results at `afterId` and its descendants. The blind witness triggered **0/4** times. The grey-box witness triggered **4/4** times and rescued 3/4 (Muse Ember, DeepSeek V4.1 and Mistral 5 Nano). On `Mistral 5 Nano`, `greybox-targeted-oracle-witness` hit **`12/12` (`100.0%`)**—also rescuing `wrapped-ring-quantile-bug` (`0/4` triggers on `blind-oracle`), `minfreq-jump-lfu-cache-bug`, and `fenced-slot-lease-pool-bug` at **`0.87x` (`-13.3%`) cost per pass**.
2. **Benchmark limits.** Five original workloads exceeded the operation caps in the task specifications. Counting setup, queries and updates, the rate limiter ran 57,500 of 50,000 allowed calls, the ring 45,782 of 45,000, the DAG 36,001 of 35,000, the cursor buffer 68,751 of 60,000 and the DSU 60,002 of 60,000. This contradicts the frozen plan’s description of the workloads. All 35 recorded failures occurred at the functional gate, before timing. The offline benchmarks now respect the caps. The original plan, measurements and scores remain unchanged.
3. **Why `meta/muse-ember-1.1` held (`10/12 -> 11/12`, `0.71x` cost/pass) and `tencent/hy4.1-flash` retired (`8/12 -> 7/12`):**
   - On `Muse Ember 1.1`, `greybox-targeted-oracle-witness` eliminated `code-visible-3probe-witness`'s `2/4` false alarms and `1` valid-control spoil while cutting cost per pass by **28.8%** (`$0.00153 -> $0.00109`), beating both controls (`11/12` vs `10/12` and `9/12`), but `+1` net gain falls one task short of the pre-registered `minNetGains: 2` bar (`hold`; 1 witness on `xor-potential-dsu-graph-ok` failed to compile cleanly and defaulted safely to 1-call pass).
   - On `Tencent HY4.1 Flash` (`effort: none`), `greybox-targeted-oracle-witness` actually triggered on `7/8` bugs via targeted sequences (and preserved `4/4` valid controls vs `3/4` on `visible-3probe`), **but** at zero reasoning effort HY4.1 wrote an inaccurate `NaiveOracle` on `partial-fill-auction-book-bug` (omitting matched sell volume from `openVolume`) and failed two Call-2 repairs (`minfreq-jump-lfu-cache-bug`, `dag-critical-path-memo-bug`). On `HY4.1 Flash`, black-box `blind-random-oracle-witness` scored highest (`9/12` at `$0.00040/pass`).

### Limitations & offline verification

- Single-class synchronous JavaScript stateful data structures (`12` tasks, `1` repeat per model/arm) that admit a 15–35 line brute-force `NaiveOracle`; streaming wire codecs and external I/O adapters are outside scope.
- Run the smoke checks, 2,400 hidden traces, reference fixes and corrected timing workloads offline. `check.mjs` counts public calls separately from the timed runs. `analyze.mjs` recomputes the scorecard from the original observations.

```bash
node research/interventions/greybox-oracle-witness/check.mjs
node research/interventions/greybox-oracle-witness/analyze.mjs
node research/trials/registry.mjs
```
