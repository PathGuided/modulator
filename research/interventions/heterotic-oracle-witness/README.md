# Cross-family heterotic reference-oracle witness on endogenous builds

## 1. What failure does this target?

When a single workhorse builder model `M` synthesizes an optimized stateful data structure from scratch (Turn 1), single-provider **inbred self-witnessing** (`--witness self`, where a fresh session of the *same* model `M` inspects `(Spec, Impl)` and writes 3 counterexample probes) faces two coupled failure modes identified separately in [`epistemic-draft-refactor`](../epistemic-draft-refactor/README.md) and [`clean-room-oracle-fuzz`](../clean-room-oracle-fuzz/README.md):

1. **Weight-level epistemic self-correlation:** When builder `M` drops a representation invariant—such as forgetting to push down lazy XOR/subtree tags before toggling a leaf lock/mute mask, popping monotonic-deque ties with `<=` instead of `<`, or losing original `lastTouch` order across `setPinned` cycles—a fresh session of `M` shares the same prior.
2. **Epistemic outbreeding depression under hand-computed cross-family probes:** Simply swapping the witness to an orthogonal model family `partner(M)` while retaining hand-computed probe output literals causes **cross-family false alarms to explode** whenever `partner(M)` miscalculates a multi-step expected literal against `M`'s valid Turn-1 build.

## 2. What runtime intervention is applied?

Drawing on **George H. Shull's (1908) Genetics Heterosis**, **C. I. Bliss's (1939) Combination Pharmacology Independence**, and **Hoare (1972) / Lamport (1994) Abstract-to-Concrete Refinement**, `heterotic-oracle-witness` combines orthogonal cross-family witness pairing `partner(M)` with zero-literal `NaiveOracle` differential fuzzing:

- `meta/muse-ember-1.1` (`meta`) $\leftrightarrow$ `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`)
- `tencent/hy4.1-flash` (`tencent/fp8`) $\leftrightarrow$ `mistralai/mistral-5-nano` (`mistral/contributor`)

1. **Call 1 (Builder `M`):** Synthesizes production `class Impl` satisfying both the functional specification and an asymptotic scale requirement (`14,000–55,000` operations in `< 400ms`).
2. **Call 2 (Cross-Family Witness `partner(M)`):** Inspects `(Spec, Impl)` and writes `function verifyOracle(Impl)` containing a **15–30 line brute-force `class NaiveOracle` derived directly from `Spec` (zero hand-computed output literals)** plus **5 branch-targeted sequences and 100 seeded PRNG sequences** on small domain sizes (`n <= 12`).
3. **Zero-Oracle-Leak Proxy Sandbox & Conditional Call 3 (`witness-gate.mjs`):** Executes `verifyOracle(ProxiedImpl)` inside a `600ms` lexical-IIFE `node:vm` sandbox. `NaiveOracle` and witness source code are **never** shown to Call 3 builder `M`; only if `verifyOracle` throws does builder `M` receive the plain assertion mismatch and the proxy-recorded public constructor/method trace for 1 repair call (with a public-smoke non-regression fallback).

## 3. How is the active control matched?

Trial `trials/endogenous-cross-family-builds/` (`planHash: a97018e7c5777cf54e85cb1ee013a1ea97db7b5d7ed62a5d9e717ac5f3b54e16`, total spend `$0.2026` / `$0.44` budget across `120` end-to-end builds) evaluates a 3-step mechanistic ladder across all 4 pinned endpoints on 10 fresh Hoare/Lamport representation-gap data structures (100% disjoint from `refinement-model-fuzzing` and `clean-room-oracle-fuzz`), summing exact OpenRouter USD bills across Builder `M` + Witness (`M` or `partner(M)`) + conditional Repair `M`:

- **`inbred-self-3probe` (`primary[0]`, shipped `--witness self`, 2–3 calls):** Same-model `M` writes `runProbes(Impl)` (up to 3 counterexample probes); `M` repairs only if `runProbes` throws.
- **`heterotic-cross-3probe` (pure Shull 1908 heterosis ablation, 2–3 calls):** Orthogonal cross-family `partner(M)` writes `runProbes(Impl)` under the identical 3-probe prompt; `M` repairs only if `runProbes` throws.
- **`heterotic-oracle-fuzz` (`primary[1]`, Bliss combination treatment, 2–3 calls):** Orthogonal cross-family `partner(M)` writes `verifyOracle(Impl)` (`NaiveOracle` + 105 small-domain sequences); `M` repairs from the proxy-recorded trace only if `verifyOracle` throws.

### Paired Per-Model Outcomes (`trials/endogenous-cross-family-builds/`)

| Builder `M` (`<->` Witness `partner(M)`) | `inbred-self-3probe` (`primary[0]`) | `heterotic-cross-3probe` | `heterotic-oracle-fuzz` (`primary[1]`) | Valid `F->P` vs Inbred | Valid `F->P` vs Cross-3 | Verdict |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `meta/muse-ember-1.1` `<->` `deepseek-v4.1-flash` | `8/10` (`PPPPPFPPFP`, `$0.0245`) | `8/10` (`PPPPFPPPFP`, `$0.0206`) | **`10/10`** (`PPPPPPPPPP`, **`$0.0125`**) | **`+2 / -0`** | **`+2 / -0`** | **`advance`** |
| `tencent/hy4.1-flash` `<->` `mistral-5-nano` | `2/10` (`FPFFFFFFPF`, `$0.0085`) | `2/10` (`FPFFFFFFPF`, `$0.0136`) | `2/10` (`FFFFFFPFPF`, `$0.0165`) | `+1 / -1` | `+1 / -1` | **`hold`** |
| `deepseek/deepseek-v4.1-flash-1214` `<->` `muse-ember-1.1` | **`6/10`** (`PPFPFPPFPF`, `$0.0117`) | `2/10` (`FPFFFFPFFF`, `$0.0160`) | `5/10` (`PPFFFPPFPF`, `$0.0148`) | `+0 / -1` | **`+3 / -0`** | **`retire`** |
| `mistralai/mistral-5-nano` `<->` `hy4.1-flash` | `9/10` (`PPPPPFPPPP`, `$0.0244`) | **`10/10`** (`PPPPPPPPPP`, `$0.0234`) | `9/10` (`PPPPPCPPPP`, **`$0.0162`**) | `+0 / -0` | `+0 / -1` (`C`) | **`hold`** |
| **Pooled (40 builds / arm)** | **`25/40`** (`106` calls, `$0.0691`) | **`22/40`** (`113` calls, `$0.0735`) | **`26/40`** (**`96` calls**, **`$0.0599`**) | | | |

### Three-Step Mechanistic Decomposition (120 Endogenous Builds)

| Arm | Turn-1 Passes | Functional/Cutoff Bug Sensitivity | Asymptotic-Only `O(N)` Sensitivity | False Alarms on Valid Turn-1 Builds | Turn-2 Rescues / Spoils | Smoke Fallbacks Needed | Total Calls (`USD`) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `inbred-self-3probe` | `19/40` | `18/18` (`100.0%`) | `2/3` (`66.7%`) | `6/19` (**`31.6%`**) | `6` / `0` | `1` | `106` (`$0.0691`) |
| `heterotic-cross-3probe` | `20/40` | `15/16` (`93.8%`) | `3/4` (`75.0%`) | **`15/20` (`75.0%`)** | `3` / `1` | **`3`** | `113` (`$0.0735`) |
| **`heterotic-oracle-fuzz`** | `22/40` | **`14/14` (`100.0%`)** | **`1/4` (`25.0%`)** | **`1/22` (`4.5%`)** | `4` / **`0`** | **`0`** | **`96` (`$0.0599`)** |

Three sharp mechanistic laws emerge:

1. **Epistemic Outbreeding Depression (`31.6% -> 75.0%` false alarms):** Switching from same-model 3-probe (`inbred-self-3probe`) to cross-family 3-probe (`heterotic-cross-3probe`) **more than doubles** false alarms on valid Turn-1 builds (`6/19 = 31.6%` $\to$ `15/20 = 75.0%`), including **`8/8 (100%)` false alarms** when weaker `HY4.1 Flash` hand-computes expected outputs against strong builder `Mistral 5 Nano` (avoiding spoilage only because 3 emergency smoke-non-regression fallbacks discarded broken repairs) and `4/9 (44.4%)` false alarms + `1` Turn-2 spoil (`windowed-blacklist-topfreq`) when `DeepSeek V4.1 Flash` probes `Meta Muse Ember 1.1`.
2. **Bliss Synergistic Restoration via `NaiveOracle` (`75.0% -> 4.5%` false alarms, `-13.4%` spend):** Replacing hand-computed cross-family literals with a small-domain `NaiveOracle` fuzzer (`heterotic-oracle-fuzz`) collapses cross-family false alarms **16.7×** (`15/20` $\to$ `1/22`, with **`0/9` on Muse, `0/8` on Mistral 5 Nano, `0/1` on HY4.1 Flash**, and **`0` spoils**), detects **`14/14 (100%)`** functional/cutoff Turn-1 failures, and cuts total API calls (`106 -> 96`) and spend (`$0.0691 -> $0.0599`). On `meta/muse-ember-1.1`, `heterotic-oracle-fuzz` reaches **`10/10`** at **49.1% lower USD cost** than `inbred-self-3probe` (`$0.0125` vs `$0.0245`).
3. **Exact Boundary of Small-Domain (`n <= 12`) Refinement Fuzzing:** Across all 40 `heterotic-oracle-fuzz` builds, the **only 3 undetected Turn-1 failures** (`persistent-branch-array` on `HY4.1 Flash`; `lfu-pinned-aging-vault` and `persistent-branch-array` on `DeepSeek V4.1 Flash`) were **100% functionally exact (`150/150` hidden functional traces)** $O(N)$-per-op implementations that failed exclusively at the `400ms` asymptotic scale benchmark (`turn1Stage === "complexity"`). Because an $O(N)$ implementation agrees identically with `NaiveOracle` on `n <= 12`, functional small-domain fuzzing alone cannot flag pure complexity regressions—explaining `deepseek/deepseek-v4.1-flash-1214`'s `6/10 -> 5/10` (`retire`) outcome.

## 4. What is the decision rule and status?

- **`meta/muse-ember-1.1` — `advance` (`status: promising`):** `8/10 -> 10/10` (`+2/-0` vs `inbred-self-3probe` and `+2/-0` vs `T1:9/10`-matched `heterotic-cross-3probe`), `0/9` false alarms, `1/1` Turn-2 `verifyOracle` rescue (`lfu-pinned-aging-vault`), and `0.41x` cost-per-pass (`$0.00125` vs `$0.00307`). Next step: replicate on a shared-Turn-1 holdout corpus before profile promotion.
- **`mistralai/mistral-5-nano` — `hold` (`status: inconclusive`):** Tied `inbred-self-3probe` at `9/10` while cutting spend **33.6%** (`$0.0244 -> $0.0162`), collapsing `HY4.1 Flash` cross-family false alarms from `8/8 -> 0/8`, and rescuing `lfu-pinned-aging-vault` (`F -> P`), capped by 1 `24,000`-token reasoning cutoff (`C`) on `range-xor-lock-segtree`.
- **`tencent/hy4.1-flash` — `hold` (`status: inconclusive`):** Tied at `2/10` (`+1/-1`); witness `mistral-5-nano` achieved `8/8` functional bug detection and `0/1` false alarms, bottlenecked by `HY4.1 Flash` Turn-2 repair capacity (`1/8`).
- **`deepseek/deepseek-v4.1-flash-1214` — `retire` (`status: harmful`):** `6/10 -> 5/10` (`+0/-1`, recovering `+3` over `heterotic-cross-3probe`'s `2/10`) due to 2 functionally-exact $O(N)$ `complexity`-only Turn-1 drafts invisible to `n <= 12` equivalence checks.

## Limitations

1. **Provider Turn-1 non-determinism at `temperature: 0.0`:** On `meta/muse-ember-1.1` (`meta`), independent Turn-1 builds passed `5/10` in `inbred-self-3probe` vs `9/10` in `heterotic-cross-3probe` and `9/10` in `heterotic-oracle-fuzz`. While `heterotic-oracle-fuzz` also beat `T1:9/10`-matched `heterotic-cross-3probe` `+2/-0` (`8/10 -> 10/10`) and rescued its sole Turn-1 failure (`lfu-pinned-aging-vault`), a shared-Turn-1 holdout trial is required to isolate pure post-build rescue magnitude.
2. **Small-domain blindness to purely asymptotic $O(N)$ drafts:** Detecting functionally-correct $O(N)$ implementations requires pairing `verifyOracle` with a `20,000`-op wall-clock scaling probe.
3. **Sandbox timeout hardening note:** During execution at checkpoint `41/120`, a non-terminating model loop in `runSmokeCheck` revealed `task.runSmoke` needed the same `vm.runInContext(..., { timeout: 600 })` wrapper already active on `runWitnessHarness` and `gradeDataStructure`. Adding that 3-line timeout guard (`witness-gate.mjs` `sha256: 8041c201...`, verified in `check.mjs`) left all halting grading semantics and frozen `plan.json` (`planHash: a97018e7...`) completely unchanged.

## Offline Verification

```bash
node research/interventions/heterotic-oracle-witness/check.mjs
node research/interventions/heterotic-oracle-witness/analyze.mjs
```
