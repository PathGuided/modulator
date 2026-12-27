# Kahneman Repair Workload Escalation (`kahneman-repair-workload-escalation`)

## 1. What failure did you observe, and where is the evidence?

Inspecting [`src/config/family-policy.mjs`](../../../src/config/family-policy.mjs) and [`src/harness/session.mjs`](../../../src/harness/session.mjs) uncovered two structural gaps in Modulator's per-workload reasoning controller:

1. **Unconfigured `workload: 'repair'` Policy Slot (`src/config/family-policy.mjs:15, 22, 80-124`):**
   - `WORKLOADS` (`line 15`) and `WORKLOAD_ENV_VARS` (`line 22`) define `'repair'` (`PI_MODULATOR_REPAIR_THINKING`), yet `DEFAULT_WORKLOAD_THINKING_POLICIES` (`lines 80–124`) specifies **zero** `workloads: ['repair']` rules—leaving post-review repair thinking uncalibrated across `DeepSeek`, `Mistral`, and `Hy`.
2. **Unrouted `second-look` & `witness` Reopens (`src/harness/session.mjs:338-359, 456`):**
   - Line `456` dispatches `repairComplete` via:
     `const request = lastReview?.verdict === 'needs-fix' ? repairComplete : complete;`
   - Because `secondLook` (`lines 338–355`) and `witnessCheck` (`lines 356–359`) execute only *after* `lastReview.verdict === 'pass'`, calling `reopen(...)` sets `settled` while `lastReview.verdict` remains `'pass'`—so **`repairComplete` is never invoked when `second-look` or `witness` reopens a build with a concrete counterexample**.

Meanwhile, in disjoint 2-task post-reopen repair calibration (`3/6 = 50.0%` baseline pass rate at `effort: "low"`), builders confronted with a coupled 3-invariant defect after passing initial public tests frequently applied local 1-line symptom patches or hit reasoning-loop cutoffs on non-linear collateral/proration constraints.

## 2. Which concept might explain the failure?

- **Dual-Process Cognitive Control & Disconfirmation-Triggered System-2 Escalation (Daniel Kahneman, 2011, *Thinking, Fast and Slow*; Jonathan St. B. T. Evans & Keith E. Stanovich, 2013, *Perspectives on Psychological Science* 8(3):223–241)**:
  - *Analogy:* Default-interventionist dual-process theory predicts that fast, low-effort heuristic generation (System 1) is efficient during routine build exploration, **until** an external falsifier (`isolated-review` `needs-fix`, `second-look`, or `witness` counterexample probe) disconfirms the builder's initial mental model—at which point resolving simultaneous conservation, rollback, and remainder invariants may require higher-effort analytical deliberation (System 2) without adding verbose metacognitive prose to the prompt.
  - *Empirical Test:* Because model families differ sharply in how their RL reasoning budgets respond to `reasoning.effort` vs. prompt-level "think carefully" instructions, only a controlled 3-arm multi-file repair trial can distinguish genuine System-2 inference gains from over-thinking / over-refactoring harm.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

- **Moment of intervention (`$0` extra prompt tokens):** Fires deterministically on post-verifier reopen turns (`inRepair = lastReview?.verdict === 'needs-fix' || settled !== null`).
- **3 Paired Experimental Arms (`kahneman-escalation.mjs` `resolveRepairPolicyForArm`):**
  1. `stock-low-repair` (`primary[0]`): `reasoning.effort = "low"` across all post-falsification repair turns (`<= 5` turns).
  2. `metacognitive-root-cause-repair-prose` (`$0-LLM` active prose control at `reasoning.effort = "low"`): appends a 2-sentence System-2 root-cause checklist (*"Pause before editing: trace every interacting caller, ledger/conservation invariant, and atomic rollback or idempotency path across sibling modules so fixing this failure does not introduce a collateral co-invariant regression."*).
  3. `kahneman-system2-repair-escalation` (`primary[1]`): `0` extra prompt words; escalates `workload: 'repair'` `reasoning.effort` from `low -> high` on `deepseek/deepseek-v4.1-flash-1214` and `tencent/hy4.1-flash`, and from `low -> medium` on `mistralai/mistral-5-nano` (respecting Mistral's `#499` `high`-effort CoT ceiling).
- **What stays fixed:** Identical starting 13-file repository state (already passing `tests/primary.test.mjs` and `tests/regression.test.mjs`), identical verifier reopen finding/witness (`5` `witness` + `5` `isolated-review` reopens), pinned provider routes, temperature (`0.2`), `maxTokens` (`32768`), and 5-turn repair limit.

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Predicted improvement:** Fewer multi-module co-invariant regressions and fewer stuck-algebra CoT loops than `stock-low-repair`, while outperforming prose-only metacognitive instructions.
- **Where it can cause harm (confirmed empirically below):** On model families whose `low` setting already allocates ~`8,800` reasoning tokens to a localized counterexample (`tencent/hy4.1-flash`), forcing `effort: "high"` on a narrow post-verifier repair induces **over-refactoring** across sibling files and increases spend/latency (`9/10 -> 7/10`). Conversely, prompt-level metacognitive "pause and trace every caller" prose at `low` effort triggers unexecuted CoT monologues that double cutoffs (`2 -> 4`) and bloat spend by `+42.9%` (`25/30 -> 21/30`).

---

## v2 Multi-File Runtime Transfer Gate

1. **Exact Modulator Integration Point:** [`src/config/family-policy.mjs`](../../../src/config/family-policy.mjs) (`WORKLOADS` `line 15`, `WORKLOAD_ENV_VARS.repair` `line 22`, `DEFAULT_WORKLOAD_THINKING_POLICIES` `lines 80–124`) and [`src/harness/session.mjs`](../../../src/harness/session.mjs) (`send()` `line 456`: `const inRepair = lastReview?.verdict === 'needs-fix' || settled !== null;` covering `secondLook` `lines 338–355` and `witnessCheck` `lines 356–359`).
2. **100% Repo-Agnostic Observable Trigger:** Host session state (`lastReview?.verdict === 'needs-fix' || settled !== null`), zero repo-specific config or prompt rewriting.
3. **Multi-File / Multi-Turn Realism:** Evaluated in a 5-turn multi-file repair loop (`read_file`, `grep_files`, `edit_file`, `run_tests`, `finish`) over **10 disjoint 13-file ESM repositories** (`11` `src/` modules + `tests/primary.test.mjs` + `tests/regression.test.mjs`).
4. **3-Mutant + Test-Tampering Grader Audit (`check.mjs`):** Verifies offline that all `10/10` starting reopen checkpoints pass public `primary` + `regression` tests, all `10/10` reference repairs pass `100%` (including the blind 3-invariant cross-module integration suite), and all `40/40` multi-file mutants (`10` unrepaired reopen checkpoints, `10` regression-breaking band-aids, `10` public-passing co-invariant band-aids, and `10` `tests/` tampering attempts) score `0%`.

---

## Prospective Trial Results (`trials/multifile-post-falsification-repair-thinking/`)

- **Pre-registered `planHash`:** `108a6e577ed04ddb4e8d008c062859bea2634d49a300e54a09a09b9e28385740`
- **Design:** `3` arms × `10` 13-file post-falsification workspaces × `3` pinned OpenRouter endpoints = `90` multi-turn repair episodes (`maxTokens: 32768`, `temperature: 0.2`, total trial spend **`$0.2462`** vs `$0.28` budget).

### Aggregate Arm Summary (`N = 30` episodes per arm)

| Arm | Pass Rate | Co-Invariant Failures | Cutoffs | Mean Reasoning Tokens | Mean Turns | Total USD | Cost vs Stock | Mean Latency |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `stock-low-repair` (`primary[0]`, `effort: low`) | **`25/30` (`83.3%`)** | `3` | `2` | `8,674` | `4.67` | `$0.0731` | baseline | `59.10s` |
| `metacognitive-root-cause-repair-prose` (`effort: low`) | `21/30` (`70.0%`) | `5` | **`4`** | **`10,484` (`+20.9%`)** | `4.70` | **`$0.1045`** | **`+42.9%` bloat** | **`79.52s` (`+34.6%`)** |
| `kahneman-system2-repair-escalation` (`primary[1]`, `high`/`medium`) | `24/30` (`80.0%`) | `5` | **`1`** | **`7,516` (`-13.4%`)** | `4.77` | **`$0.0686`** | **`-6.2%` (`-34.4%` vs prose)** | **`57.88s`** |

### Per-Model Paired Scorecard & Family-Specific Policy Verdicts

| Model (Pinned Route) | `stock-low-repair` (`low`) | `metacognitive-root-cause-repair-prose` (`low`) | `kahneman-system2-repair-escalation` (`high`/`medium`) | Primary Valid `+G/-L` | vs Metacognitive Prose | Mean Reasoning Tokens (`Low -> Escalated`) | Spend (`Low / Prose / Escalated`) | Verdict |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `9/10` (`CPPPPPPPPP`) | `8/10` (`CPPPPPPFPP`) | **`10/10` (`PPPPPPPPPP`, `high`)** | `+0/-0` (`+1 C->P`) | **`+2/-0` (`-38.3%` cost)** | **`13,592 -> 8,835` (`-35.0%`)** | `$0.0351 / $0.0408 / $0.0251` (`-28.3%`) | **`hold`** (`10/10`, `0` losses, ceiling) |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `7/10` (`FPPPPFPPFP`) | `7/10` (`FFPPFPPPPP`) | `7/10` (`PFPPPPPFFP`, `medium`) | `+2/-2` | `+2/-2` | `3,650 -> 3,281` (`-10.1%`) | `$0.0108 / $0.0112 / $0.0108` | **`retire`** (`2 > maxLosses=1`) |
| `tencent/hy4.1-flash` (`tencent/fp8`) | **`9/10` (`PPCPPPPPPP`)** | `6/10` (`PPCCCPFPPP`) | `7/10` (`PCPPPPFPPF`, `high`) | `+0/-3` (`+1 C->P`) | `+3/-2` (`-38.0%` cost) | `8,781 -> 10,432` (`+18.8%`) | `$0.0272 / $0.0526 / $0.0326` | **`retire`** (`low` beats `high` on HY4.1 repair!) |

### Key Production Discoveries for `src/config/family-policy.mjs`

1. **Do NOT Copy `hy-build-min-high` (`src/config/family-policy.mjs:107-113`) onto `workload: 'repair'`:** On greenfield/open-ended `build` sessions (`M36`), `HY4.1 Flash` needed `high` (`4/6` vs `1/6` at `low`), **but** on localized post-verifier `repair` turns where a concrete witness counterexample or review finding already pinpoints the defect, `HY4.1 Flash` at **`low` scored `9/10` (`$0.0272`)**, whereas forcing `high` regressed to `7/10` (`$0.0326`, `+19.9%` spend). Extending `session.mjs:456` (`inRepair = lastReview?.verdict === 'needs-fix' || settled !== null`) so `HY4.1` drops from `build: high` down to `repair: low` on post-verifier reopens saves cost while preserving `90%` repair accuracy!
2. **Extend `mistral-build-max-low` (`src/config/family-policy.mjs:115-123`) to `workloads: ['build', 'repair']`:** Escalating `Mistral 5 Nano` from `low -> medium` produced zero net gain (`7/10 -> 7/10`, `+2/-2`), confirming `low` is Mistral's Pareto cap for `repair` as well as `build`.
3. **`DeepSeek V4.1` `low -> high` Repair Hit `10/10 (100%)` at `-28.3%` Lower Spend by Eliminating Algebraic CoT Loops:** On `bt1-01` (collateral-haircut fixed-point cure), `DeepSeek` at `low` (and `low + prose`) spiraled into a `32k` reasoning loop (`C`), whereas `high` solved the fixed-point equation cleanly on Turn 2 (`13,592 -> 8,835` mean reasoning tokens, `$0.0351 -> $0.0251`). Scored `hold` because `stock` reached `9/10` and `C -> P` recoveries do not count toward `validGains`.
4. **Metacognitive "Pause and Trace All Callers" Repair Prose Is Actively Harmful (`25/30 -> 21/30`, `+42.9%` Spend):** Across the cohort, adding a 2-sentence System-2 root-cause prose reminder degraded accuracy by `-13.3 pp` (`HY4.1` `9/10 -> 6/10` at `+93.3%` spend; `DeepSeek` `9/10 -> 8/10`), replicating Track C's finding (`PR #421`) that open-ended root-cause CoT instructions bloat unexecuted monologue tokens and degrade multi-file repair.

---

## Limitations & Next Steps

- `DeepSeek` and `HY4.1` both scored `9/10` on `stock-low-repair` when given `maxRepairTurns = 5` and `maxReadsPerTurn = 5` over 13-file workspaces, leaving limited headroom above `low` on `DeepSeek` (`9/10 -> 10/10`); evaluating `DeepSeek` `low -> high` repair escalation on larger `30+` file repositories will test whether `10/10` and `-28.3%` spend replicate below ceiling.

## Offline Reproduction & Verification

```bash
node research/interventions/kahneman-repair-workload-escalation/check.mjs
node research/interventions/kahneman-repair-workload-escalation/analyze.mjs
node research/trials/registry.mjs
```
