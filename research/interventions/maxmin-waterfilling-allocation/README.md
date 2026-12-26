# Max-Min Fair Progressive Water-Filling Allocation

## 1. Observed Failure & Evidence

When synthesizing constrained resource-allocation, rationing, creditor-waterfall, quota-scheduling, and load-balancing engines—where a finite integer supply $S$ must be divided across $N$ participants subject to minimum floors $f_i$, weights $w_i$, individual ceilings $c_i$, hierarchical group ceilings $G_g$, and exact conservation $\sum x_i = \min(S, C_{\max})$—unguided models and generic prose invariant reminders exhibit three algorithmic failures:

1. **1-Pass / 2-Pass Clamping (`stranded_supply_conservation`):** Computing `Math.min(cap_i, floor_i + rem * w_i / sumW)` in one or two fixed passes strands excess supply whenever a second- or third-wave bottleneck saturates after absorbing first-wave spillover.
2. **Group-vs-Individual Bottleneck Misordering (`waterlevel_or_tiebreak_mismatch`):** Clamping individual ceilings before group ceilings (or vice versa) violates equalized marginal rates $(x^*_i - f_i)/w_i$ when a group cap freezes at a lower parametric water level $\alpha$ than any member's individual cap.
3. **Saturated Remainder Overflow & Vague-Warning Reasoning Cutoffs:** Awarding Hamilton largest-remainder `+1` integer units without filtering out newly saturated ($x_i = c_i$ or $\sum_{j \in g} x_j = G_g$) participants overflows ceilings, while prose warnings to *"never strand supply or exceed caps"* without an explicit convergence loop push mandatory-reasoning routes (`mistralai/mistral-5-nano`) into 32,000-token reasoning cutoffs.

In a strictly disjoint 2-task calibration (`cal-wf-irrigation-canals-v2`, `cal-wf-conference-grants-v2`), `direct` scored `4/6` (`66.7%`, `0/2` on `tencent/hy4.1-flash`) and prose `allocation-invariants-advice` dropped to `1/6` (`16.7%`, `1` cutoff on `mistralai/mistral-5-nano`). Unlike [`goldberg-exact-integer-basis`](../goldberg-exact-integer-basis/README.md) (which addressed single-pass `BigInt` rational rounding without multi-tier capacity freezes), this intervention targets the iterative multi-wave bottleneck-freezing algorithm itself.

## 2. Theoretical Concept & Source

- **Weighted Max-Min Fair Progressive Water-Filling:** Dimitri Bertsekas & Robert Gallager (1987), *Data Networks* (Prentice-Hall, §6.5.2, Flow Control and Max-Min Fairness). Raising a single parametric rate $\alpha$ across all active unconstrained flows and freezing each individual or aggregate link bottleneck in ascending order of remaining headroom-to-weight ratio converges in at most $N + |G|$ exact waves with zero stranded capacity and zero cap overflow.
- **Constrained Equal Awards & Rationing with Floors/Ceilings:** Hervé Moulin (2003), *Fair Division and Collective Welfare* (MIT Press, Ch. 2 & Ch. 6). Separates sub-floor shortage rationing ($S < \sum f_i$, equalizing awards under $[0, f_i]$) from above-floor weighted headroom growth ($S \ge \sum f_i$).
- **Analogy vs. Evidence:** Continuous network water-filling guarantees exact real-valued conservation and bottleneck optimality; combining it in prompt guidance with unsaturated-only largest-remainder integer rounding is tested empirically in `trials/progressive-capped-fair-allocation/`.

## 3. Exact Runtime Change & Controls

All three arms execute as single-call JavaScript synthesis (`temperature = 0.2`, `maxTokens = 32000`, `allow_fallbacks: false`) across the three lower-cost pinned OpenRouter endpoints (`tencent/hy4.1-flash` at `effort = none`, `deepseek/deepseek-v4.1-flash-1214` at `effort = none`, and `mistralai/mistral-5-nano` at mandatory `effort = minimal`). The declarative domain specification, function signature, and single-realm `node:vm` axiom-and-cascade verifier (`timeout = 500ms`) stay fixed:

- `direct` (`primary[0]` baseline): Declarative specification and exported signature only (zero algorithm-name spoilers).
- `allocation-invariants-advice` (matched-attention prose control): Appends *"Ensure total allocated units equal available supply up to total capacity without stranding unused budget, never exceed any individual or group cap, respect minimum floors, and break remainder ties deterministically."*
- `progressive-waterfilling-loop` (`primary[1]` treatment): Prescribes (1) effective bound clamping and two-regime floor initialization (`S < sum(effFloor)` unit-weight `[0, effFloor_i]` rationing vs `S >= sum(effFloor)` weighted headroom), (2) a parametric bottleneck-ratio freezing loop (`alpha = Math.min(rem / sumW, min(indRem_i / w_i), min(grpRem_g / sumW_g))`) terminating in $\le N + |G|$ exact waves, and (3) `1e-9` integer snapping followed by largest-remainder `+1` distribution strictly among unsaturated (`intX_i < phaseCeil_i` and `grpIntSum[g] < groupCap[g]`) participants.

## 4. Prediction & Harm Regimes

- **Prediction:** `progressive-waterfilling-loop` will eliminate stranded supply on 4-to-5-wave cascade saturations and reduce reasoning-token cutoffs compared to both `direct` and `allocation-invariants-advice`.
- **Nearby Reversal / Harm Regime:** **Indivisible `0/1` knapsack or atomic all-or-nothing bundle allocations** (e.g., gang-scheduled multi-GPU jobs that cannot boot with fewer than `demand_i` GPUs). When utility below full demand is zero, progressive water-filling gives every large request a useless fractional/partial share instead of packing complete discrete bundles.

## Trial Results: `progressive-capped-fair-allocation`

Frozen plan hash: `8e8dcab5524148e767e3a6e9ef813716c9b4e6796678cb9162624c1e49e1af42` (`90` cells = `3` models $\times$ `3` arms $\times$ `10` tasks $\times$ `1` repeat; total spend **`$0.090852`** vs `$0.14` budget; `0` invalid outputs).

### Per-Model Paired Outcomes

**Grading limitation.** The original verifier compared serialized records. It could reject a correct allocation solely because the participant keys appeared in a different order. The reported GPU quota loss on Mistral drove its `retire` decision. The log retains failure categories without submissions, so we cannot separate order-only failures from wrong allocations or recompute verdicts for any route. The tables and offline analysis preserve the original marks. Confirm the findings with the corrected grader, which compares exact participant IDs and amounts in any order, before acting on them.

| Model (Pinned Route) | `direct` (`primary[0]`) | `allocation-invariants-advice` | `progressive-waterfilling-loop` (`primary[1]`) | Valid `F->P` Gains / Losses vs `direct` | Valid `F->P` Gains / Losses vs `advice` | Cost / Pass Ratio vs `direct` | Verdict |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `tencent/hy4.1-flash` (`tencent/fp8`, `effort=none`) | `2/10` (`$0.00201`) | `4/10` (`$0.00224`) | **`9/10`** (`$0.00257`) | **`+7 / -0` (`net +7`)** | **`+5 / -0` (`net +5`)** | **`0.28x`** (`0.51x` vs advice) | **`advance`** |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`, `effort=none`) | `6/10` (`$0.00456`) | `7/10` (`$0.00590`) | `7/10` (`$0.00437`) | `+2 / -1` (`net +1`) | `+2 / -2` (`net 0`) | `0.82x` (`0.74x` vs advice) | **`hold`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`, `effort=minimal`) | `8/10` (`2` cutoffs, `$0.02374`) | `7/10` (`3` cutoffs, `$0.02742`) | `8/10` (**`0` cutoffs**, `$0.01804`) | `+0 / -1`* (`+1` `C->P` rescue) | `+0 / -2`* (`+3` `C->P` rescues) | `0.76x` (`0.58x` vs advice) | **`retire`** |
| **Pooled (`30` pairs/arm)** | **`16/30` (`53.3%`)** | **`18/30` (`60.0%`)** | **`24/30` (`80.0%`)** | **`+9 / -2` (`+10` raw incl. `C->P`)** | **`+7 / -4` (`+10` raw incl. `C->P`)** | — | **`1 advance, 1 hold, 1 retire`** |

*\*Note on strict cutoff accounting (`mistralai/mistral-5-nano`):* `progressive-waterfilling-loop` matched `direct` on total passes (`8/10` vs `8/10`) and beat `allocation-invariants-advice` (`8/10` vs `7/10`) while eliminating **`100%` of 32k-token cutoffs** (`2 -> 0` vs `direct`, `3 -> 0` vs `advice`), cutting reasoning tokens by `27.8%` (`185,370 -> 133,758`, and `-38.3%` vs `advice`'s `216,958`) and cutting cost/pass to `0.76x` (`-31.6%` mean latency: `70.0s -> 47.8s`). Under `decisions.mjs`'s strict non-cutoff rule (`C -> P` rescues are excluded from `validGains`), `0` non-cutoff `F->P` gains against `1` `P->F` regression (a reported object-key insertion-order mismatch on `cloud-gpu-quota-allocator`) yields `retire` on `mistral-5-nano`.

### Failure-Mode & Cutoff Breakdown

| Model | Arm | Stranded Supply | Water-Level / Tie Mismatch | Runtime / API Error | `32k` Cutoffs (`C`) | Reasoning Tokens | Mean Latency |
| --- | --- | :---: | :---: | :---: | :---: | :---: | :---: |
| `tencent/hy4.1-flash` | `direct` / `advice` / `waterfill` | `3` / `4` / **`0`** | `3` / `2` / **`0`** | `2` / `0` / `1` | `0` / `0` / `0` | `0` / `0` / `0` | `6.4s` / `6.5s` / `6.4s` |
| `deepseek/deepseek-v4.1-flash-1214` | `direct` / `advice` / `waterfill` | `0` / `0` / `0` | `4` / `3` / `3` | `0` / `0` / `0` | `0` / `0` / `0` | `0` / `0` / `0` | `13.3s` / `16.0s` / **`9.6s`** |
| `mistralai/mistral-5-nano` | `direct` / `advice` / `waterfill` | `0` / `0` / `1` | `0` / `0` / `1` | `0` / `0` / `0` | `2` / `3` / **`0`** | `185k` / `217k` / **`134k`** | `70.0s` / `77.7s` / **`47.8s`** |

### Key Scientific Insights

1. **Zero Recorded Conservation or Water-Level Failures on `HY4.1 Flash` (`2/10 -> 9/10`, `0.28x` cost/pass):** Without CoT deliberation (`effort = none`), `HY4.1 Flash` defaulted to 1-pass or 2-pass `Math.min(cap, share)` clamping (`6` conservation/water-level failures on `direct`, `6` on `allocation-invariants-advice`). Supplying the parametric bottleneck-ratio loop $\alpha = \min(\text{rem}/\sum w, \min \text{indRem}_i/w_i, \min \text{grpRem}_g/\sum_{i\in g} w_i)$ reduced stranded-supply and water-level failures to **`0/10`** (its lone failure on `tax-rebate-pool-distributor` was a `const grpRem` reassignment `TypeError`).
2. **Vague Invariant Reminders Trigger CoT Cutoff Anxiety on `Mistral 5 Nano` (`2 -> 3` cutoffs on `advice`, `0` on `waterfill`):** Telling `Mistral 5 Nano` to conserve supply across all caps without giving the parametric loop increased 32,000-token reasoning cutoffs from `2/10` (`direct`) to `3/10` (`advice`, `$0.0274`). Providing the exact $\le N + |G|$-wave convergence loop eliminated every cutoff (`0/10`) and saved `$0.0094` (`34.2%`) over `advice`.

## Limitations

- Single-turn JavaScript synthesis over integer-supply problems with $N \le 20$ participants; does not cover linear-programming multi-commodity coupling where participants consume heterogeneous bundles of two or more resources simultaneously (Dominant Resource Fairness, Ghodsi et al. 2011).

## Offline Reproduction

```bash
node research/interventions/maxmin-waterfilling-allocation/check.mjs
node research/interventions/maxmin-waterfilling-allocation/analyze.mjs
node research/trials/registry.mjs
```
