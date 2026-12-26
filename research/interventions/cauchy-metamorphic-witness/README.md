# Cauchy Boundary-Anchored Metamorphic Witness (`cauchy-metamorphic-witness`)

## 1. What failure did you observe, and where is the evidence?

In [`executed-metamorphic-fuzz`](../executed-metamorphic-fuzz/README.md) (PR #447), runtime metamorphic relation (MR) fuzzing lifted pass rates to `29/32` (`90.6%`) with `0` false-alarm spoils, yet exposed two structural questions:

1. **The Homogeneous-MR Boundary Blind Spot:** On `station-entryfee-refueling-path`, DeepSeek V4.1 implemented a self-consistent sub-specification (omitting refueling *at* the destination node upon arrival). That buggy solver obeyed every homogeneous algebraic relation identically—node permutation invariance (`MR1`), positive cost scaling equivariance (`MR2`: $f(k \cdot x) = k \cdot f(x)$), and edge-addition monotonicity (`MR3`)—allowing it to pass 100 random metamorphic pairs unchallenged.
2. **Call-1 Draft Variance in Multi-Turn Trials:** When each arm synthesizes its own Call-1 candidate before running a Call-2 verification gate, Call-1 sampling variance partially confounds measurement of the gate's pure causal rescue versus false-alarm spoilage rate.

## 2. Which concept might explain the failure?

In differential and functional equation theory (**Augustin-Louis Cauchy, 1821**, *Cours d'Analyse* / initial-boundary value uniqueness) paired with metamorphic software testing (**T. Y. Chen, S. C. Cheung & S. M. Yiu, 1998**, HKUST-CS98-01), a homogeneous differential or relational operator $\mathcal{D}(f) = 0$ defines an entire *family* of solutions rather than a unique function. Uniqueness holds if and only if the relational law is anchored by **Boundary Conditions** $f(\partial\Omega) = g_0$ on the degenerate boundary of the domain.

- **Analogy vs. empirical evidence:** The mathematical analogy is exact for homogeneous functional equations ($f(k \cdot x) = k \cdot f(x)$ admits any positively homogeneous sub-specification, including $f \equiv 0$ or omitting terminal/singleton clauses). Whether coding agents benefit from pairing strictly degenerate $N \in \{0, 1\}$ base-case boundary assertions (where expected values require **zero multi-step mental DP arithmetic**, avoiding hand-computed oracle hallucinations) with 100-input seeded MR induction (`N = 1 -> N = 15`) must be tested prospectively on **frozen shared candidate builds `C0`**.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

All three arms receive the **exact same 12 frozen shared candidate builds `C0`** (`0` Call-1 draft variance across arms), stratified into three offline-verified buckets of 4 tasks (cross-checked against 240 exhaustive small-$N$ brute-force proofs in [`check.mjs`](./check.mjs)):
- **4 `inductive-buggy` `C0` builds** (`capped-voucher-hop-walk`, `dual-line-color-setup`, `adjacent-ingot-fusion`, `ray-depot-batch-dispatch`): pass all $N \in \{0, 1\}$ degenerate boundary cases, fail multi-step DP/graph transitions, and violate homogeneous MRs.
- **4 `homogeneous-subspec-buggy` `C0` builds** (`terminal-charger-checkout`, `mandatory-portfolio-retainer`, `self-loop-transit-walk`, `singleton-sensor-span-cover`): mathematically proven in `check.mjs` to satisfy homogeneous `MR1`/`MR2`/`MR3` across 60 random transformed pairs with zero violations while omitting a terminal/empty/self-loop/singleton clause detectable at $N \in \{0, 1\}$.
- **4 `valid-control` `C0` builds** (`bipartite-activation-matching`, `tree-distance2-independent-set`, `two-day-cooldown-trading`, `dag-bounded-penalty-skips`): 100%-optimal solvers testing false-alarm triggers and Call-2 spoilage.

Across all arms, temperature (`0.2`), `max_tokens` (`24000`), reasoning effort (`none` on Tencent HY4.1 Flash, `low` on DeepSeek V4.1, `minimal` on Mistral 5 Nano), the `node:vm` sandbox (`800ms` timeout), and the conditional Call-2 repair prompt stay fixed. Only the Call-1 `runWitness(solve)` specification changes:
- `multistep-hand-witness`: 3 multi-element ($N \ge 3$) hand-computed counterexample probes.
- `pure-homogeneous-mr-witness` (`primary[0]`): 100-input seeded random generator checking ONLY homogeneous relational equations `solve(T(x)) === g(solve(x))` with zero hardcoded literal expected outputs.
- `cauchy-anchored-mr-witness` (`primary[1]`): **(a) 4 strictly degenerate $N \in \{0, 1\}$ single-element/empty boundary-condition assertions** (forbidding hand-computed expectations for $N \ge 2$) **PLUS (b) a 100-input seeded random `MR1`/`MR2`/`MR3` fuzzer**.

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Predicted improvement:** `cauchy-anchored-mr-witness` will catch `homogeneous-subspec-buggy` `C0` builds that slip past `pure-homogeneous-mr-witness`, while keeping `0` multi-step arithmetic false alarms on `valid-control` `C0` builds.
- **Potential harm:** Even at $N \in \{0, 1\}$, misreading a tricky degenerate clause could trigger a false alarm on a `valid-control` build; conversely, asking non-reasoning models to co-synthesize both 4 boundary anchors and 3 MRs in one harness could dilute MR generator coverage on `inductive-buggy` builds.

---

## Trial `shared-c0-witnesses`: Prospective Results

- **Pre-registered planHash:** `504185e85d6e34ba7ee343b5578aa07e2448a0ddff9adfc5e49b3f4d6a9d9e87`
- **Total trial spend:** `$0.1261` / `$0.36` budget across `108` jobs (`3` pinned endpoints × `3` arms × `12` shared-`C0` tasks; `meta/muse-ember-1.1` excluded beforehand per cost-allocation rule).

### Paired Scorecard Across Endpoints

| Model (`provider pin`) | `multistep-hand-witness` | `pure-homogeneous-mr-witness` (`primary[0]`) | `cauchy-anchored-mr-witness` (`primary[1]`) | vs `primary[0]` (`F->P` / losses) | Cost / Pass Ratio | Verdict |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `tencent/hy4.1-flash` (`tencent/fp8`, `effort: none`) | `7/12` (`$0.0023`) | `6/12` (`$0.0030`) | `7/12` (`$0.0049`) | `+3` valid / `2` losses | `1.40x` | **`retire`** (`harmful`) |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `12/12` (`$0.0173`) | `10/12` (`$0.0303`, `2 C`) | **`12/12`** (`$0.0229`, `0 C`) | `+2` (`C->P`, `0` valid) / `0` losses | **`0.63x`** | **`hold`** (`inconclusive`) |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `12/12` (`$0.0137`) | `11/12` (`$0.0172`) | **`12/12`** (`$0.0144`) | `+1` valid / `0` losses | **`0.77x`** | **`hold`** (`inconclusive`) |
| **Pooled (`36` shared-`C0` jobs/arm)** | **`31/36` (`86.1%`, `$0.0334`)** | **`27/36` (`75.0%`, `$0.0505`)** | **`31/36` (`86.1%`, `$0.0422`)** | **`+6` raw (`+4` `F->P`, `+2` `C->P`) / `2` losses** | **`0.73x` pooled** | — |

### Frozen-`C0` Fault-Stratum Mechanism Decomposition (Pooled, `12` Jobs / Stratum / Arm)

| Witness Arm | `inductive-buggy` Catch -> Rescued | `homogeneous-subspec-buggy` Catch -> Rescued | `valid-control` False Alarms -> Spoiled | Cutoffs | Total Cost |
| :--- | :---: | :---: | :---: | :---: | :---: |
| `multistep-hand-witness` | `12/12` -> `10/12` | `11/12` -> `10/12` | `3/12` -> `1/12` *(all on HY4.1)* | `0` | `$0.0334` |
| `pure-homogeneous-mr-witness` (`primary[0]`) | `11/12` -> `9/12` | **`7/12` -> `7/12`** | `3/12` -> `1/12` *(all on HY4.1)* | **`2`** | `$0.0505` |
| `cauchy-anchored-mr-witness` (`primary[1]`) | `10/12` -> `9/12` | **`12/12` -> `11/12`** | `3/12` -> `1/12` *(all on HY4.1)* | **`0`** | **`$0.0422`** |

### Key Scientific Insights

1. **Cauchy Uniqueness & CoT Exhaustion Under Pure Homogeneous MRs:** Forbidding concrete $N \in \{0, 1\}$ boundary anchors did not merely miss `homogeneous-subspec-buggy` defects (`7/12` vs `12/12` caught)—on reasoning-enabled endpoints it caused **severe CoT spin**. When `DeepSeek V4.1` and `Mistral 5 Nano` inspected `(Spec, C0)` on `terminal-charger-checkout` and `singleton-sensor-span-cover`, they recognized the omitted terminal/singleton clause in `C0` and spent `13,000–24,000` reasoning tokens trying to construct a homogeneous algebraic equation $f(T(x)) = g(f(x))$ capable of falsifying an algebraically homogeneous sub-specification (`2/4` 24k-token cutoffs on DeepSeek; `20,101` reasoning tokens and a silent miss on Mistral). Permitting 4 trivial $N \in \{0, 1\}$ Cauchy boundary anchors (`[{"pos":0,"radius":0,"cost":5}] -> 5`) cut mean Call-1 reasoning tokens on `homogeneous-subspec-buggy` tasks by **4.1x on DeepSeek** (`15,664 -> 3,816` tokens) and **3.9x on Mistral** (`14,362 -> 3,705` tokens), achieving **`12/12` (`100%`)** on both models at **24% and 16% lower total spend**.
2. **Why Both Reasoning Models Land on `hold` Rather Than `advance`:** On non-homogeneous `homogeneous-subspec` tasks like `mandatory-portfolio-retainer`, DeepSeek and Mistral circumvented pure scaling homogeneity by inventing *affine parameter-shift MRs* (perturbing `retainerFee` independently of `budget`), lifting `pure-homogeneous-mr-witness` to `10/12` and `11/12` and leaving at most `1` non-cutoff `F -> P` gain (`decisions.mjs` excludes `C -> P` from `validGains`). Moreover, when `C0` is visible alongside `Spec`, `multistep-hand-witness` also achieved `12/12` on DeepSeek and Mistral with `0` false alarms because reasoning models trace `C0` directly on valid controls.
3. **Non-Reasoning Contraindication (`tencent/hy4.1-flash` with `effort: none`):** Without CoT reasoning, HY4.1 Flash caught `4/4` homogeneous-subspec bugs via $N \le 1$ anchors, but synthesized buggy MR transformations that triggered `3/4` false alarms on valid controls across all arms and missed `2/4` inductive transitions (`retire`).

### Limitations & Offline Verification

- **Scope limits:** Single-file pure optimization solvers (`repeats: 1`, 12 tasks across 3 strata) where `C0` is visible to the witness generator.
- **Offline reproduction (makes zero network requests):**
  ```bash
  node research/interventions/cauchy-metamorphic-witness/check.mjs
  node research/interventions/cauchy-metamorphic-witness/analyze.mjs
  node research/trials/registry.mjs
  ```
