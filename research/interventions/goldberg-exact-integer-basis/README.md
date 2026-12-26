# Goldberg Exact Rational BigInt Basis & Hamilton Apportionment

## What failure did you observe, and where is the evidence?

When affordable coding models synthesize financial settlement, multi-currency FX valuation, time-weighted millisecond interest/reward accrual, utility metering, and multi-party fee/royalty proration modules from JSON `Number` inputs (`19.99`, `2.675`, `35.855`, `7.35`, `1.08375`), TWO distinct failure modes appear in `trials/exact-rational-hamilton-basis/observations.json`:

1. **Unguided IEEE-754 drift & ad-hoc scaling crashes (`direct`: `17/30 = 56.7%`, `2,067/3,600` vectors)**:
   - On `DeepSeek V4.1 Flash`, `5/10` `direct` builds used IEEE-754 `Number` arithmetic (`Math.round(x * 100)`, `(a / b) * c`, and float `exact - Math.floor(exact)` largest-remainder sorting) and failed every single non-BigInt build (`5/5` numerical drift failures: e.g., `2.675 * 100 === 267.49999999999994` rounding to `267` instead of `268`, summing `49` sub-cent `1/49` slices drifting below `.5` halfway ties, and float integer-part cancellation flipping equal-remainder Hamilton ties).
   - On `Tencent HY4.1 Flash`, `direct` passed `4/10` (`4` fixed-point truncation drift failures + `2` `BigInt`/`Number` type-mix `TypeError`s).
2. **Generic `"avoid floating-point bugs"` advice backfires via improvised `BigInt`/`Number` type-mixing (`floating-point-caution`: `13/30 = 43.3%`, `1,563/3,600` vectors)**:
   - Telling models *"Avoid floating-point rounding bugs, convert units consistently, respect the specified rounding modes, and ensure multi-party splits sum to the exact total"* without prescribing a coherent algebraic representation pushed `30/30` builds into `BigInt`, **collapsing `HY4.1 Flash` from `4/10 -> 0/10` (`2/1,200` vectors!) and dropping `Mistral 5 Nano` from `8/10 -> 5/10`**, driven by `TypeError: Cannot mix BigInt and other types, use explicit conversions` (`5` crashes), ad-hoc `10^6` fixed-point truncation of non-decimal denominators (`3, 7, 13, 49, 365`), and raw `BigInt` JSON serialization errors.

## Which concept might explain the failure?

Three classical results explain why exact settlement requires closed rational arithmetic rather than floating-point caution or fixed decimal scaling:

1. **Binary Floating-Point Representation & Cancellation** ([David Goldberg, *What Every Computer Scientist Should Know About Floating-Point Arithmetic*, *ACM Computing Surveys* 23(1), 1991](https://dl.acm.org/doi/10.1145/103162.103163)): Terminating decimal fractions (`2.675`, `19.99`, `0.035`) are infinite periodic binaries in IEEE-754 double precision (`2.675 * 100 = 267.49999999999994`), intermediate products exceeding $2^{53} - 1$ (`9,007,199,254,740,991`) silently round low-order bits, and subtracting `exact - Math.floor(exact)` loses mantissa precision proportional to $\log_2(\lfloor\text{exact}\rfloor)$ (breaking equal-remainder comparisons across recipients of unequal size, such as `0.01` vs `19.99`).
2. **Dimensional & Rational Closure** (Joseph Fourier, *Théorie analytique de la chaleur*, 1822): Fixed-point scaling by $10^k$ is not closed under division by primes coprime to $10$ ($3, 7, 11, 13, 73, 365$); only normalized pairs $(n, d) \in \mathbb{Z} \times \mathbb{Z}_{>0}$ reduced by $\gcd(|n|, |d|)$ preserve exact intermediate sums and chained unit ratios until terminal Euclidean division (`2n * rem` vs `den`).
3. **Penny-Conserving Discrete Apportionment** (Alexander Hamilton, 1792 Largest-Remainder Method; Balinski & Young, *Fair Representation*, 1982): Allocating integer cents $P$ across rational weights $w_i$ conserves $\sum a_i = P$ without tie distortion iff remainders $r_i = (P w_i / \sum w_j) \bmod 1$ are ordered via exact cross-multiplication (`r_a.n * r_b.d` vs `r_b.n * r_a.d`).

- **Analogy**: Exact computer-algebra systems (`GMP`/`MPQ`) enforce rational types at the compiler/library level, whereas JavaScript provides untyped `Number` and primitive `BigInt` without a built-in `Rational` type.
- **Evidence tested here**: Testing `goldberg-bigint-hamilton-basis` (`primary[1]`) against `floating-point-caution` (`primary[0]`) and `direct` isolates whether prescribing a concrete `gcd`-normalized `BigInt` rational `{ n, d }` + `String(x)` ingress parser + cross-multiplied Hamilton comparator cures both IEEE-754 drift and ad-hoc `BigInt` type-mix crashes.

## What exactly changes for the agent, at what moment, and what stays fixed?

- **What changes**: Pre-generation single-call prompt guidance (`prompts.mjs`):
  - `direct`: task specification only.
  - `floating-point-caution` (`primary[0]`): appends generic numerical-hygiene advice (*"Avoid floating-point rounding bugs, convert units consistently, respect the specified rounding modes, and ensure multi-party splits sum to the exact total"*).
  - `goldberg-bigint-hamilton-basis` (`primary[1]`): prescribes (1) `String(x)` decimal string-splitting into `gcd`-reduced `BigInt` rationals `{ n, d }` with zero `BigInt`/`Number` operator mixing, (2) unrounded `{ n, d }` intermediate accrual with single terminal Euclidean rounding (`2n * rem` vs `den` for half-away-from-zero and half-to-even), and (3) cross-multiplied `BigInt` remainder comparison for Hamilton apportionment plus plain `String`/`Number` output formatting.
- **At what moment**: Single independent generation call (`1` call per cell across all three arms).
- **What stays fixed**: Identical 10 settlement/metering specifications (`tasks-part1.mjs`, `tasks-part2.mjs`), identical 3 pinned low-cost OpenRouter endpoints (`tencent/fp8`, `pareto-inference/fp8`, `mistral/contributor`, `allow_fallbacks: false`), identical reasoning effort (`none` on HY4.1 Flash and DeepSeek V4.1 Flash; `minimal` on Mistral 5 Nano), `temperature: 0`, `max_tokens: 24000`, and an identical 120-vector IIFE-isolated `node:vm` grader (`1,200` vectors per model-arm; `check.mjs` verifies that a naive IEEE-754 float stub fails all `10/10` tasks).

## What improvement do you predict? Where could the same intervention cause harm?

- **Prediction**: Pre-registered in `trials/exact-rational-hamilton-basis/plan.json` (`planHash = 80bd8db66051848ef58af507f503021b3db7fee1ebe148a26034d1e4c564cf45`): `>= 2` net valid task gains over `floating-point-caution` at `<= 1.35x` cost per pass AND non-inferior passes against `direct`.
- **Where it could cause harm**:
  1. **Boilerplate surface on models whose native reasoning already writes clean `BigInt` code**: On `Mistral 5 Nano` (`minimal` reasoning), unguided `direct` already passed `8/10` (`0` drift fails), whereas adding rational-struct boilerplate scored `7/10` (recovering `+3 / -1` over `5/10` `floating-point-caution`, held under the pre-registered non-inferiority guard against `direct`).
  2. **Transcendental / irrational functions**: Exact `{ n, d }` rationals do not apply to continuous transcendental formulas (`Math.exp`, `Math.log`, Black-Scholes normals) and add `gcd` overhead on very long streaming loops.

---

## Trial Results (`trials/exact-rational-hamilton-basis/`)

Pre-registered prospective 10-task exact-settlement benchmark (`120` vectors/task = `1,200` vectors per model-arm, `repeats: 1`, `90` total cells, `0` cutoffs across all 90 cells, total spend **`$0.049662`** against `$0.20` budget).

### Paired Scorecard & Failure-Mode Decomposition

| Model (Pinned Provider, Effort) | `direct` | `floating-point-caution` (`primary[0]`) | `goldberg-bigint-hamilton-basis` (`primary[1]`) | Vectors Passed (`direct` $\to$ `caution` $\to$ `goldberg`, `/1200`) | `BigInt` Type-Mix Crashes (`dir` $\to$ `cau` $\to$ `gol`) | Paired $\Delta$ vs `caution` (vs `direct`) | Cost / Pass (`caution` $\to$ `goldberg`, Ratio) | Decision |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `tencent/hy4.1-flash` (`tencent/fp8`, `none`) | `4/10` (`$0.00340`) | `0/10` (`$0.00355`) | **`7/10`** (`$0.00341`) | `483` $\to$ `2` $\to$ **`848`** | `2` $\to$ `3` (+`3` throws) $\to$ **`0`** | **`+7 / -0`** (`+5 / -2`) | `n/a (0/10)` $\to$ **`$0.000487`** (`0.57x` vs `direct`) | **`hold`** *(0/10 control)* |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`, `none`) | `5/10` (`$0.00466`) | **`8/10`** (`$0.00622`, `1 I`) | **`8/10`** (`$0.00546`) | `624` $\to$ `960` $\to$ **`963`** | `0` $\to$ `0` $\to$ **`0`** | `+1` valid (`+2` raw) `/ -2` (`+4 / -1`) | `$0.000778` $\to$ **`$0.000683`** (**`0.88x`**) | **`retire`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`, `minimal`) | **`8/10`** (`$0.00851`) | `5/10` (`$0.00723`) | `7/10` (`$0.00723`) | **`960`** $\to$ `601` $\to$ `840` | `0` $\to$ `2` $\to$ **`0`** | **`+3 / -1`** (`+2 / -3`) | `$0.001446` $\to$ **`$0.001032`** (**`0.71x`**) | **`hold`** *(below `direct`)* |
| **Pooled (30 builds / arm)** | **`17/30` (`56.7%`)** | **`13/30` (`43.3%`)** | **`22/30` (`73.3%`)** | `2,067` $\to$ `1,563` $\to$ **`2,651` (`/3,600`)** | `2` $\to$ `5` $\to$ **`0/30`** | **`+11` valid `/ -3`** (`+11 / -6`) | `$0.001307` $\to$ **`$0.000732`** (**`0.56x`**) | **2 `hold`, 1 `retire`** |

### Key Scientific Insights

1. **Vague Numerical Caution Is Actively Harmful (`17/30 -> 13/30`), Whereas Explicit Algebraic Basis Lifts Pooled Accuracy to `22/30` at `-44.0%` Lower Pooled Cost/Pass**:
   Prompting *"avoid floating-point rounding bugs"* without supplying an exact rational representation caused models to improvise half-BigInt / half-Number fixed-point arithmetic—wiping out `Tencent HY4.1 Flash` (`4/10 -> 0/10`) and degrading `Mistral 5 Nano` (`8/10 -> 5/10`). Providing the explicit `makeRat(n, d)` + `String(x)` + cross-multiplied Hamilton structure eliminated **100% (`0/30`) of `BigInt`/`Number` type-mixing crashes** across all models and lifted pooled vector accuracy from `43.4%` (`caution`) and `57.4%` (`direct`) to **`73.6%` (`2,651/3,600`)**.
2. **Why Both `hold` Verdicts Reflect Pre-Registered Guard Rigor**:
   - On `Tencent HY4.1 Flash`, `goldberg-bigint-hamilton-basis` scored **`7/10`** (`+7 valid / -0` vs `0/10` `floating-point-caution`, and `+5 / -2` vs `4/10` `direct` at **`0.57x` cost/pass** [`$0.000487` vs `$0.000849`]), but `assessModels` requires a finite `controlCost` when `maxCostPerPassRatio` is registered (`0/10` yields `controlCost = null` -> `status: 'inconclusive'`, `hold`). Replicating directly against `direct` as `primary[0]` on `HY4.1 Flash` is the clean graduation step.
   - On `Mistral 5 Nano`, `goldberg-bigint-hamilton-basis` qualified as **`status: 'promising'`** against `floating-point-caution` (`5/10 -> 7/10`, `+3 / -1`, `0.71x` cost/pass), and our pre-registered non-inferiority guard against `direct` (`8/10`) prevented false promotion over a harmed active control.
   - On `DeepSeek V4.1 Flash`, `direct` suffered `5/10` float-drift failures (`5/10` `Number` builds), and both `floating-point-caution` (`8/10`, `$0.000778/pass`) and `goldberg-bigint-hamilton-basis` (`8/10`, `$0.000683/pass`, `-12.2%` cheaper) lifted `BigInt` adoption from `5/10 -> 10/10`.

## Limitations

- Single-module synchronous JavaScript settlement functions (`10` tasks × `3` arms × `3` models = `90` cells, `repeats: 1`), omitting `meta/muse-ember-1.1` under the low-cost trio budget allocation.
- Exact `{ n, d }` rationals apply to rational decimal/fraction specs and should not be prescribed for floating-point scientific simulation, linear algebra, or transcendental math.

## Offline Reproduction & Verification

```bash
node research/interventions/goldberg-exact-integer-basis/check.mjs
node research/interventions/goldberg-exact-integer-basis/analyze.mjs
node research/trials/registry.mjs
```
