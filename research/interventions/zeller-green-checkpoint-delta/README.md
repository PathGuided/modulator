# Zeller Green-Checkpoint Transition Hunk Isolation

## 1. What failure did you observe, and where is the evidence?

In multi-stage, multi-file feature builds, an agent frequently completes Part 1 across 3–4 modules (`HEAD..greenTreeSha`), runs the test suite green, and then edits 2–3 modules for Part 2 (`greenTreeSha..WORKTREE`) — inadvertently breaking a Part-1 invariant while Part 2 is also still incomplete.

Inspecting Modulator's shipped checkpoint tracker in `src/hygiene-checkpoint.mjs` (`createGreenCheckpointTracker` and `diffStatFromGreen`, lines 463–554) exposes two concrete runtime limitations on `green -> red` regressions:

1. **Silent on the 1st regression cycle (`minRegressedCycles = 2`, line 463 & lines 516–525):** When `greenTreeSha` is already captured (`captureWorkingTreeSnapshot` via a non-mutating disposable `GIT_INDEX_FILE`) and subsequent edits break the test suite, `observeToolResult` returns `{ kind: 'regressed' }` with **zero** feedback on `regressedCycles === 1`, waiting until a *second* consecutive test failure before surfacing `greenTreeSha`.
2. **Coarse `--stat` summary without transition hunks or check partitioning (`diffStatFromGreen`, lines 472–476):** Even when `regressed_nudge` fires, `git diff --stat <greenTreeSha>` prints only filenames and `+++---` bar counts. It neither isolates the exact `greenTreeSha..WORKTREE` unified diff hunks (separately from `~130` lines of already-validated `HEAD..greenTreeSha` Part-1 code visible in `git diff HEAD`) nor separates checks that **just flipped `PASS -> FAIL` since `greenTreeSha`** from Part-2 checks that were not yet green.

In our disjoint 2-task 12-file scratch calibration (`calib-bf2-escrow-holdback-release`, `calib-bf2-quota-lease-rebalance`, `2/6 = 33.3%`, `0` cutoffs) and in the prospective 90-episode trial [`trials/multifile-green-tree-transition-hunk-isolation/`](trials/multifile-green-tree-transition-hunk-isolation/result.json), the simulated delayed feedback arm (`stock-delayed-diffstat-tracker`) passed only **`7/30` (`23.3%`)** episodes (`1/10` on `mistralai/mistral-5-nano`, `1/10` on `tencent/hy4.1-flash`, `5/10` on `deepseek/deepseek-v4.1-flash-1214`), averaging `8.0` to `10.7` `read_file` calls per episode.

## 2. Which concept might explain the failure?

- **Andreas Zeller (1999),** *"Yesterday, my program worked. Today, it does not. Why?"* *Proceedings of ESEC/FSE '99*, Springer LNCS 1687, pp. 253–267 — formalizes regression debugging as isolating the minimal transition configuration $\Delta(T_{\text{yesterday}}, T_{\text{today}})$ between the last working baseline ($T_{\text{green}} = \text{greenTreeSha}$) and the failing state ($T_{\text{red}} = \text{WORKTREE}$), keeping the prior history $\Delta(\text{HEAD}, T_{\text{green}})$ invariant.

**Analogy vs. evidence:** Classic Zeller delta debugging actively executes $O(\log n)$ subset test bisections, whereas a `$0-LLM` runtime tool-result transform (`formatTestRunWithGreenTracker` in `runtime.mjs`, lines 199–260) passively projects `git diff -U3 <greenTreeSha>..WORKTREE` alongside `collectTestChecks`-style `PASS -> FAIL` check partitioning (`src/detectors/universal-build.mjs`, lines 555–618). Whether full `-U3` transition hunks outperform a matched-timing cycle-1 `git diff --stat <greenTreeSha>` + prose warning (`immediate-diffstat-prose-warning`) depends on whether an endpoint substitutes the `-U3` hunks for exploratory file reads or suffers prompt-context distraction when an imported `HEAD..greenTreeSha` helper must also be looked up — a trade-off that requires paired multi-turn testing across endpoints.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

All three arms resume at the identical post-Turn-3 `green -> red` `run_tests` failure across **10 synthetic 12-file (224–264-line) JavaScript ESM repositories** (`HEAD` -> `greenTreeSha` at Turn 2 with nine baseline and Part 1 checks passing across three edited files -> `regressedWorktree` at Turn 3 where a 2-file Part-2 attempt flipped `5–6` Part-1 checks `PASS -> FAIL` while `2–3` Part-2 checks remain failing), with up to `5` live multi-turn tool-calling repair turns (`1..5` `<action>` blocks/turn: `list_files`, 90-line `read_file`, `grep_files`, `git_diff_head`, `edit_file`, `run_tests`, `finish`) at `effort: "low"`, `temperature: 0`, `maxTokens: 24000`:

- **`stock-delayed-diffstat-tracker` (`primary[0]`):** Simulates the feedback timing of `createGreenCheckpointTracker` (`minRegressedCycles: 2` + `git diff --stat <greenTreeSha>`): silent on cycle 1; appends `diff --stat <greenTreeSha>` on cycle 2+.
- **`immediate-diffstat-prose-warning` (matched-timing cycle-1 `$0-LLM` active control):** Fires immediately on `regressedCycles === 1` with `git diff --stat <greenTreeSha>` and a prose reminder to preserve working Part-1 green-checkpoint changes and fix the files modified since `<greenTreeSha>`.
- **`zeller-green-transition-hunk-delta` (`primary[1]`, `$0-LLM` deterministic host transform):** Fires immediately on `regressedCycles === 1` using the fixture’s `greenTreeSha` and green check set (`0` extra LLM calls), rendering:
  1. `PROTECTED GREEN BASELINE (HEAD..<greenTreeSha>)` naming the validated Part-1 files;
  2. `REGRESSED SINCE <greenTreeSha> (PASS -> FAIL)` separated from `NEW PART-2 CHECKS STILL OPEN`; and
  3. `EXACT TRANSITION HUNKS (git diff -U3 <greenTreeSha>..WORKTREE)` showing `-` lines that were green at `<greenTreeSha>` alongside `+` current lines.

The fixture assumes a passing Part 1 run and supplies its checkpoint directly. Three Part 2 checks already fail on that tree. In production, `createGreenCheckpointTracker` captures a snapshot only after a successful test command. Running all 12 checks at that point would produce no checkpoint. This trial tests feedback given an existing checkpoint. Capturing one and collecting individual check results still need integration testing.

Everything else — 12-file repository contents, tool set, model pins, turn cap, and 12-check + hidden behavioral integration grader — stays fixed.

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Prediction:** Cycle-1 Zeller transition hunks eliminate `git_diff_head` / multi-file untangling turns and lift 12-file post-regression repair pass rates over both `stock-delayed-diffstat-tracker` and `immediate-diffstat-prose-warning` on endpoints that otherwise spend 4–5 turns reading unmodified `HEAD..greenTreeSha` modules.
- **Nearby reversal regimes (where it can cause harm):**
  1. **Deleted cross-file imports to `HEAD..greenTreeSha` helpers:** When `greenTreeSha..WORKTREE` removes an `import { helper } from '../policies/...'` that was created during `HEAD..greenTreeSha`, the smaller diff may omit the sibling helper definition. An agent relying on that diff may need to inspect the policy module separately.
  2. **Large mechanical refactors or vacuous green checkpoints:** If `greenTreeSha..WORKTREE` spans `> 200` lines of mechanical rename/formatting changes (bloating `-U3` output) or if `greenTreeSha` was green only because early tests were vacuous, protecting `greenTreeSha` hunks misdirects repair.

---

## v2 Runtime Transfer Gate Audit

1. **Exact Modulator `src/` Integration Point:**
   - `src/hygiene-checkpoint.mjs` -> `createGreenCheckpointTracker` and `diffStatFromGreen` (lines 463–554): make `minRegressedCycles` configurable per endpoint profile (`1` on `mistral-5-nano` and `hy4.1-flash`, `2` on `deepseek-v4.1-flash`) and add `diffHunksFromGreen({ maxLines: 120 })` (`git -C cwd diff -U3 <greenTreeSha>`, falling back to `diffStatFromGreen()` above `120` diff lines).
   - `src/detectors/universal-build.mjs` -> combine `collectTestChecks` (lines 575–615) per-case `PASS -> FAIL` history with `greenTreeSha` so `regressed_nudge` separates newly broken green checks from never-yet-passing checks.
2. **100% Repo-Agnostic Observable Trigger:** Uses only Modulator's existing non-mutating `git write-tree` `greenTreeSha` (`captureWorkingTreeSnapshot` in `src/hygiene-checkpoint.mjs`) + standard test runner pass/fail transitions (`editedSinceLastTest && failed && greenTreeSha !== null`). Zero language-specific AST parsing required.
3. **Multi-File / Multi-Turn Realism:** Evaluated across **10 synthetic 12-file (224–264-line) JavaScript ESM repositories** (`90` live multi-turn post-regression repair episodes executing `list_files`, `read_file`, `grep_files`, `git_diff_head`, `edit_file`, `run_tests`, and `finish`).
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

### Results by route

- **Mistral.** Passes rose from 1/10 with delayed feedback to 5/10 with immediate statistics and 8/10 with hunks. Hunks cost $0.001068 per pass, compared with $0.001823 for immediate statistics. This route met the advance criteria.
- **HY4.1 Flash.** Immediate statistics led with 7/10 passes, versus 4/10 with hunks and 1/10 with delayed feedback. Mean file reads were similar for the two immediate arms (11.7 and 11.4). The hunk intervention remains on hold.
- **DeepSeek.** Delayed feedback led with 5/10 passes, versus 1/10 with immediate statistics and 3/10 with hunks. Mean `git_diff_head` calls fell from 1.0 to 0.2 and mean file reads from 8.0 to 7.0 between delayed feedback and hunks. Missing helper definitions could explain some regressions. The logs record counts only, so they cannot establish which files the agent read or on which turn. The registered rule retires hunks on this route.

---

## Limitations & Next Steps

The ten regressed workspaces have 224 or 264 lines across 12 files, counting non-trailing lines in each file. Five or six previously passing checks fail and two or three Part 2 checks remain open. These measurements supersede the plan estimates. Each task ran once per arm and route with a five-turn cap.

Of 90 episodes, 35 finished and passed the original grader. The 55 failures comprise 54 turn exhaustions and one cutoff. The original grader used the editable suite, so a submission could skip checks. The offline grader now runs all 12 original checks before the hidden oracle. The saved observations contain no final workspaces for retrospective regrading.

A follow-up should retain final patches and test checkpoint capture with a passing Part 1 command before evaluating route-specific changes in production.

## Offline Reproduction

```bash
node research/interventions/zeller-green-checkpoint-delta/check.mjs
node research/interventions/zeller-green-checkpoint-delta/analyze.mjs
node research/trials/registry.mjs
node --test research/trials/*.test.mjs
```

## Can Pi produce the checkpoint assumed by the decision study?

The [earlier design](trials/multifile-green-tree-transition-hunk-isolation/plan.json)
supplied a passing snapshot. The full suite was still red. In Pi the universal
pack instead calls `tests_regressed_twice` in `src/detectors/universal-build.mjs`
and holds an unresolved check at finish. That detector tracks named cases
even in a failing command. The separate tracker in `src/hygiene-checkpoint.mjs`
has one last successful tree for the entire session. Its tree is not an
input to this detector.

Before using the earlier cost and accuracy results to change the first
warning, compare silence on first failure with the proposed one-cycle
tracker, alone and gated by the per-command detector. A third alternative
pairs the detector with a snapshot taken for each named passing case,
including partial passes. Pi could collect it in `src/adapters/pi/pi-hooks.mjs`
from the command, case lines and Git tree at verification. Neither the test
runner nor the candidate gets expected paths or an oracle.

Keep real edits, Node checks and Git histories fixed. A correct first
transition could spare a repair turn. Running an unrelated check after
breaking the target can silently move a global checkpoint past the break.
Check the original multi-module grader on all references and three mutants
per domain. Then test whether the right transition reaches the first
failure, independent of whether a builder could repair it.

### First-failure result

**Reject the global checkpoint** for both the Mistral hunk and Hy stat
proposals. [Ten histories](trials/first-failure/result.json) on eight of the
earlier repositories gave two correct selections or abstentions for the
one-cycle tracker versus four for silence. It recovered both direct cases,
missed both partial passes, warned on four unrelated or new failures and
twice chose a tree that already contained the breaking edit. Requiring
the one-cycle Pi detector stopped the four false alerts but kept both
wrong trees. DeepSeek stays unchanged.

A snapshot per command and passing case reached 10/10 for tracked changes.
That only establishes which base to use. A separate
[post-hoc reproduction](trials/first-failure/untracked.mjs) added a new
settings file that broke the same test. Both proposed working-tree diffs
were empty even with the correct base. Comparing two captured trees showed
the file. Retaining more trees also has storage, privacy and latency costs
that this replay does not measure. No new model calls or default changes.

Run `node trials/first-failure/check.mjs`, `node trials/first-failure/analyze.mjs`
and `node trials/first-failure/untracked.mjs` from this directory. The first
checks the two calibration histories. The second prints the scorecard and
the misses by history. The last checks the untracked-file boundary.
