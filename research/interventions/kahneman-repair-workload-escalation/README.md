# Kahneman Repair Workload Escalation (`kahneman-repair-workload-escalation`)

## 1. What failure did you observe, and where is the evidence?

Inspecting [`src/config/family-policy.mjs`](../../../src/config/family-policy.mjs) and [`src/harness/session.mjs`](../../../src/harness/session.mjs) uncovered two structural gaps in Modulator's per-workload reasoning controller:

1. **Unconfigured `workload: 'repair'` Policy Slot (`src/config/family-policy.mjs:15, 22, 80-124`):**
   - `WORKLOADS` (`line 15`) and `WORKLOAD_ENV_VARS` (`line 22`) define `'repair'` (`PI_MODULATOR_REPAIR_THINKING`), yet `DEFAULT_WORKLOAD_THINKING_POLICIES` (`lines 80–124`) specifies **zero** `workloads: ['repair']` rules—leaving post-review repair thinking uncalibrated across `DeepSeek`, `Mistral`, and `Hy`.
2. **Routing after a second look or witness reopens a build**
   - In [`session.mjs`](../../../src/harness/session.mjs), the request loop selects `repairComplete` only when `lastReview?.verdict === 'needs-fix'`.
   - The `reopen` function sets `settled` without changing that verdict. A witness or second look that reopens an accepted finish can therefore leave the next turn on `complete`.

Meanwhile, in disjoint 2-task post-reopen repair calibration (`3/6 = 50.0%` baseline pass rate at `effort: "low"`), builders confronted with a coupled 3-invariant defect after passing initial public tests frequently applied local 1-line symptom patches or hit reasoning-loop cutoffs on non-linear collateral/proration constraints.

## 2. Which concept might explain the failure?

- **Dual-Process Cognitive Control & Disconfirmation-Triggered System-2 Escalation (Daniel Kahneman, 2011, *Thinking, Fast and Slow*; Jonathan St. B. T. Evans & Keith E. Stanovich, 2013, *Perspectives on Psychological Science* 8(3):223–241)**:
  - *Analogy:* Default-interventionist dual-process theory predicts that fast, low-effort heuristic generation (System 1) is efficient during routine build exploration, **until** an external falsifier (`isolated-review` `needs-fix`, `second-look`, or `witness` counterexample probe) disconfirms the builder's initial mental model—at which point resolving simultaneous conservation, rollback, and remainder invariants may require higher-effort analytical deliberation (System 2) without adding verbose metacognitive prose to the prompt.
  - *Empirical Test:* Because model families differ sharply in how their RL reasoning budgets respond to `reasoning.effort` vs. prompt-level "think carefully" instructions, only a controlled 3-arm multi-file repair trial can distinguish genuine System-2 inference gains from over-thinking / over-refactoring harm.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

- **Proposed trigger.** The host selects repair effort when `lastReview?.verdict === 'needs-fix' || settled !== null`. The trial simulates this point with five scripted witness prompts and five scripted review findings.
- **3 Paired Experimental Arms (`kahneman-escalation.mjs` `resolveRepairPolicyForArm`):**
  1. `stock-low-repair` (`primary[0]`): `reasoning.effort = "low"` across all post-falsification repair turns (`<= 5` turns).
  2. `metacognitive-root-cause-repair-prose` (`$0-LLM` active prose control at `reasoning.effort = "low"`): appends a root-cause checklist (*"Pause before editing: trace every interacting caller, ledger/conservation invariant, and atomic rollback or idempotency path across sibling modules so fixing this failure does not introduce a collateral co-invariant regression."*).
  3. `kahneman-system2-repair-escalation` (`primary[1]`): `0` extra prompt words; escalates `workload: 'repair'` `reasoning.effort` from `low -> high` on `deepseek/deepseek-v4.1-flash-1214` and `tencent/hy4.1-flash`, and from `low -> medium` on `mistralai/mistral-5-nano` (respecting Mistral's `#499` `high`-effort CoT ceiling).
- **What stays fixed:** Identical starting 13-file repository state (already passing `tests/primary.test.mjs` and `tests/regression.test.mjs`), identical verifier reopen finding/witness (`5` `witness` + `5` `isolated-review` reopens), pinned provider routes, temperature (`0.2`), `maxTokens` (`32768`), and 5-turn repair limit.

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Predicted improvement:** Fewer multi-module co-invariant regressions and fewer stuck-algebra CoT loops than `stock-low-repair`, while outperforming prose-only metacognitive instructions.
- **Possible harm.** Higher effort or an extra prompt could add latency and cost without improving a localized repair. The recorded calls measure outcomes, length stops and usage. They do not reveal how a model reasoned about the repair.

---

## v2 Multi-File Runtime Transfer Gate

1. **Proposed integration.** Configure `repair` in [`src/config/family-policy.mjs`](../../../src/config/family-policy.mjs) and use the proposed trigger in the request loop in [`src/harness/session.mjs`](../../../src/harness/session.mjs).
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

### Implications for repair effort

1. **HY4.1 Flash.** High effort scored 7/10 at $0.0326 against 9/10 at $0.0272 for low effort. Of the three losses, `bt1-02` cut off and `bt1-07` failed the blind suite, both with zero files edited. Only `bt1-10` recorded edits (three files). These results favor keeping low effort for this task set. They do not establish excessive refactoring as the cause.
2. **Mistral 5 Nano.** Medium and low effort both scored 7/10. Two gains and two regressions exceeded the one-loss limit, so the trial retires escalation.
3. **DeepSeek V4.1.** High effort scored 10/10 at $0.0251 against 9/10 at $0.0351 for low effort. On `bt1-01` both low-effort arms ended in a cutoff. High effort hit the length limit on turn 4, continued and finished on turn 5. The sole gain was a cutoff recovery, which does not count toward `validGains`.
4. **Repair checklist.** With the reminder at low effort, the cohort passed 21/30 against 25/30 without it. Spend rose from $0.0731 to $0.1045 and cutoffs rose from two to four.

---

## Limitations & Next Steps

The [observations](trials/multifile-post-falsification-repair-thinking/observations.json) compare efforts after the same scripted messages. Replaying the five witness probes against `initialFiles` reproduced only `bt1-09` as written. The first four prompts therefore differ from what a live verifier would have reported.

| Task | Prompt’s claimed result | Replay on the starting workspace |
| --- | --- | --- |
| `bt1-01` | Deficit of 1,140 cents | Deficit of 1,020 cents |
| `bt1-03` | Equity of 100,976 against 101,526 | 100,726 against 101,276, the same 550-unit gap |
| `bt1-05` | Global tokens reached 60 | The assertion passed with 50 global and 65 local tokens |
| `bt1-07` | Active holds of −10,000 cents | Active holds of 250 cents |
| `bt1-09` | Four units still reserved | Four units still reserved |

The original prompts and grades remain part of the trial record. Replicate with live verifier output before estimating the effect of changing session routing. DeepSeek and HY4.1 both started at 9/10, leaving little room for gains.

## Offline Reproduction & Verification

```bash
node research/interventions/kahneman-repair-workload-escalation/check.mjs
node research/interventions/kahneman-repair-workload-escalation/analyze.mjs
node research/trials/registry.mjs
```
