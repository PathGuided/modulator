# Phase-Adaptive Reasoning Controller

## 1. What failure did you observe, and where is the evidence?

In `src/config/family-policy.mjs` and `src/harness/session.mjs`, Modulator assigns a single static `reasoning.effort` across an entire multi-turn `build` session—for example `high` on every turn for `tencent/hy4.1-flash` (`hy-build-min-high`, PR `#455`), and `low` on every turn for `deepseek/deepseek-v4.1-flash-1214` (`deepseek-build-min-low`, PR `#488`) and `mistralai/mistral-5-nano` (`mistral-build-max-low`, PR `#499`).

In multi-file repository sessions, turns fall into two structurally distinct regimes:
1. **Reconnaissance & Post-Green Cooldown Turns:** Initial directory/file discovery (`list_files`, first `read_file`) and final post-verification completion (`finish` after `run_tests` exits `0` on a clean tree), where elevated chain-of-thought reasoning burns extra wall-clock latency and completion tokens without changing tool selection.
2. **Cross-Module Synthesis & Repair Turns:** Multi-file design/editing after `>= 2` source files enter context or immediately after a failing test/tool execution, where static floor effort (`none` / `minimal`) failed cross-module invariants on black-box symptom tickets during disjoint 2-task scratch calibration (`static-floor-effort` `3/6 = 50.0%` vs `schmitt-phase-adaptive-effort` `5/6 = 83.3%`, with `deepseek/deepseek-v4.1-flash-1214` improving `0/2 -> 2/2`).

## 2. Which concept might explain the failure?

- **Otto Schmitt (1938), ["A Thermionic Trigger"](https://doi.org/10.1088/0950-7671/15/1/305), *Journal of Scientific Instruments* 15(1):24–26** — Schmitt-trigger hysteresis separates the upper activation threshold (entering high-gain synthesis upon accumulating `>= 2` source files, dirty uncommitted edits, or any test/tool error) from the lower release threshold (decaying back to floor effort only after edits have been verified by an exit-0 test run with zero subsequent dirty mutations, protected by a 2-turn hold counter to prevent single-turn chattering).
- **L. S. Pontryagin et al. (1962), *The Mathematical Theory of Optimal Processes* / Dual-Process Resource Allocation (Kahneman 2011)** — When per-turn reasoning cost is linear in allocated thinking tokens and marginal accuracy gain concentrates in cross-module synthesis and error-recovery steps, bang-bang effort switching between `{ floor, elevated }` family bounds dominates uniform allocation across routine discovery and finish turns.
- *Analogy vs. evidence:* Electronic Schmitt triggers and optimal-control switching curves motivate the hysteretic controller structure by analogy; whether per-turn `reasoning.effort` switching improves accuracy over static floor effort or compresses CoT tokens and latency relative to static elevated effort is tested empirically below across 72 paired multi-turn repository builds.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

- **What changes (`controller.mjs`):** A `$0-LLM` deterministic host controller (`createPhaseAdaptiveController`) selects `reasoning.effort` before each provider request in a multi-turn tool loop (`<= 8` turns):
  - `static-floor-effort` (`primary[0]`): `none` on `tencent/hy4.1-flash` and `deepseek/deepseek-v4.1-flash-1214`; `minimal` on `mistralai/mistral-5-nano` on every turn.
  - `static-elevated-effort` (production active control): `high` on `tencent/hy4.1-flash` (`#455`); `low` on `deepseek/deepseek-v4.1-flash-1214` (`#488`) and `mistralai/mistral-5-nano` (`#499`) on every turn.
  - `schmitt-phase-adaptive-effort` (`primary[1]`): starts at `floor` (`RECON_DISCOVERY`), switches to `elevated` (`SYNTHESIS_CRUNCH`, `holdTurns = 2`) as soon as `distinctSourceReads >= 2`, `dirtySinceGreen === true`, or any tool/test turn fails, and drops back to `floor` (`VERIFIED_COOLDOWN`) once `hasEdited && lastCheckExitCode === 0 && !dirtySinceGreen && !lastTurnHadError`.
- **What stays fixed:** Identical system prompt, identical user issue prompt, identical 9–11-file repository workspaces, identical 7 tool schemas (`list_files`, `read_file`, `grep_files`, `git_diff`, `edit_file`, `run_tests`, `finish`), `temperature = 0.2`, `max_tokens = 16384`, and pinned OpenRouter provider routing (`allow_fallbacks: false`). Zero prompt text or hint tokens are injected into the conversation.

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Prediction:** `schmitt-phase-adaptive-effort` matches `static-elevated-effort` pass rates while cutting reasoning tokens by `20%–30%` and reducing wall-clock session latency by eliminating elevated CoT on initial recon and post-green confirmation turns, and outperforms `static-floor-effort` whenever tasks lack step-by-step specification Localization.
- **Nearby harm / reversal regime:**
  1. **Large monorepos requiring `>= 10` pure recon turns before editing:** Elevating at `distinctSourceReads >= 2` will switch to `elevated` early during broad file browsing; larger repositories should raise `minReadsForSynthesis` (or gate synthesis elevation on first write/plan intent or first failing check).
  2. **Deceptive first-read architectural traps:** If choosing *which* second directory to inspect on Turn 1 itself requires deep deductive reasoning from an ambiguous stack trace, floor effort on Turn 1 could follow a suboptimal initial grep path before Turn 2 elevates.

---

## Mandatory Modulator `src/` Transfer Gates

1. **Exact Modulator Integration Point:**
   - `src/config/family-policy.mjs`: Expose `{ floor, elevated }` build thinking bounds per model family (`hy`: `{ floor: 'none', elevated: 'high' }`, `deepseek`: `{ floor: 'none', elevated: 'low' }`, `mistral`: `{ floor: 'minimal', elevated: 'low' }`).
   - `src/harness/session.mjs`: Maintain per-session `PhaseAdaptiveController` state inside `runSession()`, updating `recordTurnEvents()` inside `runCalls()` and resolving per-turn `thinking` right before each `send()` call.
2. **100% Repo-Agnostic Observable Trigger:**
   - Reads only host-level tool-call metadata already tracked in `src/harness/session.mjs`: distinct non-test `read` path count, `edit`/`write` dirty flag since last green check, latest test/check exit code (`details.exitCode`), and `result.isError`. Zero repo-specific keywords, AST rules, or extra LLM calls.
3. **Multi-File / Multi-Turn Realism:**
   - Evaluated in a live `<= 8`-turn tool-calling loop over **8 self-contained 9-to-11-file CommonJS service repositories** (`6–8` `src/` modules + `README.md` + `package.json` + immutable `test/*.test.js`), where every reference fix spans `2–4` distinct `src/` modules.
4. **3-Mutant Grader Audit (`check.mjs`):**
   - `check.mjs` deterministically verifies that every task's unpatched workspace fails (`0%`), every clean multi-file `referencePatch` passes both public `test/*.test.js` and hidden cross-module invariant suites (`100%`), and **all 24 mutant patches** (18 multi-file and 6 single-file, three per task) are rejected (`0%`).

---

## Trial Results: `trials/multiturn-discovery-vs-synthesis-effort-control/`

- **Design:** Prospective paired 3-arm multi-turn build study (`8` 9–11-file repositories $\times$ `3` arms $\times$ `3` pinned OpenRouter endpoints = `72` multi-turn sessions; `planHash = ec611cdc448cd714afbe148863c0d8034f653b6a97155e1f94aa7055bf6a7c22`).
- **Total Spend:** **`$0.06316`** across all 72 multi-turn sessions (`budgetUsd = $0.30`, `0` cutoffs, `0` invalid runs).

### Paired Per-Model Multi-Turn Scorecard

| Pinned Model (`provider`) | Arm | Pass Rate | Total USD | Cost / Pass | Mean Session Latency | Total CoT Tokens (Mean / Build) | Elevated / Total Turns | Verdict |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `static-floor-effort` (`none`) | `8/8` (`100%`) | `$0.003352` | `$0.00042` | `20.26s` | `0` (`0`) | `0.0 / 8.0` | — |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `static-elevated-effort` (`high`, `#455`) | `8/8` (`100%`) | `$0.006437` | `$0.00080` | `28.43s` | `19,348` (`2,419`) | `8.0 / 8.0` | — |
| `tencent/hy4.1-flash` (`tencent/fp8`) | **`schmitt-phase-adaptive-effort`** | **`8/8` (`100%`)** | **`$0.006167`** | **`$0.00077`** | **`25.17s` (`-11.5%`)** | **`14,849` (`1,856`, `-23.3%`)** | **`4.9 / 8.0`** | **`hold`** |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `static-floor-effort` (`none`) | `8/8` (`100%`) | `$0.006291` | `$0.00079` | `11.91s` | `0` (`0`) | `0.0 / 8.0` | — |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `static-elevated-effort` (`low`, `#488`) | `8/8` (`100%`) | `$0.009762` | `$0.00122` | `20.64s` | `11,623` (`1,453`) | `7.9 / 7.9` | — |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | **`schmitt-phase-adaptive-effort`** | **`8/8` (`100%`)** | **`$0.010114`** | **`$0.00126`** | **`16.41s` (`-20.5%`)** | **`8,722` (`1,090`, `-25.0%`)** | **`4.1 / 8.0`** | **`hold`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `static-floor-effort` (`minimal`) | `8/8` (`100%`) | `$0.007413` | `$0.00093` | `11.54s` | `14,177` (`1,772`) | `0.0 / 6.9` | — |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `static-elevated-effort` (`low`, `#499`) | `8/8` (`100%`) | `$0.007144` | `$0.00089` | `12.21s` | `14,736` (`1,842`) | `6.6 / 6.6` | — |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | **`schmitt-phase-adaptive-effort`** | **`8/8` (`100%`)** | **`$0.006478`** | **`$0.00081`** | **`11.46s` (`-6.2%`)** | **`10,634` (`1,329`, `-27.8%`)** | **`2.5 / 7.1`** | **`hold`** |

### Key Scientific & Runtime Insights

1. **Consistent CoT & Latency Compression Against Live Production Static Policies (`-23.3%` to `-27.8%` CoT across `3/3` Models):**
   Compared directly against Modulator's shipped static `family-policy.mjs` build levels (`static-elevated-effort`), `schmitt-phase-adaptive-effort` maintained `24/24` (`100%`) accuracy while cutting reasoning tokens on every model: **`-23.3%` CoT & `-11.5%` latency** on `HY4.1 Flash`, **`-25.0%` CoT & `-20.5%` latency** on `DeepSeek V4.1 Flash`, and **`-27.8%` CoT, `-6.2%` latency, & `-9.3%` lower cost/pass** on `Mistral 5 Nano` (where `schmitt-phase-adaptive-effort` was also `-12.6%` cheaper than `static-floor-effort`!).
2. **Why `static-floor-effort` Hit Ceiling (`24/24`) Despite `3/6` (`50.0%`) Disjoint Calibration (Interactive Test-Verifier Effect):**
   In disjoint scratch calibration (`calib-az-v2`), issue prompts reported only high-level black-box customer symptoms, yielding `3/6` (`50.0%`) on `static-floor-effort` vs `5/6` (`83.3%`) on `schmitt-phase-adaptive-effort`. In the 8 prospective tasks, both the issue description and `README.md` stated explicit domain invariants while the agent had up to 8 interactive `edit_file -> run_tests` turns—allowing even `effort = 'none'` models to lean on `run_tests` as an external verifier. Because `primary` was pre-registered as `["static-floor-effort", "schmitt-phase-adaptive-effort"]` with `minNetGains: 2`, all three endpoints are honestly recorded as **`hold`**.

## Limitations & Next Steps

- The registered plan specified 9–10 files. The proration fixture contains 11 files, including eight source modules. The other seven fixtures follow the planned range. All arms used the same fixtures and eight-turn budget. Validating accuracy lift over `static-floor-effort` requires either ambiguous black-box symptom tickets (matching `calib-az-v2`) or larger `20+`-file repositories where blind trial-and-error against `run_tests` exhausts the turn budget.

## Offline Reproduction & Verification

```bash
node research/interventions/phase-adaptive-reasoning-controller/check.mjs
node research/interventions/phase-adaptive-reasoning-controller/analyze.mjs
node research/trials/registry.mjs
```

## Does lower discovery effort transfer to Pi?

The earlier suite saturated even with thinking disabled where supported.
The [black-box follow-up](../blackbox-sprt-effort-escalator/README.md)
had headroom, but it used a custom tool loop and compared Hy to low.
Test the cheaper first turn and post-green cooldown in Pi against high
for Hy and low for DeepSeek, Mistral and Ember. Ember has no automatic
build policy here, so low is a study setting.

Use the build request in `extensions/modulator.ts`, with bounds from
`src/config/family-policy.mjs`. A corresponding harness policy would apply
in `src/harness/session.mjs`. The experiment changes only the reasoning
field before each request, using prior tool results, errors, source reads,
edits and passing test commands. No user thinking override is supplied.
A first turn spent finding files may gain time. A first turn planning the
whole repair, or a partial test pass followed by more work, can lose it.

Use real Pi tools on multi-module CommonJS incidents with a visible
reproduction and a separate cross-module audit. Run the existing reference
and three distinct mutants per incident before registration. Keep the
production build extension active with self-review disabled in both arms.
Exclude above-low DeepSeek and Mistral, the easier suite and unchanging
floor arms. Compare acceptance and total cost per pass independently
for each family. No changes to any defaults during the trial.

### Live Pi calibration

All four routes passed the insurance audit and missed the warehouse audit
in both arms. Each built **two distinct incidents** per arm from the earlier
black-box study. All 16 passed the visible test. Inspecting only that test
would have hidden every failure. The two-task comparison cost $0.023172
across 149 requests. The table gives totals per arm in
[plan order](trials/pi-calibration/plan.json), with static first.
There were no invalid runs or cutoffs.

| Route | Passes | USD per pass | Calls | Seconds | Decision for this schedule |
| --- | --- | --- | --- | --- | --- |
| DeepSeek | 1 → 1 | .001501 → .001624 | 8 → 12 | 25.62 → 27.27 | Reject |
| Mistral | 1 → 1 | .003554 → .002482 | 20 → 17 | 52.31 → 34.80 | Replicate cost |
| Hy | 1 → 1 | .003763 → .003569 | 31 → 29 | 163.30 → 133.72 | Reject |
| Ember | 1 → 1 | .003318 → .003361 | 18 → 14 | 29.32 → 18.07 | Reject |

The smallest reasoning trace did not guarantee savings. On DeepSeek
reasoning tokens fell from 1,496 to 138 while total billed cost rose 8%.
Neither adaptive build used a native file edit. The insurance build
remained at the discovery floor for all six calls. Shell reads and writes
can bypass this controller. A fast passing test can also precede a failed
independent audit. Preserve existing floors and ceilings.

### Measurement and reproduction

- Run `node trials/pi-calibration/check.mjs` from this directory to check
  the eight native reference solutions, eight broken starts and 24 mutants.
  The fixture imports Node's test runner and strict assertions. Only the
  customer incident is visible to the builder.
- Use the frozen assignments with Pi 1.10.0, the build extension at
  `b17f51b1`, and [the effort extension](trials/pi-calibration/effort.mjs).
  Set `TRIAL_ARM` for each isolated workspace. Each session starts with a
  fresh agent directory at low, no other extensions, no skills, no review
  and no explicit thinking override. The extension sets request effort
  directly. This tests request behavior, not interactive override handling.
- The private transport checked the model and single pin with no fallback,
  charged each call from reported usage and verified the returned provider.
  The Linux sandbox exposed a local relay without provider credentials.
  Streaming replies were buffered for verification in both arms. Build time
  includes tool execution and excludes grading. The session ran without
  a wall-clock or turn limit.
- Grade the changed source in isolation with the original public test and
  the separate audit using Node 24. Require both exit codes to be zero
  and confirm tests actually ran. A preliminary collector assumed TAP
  while Node printed its default reporter. All calibration patches were
  regraded with explicit TAP and checked against the original summaries
  before scoring. No model sessions were repeated. Authentication errors
  were checked separately.
- Run `node trials/pi-calibration/analyze.mjs` to verify the two schedules
  and recalculate the [calibration](trials/pi-calibration/result.json)
  and [replication](trials/pi-cost/result.json) separately. In the saved
  outcomes, flags denote public and audit passes in that order. Calls count
  requests, including completion. Reasoning is reported output reasoning
  tokens. No raw replies, private paths or credentials are included.

### Mistral cost replication

**Reject this schedule for rollout.** The 30% saving in calibration
reversed on six separate incidents. Both policies passed 6/6 with no
invalid sessions or cutoffs. Adaptive effort was cheaper on one task,
against four required. Its cost per pass rose **34.1%**. These are the
other six incidents from the earlier study, independent of calibration
but from the same fixture family.

| Mistral | USD | USD per pass | Calls | Reasoning tokens | Total seconds |
| --- | ---: | ---: | ---: | ---: | ---: |
| Static low | .009671 | .001612 | 57 | 21,677 | 165.03 |
| Adaptive | .012969 | .002162 | 71 | 32,680 | 217.04 |

The [replication](trials/pi-cost/plan.json) cost $0.022640. Although
32 of 71 adaptive calls used minimal effort, the adaptive builds used
14 more calls overall. The panel has one sample per condition and no
accuracy headroom. It supports keeping the defaults, without establishing
which phase caused the additional work.
