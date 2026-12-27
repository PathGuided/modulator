# Compaction Worktree Diff-Hunk & Untracked-Export Anchor

## 1. What failure did you observe, and where is the evidence?

When Modulator's build harness shortens a multi-file session in `src/harness/compaction.mjs` (`compact()`, lines `351–388`), `HOW_TO_READ` (line `40`) warns `"Longer results and the text of edits were removed"`, and `describeCall` (lines `118–123`) strips `oldText`/`newText` from every evicted `edit` call and `content` from every evicted `write` call. Even with the graduated `#523` read/tabu ledger (`collectLedger`, lines `271–348`) active on `origin/main`, two blind spots remain in `changedFiles(cwd, base = 'HEAD')` (lines `96–107` and header line `375`):

1. **Partially Migrated Multi-Method Files Look "Already Done" Under `git diff --stat=120`:** `changedFiles` runs `git diff --stat=120 HEAD`, printing only line-count histograms (`src/services/settlement.mjs | 16 ++++++++++------`). When compaction fires mid-migration (especially on a `413` emergency overflow `shorten('refused')` in `src/harness/session.mjs` where `note === ''`) after `1` of `3` exported methods in a service file was updated, the histogram gives zero signal that `2` sibling exported methods in that same file still use the legacy contract.
2. **Untracked `(new)` Helper Modules Never Enter the `#523` Read Ledger:** `#523`'s `collectLedger` slices symbols from evicted `read` / `read_file` tool results (`> 500` chars) and logs `pendingEdits` only when followed by a failing command. An untracked `(new)` helper created via `write` before emergency compaction was never `read`, so `changedFiles` prints only ` src/lib/helper.mjs (new)` with zero exported signature or returned object keys.

In our 90-episode prospective trial across 10 14-file Git ESM repositories (`trials/multifile-post-compaction-worktree-hunk-anchor/`), **`100%` (`11/11`) of post-compaction failures under `stock-compaction-diff-stat`** (`9/10` on `deepseek/deepseek-v4.1-flash-1214` and `2/10` on `mistralai/mistral-5-nano`) passed the local `test/unit.test.mjs` smoke suite (`gradeStage: "integration"`) while leaving untouched sibling methods or downstream consumers on the stale pre-migration contract.

## 2. Which concept might explain the failure?

- **K. Mani Chandy & Leslie Lamport (1985), ["Distributed Snapshots: Determining Global States of Distributed Systems"](https://doi.org/10.1145/214451.214456), *ACM Transactions on Computer Systems* 3(1):63–75** — Recovering an interrupted multi-step computation from lossy channel/activity counters (`edited file X`, `wrote file Y`, `+10 -6`) is underdetermined whenever operations only partially transformed multi-component state; sound continuation requires recording a consistent boundary state snapshot of mutated state components at the cut point.
- **Mark Weiser (1981), ["Program Slicing"](https://doi.org/10.1109/TSE.1984.5010248), *IEEE Transactions on Software Engineering* SE-10(4):352–357** — Intersecting a module's top-level `export` symbol table with its `git diff -U1` hunks deterministically partitions exports into *already-modified* vs. *untouched sibling exports* (`Exports(f) \ TouchedByDiff(f)`), while slicing `export` declarations and `return { ... }` object literals from untracked `(new)` files exposes the exact producer contract to downstream callers.
- *Analogy vs. evidence:* Distributed snapshot theory and interface slicing motivate upgrading `changedFiles(cwd, base)` from a lossy `--stat` histogram to a bounded worktree diff-hunk and export-state anchor; whether that `$0-LLM` anchor outperforms both stock `compact()` and an explicit `$0-LLM` prose instruction to inspect `git_diff` / `read_file` (`compaction-inspect-diff-prose-reminder`) is tested across 90 paired continuation episodes below.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

- **What changes (`hunk-anchor.mjs` upgrading `changedFiles(cwd, base)` in `src/harness/compaction.mjs:96-107` & `375`):**
  Every task materializes a real 14-file Git ESM repository (`git init` + initial commit `HEAD`) at a dirty mid-migration working-tree checkpoint (`1` untracked `(new)` helper module created via `write`, `1` 3-method service module where only method #1 was edited while methods #2 and #3 remain untouched, and `2` untouched downstream consumer modules) and compacts an identical 8-message pre-compaction history via real `compact(preCompactionMessages, { window: 4000, role: 'build', note: '', changed })` from `src/harness/compaction.mjs` (evicting both `> 500`-char `read_file` results, `write`, and `edit` into `compacted.messages[1]`, with `#523`'s read/tabu ledger active across all 3 arms):
  1. `stock-compaction-diff-stat` (`primary[0]`): Stock `changedFiles(cwd, 'HEAD')` from `src/harness/compaction.mjs` (`git diff --stat=120 HEAD` + ` <path> (new)`).
  2. `compaction-inspect-diff-prose-reminder` (`$0-LLM` active control): Stock `changedFiles(cwd, 'HEAD')` + `compact()` plus an explicit harness reminder at the end of the compaction record instructing the builder to run `git_diff` or `read_file` on modified and `(new)` files to verify helper signatures and ensure partially edited multi-method files are completely migrated before finishing.
  3. `chandy-lamport-worktree-hunk-anchor` (`primary[1]`): `$0-LLM` (`< 3ms` in Node.js) `changedFilesWithHunkAnchor(cwd, 'HEAD', { maxChars: 2600 })` appends three bounded deterministic sections beneath `git diff --stat=120`:
     - Compact `git diff -U1 --no-color HEAD` hunks for modified tracked files (`<= 65%` of remaining `2,600`-char budget),
     - Explicit `[untouched exports in <path>: <fnB>, <fnC>]` warnings whenever a modified multi-export module still contains top-level `export` symbols absent from its diff hunk,
     - `Untracked (new) module contracts:` extracting `export` signatures and `return { ... }` object-shape lines (`<= 14` lines/file) for up to `6` untracked `(new)` files.
- **What stays fixed:** Identical 14-file Git ESM workspaces, identical dirty working-tree checkpoints and pre-compaction messages, identical post-compaction continuation prompt (`BUILDER_SYSTEM` + `<task>` + `compacted.messages[1]` user record, omitting the trailing 1-line assistant message identically across all 3 arms so every OpenRouter request ends on a user message), `maxTurns = 3` post-compaction action budget (`list_files`, `git_diff`, `read_file`, `grep_files`, `edit_file`, `write_file`, `run_tests`, `finish`), `reasoning.effort = "low"`, `temperature = 0.2`, `maxTokens = 32768`, and pinned OpenRouter endpoints (`allow_fallbacks: false`).

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Prediction:** `chandy-lamport-worktree-hunk-anchor` increases post-compaction multi-file migration completion over both `stock-compaction-diff-stat` and `compaction-inspect-diff-prose-reminder` while *reducing* post-compaction dirty/new file re-reads (whereas the prose reminder increases re-reads and burns scarce continuation turns).
- **Nearby harm / reversal regime:**
  1. **Large Generated Lockfile or Multi-Dozen-File Diffs:** Unbounded `git diff -U1` on `package-lock.json` or `> 25` touched files could crowd the compaction record; `changedFilesWithHunkAnchor` enforces a strict `maxChars = 2600` ceiling (`65%` tracked hunks / `35%` untracked contracts) and falls back cleanly to `baseStat` on any Git error.
  2. **Re-Export Barrel Modules (`export { a, b } from './x.mjs'`):** Line-anchored declaration scanning (`export function|class|const|let`) targets direct declarations in implementation modules and intentionally ignores barrel re-export lists so `src/index.mjs` barrels do not emit noisy untouched-export warnings.

---

## Mandatory Modulator `src/` Transfer Gates

1. **Exact Modulator Integration Point:**
   - `src/harness/compaction.mjs`: Upgrade `changedFiles(cwd, base = 'HEAD')` (lines `96–107`, passed into `compact()` at `src/harness/session.mjs` and rendered at `src/harness/compaction.mjs:375` as ``Working tree against baseline:\n${options.changed}``) to append bounded `<= 2,600`-char `git diff -U1` hunks, `[untouched exports in <file>: ...]`, and untracked `(new)` export/return-shape summaries.
2. **100% Repo-Agnostic Observable Trigger:**
   - Fires strictly on Modulator's existing context-compaction boundary (`shorten('threshold')` and emergency `413` `shorten('refused')`), reading only standard Git working-tree state (`git diff --stat=120`, `git diff -U1`, `git ls-files --others --exclude-standard`) and modified/untracked source files on disk.
3. **Multi-File / Multi-Turn Realism:**
   - Evaluated across `10` disjoint 14-file Git ESM repositories (`package.json`, contracts, `(new)` untracked helper, `3`-method domain service, validators, `2` downstream consumer/adapter modules, formatters, barrel `src/index.mjs`, and immutable `test/unit.test.mjs`) in a live multi-turn post-compaction continuation loop (`maxTurns = 3`).
4. **3-Mutant Grader Audit (`check.mjs`):**
   - `check.mjs` verifies offline that all `10` initial dirty checkpoints fail (`0%`), `10/10` primary multi-file `referencePatches` pass (`100%`), `10/10` independent open-DOF `altValidPatches` pass (`100%`), test tampering fails (`0%`, `stage: "test_tamper"`), and **`30/30` distinct partial/buggy multi-file `mutantPatches`** (`3` per task, each spanning `>= 2` `src/` modules) fail (`0%`).

---

## Trial Results: `trials/multifile-post-compaction-worktree-hunk-anchor/`

- **Pre-Registration & Disjoint Calibration:** Disjoint 2-task scratch calibration (`calib-bu1-podcast-scte35-cue`, `calib-bu1-maritime-laytime-reversible`; enforced disjoint by `FORBIDDEN_CALIB_RE` in `check.mjs`) scored `4/6` (`66.7%`) on `stock-compaction-diff-stat` (`0` cutoffs) vs `5/6` (`83.3%`) on `chandy-lamport-worktree-hunk-anchor`. Prospective `plan.json` was frozen prior to all 90 trial cells (`planHash = 706535774aea254442f49fdf3b0b3b1b34d200d13e6896c5ccc184ea1a472f2a`).
- **Total Prospective Spend:** **`$0.04711`** across 90 multi-turn episodes (`budgetUsd = $0.30`, `0` cutoffs, `0` invalid cells).

### Paired Per-Model Scorecard (`N = 10` 14-File Git Repositories per Model $\times$ `3` Arms = `90` Episodes)

| Pinned Model (`provider`) | Arm | Pass Rate | Net vs Stock | Dirty/New Re-Reads | Total USD | Cost / Pass | Mean Latency | Verdict |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `stock-compaction-diff-stat` | `1/10` (`10.0%`) | — | `23` | `$0.002204` | `$0.00220` | `4.98s` | — |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `compaction-inspect-diff-prose-reminder` | `3/10` (`30.0%`) | `+2 / -0` | `29` (`+26.1%`) | `$0.002775` | `$0.00093` | `5.92s` | — |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | **`chandy-lamport-worktree-hunk-anchor`** | **`5/10` (`50.0%`)** | **`+4 / -0`** | **`20` (`-13.0%` stock / `-31.0%` ctrl)** | **`$0.003150`** | **`$0.00063` (`0.29x` stock)** | **`5.89s`** | **`advance`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `stock-compaction-diff-stat` | `8/10` (`80.0%`) | — | `28` | `$0.004352` | `$0.00054` | `8.13s` | — |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `compaction-inspect-diff-prose-reminder` | `9/10` (`90.0%`) | `+1 / -0` | `30` (`+7.1%`) | `$0.004423` | `$0.00049` | `7.70s` | — |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | **`chandy-lamport-worktree-hunk-anchor`** | **`10/10` (`100.0%`)** | **`+2 / -0`** | **`22` (`-21.4%` stock / `-26.7%` ctrl)** | **`$0.004795`** | **`$0.00048` (`0.89x` stock)** | **`7.86s`** | **`advance`** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `stock-compaction-diff-stat` | `10/10` (`100.0%`) | — | `30` | `$0.008709` | `$0.00087` | `32.00s` | — |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `compaction-inspect-diff-prose-reminder` | `10/10` (`100.0%`) | `+0 / -0` | `34` (`+13.3%`) | `$0.008464` | `$0.00085` | `29.86s` | — |
| `tencent/hy4.1-flash` (`tencent/fp8`) | **`chandy-lamport-worktree-hunk-anchor`** | **`10/10` (`100.0%`)** | **`+0 / -0`** | **`28` (`-6.7%` stock / `-17.6%` ctrl)** | **`$0.008234`** | **`$0.00082` (`0.94x` stock)** | **`29.28s` (`-8.5%`)** | **`hold`** |
| **Pooled Cohort (`30` pairs / arm)** | `stock-compaction-diff-stat` | `19/30` (`63.3%`) | — | `81` | `$0.015265` | `$0.00080` | `15.04s` | — |
| **Pooled Cohort (`30` pairs / arm)** | `compaction-inspect-diff-prose-reminder` | `22/30` (`73.3%`) | `+3 / -0` | `93` (`+14.8%`) | `$0.015662` | `$0.00071` | `14.50s` | — |
| **Pooled Cohort (`30` pairs / arm)** | **`chandy-lamport-worktree-hunk-anchor`** | **`25/30` (`83.3%`)** | **`+6 / -0`** | **`70` (`-13.6%` stock / `-24.7%` ctrl)** | **`$0.016179`** | **`$0.00065` (`-19.4%` stock)** | **`14.34s` (`-4.6%`)** | **`2 advance, 1 hold`** |

### Per-Task Paired Marks (`stock / inspect-reminder / hunk-anchor`)

| 14-File Git ESM Repository Task | `deepseek-v4.1-flash-1214` | `mistral-5-nano` | `hy4.1-flash` |
| :--- | :---: | :---: | :---: |
| `stripe-dispute-evidence-bundle` | `F / P / P` | `P / P / P` | `P / P / P` |
| `fhir-medication-dosage-normalizer` | `P / P / P` | `P / P / P` | `P / P / P` |
| `kafka-partition-watermark-lag` | `F / F / F` | `P / P / P` | `P / P / P` |
| `airline-baggage-interline-prorate` | `F / F / F` | `F / F / P` | `P / P / P` |
| `oauth-dpop-proof-thumbprint` | `F / P / P` | `F / P / P` | `P / P / P` |
| `warehouse-fefo-coldchain-lot` | `F / F / F` | `P / P / P` | `P / P / P` |
| `grid-demand-response-curtailment` | `F / F / P` | `P / P / P` | `P / P / P` |
| `cdn-surrogate-key-purge-fanout` | `F / F / F` | `P / P / P` | `P / P / P` |
| `clinical-trial-cohort-randomizer` | `F / F / F` | `P / P / P` | `P / P / P` |
| `customs-hs6-de-minimis-tariff` | `F / F / P` | `P / P / P` | `P / P / P` |

### Key Scientific & Architectural Findings

1. **Double `ADVANCE` (`DeepSeek V4.1` `1/10 -> 5/10` at `-71.4%` Cost/Pass; `Mistral 5 Nano` `8/10 -> 10/10` at `-11.1%` Cost/Pass) with Zero Regressions (`+6 / -0`):**
   Both `deepseek/deepseek-v4.1-flash-1214` (`+4 / -0`, `5.0x` pass rate, `$0.00220 -> $0.00063/pass`) and `mistralai/mistral-5-nano` (`+2 / -0`, `10/10 = 100%`, `$0.00054 -> $0.00048/pass`) cleared every pre-registered `plan.criteria` gate and strictly beat `compaction-inspect-diff-prose-reminder` (`3/10` and `9/10`). On `tencent/hy4.1-flash`, all three arms scored `10/10` (`hold` at ceiling), where `chandy-lamport-worktree-hunk-anchor` reduced total spend (`$0.00871 -> $0.00823`, `-5.5%`), latency (`32.00s -> 29.28s`, `-8.5%`), and dirty-file re-reads (`30 -> 28`, and `34 -> 28 = -17.6%` vs active reminder).
2. **Proving the "False-Completion Histogram" Mechanism (`11/11` Stock Failures Passed Local Unit Tests):**
   Every single failure under `stock-compaction-diff-stat` (`9/9` on `DeepSeek V4.1` and `2/2` on `Mistral 5 Nano`) passed `test/unit.test.mjs` and failed `hiddenIntegrationTest`. Seeing `src/services/<module>.mjs | 16 ++++++++++------` in `git diff --stat=120` persuaded models that the service module was already migrated, leaving its untouched sibling exports on legacy return shapes. Explicit `[untouched exports in src/...: fnB, fnC]` markers plus `-U1` hunks directly broke that illusion (`airline-baggage-interline-prorate` on `Mistral`, `grid-demand-response-curtailment` & `customs-hs6-de-minimis-tariff` on `DeepSeek`).
3. **Why State Snapshots Beat Prose Re-Read Reminders (`70` vs `93` Dirty Re-Reads):**
   Instructing the builder in prose (`compaction-inspect-diff-prose-reminder`) to run `git_diff` / `read_file` inflated post-compaction dirty-file re-reads from `81` to `93` (`+14.8%`), consuming an entire turn on worktree rediscovery before downstream consumers could be read and edited. Supplying the consistent `< 3ms` worktree snapshot upfront cut dirty-file re-reads to `70` (`-24.7%` vs active reminder) while achieving the highest completion rate (`25/30 = 83.3%`).

## Limitations & Next Steps

- **Remaining `DeepSeek V4.1` Turn-Budget Ceiling (`5/10` at `maxTurns = 3`):** On `5` tasks (`kafka`, `airline`, `warehouse`, `cdn`, `clinical-trial`), `DeepSeek V4.1` issued fewer batched actions per turn (`2–3` actions instead of `5–6`) and ran out of the 3-turn continuation cap after migrating the service methods but before updating the second downstream consumer.
- **Polyglot Untracked Export Scanning:** `RE_EXPORT_DECL` currently scans JS/TS `export` declarations and `return { ... }` literals; extending `summarizeUntrackedModule` with Python `def`/`class` and Go/Rust `pub fn`/`func` headers generalizes untracked contract anchoring across polyglot repositories.

## Offline Reproduction & Verification

```bash
node research/interventions/compaction-worktree-diff-hunk-anchor/check.mjs
node research/interventions/compaction-worktree-diff-hunk-anchor/analyze.mjs
node research/trials/registry.mjs
```
