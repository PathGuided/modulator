# Does Aspvall-Plass-Tarjan iterative 2-SAT condensation with Sinz O(k) sequential-counter auxiliaries eliminate quadratic mutex blowups, auxiliary-index crashes, and SCC polarity inversions?

The original grader recorded **22/30 passes** with iterative 2-SAT and Sinz guidance, compared with 10/30 for direct prompts and 11/30 for advice. All three models met the advance threshold on those marks. The 90 calls cost $0.053405.

**Grading limitation.** The original grader could accept non-Boolean choices, missing or infeasible assignments and unearned optimum claims. The scheduler also put 5,200 jobs in one cell, exceeding the prompt limit of 5,000. The current grader checks Boolean witnesses, recomputes bottleneck costs and uses the 5,000-job limit. The logs retain marks and failure categories but omit the submitted code. We cannot regrade the original submissions or determine how the corrections would change the decisions. `analyze.mjs` reproduces the historical scores. `check.mjs` tests the revised grader with reference and deliberately flawed solutions.

## Four design questions

- **What failure did you observe, and where is the evidence?** On coupled binary configuration, dual-slot scheduling, RBAC Segregation-of-Duties, 2-layer via-free PCB routing, bottleneck min-max threshold, corridor/mirror orientation, dual-major dependency resolution, and enable-gated crossbar routing (`N <= 6,500` variables, `12,998`-literal implication chains, and `4,000–5,200`-element `atMostOne` groups), four possible failure modes are (1) expanding $k$-element `atMostOne` groups into $\binom{k}{2} \approx 1.2 \times 10^7$ pairwise clauses (`>1,500ms` timeout), (2) pre-allocating `adj` to `2 * baseVars` before creating `atMostOne` auxiliary variables and crashing with `Cannot read properties of undefined (reading 'push')`, (3) recursive Tarjan/Kosaraju DFS overflowing V8's `~10,400`-frame call stack on `12,998`-literal chains, and (4) inverting topological truth-assignment polarity (`comp[2*i] > comp[2*i + 1]` instead of `<` under sink-first Tarjan numbering). Disjoint 2-task calibration (`cal-2sat-cryo-qubit-coupler-v2` and `cal-2sat-maritime-two-berth-choice-v2`) scored `2/6` (`33.3%`) on `direct` and `1/6` (`16.7%`) on `advice` with `0` cutoffs across the three lower-cost [pinned OpenRouter routes](../../../docs/current-pinned-providers.md).
- **Which concept might explain the failure?** [Aspvall, Plass, & Tarjan (*Information Processing Letters* 1979)](https://doi.org/10.1016/0020-0190(79)90002-4) proved that 2-CNF satisfiability reduces in linear $O(|V| + |E|)$ time to strongly connected components over the skew-symmetric contrapositive implication graph (`(a OR b)` $\iff \neg a \to b \land \neg b \to a$), assigning each variable whichever literal lies downstream in the SCC condensation DAG (`comp[2*i] < comp[2*i + 1]` when Tarjan pops sinks `0, 1, ...` first). Combining APT condensation with [Carsten Sinz's (*CP* 2005)](https://doi.org/10.1007/11564751_73) sequential-counter prefix encoding compresses $k$-way `atMostOne` exclusions from $\Theta(k^2)$ to $3k - 5$ binary clauses over $k - 1$ auxiliary variables, preserving pure 2-SAT linear time.
- **What exactly changes for the agent, at what moment, and what stays fixed?** Each cell executes one independent single-turn synthesis call (`temperature: 0.2`, `reasoning.effort = "none"` and `max_tokens: 16384` on HY4.1 Flash and DeepSeek V4.1 Flash; `"minimal"` and `max_tokens: 32768` on Mistral 5 Nano) over identical task specifications:
  - `direct` (`primary[0]`): exact domain specification and exported JavaScript API.
  - `boolean-constraint-propagation-advice` (matched active control): appends a 33-word reminder to encode pairwise boolean choices and mutual-exclusion constraints as a 2-SAT implication graph and use linear-time strongly connected components to test satisfiability and extract a valid truth assignment without exponential backtracking.
  - `apt-iterative-implication-scc` (`primary[1]`): prescribes a concise (~210-word), schema-neutral 3-part invariant: (1) `pos(i) = 2*i`, `neg(i) = 2*i + 1`, `flip(lit) = lit ^ 1` with dual contrapositive edges for `(a OR b)`, `implies`, `force`, `mutex`, `xor`, and `equiv`, (2) Sinz $O(k)$ prefix-chain auxiliaries `P_0 .. P_{k-2}` (`3k - 5` clauses, forbidding $O(k^2)$ expansion), and (3) stack-safe iterative Tarjan SCC over flat `Int32Array` `head/to/next` lists sized to `V = 2 * totalVars` (including Sinz auxiliaries) with sink-first polarity `val[i] = comp[2*i] < comp[2*i + 1]`.
- **What improvement do you predict? Where could the same intervention cause harm?** Under registered `criteria` (`minNetGains: 2`, `minImprovedTasks: 2`, `maxLosses: 1`, `maxExtraUsdPerAttempt: 0.004`, `maxExtraMeanMs: 25000`) gated on non-inferiority against `boolean-constraint-propagation-advice`, we predicted large accuracy and cost-per-pass improvements across both non-reasoning and `minimal`-reasoning routes. The nearby reversal boundary is **width-$\ge 3$ positive disjunctions and higher-order cardinality constraints** (`(a OR b OR c)`, `atLeastOne` of size $\ge 3$, 3-coloring, or coupled `atMostK` with $K \ge 2$), which cross the P-vs-NP threshold into 3-SAT where 2-SAT implication graphs are incomplete and CDCL SAT / CP-SAT solvers are required.

## Prospective results (`implication-scc-and-atmostone-configuration`)

[Trial plan](trials/implication-scc-and-atmostone-configuration/plan.json) (`planHash: 2407117ffa155b71b20a2a6c2e82cde49e8d6e29d5ffeb193ecfd10131ed98b6`) evaluated 10 disjoint coupled 2-SAT + `atMostOne` tasks (`feature-flag-rollout-mutex-resolver`, `two-candidate-interval-slot-scheduler`, `rbac-toxic-permission-combination-auditor`, `pcb-two-layer-via-free-trace-router`, `datacenter-rack-anti-affinity-min-latency`, `street-one-way-orientation-reachability-lock`, `grid-laser-mirror-diagonal-orienter`, `package-dual-major-version-resolver`, `tournament-home-away-break-minimizer`, and `exact-one-and-at-most-one-mux-synthesizer`; `repeats: 1`, 90 calls, total spend `$0.053405` against a `$0.18` ceiling). See [anonymized observations](trials/implication-scc-and-atmostone-configuration/observations.json) and [scored results](trials/implication-scc-and-atmostone-configuration/result.json).

| Model (pinned provider) | `direct` (`primary[0]`) | `boolean-constraint-propagation-advice` | `apt-iterative-implication-scc` (`primary[1]`) | Timeouts + runtime/API errors (`dir / adv / apt`) | Paired $\Delta$ vs `direct` (vs `advice`) | Cost / pass (`direct -> apt`, ratio) | Decision |
| --- | ---: | ---: | ---: | :---: | :---: | --- | :---: |
| `tencent/hy4.1-flash` (`tencent/fp8`) | 0/10 | 0/10 | **2/10** | **`6 / 6 / 0`** | **`+2 / -0`** (`+2 / -0`) | `null -> $0.001512` (`-12.5%` arm USD) | **`advance`** |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | 3/10 | 3/10 | **10/10** | **`5 / 5 / 0`** | **`+7 / -0`** (`+7 / -0`) | $0.002023 -> $0.000581 (**`0.29x`**; **`0.37x` vs `advice`**) | **`advance`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | 7/10 | 8/10 | **10/10** | `0 / 0 / 0` | **`+3 / -0`** (`+2 / -0`) | $0.001414 -> $0.000855 (**`0.60x`**; **`0.73x` vs `advice`**) | **`advance`** |
| **Pooled (30 builds / arm)** | **10/30 (`33.3%`)** | **11/30 (`36.7%`)** | **22/30 (`73.3%`)** | **`11 / 11 / 0`** | **`+12 / -0`** (`+11 / -0`) | **$0.001942 -> $0.000790 (`0.41x`)** | **3 `advance` (`0` `hold`, `0` `retire`)** |

*(Above, "Timeouts + runtime/API errors" sums `quadraticMutexOrBacktrackTimeouts` + `runtimeOrApiErrors`: `1+5 / 2+4 / 0+0` on HY4.1 Flash and `2+3 / 4+1 / 0+0` on DeepSeek V4.1 Flash; `0` cutoffs and `0` stack overflows occurred under `apt-iterative-implication-scc` across all 30 builds.)*

### What the recorded failures show

- DeepSeek recorded two timeouts with direct prompts and four with advice. The guided arm recorded none. Pairwise expansion of large mutex groups could explain a timeout, as could backtracking.
- Mistral missed the scheduler with advice. Each job had two distinct slots, so the fixture provides no evidence about handling identical slots.
- HY4.1 Flash recorded five runtime or API errors with direct prompts, four with advice and none with the intervention. The guided arm still recorded four incorrect verdicts and four constraint violations. The error labels alone cannot identify an undersized adjacency array or reversed SCC polarity.

## Scope and limitations

- **2-CNF + `atMostOne` scope (`10` tasks, `repeats: 1`, `90` calls across 3 low-cost endpoints):** Linear-time SCC condensation applies strictly to binary clauses and `atMostOne` cardinality constraints. Positive clauses of width $\ge 3$ (`atLeastOne` of size $\ge 3$, 3-coloring, or general $k$-SAT) cannot be encoded in 2-CNF and require CDCL SAT or CP-SAT solvers.
- **Holdout gate:** Independent disjoint holdout trials are required before promoting `apt-iterative-implication-scc` into the active modulation profiles for `tencent/hy4.1-flash`, `deepseek/deepseek-v4.1-flash-1214`, and `mistralai/mistral-5-nano`.

## Offline verification

Run these commands from the repository root without API access:

```bash
node research/interventions/aspvall-plass-tarjan-2sat/check.mjs
node research/interventions/aspvall-plass-tarjan-2sat/analyze.mjs
```
