# Selective guard and state-mutation deletion spiking

## 1. What failure did we observe, and where is the evidence?

In [`assay-spiking`](../assay-spiking/README.md) (`trials/greenfield-host-seams`, PR #424), injecting up to 12 syntactic micro-spikes (`<` $\leftrightarrow$ `<=`, `±1` offsets, `Math.floor` $\leftrightarrow$ `Math.ceil`, boolean flips, and guard bypasses) into greenfield `solve` functions at the self-test finish gate exposed two severe operational flaws:

1. **`0%` early 1-turn finish rate (`0/22` passing Turn-1 self-tests accepted in 1 turn):** Across all 62 passing Turn-1 `runTests(solve)` suites in [`assay-spiking`](../assay-spiking/README.md), `100%` left at least one of the 12 micro-spikes alive (`mean 4.66` surviving spikes). Benign or equivalent boundary shifts forced a paid Turn-2 LLM call on every already-passing `Muse Ember 1.1` build (`9/10` at `$0.0158` on `test-gate` -> `8/10` at `$0.0334` on `spiked-assay-gate`, `retire`).
2. **`0/22` spike-feedback rescues:** None of the 22 Turn-2 repairs triggered by surviving micro-spikes converted an oracle failure into an oracle pass (`17` `P -> P`, `5` `F -> F`). Whether that null rescue rate came from equivalent-mutant noise drowning out real gaps—or from a deeper structural limit of spiking an author's own same-session tests—remained untested.

## 2. Which concept explains the failure?

- **Industrial Arid-Node Suppression & Selective Mutation** — Goran Petrović and Marko Ivanković (*State of Mutation Testing at Google*, *ICSE-SEIP*, 2018, pp. 163–171, https://doi.org/10.1145/3183519.3183521): Production mutation testing suffers "equivalent-mutant fatigue" when relational boundary tweaks (`<` vs `<=`, `±1`) and *arid* AST nodes (defensive null/empty fast-paths, memo/cache read-through hits, logging) flood developers with unproductive survivors. Suppressing arid nodes and low-signal micro-mutants restricts feedback to actionable statement/branch deletions.
- **Statement & Guard-Deletion Dominance** — René Just, Bob Kurtz, and Paul Ammann (*Inferring Mutant Utility from Program Context*, *ISSTA*, 2017, https://doi.org/10.1145/3092703.3092732; A. Jefferson Offutt selective mutation): Deleting an entire non-arid domain guard (`if (cond) return/throw/continue`) or an entire effectful state transition (`host.evict*(...)`, `.delete(...)`, `balance -= ...`) produces high-dominance mutants that rarely preserve program semantics unless that branch or effect is completely unexercised by `runTests`.
- **Analogy vs. evidence:** Arid-suppressed guard/effect deletion predicts far fewer surviving mutants and genuine 1-turn early exits relative to 12-spike micro-spiking, **provided** vacuous Turn-1 `runTests` suites actually conceal implementation bugs in `solve` often enough to offset extra Turn-2 calls. Only prospective paired evaluation against both `noisy-micro-spiking` and `plain-test-gate` can test both links of that chain.

## 3. What changes for the agent, at what moment, and what stays fixed?

All three arms receive the **identical Turn-1 prompt** on 10 fresh pre-populated host-integration tasks (`22` hidden oracle vectors per task = `220` vectors total, strictly disjoint from `assay-spiking` and scratch calibration), where `solve(host, req)` operates directly on an already-populated `host` instance with warm unkeyed caches and half-open/open query seams, returning both `solve` and `runTests(solve)` in a single fenced ```js``` block:

- **`plain-test-gate` (standard 1-turn-when-green baseline):** Execute `runTests(solve)` in `node:vm`. If it passes, accept immediately in **1 turn**; if it throws, refuse once with the thrown error for Turn-2 repair.
- **`noisy-micro-spiking` (PR #424 12-spike baseline, `primary[0]`):** If `runTests(solve)` passes, run `generateNoisyMicroSpikes` (`<=12` spikes: blank control + `<`/`<=`/`±1`/`Math.floor`/boolean/guard micro-mutations). Accept in 1 turn iff `0` spikes survive; otherwise refuse once reporting surviving spiked lines for Turn-2 repair.
- **`google-selective-deletion-spiking` (ICSE-2018 arid-suppressed deletion spiker, `primary[1]`):** If `runTests(solve)` passes, run `generateSelectiveDeletionSpikes` in [`selective-spiker.mjs`](selective-spiker.mjs) (`<=4` spikes: `1` blank control + up to `3` spatially diversified non-arid domain guard-clause and effectful state-mutation deletions, suppressing all `<`/`<=`/`±1`/rounding tweaks, command-type dispatchers, null/empty fast paths, and cache-hit guards). Accept in 1 turn iff `0` deletion spikes survive; otherwise refuse once for Turn-2 repair.
- **What stays fixed across all 3 arms:** Pinned OpenRouter routes (`allow_fallbacks: false`), minimum reasoning effort per route (`minimal` on Muse Ember 1.1 and Mistral 5 Nano; `none` on Tencent HY4.1 Flash and DeepSeek V4.1 Flash 1214), `temperature: 0`, `maxTokens: 24000`, `node:vm` sandbox timeouts, and the 220-vector hidden grader inspecting both `solve`'s return value and post-run `host` state/caches.

## 4. What improvement do we predict, and where could it cause harm?

- **Prediction:** `google-selective-deletion-spiking` will cut surviving mutants per passing self-test below `noisy-micro-spiking`, unlock `>=3/10` 1-turn early exits, and either save `>=20%` cost per pass over `noisy-micro-spiking` at non-inferior accuracy (including `>= plain-test-gate.passes`) or gain `>=2` net passes over `noisy-micro-spiking`.
- **Where it could cause harm:**
  1. **Base-rate starvation when green `runTests` already implies green `solve`:** If Turn-1 implementations whose `runTests(solve)` passes are already `~98%+` oracle-correct, *any* surviving deletion spike triggers an unnecessary Turn-2 call purely to expand `runTests` coverage without improving `solve` pass rates above `plain-test-gate`.
  2. **Off-by-one blindness:** Suppressing `<` vs `<=` micro-spikes trades boundary-off-by-one sensitivity for lower false-alarm rates.

---

## Prospective trial results (`trials/selective-deletion-finish-gate`)

- **Frozen `planHash`:** `f1dc56282ee00377040b88df9ae5403ae1b3d06a0802226f1091b2d57d33a594`
- **Schedule:** 4 pinned models × 3 arms × 10 tasks × 1 repeat = **120 jobs** (`205` total LLM calls)
- **Total spend:** **`$0.186561 USD`** (within `$0.35` budget)

### Per-model paired scorecard (`primary`: `google-selective-deletion-spiking` vs `noisy-micro-spiking`, gated against `plain-test-gate`)

| Model (Pinned Provider) | `plain-test-gate` (`early 1-turn`) | `noisy-micro-spiking` (`early 1-turn`) | `google-selective-deletion-spiking` (`early 1-turn`) | Gains / Losses vs `noisy` | Gains / Losses vs `plain` | Cost / Pass (`plain` / `noisy` / `selective`) | Decision |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `meta/muse-ember-1.1` (`meta`) | **10/10** (`7`) | **10/10** (`2`) | **10/10** (`1`) | `+0 / -0` | `+0 / -0` | **`$0.00144`** / `$0.00229` / `$0.00240` | **`hold`** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | **7/10** (`0`) | 5/10 (`0`) | 6/10 (`1`, 2C) | `+2 / -1` | `+0 / -1` | **`$0.00141`** / `$0.00200` / `$0.00244` | **`hold`** |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | **10/10** (`5`) | **10/10** (`0`) | 9/10 (`1`) | `+0 / -1` | `+0 / -1` | **`$0.00097`** / `$0.00146` / `$0.00148` | **`retire`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | **10/10** (`10`) | **10/10** (`2`) | 9/10 (`4`) | `+0 / -1` | `+0 / -1` | **`$0.00129`** / `$0.00215` / `$0.00208` | **`retire`** |
| **Pooled (40 jobs / arm)** | **37/40 (`22` early)** | **35/40 (`4` early)** | **34/40 (`7` early)** | **`+2 / -3` (`-1` net)** | **`+0 / -3` (`-3` net)** | **`$0.00127` / `$0.00197` / `$0.00208`** | **2 `hold`, 2 `retire`** |

### Mechanistic finish-gate diagnostics (40 jobs per arm)

| Arm | Turn-1 Oracle Passes | Turn-1 `runTests` Green | Early 1-Turn Finishes (`Early / Green`) | Mean Surviving Spikes (`Green`) | Spike-Only Triggers on Valid Turn-1 `solve` | Spike-Feedback Rescues (`F -> P`) | Turn-2 Spoils (`P -> F`) | Total Calls | Total USD (`USD / pass`) |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `plain-test-gate` | **37/40** | 22/40 | **22/40 (`22/22 = 100.0%`)** | `0.00` | **0** | 0 | **0** | **58** | **`$0.04688` (`$0.00127`)** |
| `noisy-micro-spiking` | 36/40 | 21/40 | 4/40 (`4/21 = 19.0%`) | `3.33 / 12` | 17 | 0 | 1 | 76 | `$0.06899` (`$0.00197`) |
| `google-selective-deletion-spiking` | 33/40 | 22/40 | 7/40 (`7/22 = 31.8%`) | **`1.05 / 4`** | **14** | 0 | **0** | 71 | `$0.07070` (`$0.00208`) |

### Why same-session self-test spiking fails even after 3.2× mutant noise suppression

1. **The ICSE-2018 syntactic prediction held, cutting surviving spikes 3.2× (`3.33 -> 1.05`) and lifting early 1-turn exits from `19.0%` (`4/21`) to `31.8%` (`7/22`):**
   On `Mistral 5 Nano`, `google-selective-deletion-spiking` doubled early 1-turn exits (`2 -> 4`), cut mean surviving spikes from `3.00` to `0.78`, and trimmed total spend by `12.9%` (`$0.02152 -> $0.01874`, `3.2%` lower cost/pass) relative to `noisy-micro-spiking`, with **`0/14` spike-feedback spoils** on valid Turn-1 implementations across all models.
2. **Yet `plain-test-gate` dominated both spiking arms on every model (`37/40` passes at `$0.00127/pass` vs `35/40` at `$0.00197` and `34/40` at `$0.00208`) with most implementations already correct on Turn 1.**
   - **When `runTests(solve)` passed on Turn 1 (`65/120` jobs across all arms), `64/65` (`98.5%`) of Turn-1 `solve` implementations ALREADY passed all 22 hidden oracle vectors!** Only **`1/65` (`1.5%`)** had a vacuous self-test concealing a buggy `solve` (`Mistral 5 Nano` on `royalty-waterfall-ledger` in `google-selective-deletion-spiking`, where `1/4` deletion spikes survived, triggered Turn 2, and remained `F -> F`).
   - **Of the 53 failed Turn-1 self-test gates that reached Turn 2, 42 (79.2%) already passed all 22 oracle vectors.** Two other jobs had `turn1SelfTestOk: false` because HY4.1 Flash hit the length limit on `margin-collateral-vault` and `saas-seat-proration`. Both stopped after one call. Across all 120 jobs, 106 (88.3%) passed the oracle on Turn 1.
3. **`0/54` combined spike-feedback rescues across two prospective studies (`240` jobs):**
   Combining [`assay-spiking`](../assay-spiking/README.md) (`0/22` `F -> P` rescues from spike feedback) and `selective-guard-spiking` (`0/17` in `noisy-micro-spiking` + `0/15` in `google-selective-deletion-spiking` = `0/32`; the single `F -> P` rescue on `HY4.1 Flash` `clinical-trial-cohort` followed a Turn-1 self-test throw with `0` spikes run), **same-session mutation spiking has yielded `0/54` (`0.0%`) oracle rescues** while inflating finish-gate token spend by `47%–51%` over `plain-test-gate`. Note also that independent Turn-1 draws across arms (`temperature: 0` provider variance) accounted for the Turn-1 baseline difference (`37` vs `36` vs `33`, including 2 Turn-1 `C -> C` length cutoffs on `HY4.1 Flash` and 1 Turn-1 `F -> F` each on `DeepSeek` and `Mistral` `royalty-waterfall-ledger`).
4. **Portfolio implication:** Rather than spiking hand-authored unit assertions at finish (`retire`/`hold`), verify stateful greenfield builds post-build with [`greybox-oracle-witness`](../greybox-oracle-witness/README.md), which replaces hand-computed test literals with a `Spec`-derived `NaiveOracle`.

### Limitations & offline verification

- Single-module JavaScript tasks integrating with pre-populated in-memory host classes (`10` tasks, `1` repeat per model/arm = `120` jobs). Independent Turn-1 calls per arm introduce small Turn-1 draw variance even at `temperature: 0`.
- Reproduce all spiker non-vacuity and arid-suppression assertions, all 220 hidden host-integration oracle vectors, pre-registered `planHash`, provider pins, and scorecard checks offline without API keys:

```bash
node research/interventions/selective-guard-spiking/check.mjs
node research/interventions/selective-guard-spiking/analyze.mjs
node research/trials/registry.mjs
```
