# Parnas Post-Hoc Clause Coverage Gate (`parnas-posthoc-clause-coverage-gate`)

## 1. What failure did you observe, and where is the evidence?

[`src/junior-protocol.mjs`](../../../src/junior-protocol.mjs) (`shouldActivateJuniorProtocol` lines `44–54`, `validateDoneCertification` lines `193–229`, `writeProtocolArtifact` lines `234–281`, `evaluatePreEditGate` lines `332–360`, `evaluateDoneDoneGate` lines `365–405`) had never been prospectively benchmarked in a controlled multi-turn build trial. Today, `src/junior-protocol.mjs` enforces two LLM-authored JSON ceremony artifacts via `modulator_artifact`:
1. **`evaluatePreEditGate` (`lines 332–360`):** Blocks the builder's first `src/` production edit until it records a `requirements-test-matrix.json` artifact.
2. **`evaluateDoneDoneGate` (`lines 365–405`) & `validateDoneCertification` (`lines 193–229`):** Holds completion until the builder records `done-certification.json` certifying self-reported booleans (`"baseline_tests_intact": true`, `"no_untested_clauses": true`, `"boundary_and_fault_paths_checked": true`).

In our disjoint 2-task brownfield calibration (`4/6 = 66.7%` stock pass rate at `maxReadsPerTurn = 4`) and 90-cell prospective multi-turn trial (`trials/multifile-posthoc-clause-diff-vs-upfront-junior-protocol/`), we observed two distinct failure modes:
- **Shipped Upfront Ceremony Tax & Self-Reported Boolean Bypass (`shipped-upfront-junior-protocol`):** Requiring upfront `matrix` and post-edit `certification` JSON artifacts burned **`55` `modulator_artifact` tool calls (`1.33` pure ceremony-only turns per episode)**, inflated total USD spend by **`+58.7%` (`$0.0436 -> $0.0692`)** and mean episode latency by **`+35.7%` (`45.29s -> 61.44s`)**, **reduced pass rate from `29/30 (96.7%)` to `27/30 (90.0%)`** (causing 2 episodes to exhaust the 8-turn budget before finishing code fixes), and still allowed `mistralai/mistral-5-nano` (`bo1-02`) to pass `evaluateDoneDoneGate` (`finishRefused: false`) with an omitted secondary clause because `done-certification.json` trusts self-reported `"no_untested_clauses": true`.
- **Untested Net-New Clauses on First `finish` (`15/30 = 50.0%`):** On brownfield 6-clause repositories where Clauses 1–3 already pass in `HEAD`, Clause 4 fails in `test/public.test.mjs`, and Clauses 5–6 are net-new unimplemented obligations, `7/10` `deepseek/deepseek-v4.1-flash-1214` episodes and `8/10` `mistralai/mistral-5-nano` episodes implemented `src/` changes in Turn 3, saw existing `test/public.test.mjs` (covering only `C1–C4`) exit `0`, and immediately called `finish` in Turn 4 **with zero unit test assertions written for Clauses 5 or 6** (causing `mistralai/mistral-5-nano` to ship a subtle bug in `bo1-06` Clause 5 under `stock-no-junior-protocol`).

## 2. Which concept might explain the failure?

- **David L. Parnas & Paul C. Clements (1986, *IEEE Transactions on Software Engineering* SE-12(2):251–257, *"A Rational Design Process: How and Why to Fake It"*)** & **IEEE-830 Post-Hoc Deliverable Traceability**:
  - *Analogy:* Parnas and Clements showed that forcing engineers through an idealized top-down upfront documentation ceremony before touching the system wastes effort on speculative plans, whereas rational traceability documents must be verified *post hoc* against the concrete delivered artifact.
  - *Runtime Mechanism:* Replacing `2` billed LLM JSON-ceremony turns (`requirements-test-matrix.json` + self-reported `done-certification.json`) with a **`$0-LLM` (`< 2ms`) post-hoc clause-to-(`src/` + `test/`) traceability check at `finish`** imposes **`0` upfront turns and `$0` overhead** when all clauses are implemented and tested, while deterministically catching unimplemented or untested net-new specification clauses without trusting self-reported booleans.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

- **Moment of intervention (`$0-LLM`, `< 2ms`, `maxRefusals = 1`):** Fires deterministically only when the builder invokes `finish` (zero `modulator_artifact` tool definitions, zero upfront pre-edit blocks).
- **Exact transform (`parnas-gate.mjs` `evaluateParnasPosthocClauseGate`):**
  1. Parses `<task>`'s numbered or titled requirement clauses (`1..K` / `R1..RK` / `- **...**:` when `K >= 4`).
  2. Extracts each clause's mandatory error literals (`'ERR_...'`) and distinctive backticked contract identifiers (function names, LHS bindings, and object property keys, excluding JS built-ins and generic words), identifying net-new contract obligations absent from `HEAD` `src/**`.
  3. Holds `finish` at most once (`maxRefusals = 1`) only if `>= 1` clause is missing a mandatory error code or net-new contract symbol in `src/**` or `test/**` (or if no passing `run_tests` occurred after the final edit), naming the exact uncovered clause IDs and missing `src/` or `test/` obligations.
- **What stays fixed:** Model weights, pinned single-provider routes, temperature (`0.2`), reasoning effort (`low`), workspace files, and the 8-turn budget remain identical across all 3 arms.

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Predicted improvement:** Zero upfront ceremony turns (`0.00` vs `1.33` turns/episode in `src/junior-protocol.mjs`), `30%–40%` lower cost and latency than `shipped-upfront-junior-protocol`, deterministic interception of untested or omitted net-new clauses at `finish`, and elimination of self-reported `"no_untested_clauses": true` false clearances.
- **Where it can cause harm / fail to help:**
  1. When baseline models can already read the entire workspace in `2` turns (`maxReadsPerTurn = 6` across a 12-file repo) and implement all `src/` clauses at `97%–100%` baseline accuracy, holding `finish` to demand `test/public.test.mjs` unit tests for `C5/C6` adds `1–2` extra test-authoring turns without room to improve final `src/` pass rate above ceiling (`10/10` on `DeepSeek V4.1` and `HY4.1 Flash`).
  2. Lexical identifier traceability cannot prove semantic equivalence when a builder writes a wrong arithmetic formula inside an otherwise symbol-complete clause (e.g., `DeepSeek` `bo1-10` Clause 4 mid-block demurrage arithmetic) and skips unstructured 1-paragraph prompts (`< 4` clauses).

---

## v2 Multi-File Runtime Transfer Gate

1. **Exact Modulator Integration Point:** Direct `$0-LLM` post-hoc replacement candidate for [`src/junior-protocol.mjs`](../../../src/junior-protocol.mjs) (`shouldActivateJuniorProtocol` `lines 44–54`, `validateDoneCertification` `lines 193–229`, `evaluatePreEditGate` `lines 332–360`, `evaluateDoneDoneGate` `lines 365–405`) and `finish` obligation hooks in [`src/detectors/universal-build.mjs`](../../../src/detectors/universal-build.mjs).
2. **100% Repo-Agnostic Observable Trigger:** `<task>` numbered/bulleted specification clauses (`K >= 4`) intersected against `HEAD` vs current `src/**` and `test/**` workspace files + post-edit test exit code on `finish` (`maxRefusals = 1`).
3. **Multi-File / Multi-Turn Realism:** Evaluated in an 8-turn multi-file build loop (`read_file`, `grep_files`, `edit_file`, `write_file`, `run_tests`, `finish`, plus `modulator_artifact` in the shipped arm) across **10 disjoint 12-file brownfield ESM workspaces** (`6` clauses per repository).
4. **3-Mutant + Test-Tampering Grader Audit (`check.mjs`):** Verifies offline that all `10/10` reference workspaces pass `100%` with `0` false-alarm Parnas gate refusals (including when appending onto `HEAD`'s `test/public.test.mjs`), all `40/40` multi-file mutants (`10` unrepaired `HEAD`, `10` Clause-4-only green-suite omissions of `C5+C6`, `10` `C4+C5` omissions of `C6`, and `10` `test/public.test.mjs` tampering attempts) score `0%`, and `20/20` omitted-clause mutants are deterministically caught by `evaluateParnasPosthocClauseGate`.

---

## Prospective Trial Results (`trials/multifile-posthoc-clause-diff-vs-upfront-junior-protocol/`)

- **Pre-registered `planHash`:** `306cacd7127709d469254690c7f09f31a05f8eaf658c090792fbdc4c8107ccc0`
- **Design:** `3` arms × `10` 12-file brownfield ESM workspaces × `3` pinned OpenRouter endpoints = `90` multi-turn episodes (`effortOverride: "low"`, `maxTokens: 32768`, `temperature: 0.2`, `0/90` cutoffs, total trial spend **`$0.1570`** vs `$0.25` budget).

### Aggregate Arm Summary (`N = 30` episodes per arm)

| Arm | Pass Rate | Ceremony-Only Turns | `modulator_artifact` Calls | Finish Gate Holds | Mean Turns | Total USD | Cost vs Stock | Mean Latency | Reasoning Tokens |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `stock-no-junior-protocol` (`primary[0]`) | **`29/30` (`96.7%`)** | `0.00` / ep | `0` | `0/30` | `5.93` | **`$0.0436`** | baseline | **`45.29s`** | `115,639` |
| `shipped-upfront-junior-protocol` (`src/junior-protocol.mjs`) | `27/30` (`90.0%`) | **`1.33` / ep** | **`55`** | `1/30` | `6.53` | **`$0.0692`** | **`+58.7%` tax** | **`61.44s` (`+35.7%`)** | **`183,797` (`+58.9%`)** |
| `parnas-posthoc-clause-diff-gate` (`primary[1]`, `$0-LLM`) | `27/30` (`90.0%`) | **`0.00` / ep** | `0` | **`15/30`** | `7.03` | **`$0.0442`** | **`+1.4%` (`-36.1%` vs JP)** | **`45.89s` (`-25.3%` vs JP)** | `150,681` |

### Per-Model Paired Scorecard & Honest Verdicts

| Model (Pinned Route) | `stock-no-junior-protocol` | `shipped-upfront-junior-protocol` | `parnas-posthoc-clause-diff-gate` | Primary Delta (`Parnas vs Stock`) | Shipped Contrast (`Parnas vs Shipped JP`) | Spend (`Stock / Shipped JP / Parnas`) | Verdict |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `10/10` (`PPPPPPPPPP`) | `10/10` (`PPPPPPPPPP`) | `9/10` (`PPPPPPPPPF`) | `+0/-1` (ceiling) | `+0/-1` (`-25.2%` cost) | `$0.0077 / $0.0117 / $0.0088` | **`retire`** (`stock` at `10/10` ceiling) |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `9/10` (`PPPPPFPPPP`) | `8/10` (`PFPPPPFPPP`) | **`10/10` (`PPPPPPPPPP`)** | **`+1/-0`** | **`+2/-0` (`-22.4%` cost)** | `$0.0104 / $0.0145 / $0.0112` | **`hold`** (`+1/-0` vs stock, `minNetGains=2`; `+2/-0` vs shipped JP) |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `10/10` (`PPPPPPPPPP`) | `9/10` (`PPPPPPPPPF`) | `8/10` (`PPPPPFPFPP`) | `+0/-2` (`0` gate fires) | `+1/-2` (`-43.6%` cost) | `$0.0254 / $0.0430 / $0.0243` | **`retire`** (`0` gate triggers on `HY4.1`; `stock` at `10/10`) |

### Key Scientific Insights for `@pathguided/modulator`

1. **Shipped `src/junior-protocol.mjs` Imposes a `+58.7%` Spend Tax and `-2` Net Pass-Rate Regression Without Preventing Omitted Clauses:** Across all 3 models, enabling `src/junior-protocol.mjs` increased spend by `+39.4%` to `+69.2%` and latency by `+35.7%`, caused 2 turn-exhaustion regressions (`Mistral` `bo1-07`, `HY4.1` `bo1-10`), and cleared `Mistral` `bo1-02` (`omitted_secondary_clause`) at `finish` because `done-certification.json` relies on self-reported `"no_untested_clauses": true`.
2. **`$0-LLM` Post-Hoc Clause Traceability Eliminates Ceremony Tax (`-36.1%` USD, `-25.3%` Latency vs Shipped JP) and Catches `15/15` Untested Clause Finishes:** On `Mistral 5 Nano`, `parnas-posthoc-clause-diff-gate` intercepted `8/10` episodes where the builder attempted to `finish` without testing Clauses 5 & 6, driving Turn-5 test authoring and lifting `Mistral 5 Nano` to **`10/10 (100%)`** (`+2/-0` over `shipped-upfront-junior-protocol`, `+1/-0` over `stock`).
3. **Why `stock` Hit Ceiling (`29/30`) After Widening `maxReadsPerTurn` (`4 -> 6`):** In disjoint 2-task calibration (`maxReadsPerTurn = 4`), builders read only the failing Clause-4 module path and scored `4/6 (66.7%)`. Increasing `maxReadsPerTurn` to `6` in `plan.json` enabled `DeepSeek V4.1` and `HY4.1 Flash` to read all 12 repository files in exact 2 turns (`6 + 6 = 12`) and implement `C4+C5+C6` proactively in `src/` (`10/10` stock). Notably, on `HY4.1 Flash`, `parnas-posthoc-clause-diff-gate` fired `0` times across all 10 episodes (`finishRefused = 0`, because `HY4.1` already updated `test/public.test.mjs` whenever it called `finish`); both `HY4.1` misses (`bo1-06`, `bo1-08`) never reached `finish`, reflecting `temperature = 0.2` trajectory variance prior to the `finish` hook.

---

## Limitations & Next Steps

- Because `maxReadsPerTurn = 6` allowed full-repo inspection of 12-file workspaces in 2 turns, `stock-no-junior-protocol` operated near ceiling (`29/30`), compressing headroom for primary `stock` gains (`+1/-0` on `Mistral 5 Nano`). Any future replication of `$0-LLM` post-hoc clause traceability should target `25–40` file repositories where full-workspace reading in 2 turns is impossible.
- More immediately, production `src/junior-protocol.mjs` should be audited for retirement or replacement on `low`-effort Flash/Nano routes where upfront `modulator_artifact` JSON ceremony adds `+58.7%` cost and `+35.7%` latency for negative net accuracy (`29/30 -> 27/30`).

## Offline Reproduction & Verification

```bash
node research/interventions/parnas-posthoc-clause-coverage-gate/check.mjs
node research/interventions/parnas-posthoc-clause-coverage-gate/analyze.mjs
node research/trials/registry.mjs
```
