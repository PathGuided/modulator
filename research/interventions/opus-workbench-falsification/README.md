# Persistent Workbench Working Memory & Iterative Self-Falsification

## What failure did you observe, and where is the evidence?

Analysis of 39 graded Opus coding sessions revealed a consistent verification and working-memory architecture absent from stock workhorse coding loops:

- **Filesystem working memory (zero Markdown journals):** 36/39 sessions used temporary paths via shell redirection, 32/39 saved empirical logs/baselines/failure lists, 29/39 created disposable probes/fuzzers/stress scripts, and **0** maintained persistent Markdown TODO lists or progress journals.
- **Iterative self-falsification during implementation:** Instead of waiting for end-of-build review, Opus repeatedly implemented a subsystem, inspected `git diff`, revisited requirements, and ran temporary experiments designed to *disprove* its implementation (e.g., 56,845-rename corpus sweeps on OXC, escalating rollback scenarios on MikroORM, resource-leakage probes on Kubernetes).
- **Three-state compaction recovery:** Across 34 automatic context compactions (median 373k $\to$ 21.4k tokens), Opus combined (1) structured narrative summaries, (2) reusable executable scripts on disk, and (3) saved empirical baselines/failure inventories—and referenced the original specification within its next 5 tool calls in 27/34 transitions.

In our own runtime (`factory-harness` + `pi-modulator`), workhorse models faced structural friction against this pattern: `factory-harness` confined `write`/`edit` to the git checkout (leaving `scratch/` read-only), Modulator discouraged bash heredocs and penalized stray/deleted scripts in the repo, and `src/harness/compaction.mjs` manifested narrative memory and git diffs without surfacing saved executable scripts or empirical baselines across compaction.

## Which concept might explain the failure?

Three complementary mechanisms explain why translating Opus's pattern into mechanical, low-friction runtime scaffolding helps advanced workhorse models (`meta/muse-ember-1.1`, `deepseek/deepseek-flash`) whereas upfront prose lectures hurt them:

1. **External executable & empirical memory:** Persisting runnable verification scripts and captured outputs in a git-clean external `$WORKBENCH` directory lets the model recompute ground truth after edits or context compactions rather than relying on fading narrative summaries or self-confirming unit tests.
2. **Popperian self-falsification at natural boundaries:** Happy-path unit tests written by `happy_path_prolific` builders (Ember 1.1) routinely confirm the builder's own assumptions while missing real corpus edge cases, multi-step rollback corruption, resource/subscriber leaks, or cross-module parity drift.
3. **Mechanical scaffolding vs. upfront prose overload:** Consistent with [`caller-frame-mutation-isolation`](../caller-frame-mutation-isolation/README.md), upfront workflow prose (`opus-direct-turn0`) increased output tokens (+29%) and coincided with more unfinished episodes on Ember in Trial 2, whereas a `$0-LLM` deterministic diff/sibling/fixture mirror + persistent `$WORKBENCH` manifest across compaction delivers concrete grounding at near-zero attention cost.

## What exactly changes for the agent, at what moment, and what stays fixed?

Across six pre-registered prospective trials (**284 live multi-turn episodes**, total spend **`$6.2868`**):

- **Trial 1 ([`ember-opus-direct-replication`](trials/ember-opus-direct-replication/plan.json)):** 50 Ember 1.1 episodes across 10 multi-subsystem Node.js v24 ESM tasks (corpus invariants, adversarial state/rollback, resource leakage, cross-subsystem parity) comparing `stock-vanilla`, `generic-recheck-control`, `opus-workbench-neutral`, `opus-direct-turn0`, and `opus-direct-milestone`.
- **Trial 2 ([`ember-hard-workhorse-translated`](trials/ember-hard-workhorse-translated/plan.json)):** 50 Ember 1.1 episodes on 10 harder multi-subsystem repositories comparing `stock-vanilla`, direct Turn-0 replication (`opus-direct-turn0`), and three workhorse translations (`mirror-falsifier-advisory`, `workbench-probe-gate`, `pure-finish-probe-gate`).
- **Trial 3 ([`compaction-workbench-bridge`](trials/compaction-workbench-bridge/plan.json)):** 60 compacted multi-turn episodes (controlled turn-7 context compaction, $\le 24$ turns) across **Meta Muse Ember 1.1** and **Official DeepSeek Flash** comparing `stock-compacted`, `workbench-compaction-bridge`, and `workbench-compaction-and-falsifier`.
- **Trial 4 ([`ember-compaction-workbench-replication`](trials/ember-compaction-workbench-replication/plan.json)):** 40 fresh Ember 1.1 episodes (2 independent repeats $\times$ 10 hard tasks $\times$ 2 arms) replicating Trial 3's primary comparison (`stock-compacted` vs. `workbench-compaction-and-falsifier`).
- **Trial 5 ([`polyglot-workbench-compaction`](trials/polyglot-workbench-compaction/plan.json)):** 54 compacted multi-turn episodes across 9 polyglot repositories (**3 Python `unittest`, 3 Go (2 with `-race`), 3 Rust Cargo**, offline with zero external dependencies) on **Meta Muse Ember 1.1** and **Official DeepSeek Flash**, comparing `stock-compacted`, `workbench-compaction-bridge`, and `workbench-compaction-and-falsifier`.
- **Trial 6 ([`hy41-flash-compaction-workbench`](trials/hy41-flash-compaction-workbench/plan.json)):** 30 compacted multi-turn episodes on **Tencent HY4.1 Flash** (`tencent/hy4.1-flash`, OpenRouter pin `tencent/fp8`, profiled as `vacuous_runner` + `heavy_marathoner` + `skeptical`) across the 10 hard multi-subsystem repositories comparing `stock-compacted`, `workbench-compaction-bridge`, and `workbench-compaction-and-falsifier`.
- **What stays fixed within every trial:** Identical git repositories, protected baseline tests, tool schemas (`list_files`, `read_file`, `grep_files`, `edit_file`, `write_file`, `run_shell`, `finish`), pinned routes (`meta` and `tencent/fp8` on OpenRouter with `allow_fallbacks: false` and `strict` disabled; Official DeepSeek API `https://api.deepseek.com` with `reasoning_content` preserved), `reasoning effort = high`, `temperature = 0.2`, `max_tokens = 32768`, and arm-blind independent hidden multi-probe grading (`evaluator.mjs`).

---

## Summary of Results (284 Live Episodes, `$6.2868` Total Spend)

A pass means the final repository met the grading criteria, even if the episode reached the turn limit without a finish. Completion uses the runner’s `finished` flag. The limit was 20 turns in Trials 1–2 and 24 in Trials 3–6.

Workbench use means a recorded file or a shell command referencing the workbench. Failed commands include any such command with a nonzero exit. “Edited after failure” counts episodes with a subsequent `edit_file` or `write_file` to a source file. Trials 1–4 tracked paths under `src/`. Trials 5–6 used source extensions anywhere in the repository and excluded common test paths. These events alone cannot establish that a bug was found or fixed. File categories use filename heuristics. “Other” includes all files outside the script and Markdown journal patterns, including 1,026 Git metadata files among the 1,108 in Trial 3’s Ember bridge arm.

The analysis counts failed hidden checks from `oracleOk` independently of workspace test results and completion. A single episode can fail both checks. The runner records `unfinished_turn_cap` for an unfinished failed build even when the oracle identified a specific defect.

### Trial 1: Direct Replication & Adoption Screen on Ember (`50` episodes, `$0.6358`)

| Arm | Pass | Mean Turns | Spend | `$WORKBENCH` Used | Exec Scripts | Other Files | Prose Journals | Failed Commands | Edited After Failure | `git diff` Checks |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `stock-vanilla` | `10/10` | `16.6` | `$0.1209` | `0/10` | `0` | `0` | `0` | `0` | `0` | `5` |
| `generic-recheck-control` | `9/10` | `16.6` | `$0.1214` | `0/10` | `0` | `0` | `0` | `0` | `0` | `12` |
| `opus-workbench-neutral` | `10/10` | **`16.4`** | **`$0.1157`** | **`7/10`** | `10` | `0` | `0` | `0` | `0` | `10` |
| `opus-direct-turn0` | `10/10` | `18.5` | `$0.1361` | **`10/10`** | `17` | `15` | **`0`** | **`4`** | **`4`** | `11` |
| `opus-direct-milestone` | `10/10` | `18.0` | `$0.1417` | **`10/10`** | `13` | `8` | **`0`** | `3` | `1` | **`17`** |

**Trial 1 decision — hold.** Stock passed all ten tasks. The neutral arm used the workbench in 7/10 episodes and recorded lower cost and mean latency than stock (`$0.1157` vs. `$0.1209`, `101s` vs. `110s`). Both guided arms used it in all ten episodes with zero files matching the journal pattern.

### Trial 2: Workhorse Translations on 10 Harder Multi-Subsystem Tasks (`50` episodes, `$0.7649`)

| Arm | Pass | Unfinished | Mean Turns | Output Tokens | Spend | `$WORKBENCH` Used | Exec / Other / Prose | Failed Commands | Edited After Failure |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `stock-vanilla` | `7/10` | `6` | `18.0` | `365.1k` | `$0.1448` | `0/10` | `0 / 0 / 0` | `0` | `0` |
| `opus-direct-turn0` | `6/10` | `8` | `19.8` | `472.5k` (`+29%`) | `$0.1821` | `10/10` | `20 / 0 / 0` | `5` | `5` |
| `mirror-falsifier-advisory` | `7/10` | `6` | `19.1` | `376.2k` | `$0.1476` | `10/10` | `10 / 0 / 0` | `5` | `4` |
| `workbench-probe-gate` | `7/10` | `6` | `18.8` | **`361.9k`** | **`$0.1427`** | `10/10` | `10 / 25 / 0` | `3` | `3` |
| `pure-finish-probe-gate` | `7/10` | `7` | `18.2` | `376.7k` | `$0.1476` | `10/10` | `16 / 19 / 0` | `6` | `3` |

**Trial 2 decision — hold.** Ember passed 6/10 with `opus-direct-turn0` and 7/10 with stock. The extra failure was on `hard-glob-gitignore-matcher`. The `workbench-probe-gate` arm cost less than stock (`$0.1427` vs. `$0.1448`), tied Vanilla at six unfinished runs, and was the only arm to clear the diamond subscriber check in `hard-reactive-signal-graph`. It still failed that task on cleanup order. Trajectory audit also caught two minor oracle quirks (`page.tmpl` block nesting and no-op `afterFlush` count), which were fixed before Trial 3. The current oracle reflects those corrections. Trial 2 retains its original grades.

### Trial 3: Context Compaction + `$WORKBENCH` Bridge — Ember & DeepSeek Transfer (`60` episodes, `$2.4976`)

| Model | Arm | Pass | Paired vs. Stock | Spend | Cost / Pass | Mean Time | `$WORKBENCH` Used | Post-Compact Commands | Exec / Other / Prose | Edited After Failure | Decision |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Ember 1.1** (`meta`) | `stock-compacted` | `6/10` | — | `$0.1807` | `$0.0301` | `151.8s` | `0/10` | `0` | `0 / 0 / 0` | `0/10` | — |
| **Ember 1.1** (`meta`) | `workbench-compaction-bridge` | **`9/10`** | **`+3 / -0`** | `$0.2026` | `$0.0225` | `173.5s` | `10/10` | `37` | `20 / 1108 / 0` | `5/10` | — |
| **Ember 1.1** (`meta`) | `workbench-compaction-and-falsifier` | **`9/10`** | **`+3 / -0`** | `$0.1891` | **`$0.0210` (`-30%`)** | `164.1s` | `10/10` | `42` | `19 / 0 / 0` | **`6/10`** | **`advance`** |
| **DeepSeek Flash** (`official`) | `stock-compacted` | `10/10` | — | `$0.6214` | `$0.0621` | `170.2s` | `0/10` | `0` | `0 / 0 / 0` | `0/10` | — |
| **DeepSeek Flash** (`official`) | `workbench-compaction-bridge` | `9/10` | `+0 / -1` | `$0.6138` | `$0.0682` | `160.3s` | `10/10` | `48` | `22 / 6 / 1` | `1/10` | — |
| **DeepSeek Flash** (`official`) | `workbench-compaction-and-falsifier` | **`10/10`** | **`+0 / -0`** | `$0.6901` | `$0.0690` | `171.1s` | `10/10` | **`45`** | `21 / 46 / 0` | `1/10` | `hold` (ceiling, 0 regressions) |

### Trial 4: Two-Repeat Prospective Replication on Ember (`40` episodes, `$0.7441`) & Pooled 30-Pair Summary

| Scope (Ember 1.1) | `stock-compacted` | `workbench-compaction-and-falsifier` | Paired W/L | Cost / Pass | Treatment Passes Among Finished Episodes | `$WORKBENCH` Used | Edited After Failure |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| Trial 3 (repeat 1, `n=10`) | `6/10` (`60.0%`) | **`9/10` (`90.0%`)** | **`+3 / -0`** | `$0.0301 -> $0.0210` | `3/3` (`100%`) | `10/10` | `6/10` |
| Trial 4 (repeats 2–3, `n=20`) | `17/20` (`85.0%`) | **`18/20` (`90.0%`)** | **`+3 / -2`** | `$0.0211 -> $0.0214` | **`11/11` (`100%`)** | `20/20` | `10/20` |
| **Pooled Ember (`n=30`/arm)** | **`23/30` (`76.7%`)** | **`27/30` (`90.0%`, `+13.3 pp`)** | **`+6 / -2`** | **`$0.0234 -> $0.0213` (`-9%`)** | **`14/14` (`100.0%`)** | **`30/30`** | **`16/30` (`53.3%`)** |

**Completion and grading.** Across Trials 3 and 4, Ember finished 14 of 30 treatment episodes and passed all 14. Another 13 passed at the turn cap without finishing. Stock finished 16 of 30 and passed 14 of those 16, with hidden-oracle failures on `hard-reactive-signal-graph` and `hard-ledger-double-entry`. DeepSeek passed all ten Trial 3 primary treatment episodes without finishing any of them.

Both Trial 4 treatment losses reached the turn cap. Repeat 1 on `hard-reactive-signal-graph` recorded a failed workbench command followed by source edits. Repeat 2 on `hard-glob-gitignore-matcher` recorded no failed workbench commands. The replication alone was a **hold** (+3/−2, below the required three net gains). Pooling the same ten tasks across three repeats is descriptive.

### Trial 5: Polyglot Compaction Validation — Python, Go, Rust Cargo (`54` episodes, `$1.4755`)

| Model | Arm | Pass | Finished Passes / Unfinished | Mean Turns | Spend | `$WORKBENCH` Used | Post-Compact Commands | Exec / Other / Prose | Edited After Failure | Decision |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Ember 1.1** (`meta`) | `stock-compacted` | `9/9` | `8/9` (`1` cap) | `15.8` | `$0.0993` | `0/9` | `0` | `0 / 0 / 0` | `0/9` | — |
| **Ember 1.1** (`meta`) | `workbench-compaction-bridge` | **`9/9`** | **`9/9` (`0` cap)** | **`15.0`** | `$0.0996` | `7/9` | `11` | `7 / 0 / 0` | `1/9` | — |
| **Ember 1.1** (`meta`) | `workbench-compaction-and-falsifier` | `8/9` | `8/9` (`1` cap) | `18.2` | `$0.1110` | `9/9` | `22` | `10 / 13 / 0` | `1/9` | `retire` (`+0/-1`, ceiling) |
| **DeepSeek Flash** (`official`) | `stock-compacted` | `9/9` | `7/9` (`2` cap) | `20.0` | `$0.3460` | `0/9` | `0` | `0 / 0 / 0` | `0/9` | — |
| **DeepSeek Flash** (`official`) | `workbench-compaction-bridge` | `8/9` | `3/9` (`6` cap) | `22.8` | `$0.3977` | `9/9` | `35` | `12 / 465 / 0` | `2/9` | — |
| **DeepSeek Flash** (`official`) | `workbench-compaction-and-falsifier` | `8/9` | `4/9` (`5` cap) | `23.0` | `$0.4219` | `9/9` | `50` | `18 / 8 / 0` | `1/9` | `retire` (`+0/-1`, ceiling) |

The plan called for Go race detection. The limiter and circuit breaker graders ran `go test -race`. The patch grader ran plain `go test`.

**Trial 5 findings.** Both models saturated `stock-compacted` at `9/9` on the new polyglot tasks, leaving zero headroom for gains. All three failed episodes reached the 24-turn cap. On `go-diff-patch-applier`, the DeepSeek bridge passed the workspace suite but failed the hidden check for a mismatched hunk. The other two failures (Ember falsifier on the patch task and DeepSeek falsifier on `go-rate-limiter-sharded`) passed the oracle and failed workspace tests. On Ember, `workbench-compaction-bridge` (without the blocking finish hold) matched `9/9` with `0` unfinished runs (`9/9` finished vs. `8/9` on stock), fewer mean turns (`15.0` vs. `15.8`), and matching cost (`$0.0996` vs. `$0.0993`). On DeepSeek (`thorough_verifier`), the bridge and falsifier arms averaged 2.8 and 3.0 more turns per episode than stock, respectively. Each passed eight of nine tasks.

### Trial 6: Cross-Model Transfer on Tencent HY4.1 Flash (`30` episodes, `$0.1689`)

| Model | Arm | Pass | Paired vs. Stock | Workspace Tests OK | Finished Passes / Unfinished | Spend | Cost / Pass | Mean Time | `$WORKBENCH` Used | Post-Compact Commands | Exec / Other / Prose | Edited After Failure | Decision |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **HY4.1 Flash** (`tencent/fp8`) | `stock-compacted` | `3/10` | — | `7/10` | `0/10` (`10` cap) | `$0.0569` | `$0.0190` | `232.8s` | `0/10` | `0` | `0 / 0 / 0` | `0/10` | — |
| **HY4.1 Flash** (`tencent/fp8`) | `workbench-compaction-bridge` | `5/10` | `+4 / -2` | `9/10` | `0/10` (`10` cap) | **`$0.0528`** | `$0.0106` (`-44%`) | **`211.3s`** | `10/10` | `40` | `20 / 0 / 0` | `7/10` | — |
| **HY4.1 Flash** (`tencent/fp8`) | `workbench-compaction-and-falsifier` | **`8/10`** | **`+5 / -0`** | **`10/10`** | `1/10` (`9` cap) | `$0.0593` | **`$0.0074` (`-61%`)** | `251.0s` | `10/10` | `40` | `15 / 75 / 0` | `4/10` | **`advance`** |

The bridge gained four tasks and lost two against stock (`hard-template-engine` and `hard-job-dag-scheduler`). Its two losses exceed the plan’s one-loss limit. The decision below applies to the primary comparison of the falsifier arm with stock.

**Trial 6 decision — advance (`+5/-0`, exact two-sided McNemar $p = 0.0625$).** On the 10 non-saturated hard compaction tasks, Tencent HY4.1 Flash (`vacuous_runner`, `heavy_marathoner`, `skeptical`) improved monotonically from `3/10` (`stock-compacted`) to `5/10` (`workbench-compaction-bridge`, cheaper and faster than stock) to `8/10` (`workbench-compaction-and-falsifier`, `+5/-0`, zero regressions, `-61%` cost/pass, `10/10` workspace tests passing).

**Completion caveat on Trial 6.** `10/10` stock, `10/10` bridge, and `9/10` falsifier episodes reached the 24-turn limit without calling `finish` (1/10 falsifier episodes called `finish` at turn 21 and passed). All reported passes reflect final repository grading against the protected baseline, workspace test suite, and independent hidden oracle. Replication under a higher turn cap remains useful follow-up work.

---

## Limitations & Runtime Promotion Guidance

- **Where this wins:** Long-horizon and compacted builds on `happy_path_prolific` models (**Ember 1.1**: pooled `23/30 -> 27/30`, `+6/-2`, `-9%` cost/pass) and `vacuous_runner` / `heavy_marathoner` models (**Tencent HY4.1 Flash**: `3/10 -> 8/10`, `+5/-0`, `-61%` cost/pass), comparing the combined workbench and falsifier arm with stock. These trials do not isolate the contribution of each component.
- **Where caution is needed:**
  1. **Never use long Turn-0 workflow prose** (`opus-direct-turn0` regressed Ember in Trial 2 at `+29%` tokens). Keep Start/Turn-0 workbench introduction to one neutral sentence.
  2. **Finish holds:** No finish hold fired in Trials 5 or 6. These trials cannot establish how blocking would affect completion. The extra turns and lower pass counts on DeepSeek in Trial 5 warrant caution for `thorough_verifier` models.
  3. **Respect turn/time budgets:** Most HY4.1 Flash episodes and both Trial 4 Ember treatment losses reached the 24-turn cap. The effect of a longer turn budget on HY4.1 Flash remains untested.

The declaration matcher in the submitted collection code missed JavaScript exports and Rust public declarations with a space before the name. The offline helper now recognizes them. The recorded episodes and grades remain unchanged.

## Offline Reproduction & Verification

`runner.mjs` preserves the collection logic for inspection. Live dispatch is disabled to protect the original observations. The historical loop ran model commands on the host and checked spend only between episodes. Any new collection would require isolation and budget enforcement before every call. The commands below use local fixtures and recorded outcomes.

```bash
node research/interventions/opus-workbench-falsification/check.mjs
node research/interventions/opus-workbench-falsification/analyze.mjs
node research/trials/registry.mjs
```
