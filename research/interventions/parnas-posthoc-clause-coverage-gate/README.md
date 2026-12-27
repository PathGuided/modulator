# Parnas Post-Hoc Clause Coverage Gate (`parnas-posthoc-clause-coverage-gate`)

## 1. What failure did you observe, and where is the evidence?

The trial compared builds with no junior protocol, an explicitly enabled [junior protocol](../../../src/junior-protocol.mjs), and a clause check at `finish`. The enabled control requests a requirements matrix before production edits and a certification at completion. The ten task specifications range from 1,631 to 1,967 characters. All fall below the default 4,000-character threshold. The offline check uses `force: true` to exercise the enabled gates.

Across the 30 episodes per arm, 29 builds passed without the protocol, 27 with it enabled and 27 with the post-hoc check. The enabled control recorded 55 artifact calls and 40 turns devoted to artifacts. Mistral reached `finish` on `bo1-02` without a recorded refusal and failed the blind suite.

The post-hoc arm recorded 15 refusals, each flagging C5 and C6. The observations do not retain the candidate test edits, certification contents or an independent assessment of coverage at each finish. Those records cannot establish which assertion was missing, whether a self-report caused a false clearance or how many omissions the gate missed.

## 2. Which concept might explain the failure?

- **David L. Parnas & Paul C. Clements (1986, *IEEE Transactions on Software Engineering* SE-12(2):251–257, *"A Rational Design Process: How and Why to Fake It"*)** & **IEEE-830 Post-Hoc Deliverable Traceability**:
  - *Analogy:* Parnas and Clements showed that forcing engineers through an idealized top-down upfront documentation ceremony before touching the system wastes effort on speculative plans, whereas rational traceability documents must be verified *post hoc* against the concrete delivered artifact.
  - *Hypothesis:* Checking identifiers in the delivered code and tests could flag gaps at completion without requiring an upfront matrix.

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
  2. Lexical identifier traceability cannot prove semantic equivalence when a builder writes a wrong arithmetic formula inside an otherwise symbol-complete clause and skips unstructured 1-paragraph prompts (`< 4` clauses).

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
| `shipped-upfront-junior-protocol` (`src/junior-protocol.mjs`) | `27/30` (`90.0%`) | **`1.33` / ep** | **`55`** | `1/30` | `6.53` | **`$0.0692`** | **`+58.8%` tax** | **`61.44s` (`+35.7%`)** | **`183,797` (`+58.9%`)** |
| `parnas-posthoc-clause-diff-gate` (`primary[1]`, `$0-LLM`) | `27/30` (`90.0%`) | **`0.00` / ep** | `0` | **`15/30`** | `7.03` | **`$0.0442`** | **`+1.5%` (`-36.1%` vs JP)** | **`45.89s` (`-25.3%` vs JP)** | `150,681` |

### Per-Model Paired Scorecard & Honest Verdicts

| Model (Pinned Route) | `stock-no-junior-protocol` | `shipped-upfront-junior-protocol` | `parnas-posthoc-clause-diff-gate` | Primary Delta (`Parnas vs Stock`) | Shipped Contrast (`Parnas vs Shipped JP`) | Spend (`Stock / Shipped JP / Parnas`) | Verdict |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `10/10` (`PPPPPPPPPP`) | `10/10` (`PPPPPPPPPP`) | `9/10` (`PPPPPPPPPF`) | `+0/-1` (ceiling) | `+0/-1` (`-25.2%` cost) | `$0.0077 / $0.0117 / $0.0088` | **`retire`** (`stock` at `10/10` ceiling) |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `9/10` (`PPPPPFPPPP`) | `8/10` (`PFPPPPFPPP`) | **`10/10` (`PPPPPPPPPP`)** | **`+1/-0`** | **`+2/-0` (`-22.4%` cost)** | `$0.0104 / $0.0145 / $0.0112` | **`hold`** (`+1/-0` vs stock, `minNetGains=2`; `+2/-0` vs shipped JP) |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `10/10` (`PPPPPPPPPP`) | `9/10` (`PPPPPPPPPF`) | `8/10` (`PPPPPFPFPP`) | `+0/-2` (`0` gate fires) | `+1/-2` (`-43.6%` cost) | `$0.0254 / $0.0430 / $0.0243` | **`retire`** (`0` gate triggers on `HY4.1`; `stock` at `10/10`) |

### Interpretation

The enabled protocol used 58.8% more money and 35.7% more time per episode than stock. The post-hoc arm cost 36.1% less than the enabled protocol and took 25.3% less time. Both finished with 27 passing workspaces. These comparisons concern the enabled control only.

The post-hoc gate flagged C5 and C6 in 7/10 DeepSeek, 8/10 Mistral and 0/10 HY4.1 episodes. Fourteen of those fifteen flagged builds passed final grading. Both HY4.1 failures occurred without a recorded finish. The separate offline audit exercises known omissions in 20 mutants and cannot supply a detection rate for the live episodes.

## Limitations & Next Steps

- The original grader assigned `omitted_secondary_clause` and `omittedClauseFailure` to any blind failure after both public checks passed. The archived observations retain those labels. Each arm had one such failure. The analyzer reports them as blind failures and new grades use `blind_tests_failed`. A wrong implementation can fail the same check as a missing clause.
- Stock passed 29/30 builds. With six reads per turn, a builder could inspect all 12 files in two turns. A replication on larger repositories could test the effect of a tighter reading budget. Measuring default activation would also require specifications that meet the runtime threshold.

## Offline Reproduction & Verification

```bash
node research/interventions/parnas-posthoc-clause-coverage-gate/check.mjs
node research/interventions/parnas-posthoc-clause-coverage-gate/analyze.mjs
node research/trials/registry.mjs
```
