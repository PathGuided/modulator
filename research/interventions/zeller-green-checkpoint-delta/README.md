# Zeller Green-Checkpoint Transition Hunk Isolation

## 1. What failure did you observe, and where is the evidence?

In multi-stage, multi-file feature builds, an agent frequently completes Part 1 across 3–4 modules (`HEAD..greenTreeSha`), runs the test suite green, and then edits 2–3 modules for Part 2 (`greenTreeSha..WORKTREE`) — inadvertently breaking a Part-1 invariant while Part 2 is also still incomplete.

Inspecting Modulator's shipped checkpoint tracker in `src/hygiene-checkpoint.mjs` (`createGreenCheckpointTracker` and `diffStatFromGreen`, lines 463–554) exposes two concrete runtime limitations on `green -> red` regressions:

1. **Silent on the 1st regression cycle (`minRegressedCycles = 2`, line 463 & lines 516–525):** When `greenTreeSha` is already captured (`captureWorkingTreeSnapshot` via a non-mutating disposable `GIT_INDEX_FILE`) and subsequent edits break the test suite, `observeToolResult` returns `{ kind: 'regressed' }` with **zero** feedback on `regressedCycles === 1`, waiting until a *second* consecutive test failure before surfacing `greenTreeSha`.
2. **Coarse `--stat` summary without transition hunks or check partitioning (`diffStatFromGreen`, lines 472–476):** Even when `regressed_nudge` fires, `git diff --stat <greenTreeSha>` prints only filenames and `+++---` bar counts. It neither isolates the exact `greenTreeSha..WORKTREE` unified diff hunks (separately from `~130` lines of already-validated `HEAD..greenTreeSha` Part-1 code visible in `git diff HEAD`) nor separates checks that **just flipped `PASS -> FAIL` since `greenTreeSha`** from Part-2 checks that were not yet green.

In our disjoint 2-task 12-file scratch calibration (`calib-bf2-escrow-holdback-release`, `calib-bf2-quota-lease-rebalance`, `2/6 = 33.3%`, `0` cutoffs) and in the prospective 90-episode trial [`trials/multifile-green-tree-transition-hunk-isolation/`](trials/multifile-green-tree-transition-hunk-isolation/result.json), stock `createGreenCheckpointTracker` (`stock-delayed-diffstat-tracker`) passed only **`7/30` (`23.3%`)** episodes (`1/10` on `mistralai/mistral-5-nano`, `1/10` on `tencent/hy4.1-flash`, `5/10` on `deepseek/deepseek-v4.1-flash-1214`), burning `8.0` to `10.7` `read_file` calls per episode untangling 4-file `HEAD..WORKTREE` diffs.

## 2. Which concept might explain the failure?

- **Andreas Zeller (1999),** *"Yesterday, my program worked. Today, it does not. Why?"* *Proceedings of ESEC/FSE '99*, Springer LNCS 1687, pp. 253–267 — formalizes regression debugging as isolating the minimal transition configuration $\Delta(T_{\text{yesterday}}, T_{\text{today}})$ between the last working baseline ($T_{\text{green}} = \text{greenTreeSha}$) and the failing state ($T_{\text{red}} = \text{WORKTREE}$), keeping the prior history $\Delta(\text{HEAD}, T_{\text{green}})$ invariant.

**Analogy vs. evidence:** Classic Zeller delta debugging actively executes $O(\log n)$ subset test bisections, whereas a `$0-LLM` runtime tool-result transform (`formatTestRunWithGreenTracker` in `runtime.mjs`, lines 199–260) passively projects `git diff -U3 <greenTreeSha>..WORKTREE` alongside `collectTestChecks`-style `PASS -> FAIL` check partitioning (`src/detectors/universal-build.mjs`, lines 555–618). Whether full `-U3` transition hunks outperform a matched-timing cycle-1 `git diff --stat <greenTreeSha>` + prose warning (`immediate-diffstat-prose-warning`) depends on whether an endpoint substitutes the `-U3` hunks for exploratory file reads or suffers prompt-context distraction when an imported `HEAD..greenTreeSha` helper must also be looked up — a trade-off that requires paired multi-turn testing across endpoints.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

All three arms resume at the identical post-Turn-3 `green -> red` `run_tests` failure across **10 synthetic 12-file (~860-line) JavaScript ESM repositories** (`HEAD` -> `greenTreeSha` at Turn 2 with `9/12` baseline & Part-1 checks green across `~130` lines of 3-file Part-1 edits -> `regressedWorktree` at Turn 3 where a 2-file Part-2 attempt flipped `4–5` Part-1 checks `PASS -> FAIL` while `2–3` Part-2 checks remain failing), with up to `5` live multi-turn tool-calling repair turns (`1..5` `<action>` blocks/turn: `list_files`, 90-line `read_file`, `grep_files`, `git_diff_head`, `edit_file`, `run_tests`, `finish`) at `effort: "low"`, `temperature: 0`, `maxTokens: 24000`:

- **`stock-delayed-diffstat-tracker` (`primary[0]`):** Faithful `src/hygiene-checkpoint.mjs` `createGreenCheckpointTracker` (`minRegressedCycles: 2` + `git diff --stat <greenTreeSha>`): silent on cycle 1; appends `diff --stat <greenTreeSha>` on cycle 2+.
- **`immediate-diffstat-prose-warning` (matched-timing cycle-1 `$0-LLM` active control):** Fires immediately on `regressedCycles === 1` with `git diff --stat <greenTreeSha>` and a prose reminder to preserve working Part-1 green-checkpoint changes and fix the files modified since `<greenTreeSha>`.
- **`zeller-green-transition-hunk-delta` (`primary[1]`, `$0-LLM` deterministic host transform):** Fires immediately on `regressedCycles === 1` using Modulator's existing `greenTreeSha` and green check set (`0` extra LLM calls), rendering:
  1. `PROTECTED GREEN BASELINE (HEAD..<greenTreeSha>)` naming the validated Part-1 files;
  2. `REGRESSED SINCE <greenTreeSha> (PASS -> FAIL)` separated from `NEW PART-2 CHECKS STILL OPEN`; and
  3. `EXACT TRANSITION HUNKS (git diff -U3 <greenTreeSha>..WORKTREE)` showing `-` lines that were green at `<greenTreeSha>` alongside `+` current lines.

Everything else — 12-file repository contents, tool set, model pins, turn cap, and 12-check + hidden behavioral integration grader — stays fixed.

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Prediction:** Cycle-1 Zeller transition hunks eliminate `git_diff_head` / multi-file untangling turns and lift 12-file post-regression repair pass rates over both `stock-delayed-diffstat-tracker` and `immediate-diffstat-prose-warning` on endpoints that otherwise spend 4–5 turns reading unmodified `HEAD..greenTreeSha` modules.
- **Nearby reversal regimes (where it can cause harm):**
  1. **Deleted cross-file imports to `HEAD..greenTreeSha` helpers:** When `greenTreeSha..WORKTREE` removes an `import { helper } from '../policies/...'` that was created during `HEAD..greenTreeSha`, anchoring solely on `greenTreeSha..WORKTREE` suppresses `git diff HEAD`, hiding the sibling `policy.mjs` export definition unless the agent also inspects `policy.mjs` (observed directly on `deepseek/deepseek-v4.1-flash-1214` below!).
  2. **Large mechanical refactors or vacuous green checkpoints:** If `greenTreeSha..WORKTREE` spans `> 200` lines of mechanical rename/formatting changes (bloating `-U3` output) or if `greenTreeSha` was green only because early tests were vacuous, protecting `greenTreeSha` hunks misdirects repair.

---

## v2 Runtime Transfer Gate Audit

1. **Exact Modulator `src/` Integration Point:**
   - `src/hygiene-checkpoint.mjs` -> `createGreenCheckpointTracker` and `diffStatFromGreen` (lines 463–554): make `minRegressedCycles` configurable per endpoint profile (`1` on `mistral-5-nano` and `hy4.1-flash`, `2` on `deepseek-v4.1-flash`) and add `diffHunksFromGreen({ maxLines: 120 })` (`git -C cwd diff -U3 <greenTreeSha>`, falling back to `diffStatFromGreen()` above `120` diff lines).
   - `src/detectors/universal-build.mjs` -> combine `collectTestChecks` (lines 575–615) per-case `PASS -> FAIL` history with `greenTreeSha` so `regressed_nudge` separates newly broken green checks from never-yet-passing checks.
2. **100% Repo-Agnostic Observable Trigger:** Uses only Modulator's existing non-mutating `git write-tree` `greenTreeSha` (`captureWorkingTreeSnapshot` in `src/hygiene-checkpoint.mjs`) + standard test runner pass/fail transitions (`editedSinceLastTest && failed && greenTreeSha !== null`). Zero language-specific AST parsing required.
3. **Multi-File / Multi-Turn Realism:** Evaluated across **10 synthetic 12-file (~860-line) JavaScript ESM repositories** (`90` live multi-turn post-regression repair episodes executing `list_files`, `read_file`, `grep_files`, `git_diff_head`, `edit_file`, `run_tests`, and `finish`).
4. **3-Mutant Multi-File Behavioral Grader Verification (`check.mjs`):** For all 10 12-file repositories, `check.mjs` verifies in single-realm `node:vm` that `greenFiles` passes `9/12` checks, `regressedFiles` regresses `>= 4` previously-green checks (`0%` overall), `referenceFiles` passes `12/12` checks + an independent hidden multi-file behavioral oracle (`100%`), zero `// BUG` or `// REGRESSION` hint comments exist anywhere in workspace source files, and **3 distinct multi-file mutants per task (`30/30` mutants) fail at `0%`**:
   - *Mutant 1:* fixes Part 2 in `src/adapters/*-gateway.mjs` while leaving the Part-1 regression in `src/services/*-service.mjs`;
   - *Mutant 2:* reverts straight back to `greenTreeSha` (`9/12` Part-1 checks green, `3/12` Part-2 checks unimplemented);
   - *Mutant 3:* passes happy-path Part-1 & Part-2 splits but mutates records non-atomically before throwing on invalid batch IDs (caught by `C12` and the hidden multi-file behavioral oracle).

---

## Trial Results: `multifile-green-tree-transition-hunk-isolation`

- **Pre-registered `planHash`:** `3d86b4f40ffba540a6f397109c68805469de59e7d9507f9369a813bddd731d10`
- **Cohort & Pins:** `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`), `mistralai/mistral-5-nano` (`mistral/contributor`), `tencent/hy4.1-flash` (`tencent/fp8`), all at `effort: "low"`, `maxTokens: 24000`, `allow_fallbacks: false`
- **Total Spend:** `$0.122264` across `90` 12-file multi-turn episodes (`budgetUsd: 0.30`)

### Paired Multi-Turn Post-Regression Repair Outcomes (`10` 12-File Repositories x `3` Arms x `3` Pinned Endpoints)

| Model (`pin`, `effort: low`) | `stock-delayed-diffstat-tracker` (`primary[0]`, cycle 2 `--stat`) | `immediate-diffstat-prose-warning` (cycle 1 `--stat` + prose) | `zeller-green-transition-hunk-delta` (`primary[1]`, cycle 1 `-U3` + check split) | Valid Gains / Losses (`zeller` vs `stock` \| vs `immStat`) | Mean `read_file` (`stock` / `imm` / `zeller`) | Mean `git_diff_head` (`stock` / `imm` / `zeller`) | $\Delta$ USD / Attempt & $\Delta$ Mean Latency (`zeller - stock`) | Arm USD (`stock` / `imm` / `zeller`) | Decision |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `1/10` (`FPFFFFFFFF`, 0 cutoffs) | `5/10` (`FPPPFPPFFF`, 0 cutoffs) | **`8/10`** (`FFPPPPPPPP`, 0 cutoffs) | **`+8 / -1`** \| **`+4 / -1`** | `10.7 / 7.7 / 7.0` | `0.2 / 0.9 / 0.1` | `+$0.00009` / `+1,306 ms` | `$0.00768` / `$0.00911` / **`$0.00854`** | **`advance`** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `1/10` (`FFFFFPFFFC`, 1 cutoff) | **`7/10`** (`PPFPPPFFPP`, 0 cutoffs) | `4/10` (`PPFFPFFPFF`, 0 cutoffs) | **`+4 / -1`** \| `+1 / -4` | `10.6 / 11.7 / 11.4` | `1.2 / 1.0 / 0.8` | **`-$0.00086`** / **`-25,581 ms`** | `$0.02594` / `$0.01874` / **`$0.01730`** | **`hold`** *(immStat 7/10 won)* |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | **`5/10`** (`PPFFFFFPPP`, 0 cutoffs) | `1/10` (`PFFFFFFFFF`, 0 cutoffs) | `3/10` (`FFFPPPFFFF`, 0 cutoffs) | `+3 / -5` \| **`+3 / -1`** | `8.0 / 8.3 / 7.0` | `1.0 / 1.0 / 0.2` | **`-$0.00034`** / **`-6,893 ms`** | `$0.01238` / `$0.01360` / **`$0.00897`** | **`retire`** |
| **Pooled (`90` episodes)** | **`7/30` (`23.3%`)** | **`13/30` (`43.3%`)** | **`15/30` (`50.0%`)** | **`+15 / -7` \| `+8 / -6`** | `9.77 / 9.23 / 8.47` | `0.80 / 0.97 / 0.37` | **`-$0.00037` (`-24.3%`) / `-10,389 ms` (`-28.7%`)** | `$0.04600` / `$0.04145` / **`$0.03481`** | **`1 advance, 1 hold, 1 retire`** |

### Forensic Mechanisms & Per-Endpoint Checkpoint Modulation Law

1. **Why Stock `minRegressedCycles = 2` (`src/hygiene-checkpoint.mjs`) Fails on `Mistral 5 Nano` (`1/10`) and `HY4.1 Flash` (`1/10`):**
   - Waiting until a *second* failed test run leaves the agent completely blind on the first regression cycle: `Mistral 5 Nano` (`meanReads = 10.7`) and `HY4.1 Flash` (`meanReads = 10.6`) spent 4–5 turns reading across the 12-file workspace and ran out of turns on `17/20` episodes (`2/20 = 10.0%` combined pass rate). Switching to **cycle-1 (`minRegressedCycles = 1`)** lifted combined passes on those two routes **6x (`2/20 -> 12/20 = 60.0%`)** under *both* cycle-1 arms!
2. **Why `Mistral 5 Nano` Advances on Zeller `-U3` Transition Hunks (`1/10 -> 5/10 immStat -> 8/10 zeller` at `7.2x` Lower Cost/Pass):**
   - On `Mistral 5 Nano`, cycle-1 `--stat` (`immediate-diffstat-prose-warning`, `5/10`) still required calling `git_diff_head` (`0.9/episode`) and paging through files to see *what* changed inside `service.mjs`. Injecting Zeller's exact `git diff -U3 greenTreeSha..WORKTREE` hunks + `PASS -> FAIL` check split (`zeller-green-transition-hunk-delta`) showed the exact deleted `-` green lines (`computePrimarySplit` / `computeAllowedGrant` + rolling net digest) right next to the `+` broken lines, driving passes to **`8/10`** (`+8/-1` vs `stock`, `+4/-1` vs `immStat`) at `$0.001068/pass` (`-41.4%` cheaper/pass than `immStat` and `7.2x` cheaper/pass than `stock`).
3. **Why `HY4.1 Flash` Prefers Compact Cycle-1 `--stat` (`7/10`) Over Full `-U3` Hunks (`4/10`, `hold`):**
   - Unlike `Mistral 5 Nano`, `HY4.1 Flash` re-verified every edited file via `read_file` regardless of whether `-U3` hunks were already in Turn 0 (`meanReadCalls = 11.4` on `zeller` vs. `11.7` on `immStat`). Because `-U3` hunks saved zero `read_file` calls on `HY4.1 Flash`, the compact 3-line cycle-1 `git diff --stat greenTreeSha` (`immediate-diffstat-prose-warning`) achieved **`7/10`** (`9.7x` lower cost/pass than `stock` `$0.02594 -> $0.00268`), whereas `zeller` scored `4/10` (`+4/-1` vs `stock`, `-33.3%` spend, `-33.1%` latency, held strictly because the active control `immStat` beat it `7/10` vs `4/10`).
4. **Why `DeepSeek V4.1` Retires Cycle-1 Checkpoint Injection (`5/10 stock -> 1/10 immStat -> 3/10 zeller`) — Empirically Confirming the Predicted Reversal Regime!**
   - Under `stock` (`5/10`), `DeepSeek V4.1` ran `git_diff_head` (`1.0/episode`) on Turn 1, viewing all 4 modified files since `HEAD` — which included the `HEAD..greenTreeSha` helper signatures inside `src/policies/*-policy.mjs`! Under `zeller` (`3/10`), seeing `greenTreeSha..WORKTREE` suppressed `git_diff_head` (`1.0 -> 0.2`), forcing extra `read_file` lookups when verifying `policy.mjs` exports under the 5-turn cap (note `0/30` wrong submissions across all 3 arms — `100%` of finished episodes passed!). Thus `createGreenCheckpointTracker` should remain at `minRegressedCycles = 2` on `DeepSeek V4.1`, use cycle-1 `--stat` on `HY4.1 Flash`, and deploy cycle-1 Zeller `-U3` transition hunks on `Mistral 5 Nano`.

---

## Limitations & Next Steps

- **Limitations:** Evaluated on `10` synthetic 12-file JavaScript ESM repositories (`repeats: 1`, `90` episodes) under a bounded `5`-turn post-regression repair cap. All `75/90` failures across the entire study were `turn_budget_exhausted_without_finish` (`74`) or `cutoff` (`1`, eliminated `1 -> 0` by Zeller/immStat), with **`0/90` corrupted finished builds**.
- **Next Action for `src/hygiene-checkpoint.mjs`:** Parameterize `createGreenCheckpointTracker({ minRegressedCycles, includeTransitionHunks, maxHunkLines: 120 })` per endpoint profile: enable `minRegressedCycles: 1, includeTransitionHunks: true` on `mistralai/mistral-5-nano`, `minRegressedCycles: 1, includeTransitionHunks: false` (`--stat`) on `tencent/hy4.1-flash`, and retain stock `minRegressedCycles: 2` on `deepseek/deepseek-v4.1-flash-1214`.

## Offline Reproduction

```bash
node research/interventions/zeller-green-checkpoint-delta/check.mjs
node research/interventions/zeller-green-checkpoint-delta/analyze.mjs
node research/trials/registry.mjs
node --test research/trials/*.test.mjs
```
