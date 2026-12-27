# Bazel Reverse-Dependency (`rdeps`) Workspace Check-Cone Discovery & Finish Gate

## 1. What failure did you observe, and where is the evidence?

A root smoke check and an upstream package test can both pass while a change to `@acme/shared` breaks `@acme/api` directly or `@acme/worker` through `@acme/domain`. In each fixture, the first partial patch demonstrates this failure.

In [the 90-episode multi-turn trial](trials/multifile-monorepo-rdeps-affected-package-checks/result.json) across ten 16-file, 4-package ESM monorepos (`<= 8` turns), `mistralai/mistral-5-nano` under stock upward-only check discovery passed only **3 of 10** tasks — calling `finish` on all `10/10` episodes with **7 silent downstream `rdeps` breakages** (`meanCheckRuns = 2.40`).

The [registered plan](trials/multifile-monorepo-rdeps-affected-package-checks/plan.json) and the scorecard’s proposed next steps refer to the historical baseline.
- At `3aadd232`, `describeChecks` in `src/adapters/check-commands.mjs` looked upward from the working directory. At the workspace root it missed sub-package checks. Since `d6cbb86d`, the adapter lists checks and transitive reverse dependencies for declared workspace packages.
- `src/adapters/stack-session.mjs` (`createFileChecks` & `createStackSession`, lines 46–140): tracks `checksRunSinceEdit`, `lastChecksOk`, and `editedPaths`, without computing transitive reverse dependencies $\text{rdeps}(G, \text{editedPackages})$ across workspace manifests.

## 2. Which concept might explain the failure?

- **Bazel / Blaze Query Algebra — Incremental Build Systems & Transitive DAG Invalidation** (*Bazel Query Reference*, `rdeps(universe, targets)` over package dependency graph $G = (P, E)$): if package $q$ depends on package $p$ ($(q \to p) \in E$), any source edit inside $p$ invalidates cached verification soundness for every package in the reflexive-transitive reverse-dependency cone $\text{rdeps}(G, \{p\}) = \{q \in P \mid q \to^* p\}$, while packages outside $\text{rdeps}(G, \text{edited})$ remain sound and require zero re-execution.

The trial compares startup information and finish behavior together. It cannot isolate the gain from adding a finish gate to a system that already shows reverse dependencies.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

Every episode runs in an isolated 16-file, 4-package JavaScript ESM monorepo (`@acme/shared` $\leftarrow$ `@acme/domain` $\leftarrow$ `{@acme/api, @acme/worker}`, plus root `package.json` with `check:smoke` and `test/smoke.test.mjs`) for up to **8 tool-calling turns** (`1–5` `<action>` blocks per turn: `list_files`, `read_file`, `grep_files`, `edit_file`, `run_check`, `finish`) at `effort: "low"`, `temperature: 0`, `maxTokens: 24000`.

- **`stock-upward-only-checks`** models the historical root-only startup message. It shows `check:smoke` and accepts `finish` immediately.
- **`flat-subpackage-checks-and-prose`** adds the four package test commands without dependency information. When `allowFinishHold` is true, the first eligible `finish` receives a reminder to check downstream packages, regardless of which tests passed. This arm can hold at most once.
- **`bazel-rdeps-affected-check-gate`** combines two changes.
  1. At startup, `buildWorkspacePackageDag` in `runtime.mjs` reads the fixture manifests and cross-package imports. The startup message lists each package’s test command and all packages affected by an edit to it, including the package itself.
  2. The runtime records successful checks by package and workspace digest. When `allowFinishHold` is true, it can hold `finish` up to twice to request checks for affected packages missing verification at the current digest. It accepts `finish` when holds are disabled, the limit is reached, or all affected packages have credit.

Everything else — feature ticket, 16-file monorepo contents, tool schemas, model pins, and hidden 4-package behavioral integration oracle — stays fixed.

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Prediction.** The combined intervention should reduce downstream breakages and gain at least two net valid tasks on routes that tend to finish early, while avoiding extra turns for builders that already verified every affected package.
- **Nearby reversal regime (where it can cause harm):** In **large 200-package monorepos**, editing a foundational root package (`packages/core-types` or `packages/logger` with `|rdeps| > 50` packages) would explode per-package check execution time and blow out turn budgets if every transitive dependent were required sequentially. Production deployment in `src/adapters/check-commands.mjs` and `src/adapters/stack-session.mjs` must cap enumerated package checks (e.g., edited packages + direct 1-hop + up to 4 sampled 2-hop `rdeps`, `<= 6` checks max) or delegate to a workspace-native graph runner (`turbo run test --filter=...[HEAD]`, `nx affected -t test`, `pnpm --filter ...[HEAD] test`) when present in root `package.json`.

---

## v2 Runtime Transfer Gate Audit

1. **Exact Modulator `src/` Integration Point:**
   - `src/adapters/check-commands.mjs` already derives reverse dependencies from workspace manifests. The trial also inspects imports between packages.
   - `src/adapters/stack-session.mjs` (`createFileChecks` & `createStackSession`, lines 46–140): track `verifiedPackageShas: Map<pkgDir, treeDigest>` on green sub-package `bash` check commands, and on `finish` attempt compute `unverified = rdeps(G, editedPackages(editedPaths)) \ verifiedAtCurrentDigest` (`<= 6` capped targets) to hold `finish` only when affected downstream packages remain unverified at the current working-tree state.
2. **100% Repo-Agnostic Observable Trigger:** Standard workspace manifests (`package.json#workspaces`, `packages/*/package.json`), `editedPaths` / `git diff` package prefixes, `bash` check command targets + exit codes, and `finish` tool attempts. Zero benchmark-specific identifiers or LLM judge calls.
3. **Multi-File / Multi-Turn Realism:** Evaluated across **10 synthetic 16-file, 4-package JavaScript ESM monorepos** (`90` live multi-turn tool-calling episodes up to 8 turns executing `list_files`, `read_file`, `grep_files`, `edit_file`, `run_check`, and `finish` over cross-package `@acme/*` links in single-realm `node:vm`).
4. **Grader checks.** Across ten tasks, `check.mjs` confirms that each unedited workspace and all 30 partial or faulty patches fail the hidden oracle, while all ten reference patches pass. `task-builder.mjs` checks that edits to `@acme/shared` affect all four packages.

---

## Trial Results: `multifile-monorepo-rdeps-affected-package-checks`

- **Pre-registered `planHash`:** `4c8cbcf5e85a4ba0294a87a368b669cfc9840019ac6b70a3e928e60ac98970b6`
- **Cohort & Pins:** `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`), `mistralai/mistral-5-nano` (`mistral/contributor`), `tencent/hy4.1-flash` (`tencent/fp8`), all at `effort: "low"`, `maxTokens: 24000`, `allow_fallbacks: false`
- **Total Spend:** `$0.093169` across `90` multi-turn episodes (`budgetUsd: 0.30`)

### Paired Multi-Turn Outcomes (`10` 16-File 4-Package Monorepos x `3` Arms x `3` Pinned Endpoints)

| Model (`pin`, `effort: low`) | `stock-upward-only-checks` (`primary[0]`) | `flat-subpackage-checks-and-prose` | `bazel-rdeps-affected-check-gate` (`primary[1]`) | Paired Valid Gains / Losses (`rdeps` vs `stock` \| vs `flat+prose`) | Downstream `rdeps` Breaks (`stock` -> `flat` -> `rdeps`) | Episodes Held at `finish` (`flat` vs `rdeps`) | $\Delta$ USD / Attempt & $\Delta$ Mean Latency (`rdeps - stock`) | Arm USD (`stock` / `flat` / `rdeps`) | Decision |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `9/10` (`PPPPFPPPPP`) | `4/10` (`FPFFFFPPFP`) | **`9/10`** (`PPPPFPPPPP`) | `+0 / -0` \| **`+5 / -0`** | `0 -> 0 -> 0` | `6/10` vs **`0/10`** | **`-$0.00008`** (`-10.8%`) / **`-849 ms`** (`-5.4%`) | `$0.00784` / `$0.00750` / **`$0.00699`** | **`hold`** *(9/10 baseline ceiling)* |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `3/10` (`FPFFFPFPFF`) | `3/10` (`FFFFFFFPPP`) | **`8/10`** (`PPPFPPPPFP`) | **`+5 / -0`** \| **`+6 / -1`** | **`7 -> 0 -> 1`** | `8/10` vs **`1/10`** | `+$0.00027` / `+2,268 ms` *(cost/pass **`-35.2%`**)* | `$0.00376` / `$0.00681` / `$0.00650` | **`advance`** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `7/10` (`PPCPCPPPCP`, 3 cutoffs) | `7/10` (`PPPPFCPPCP`, 2 cutoffs) | **`8/10`** (`PPCPPPPPCP`, 2 cutoffs) | `+0 / -0` (`+1 / -0` raw) \| `+1 / -1` (`+2 / -1` raw) | `0 -> 0 -> 0` | `9/10` vs **`0/10`** | **`-$0.00013`** (`-7.2%`) / **`-1,718 ms`** (`-3.0%`) | `$0.01819` / `$0.01870` / **`$0.01688`** | **`hold`** |
| **Pooled (`90` episodes)** | **`19/30` (`63.3%`)** | **`14/30` (`46.7%`)** | **`25/30` (`83.3%`)** | **`+5 / -0` valid (`+6 / -0` raw) \| `+12 / -2` valid (`+13 / -2` raw)** | **`7 -> 0 -> 1` (`-85.7%`)** | **`23/30` vs `1/30`** | **`+$0.00002` (`+1.9%`) / `-99 ms` (`-0.4%`)** | `$0.02979` / `$0.03301` / `$0.03037` | **`1 advance, 2 hold, 0 retire`** |

### Verification and cost across 30 episodes per arm

From [the recorded multi-turn observations](trials/multifile-monorepo-rdeps-affected-package-checks/observations.json):

| Measurement (`30` episodes / arm) | `stock-upward-only-checks` | `flat-subpackage-checks-and-prose` | `bazel-rdeps-affected-check-gate` |
| :--- | ---: | ---: | ---: |
| Full 4-package passes (`P`) | `19` (`63.3%`) | `14` (`46.7%`) | **`25` (`83.3%`)** |
| Silent downstream `rdeps` breakages (`downstream_rdeps_broken`) | `7` | `0` | **`1` (`-85.7%`)** |
| Turn-budget exhaustions (`turn_budget_exhausted_without_finish`) | `1` | **`14`** | **`2`** |
| Length cutoffs (`C`) | `3` | `2` | **`2`** |
| Episodes held at `finish` (`finishHoldCount > 0`) | `0` | **`23` (`76.7%`)** | **`1` (`3.3%`)** |
| Total `run_check` executions | `108` (`3.60`/ep) | `260` (`8.67`/ep) | **`195` (`6.50`/ep)** |
| Combined input + output tokens | `476,752` | `671,727` (`+40.9%`) | **`589,768`** |
| Total spend / pooled cost per pass | `$0.029794` (`$0.001568/pass`) | `$0.033009` (`$0.002358/pass`, `+50.3%`) | **`$0.030366` (`$0.001215/pass`, `-22.5%`)** |
| Mean elapsed wall time per episode | `26.28 s` | `33.34 s` (`+26.9%`) | **`26.18 s` (`-0.4%`)** |

### What the holds show

Mistral 5 Nano passed 3/10 tasks with root-only discovery and 8/10 with the combined intervention. Downstream failures fell from seven to one, and cost per pass fell 35.2%. All 25 passes across models in the combined arm occurred without a hold. The only episode held in that arm exhausted its turn budget.

The flat control held 23/30 episodes. Of its 14 turn-budget exhaustions, 11 recorded a hold and three did not. Three passes also recorded no hold. These counts leave the cause of the timeouts open.

---

## Limitations & Next Steps

- The trial used ten small in-memory workspaces with one repeat each. Large workspaces may need a cap on downstream checks or an incremental build runner.
- **Verification during the recorded trial.** A successful `run_check` of a package source file could earn credit without running its test suite. The logs retain check counts but omit commands, so the frequency and effect are unknown. The runtime now credits only the test entry point declared by the original fixture for that package. The recorded observations and scores predate this correction. Offline analysis recomputes those scores from the logs.
- **Next step.** Compare the corrected gate against workspace discovery alone, recording which package tests ran and when holds were enabled.

## Offline Reproduction

```bash
node research/interventions/bazel-rdeps-workspace-check-cone/check.mjs
node research/interventions/bazel-rdeps-workspace-check-cone/analyze.mjs
node research/trials/registry.mjs
node --test research/trials/*.test.mjs
```
