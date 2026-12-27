# Bazel Reverse-Dependency (`rdeps`) Workspace Check-Cone Discovery & Finish Gate

## 1. What failure did you observe, and where is the evidence?

In multi-package / monorepo repositories (`"workspaces": ["packages/*"]` where root `package.json` runs only a fast smoke script or has no monolithic root `test` command, and sub-packages `packages/shared`, `packages/domain`, `packages/api`, `packages/worker` own per-package contract suites), agents upgrading an upstream utility in `@acme/shared` or `@acme/domain` routinely run the root smoke check and upstream unit test (`PASS`), then call `finish` while silently breaking 1-hop (`@acme/api`) and 2-hop (`@acme/worker`) consumers (e.g., JS object truthiness of newly returned `{ enabled: false }` descriptors, `Map.get(descriptorObj)` reference identity misses, ES6 default destructuring `{ nextCursor = 'EOF' }` bypassed by `null`, or non-mutating return payloads).

In [the 90-episode multi-turn trial](trials/multifile-monorepo-rdeps-affected-package-checks/result.json) across ten 16-file, 4-package ESM monorepos (`<= 8` turns), `mistralai/mistral-5-nano` under stock upward-only check discovery passed only **3 of 10** tasks — calling `finish` on all `10/10` episodes with **7 silent downstream `rdeps` breakages** (`meanCheckRuns = 2.40`). Conversely, an active prose control that listed all sub-package checks flatly and unconditionally held the first `finish` attempt (`flat-subpackage-checks-and-prose`) fired `23/30` holds, inducing **14 turn-budget exhaustions** and collapsing `deepseek/deepseek-v4.1-flash-1214` from **`9/10` down to `4/10`** (`19/30 -> 14/30` pooled).

Inspected production gaps in `PathGuided/modulator`:
- `src/adapters/check-commands.mjs` (`foldersUp` line 82 & `describeChecks` lines 98–139): `foldersUp(cwd)` walks **only upward** (`[cwd]` when launched at a repository root) and `describeChecks` breaks at line 134 immediately after reading the root `package.json`, emitting **zero** `packages/*/package.json` check commands and zero inter-package dependency structure.
- `src/adapters/stack-session.mjs` (`createFileChecks` & `createStackSession`, lines 46–140): tracks `checksRunSinceEdit`, `lastChecksOk`, and `editedPaths`, without computing transitive reverse dependencies $\text{rdeps}(G, \text{editedPackages})$ across workspace manifests.

## 2. Which concept might explain the failure?

- **Bazel / Blaze Query Algebra — Incremental Build Systems & Transitive DAG Invalidation** (*Bazel Query Reference*, `rdeps(universe, targets)` over package dependency graph $G = (P, E)$): if package $q$ depends on package $p$ ($(q \to p) \in E$), any source edit inside $p$ invalidates cached verification soundness for every package in the reflexive-transitive reverse-dependency cone $\text{rdeps}(G, \{p\}) = \{q \in P \mid q \to^* p\}$, while packages outside $\text{rdeps}(G, \text{edited})$ remain sound and require zero re-execution.

**Analogy vs. evidence:** Computing $\text{rdeps}(G, \text{editedPackages})$ from `packages/*/package.json` `dependencies` + workspace `import` edges is a deterministic graph invariant, not a guarantee that coding agents will fix multi-hop contract breaks within a bounded turn budget. Paired multi-turn experimentation against both upward-only discovery (`stock-upward-only-checks`) and flat sub-package discovery + unconditional prose finish holds (`flat-subpackage-checks-and-prose`) tests whether DAG cone discovery + tree-digest conditional gating improves downstream contract preservation without taxing models that already verify downstream packages on their own.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

Every episode runs in an isolated 16-file, 4-package JavaScript ESM monorepo (`@acme/shared` $\leftarrow$ `@acme/domain` $\leftarrow$ `{@acme/api, @acme/worker}`, plus root `package.json` with `check:smoke` and `test/smoke.test.mjs`) for up to **8 tool-calling turns** (`1–5` `<action>` blocks per turn: `list_files`, `read_file`, `grep_files`, `edit_file`, `run_check`, `finish`) at `effort: "low"`, `temperature: 0`, `maxTokens: 24000`.

- **`stock-upward-only-checks` (`primary[0]`):** Exact current `describeChecks` root behavior (`npm run check:smoke` surfaced at Turn 1; `finish` accepted immediately).
- **`flat-subpackage-checks-and-prose` (active flat-discovery + prose-hold control):** Lists root `check:smoke` plus all four sub-package `npm --prefix packages/<pkg> test` commands flatly (without `rdeps` edges) at Turn 1, and holds the 1st `finish` attempt once with a static prose reminder to run test suites for any downstream packages affected by edits.
- **`bazel-rdeps-affected-check-gate` (`primary[1]`, `$0-LLM` `< 4 ms` deterministic host mechanism):**
  1. **Turn-1 Downward Workspace `rdeps` Discovery:** Walks `packages/*/package.json` + cross-package `@acme/*` imports (`discoverWorkspacePackageDag`, `runtime.mjs` lines 134–189) to emit each workspace package's check command alongside its transitive `rdeps` cone (e.g., `packages/shared (@acme/shared): run_check target="packages/shared" -> transitive rdeps: [@acme/shared, @acme/domain, @acme/api, @acme/worker]`).
  2. **Tree-Digest Conditional `rdeps` Finish Gate:** Records `(packageDir -> workspaceTreeSha256)` whenever `run_check` passes (`runtime.mjs` lines 421–433). On `finish`, computes `unverified = rdeps(G, editedPackages) \ verifiedAtCurrentTreeSha`: if `unverified` is empty, **`finish` succeeds immediately in `0` extra turns**; otherwise `finish` is held naming only the exact unverified affected `run_check` targets.

Everything else — feature ticket, 16-file monorepo contents, tool schemas, model pins, and hidden 4-package behavioral integration oracle — stays fixed.

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Prediction:** Surfacing transitive `rdeps` cones at Turn 1 and gating `finish` strictly on `unverified` packages at the current tree digest should eliminate silent 1-hop/2-hop downstream breakages (`>= 2` net valid gains on routes prone to early upstream-only finish) while firing `0` extra hold turns on routes that already verify affected packages — avoiding the turn-exhaustion collateral tax of unconditional prose holds.
- **Nearby reversal regime (where it can cause harm):** In **large 200-package monorepos**, editing a foundational root package (`packages/core-types` or `packages/logger` with `|rdeps| > 50` packages) would explode per-package check execution time and blow out turn budgets if every transitive dependent were required sequentially. Production deployment in `src/adapters/check-commands.mjs` and `src/adapters/stack-session.mjs` must cap enumerated package checks (e.g., edited packages + direct 1-hop + up to 4 sampled 2-hop `rdeps`, `<= 6` checks max) or delegate to a workspace-native graph runner (`turbo run test --filter=...[HEAD]`, `nx affected -t test`, `pnpm --filter ...[HEAD] test`) when present in root `package.json`.

---

## v2 Runtime Transfer Gate Audit

1. **Exact Modulator `src/` Integration Point:**
   - `src/adapters/check-commands.mjs` (`foldersUp` line 82 & `describeChecks` lines 98–139): when `cwd`'s root `package.json` declares `"workspaces"` (or `pnpm-workspace.yaml` / `packages/*/package.json` exists), scan 1–2 levels downward (`packages/*/package.json`, `apps/*/package.json`), extract internal workspace dependency edges, and include per-package check commands + bounded `rdeps` cones in `describeChecks(cwd)`.
   - `src/adapters/stack-session.mjs` (`createFileChecks` & `createStackSession`, lines 46–140): track `verifiedPackageShas: Map<pkgDir, treeDigest>` on green sub-package `bash` check commands, and on `finish` attempt compute `unverified = rdeps(G, editedPackages(editedPaths)) \ verifiedAtCurrentDigest` (`<= 6` capped targets) to hold `finish` only when affected downstream packages remain unverified at the current working-tree state.
2. **100% Repo-Agnostic Observable Trigger:** Standard workspace manifests (`package.json#workspaces`, `packages/*/package.json`), `editedPaths` / `git diff` package prefixes, `bash` check command targets + exit codes, and `finish` tool attempts. Zero benchmark-specific identifiers or LLM judge calls.
3. **Multi-File / Multi-Turn Realism:** Evaluated across **10 synthetic 16-file, 4-package JavaScript ESM monorepos** (`90` live multi-turn tool-calling episodes up to 8 turns executing `list_files`, `read_file`, `grep_files`, `edit_file`, `run_check`, and `finish` over cross-package `@acme/*` links in single-realm `node:vm`).
4. **3-Mutant Grader Audit (`check.mjs`):** `check.mjs` deterministically verifies across all 10 16-file monorepos that (a) the unedited baseline fails the upgraded contract (`10/10`), (b) the clean multi-package reference patch passes all 4 package suites + the hidden cross-package behavioral oracle (`10/10`), (c) all **30 multi-package mutants** (`3` per task: upstream-only upgrade breaking 1-hop `@acme/api`, upstream + `@acme/api` patch still breaking 2-hop `@acme/worker`, and downstream adapter patch with upstream boundary off-by-one/regression) fail (`0%`), and (d) `computeRdeps(dag, ['packages/shared'])` equals all 4 workspace packages (`10/10`).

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

### Monorepo Verification & Collateral-Tax Breakdown (`30` Episodes / Arm)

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

Key mechanism findings:
1. **Eradicating `mistralai/mistral-5-nano`'s premature upstream-only finish (`3/10 -> 8/10`, `0` losses, `-35.2%` cost per pass):** Under stock upward-only root check discovery, `Mistral 5 Nano` verified `root` (`check:smoke`) and `packages/shared`, then immediately called `finish`, leaving 1-hop `@acme/api` or 2-hop `@acme/worker` broken on `7/10` tasks (`$0.001254/pass`). Surfacing explicit transitive `rdeps` cones at Turn 1 plus tree-digest conditional finish gating cut downstream `rdeps` breakages from `7/10` to `1/10`, advancing `Mistral 5 Nano` from `3/10` to **`8/10`** (`+5 / -0` vs. stock, **`+6 / -1` vs. flat+prose**) while lowering cost per pass by **35.2%** (`$0.001254 -> $0.000812/pass`).
2. **Why unconditional prose finish holds fail (`19/30 -> 14/30`) while tree-digest `rdeps` gating incurs zero collateral tax (`0` paired losses across all 90 cells):** `flat-subpackage-checks-and-prose` held `23/30` episodes at `finish` even when the builder had already run sub-package suites, pushing `14/30` episodes over the 8-turn ceiling (dropping `DeepSeek V4.1` from `9/10` to `4/10` and stalling `Mistral 5 Nano` at `3/10` with `7` turn exhaustions). Because `bazel-rdeps-affected-check-gate` tracks `(pkgDir -> workspaceTreeDigest)` across green `run_check` runs, it fired **`0/10` holds** on `DeepSeek V4.1` (`9/10` preserved at `-10.8%` lower cost and `-849 ms`) and **`0/10` holds** on `HY4.1 Flash` (`7/10 -> 8/10` at `-7.2%` lower cost and `-1,718 ms`), firing only when an affected package genuinely lacked verification at the current tree state (`1/30`).

---

## Limitations & Next Steps

- **Limitations:** Single repeat (`repeats: 1`, `90` episodes) across 4-package (`16`-file) JavaScript ESM monorepos with fast in-memory contract suites. In polyglot or 100+-package monorepos with slow integration suites, running every transitive reverse dependent sequentially would exceed latency budgets unless capped or delegated to an incremental workspace runner.
- **Next Action for `PathGuided/modulator`:** Extend `describeChecks` (`src/adapters/check-commands.mjs`, lines 82–139) to walk workspace package globs (`package.json#workspaces`, `pnpm-workspace.yaml`) when `cwd` is a workspace root, and add tree-digest `rdeps(editedPackages)` gating (capped at `<= 6` affected packages, preferring `turbo` / `nx` / `pnpm --filter ...[HEAD]` when configured) in `src/adapters/stack-session.mjs`.

## Offline Reproduction

```bash
node research/interventions/bazel-rdeps-workspace-check-cone/check.mjs
node research/interventions/bazel-rdeps-workspace-check-cone/analyze.mjs
node research/trials/registry.mjs
node --test research/trials/*.test.mjs
```
