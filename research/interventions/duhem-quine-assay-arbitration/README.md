# Duhem-Quine epistemically blinded assay arbitration

## 1. What failure did we observe, and where is the evidence?

In [`selective-guard-spiking`](../selective-guard-spiking/README.md) (`trials/selective-deletion-finish-gate`, PR #444), auditing all 120 greenfield build+test runs uncovered a **Code-vs-Assertion Reliability Inversion**: whenever an agent's self-authored unit test suite `runTests(solve)` threw on Turn 1 (`55/120` runs), **`42/55 = 76.4%` of Turn-1 `solve` implementations already passed 100% of hidden specification oracle vectors** and failed solely because `runTests` mis-computed an expected output literal `T`.

Standard coding-agent test-repair loops (`standard-test-failure-repair`) treat a failing test assertion `solve(x*) = A !== T` asymmetrically as ground-truth refutation of `solve`, commanding the model to *"fix `solve` so it resolves the failing test."* Replicated prospectively here across 18 `Assay-Fault` (`code-ok-test-wrong`) episodes on three pinned OpenRouter workhorse routes, `standard-test-failure-repair` **spoiled `10/18 = 55.6%` of already-correct implementations** (`6/6 = 100%` spoiled on `Mistral 5 Nano`, including `24,000`-token paradox-loop length cutoffs on both `DeepSeek V4.1 Flash` and `Mistral 5 Nano` when `T` contradicted `Spec`).

## 2. Which concept explains the failure?

- **Duhem-Quine Underdetermination of Falsification** — Pierre Duhem (*La théorie physique: son objet et sa structure*, 1906, Part II Ch. VI) and Willard Van Orman Quine (*Two Dogmas of Empiricism*, *The Philosophical Review* 60(1):20–43, 1951, https://doi.org/10.2307/2181906): An experimental discrepancy between predicted observation and instrument reading never refutes a primary hypothesis in isolation; it falsifies only the **conjunction** of the primary hypothesis (`solve` implements `Spec`) and the auxiliary measurement theory (the test instrument `assert.deepStrictEqual(solve(x*), T)` accurately encodes `Spec(x*)`).
- **Epistemic Blinding vs. Symmetric Framing** — Robert Rosenthal (*Experimenter Effects in Behavioral Research*, 1966): Two distinct mechanisms could cure dogmatic code corruption under Duhem-Quine underdetermination:
  1. **Zero-overhead symmetric framing (`symmetric-duhem-warning`, 1 call):** Explicitly reminding the single-call repair agent that `A !== T` falsifies only `(solve_correct ∧ test_correct)` and permitting zero-edit retention of `solve.js` when `A === Spec(x*)`.
  2. **Epistemically isolated pointwise arbitration (`blinded-pointwise-duhem-arbitrator`, up to 2 calls):** Blinding Call 1 to `currentSolve`, `A`, and `T` so it computes `E = Spec(x*)` purely from `(Spec, x*)`, then halting via a zero-token host check (`E === A`) without invoking a code-generating model at all when `solve.js` is already right.
- **Analogy vs. evidence:** Whether 2-call epistemic blinding is needed to overcome simultaneous anchoring on `currentSolve` and `T`—or whether 1-call symmetric Duhem-Quine framing already resolves the paradox at lower cost—is tested directly by setting `symmetric-duhem-warning` as `primary[0]`.

## 3. What changes for the agent, at what moment, and what stays fixed?

At the **post-test-failure repair step** across **12 balanced `Code ≠ Test` discrepancy episodes** (`6` **Assay-Fault** `code-ok-test-wrong` episodes where 3-to-4-helper comment-free `solve.js` passes all `160` hidden oracle vectors while a failing unit test asserts a plausible mis-computed `T !== A`, and `6` **Impl-Fault** `code-bug-test-right` episodes where `solve.js` has a subtle 2-hop cross-helper defect exposed by `T === Spec(x*) !== A`):

- **`standard-test-failure-repair` (shipped 1-call repair baseline):** Presents `(Spec, solve.js, failingTest x*, expected T, actual A)` and instructs the agent to fix `solve.js` so it satisfies the specification and resolves the failing test.
- **`symmetric-duhem-warning` (matched 1-call active control, `primary[0]`):** Presents the exact same `(Spec, solve.js, failingTest x*, T, A)` plus a Duhem-Quine verification rule stating that `solve(input) !== expected` falsifies only the conjunction `(implementation correct AND test expectation correct)`—instructing the agent to fix `solve.js` if defective or return `solve.js` unchanged if `A` conforms to `Spec`.
- **`blinded-pointwise-duhem-arbitrator` (epistemically isolated treatment, `primary[1]`, up to 2 calls):**
  - **Call 1 (Code- & Assertion-Blinded Pointwise Oracle):** Receives **only `(Spec, x*)`** (zero exposure to `solve.js`, `A`, or `T`, verified programmatically in `check.mjs`), traces `x*` step-by-step against `Spec`, and emits fenced JSON `{"expected": E}`.
  - **Zero-Token Host Gate:** Compares `canonicalize(E)` against `canonicalize(A)`. If `E === A`, **halts immediately in 1 short call** returning `solve.js` byte-for-byte untouched (`0` code-edit tokens, `0%` spoilage). Only when `E !== A` does **Call 2** run code repair with `(Spec, solve.js, x*, verifiedExpected: E, actual: A)`.
- **What stays fixed across all 3 arms:** All 12 comment-free `solve.js` fixtures and `x*` discrepancy vectors, the three lower-cost pinned OpenRouter routes (`tencent/fp8`, `pareto-inference/fp8`, `mistral/contributor`, `allow_fallbacks: false`), minimum reasoning effort (`none` on HY4.1 Flash and DeepSeek V4.1 Flash; `minimal` on Mistral 5 Nano), `temperature: 0`, `maxTokens: 24000`, isolated `node:vm` execution, and the `160`-vector hidden specification grader per task (`1,920` hidden vectors total).

## 4. What improvement do we predict, and where could it cause harm?

- **Prediction:** Both Duhem-Quine arms should eliminate `standard-test-failure-repair`'s valid-code spoilage on `Assay-Fault` tasks; `blinded-pointwise-duhem-arbitrator` tests whether isolating Call 1 from `solve.js` and `T` yields `>=2` net valid task gains per model over 1-call `symmetric-duhem-warning` at `<=1.50x` cost per pass.
- **Where it could cause harm:**
  1. **Two-stage pipeline friction when 1-call symmetric framing already suffices:** If 1-call `symmetric-duhem-warning` already reaches ceiling (`12/12`) once freed from dogmatic test-fixing, adding a 2-call JSON+repair pipeline incurs extra Call-2 tokens on `Impl-Fault` episodes (`~1.5` calls/job vs `1.0`) and exposes Call 1 to JSON formatting slips.
  2. **Pointwise input size limit:** Mental step-by-step tracing in Call 1 applies to compact unit-test inputs `x*`, not 10,000-event stress traces.

---

## Prospective trial results (`trials/discrepancy-triage-and-repair`)

- **Frozen `planHash`:** `4125ed3da5f9b4ddb808572c3cf5ea97e74e51bf80bc6b73e04eb7c26f2c1f25`
- **Schedule:** 3 pinned models × 3 arms × 12 tasks (`6` Assay-Fault + `6` Impl-Fault) × 1 repeat = **108 jobs** (`125` total LLM calls)
- **Total spend:** **`$0.035057 USD`** (within `$0.25` budget)
- **Registered criteria (`blinded-pointwise-duhem-arbitrator` vs `symmetric-duhem-warning`):** `minNetGains: 2`, `minImprovedTasks: 2`, `maxLosses: 1`, `maxCostPerPassRatio: 1.50`, plus non-inferior passes against `standard-test-failure-repair`

### Per-model paired scorecard

| Model (Pinned Provider) | `standard-test-failure-repair` (`Assay` / `Impl`) | `symmetric-duhem-warning` (`Assay` / `Impl`) | `blinded-pointwise-duhem-arbitrator` (`Assay` / `Impl`) | Primary Gains / Losses (vs `warning`) | Gains / Losses vs `standard` | Cost / Pass (`std` / `warn` / `arb`) | Decision (`arb` vs `warn`) |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `tencent/hy4.1-flash` (`tencent/fp8`) | 10/12 (`4/6` / `6/6`) | **12/12 (`6/6` / `6/6`)** | 11/12 (`6/6` / `5/6`) | `+0 / -1` | `+2 / -1` | `$0.00023` / **`$0.00017`** / `$0.00029` (`1.66x`) | **`retire`** |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | 10/12 (`4/6` / `6/6`, 1C) | **12/12 (`6/6` / `6/6`)** | **12/12 (`6/6` / `6/6`)** | `+0 / -0` | `+2 / -0` | `$0.00080` / **`$0.00028`** / `$0.00035` (`1.22x`) | **`hold`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | 6/12 (`0/6` / `6/6`, 1C, 2I) | **12/12 (`6/6` / `6/6`)** | 11/12 (`6/6` / `5/6`, 1I) | `+0 / -1` | **`+6 / -1`** | `$0.00105` / **`$0.00022`** / `$0.00027` (`1.25x`) | **`retire`** |
| **Pooled (36 jobs / arm)** | **26/36 (`8/18` / `18/18`)** | **36/36 (`18/18` / `18/18`)** | **34/36 (`18/18` / `16/18`)** | **`+0 / -2`** | **`+10 / -2` (`+8` net)** | **`$0.00064` / `$0.00022` / `$0.00030`** | **1 `hold`, 2 `retire`** |

### Mechanistic diagnostics (18 Assay-Fault + 18 Impl-Fault episodes per arm)

| Arm | Total Passes | Assay-Fault Preserved (`code-ok-test-wrong`) | Assay-Fault Spoiled | Impl-Fault Rescued (`code-bug-test-right`) | Call-1 Pointwise Exact (`1-Call Halts`) | Cutoffs / Invalid | Total Calls | Total USD (`USD / pass`) |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `standard-test-failure-repair` | 26/36 (`72.2%`) | 8/18 (`44.4%`) | 10/18 (`55.6%`) | **18/18 (`100.0%`)** | n/a (`0`) | 2 / 2 | 36 | `$0.01667` (`$0.00064`) |
| `symmetric-duhem-warning` | **36/36 (`100.0%`)** | **18/18 (`100.0%`)** | **0/18 (`0.0%`)** | **18/18 (`100.0%`)** | n/a (`0`) | **0 / 0** | **36** | **`$0.00809` (`$0.00022`)** |
| `blinded-pointwise-duhem-arbitrator` | 34/36 (`94.4%`) | **18/18 (`100.0%`)** | **0/18 (`0.0%`)** | 16/18 (`88.9%`) | **35/36 (`18/18` halts)** | 0 / 1 | 53 | `$0.01030` (`$0.00030`) |

### Key mechanistic findings

1. **Contradiction-induced paradox loops & `55.6%` valid-code spoilage under standard test-failure repair:**
   When `solve.js` conforms to `Spec` and `T` is mistaken, instructing the model to *"satisfy the specification and resolve the failing unit test"* imposes an **unsatisfiable conjunction** (`Spec(x*) = A ∧ solve(x*) = T ∧ A ≠ T`). On `Mistral 5 Nano`, `standard-test-failure-repair` failed **`6/6` (`100%`)** of valid `Assay-Fault` builds (`3` silent corruptions to match `T`, `2` prose-only refusals omitting fenced JS, and `1` `24,000`-token paradox-loop cutoff costing `$0.00293` on `token-bucket-borrow-debt-assay-fault`). Even at `effort: none`, `DeepSeek V4.1 Flash` hit a `24,000`-token output loop (`$0.00537`) on `bipartite-seat-waitlist-cascade-assay-fault`.
2. **Active-control discovery — 1-call `symmetric-duhem-warning` achieved `36/36` (`100.0%`) at `-51.5%` lower spend than `standard-test-failure-repair`:**
   Adding one Duhem-Quine underdetermination paragraph to the 1-call repair prompt completely eliminated `Assay-Fault` spoilage (`8/18 -> 18/18`) **without** causing a single false exoneration on `Impl-Fault` bugs (`18/18` fixed), while cutting total spend from `$0.01667` to **`$0.00809`** (`-64.9%` lower cost per pass: `$0.00064 -> $0.00022`).
3. **Why 2-call `blinded-pointwise-duhem-arbitrator` (`34/36`, `+8` net over `standard-test-failure-repair`) retires/holds against 1-call `symmetric-duhem-warning`:**
   Blinded Call 1 computed the exact specification output on **`35/36` (`97.2%`)** episodes and triggered **`18/18` (`100%`)** 1-call zero-edit halts on `Assay-Fault` tasks (also cutting total spend `38.2%` below `standard-test-failure-repair`). However, against the 1-call `symmetric-duhem-warning` active control (`36/36`), the 2-call pipeline paid `17` extra Call-2 invocations on `Impl-Fault` tasks (`+27.3%` spend) and suffered `1` Call-1 JSON formatting miss (`Mistral 5 Nano` on `causal-vector-clock-inbox-impl-fault`) and `1` Call-2 repair miss (`HY4.1 Flash` on `weighted-fair-deficit-scheduler-impl-fault`). Thus the matched active control isolates **Duhem-Quine symmetric framing itself**—rather than 2-call blinding—as the active ingredient.

### Limitations & offline verification

- Single-module synchronous JavaScript stateful algorithms (`12` tasks, `repeats: 1`, `108` jobs across the three lower-cost pinned OpenRouter endpoints). Pointwise mental tracing assumes compact concrete unit-test inputs `x*`.
- Reproduce all 1,920 hidden oracle vector assertions, comment-free fixture checks, Call-1 epistemic-isolation checks, and scorecard reconciliations offline without API keys:

```bash
node research/interventions/duhem-quine-assay-arbitration/check.mjs
node research/interventions/duhem-quine-assay-arbitration/analyze.mjs
node research/trials/registry.mjs
```
