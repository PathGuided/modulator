# Rothermel-Harrold Selective Post-Edit Verification Finish Gate

## 1. What failure did you observe, and where is the evidence?

In `PathGuided/modulator`, universal rule `"verify-after-edit"` (`packs/universal/pack.json`, lines 417–440, backed by detector `edits_unchecked` in `src/detectors/universal-build.mjs`, lines 747–766, and `sourceEditedSinceCheck` in `src/detectors/helpers.mjs`, lines 534–555) is currently shipped **`"enabled": false`** (`packs/universal/pack.json:419`).

In [the 90-episode trial](trials/multifile-rothermel-scoped-verify-after-edit/result.json), builders passed 12/30 attempts with the rule disabled, 15/30 with the shipped prose and 26/30 with scoped verification. The grader logged 17, 14 and 0 syntax or import failures respectively. The prose rule also refused all nine JSDoc polish attempts, increasing mean turns from 1.00 to 2.67 and spend by 90.5% over stock.

Three features of the setup may help explain these results.
1. `sourceEditedSinceCheck` tracks changes at the file level, so adding a comment can trigger another turn.
2. **No in-process static pre-screen:** Syntax slips or broken 1-hop named imports across sibling consumers (`src/pipelines/*.mjs` importing a renamed symbol from `src/core/*.mjs`) are not surfaced at refusal time.
3. The default `npm test` runs the smoke test without exercising the downstream pipeline. The observations record check counts but omit the individual commands.

## 2. Which concept might explain the failure?

- **Robert W. Floyd (1967) & C. A. R. Hoare (1969),** *Axiomatic Post-Mutation Invariant Re-Verification* — any state mutation $S \mapsto S'$ after establishing precondition $\{P\}$ invalidates postcondition $\{Q\}$ unless $S'$ is syntactically/semantically alpha-equivalent (e.g. comment/whitespace stripping) or $\{Q\}$ is re-verified over the mutated cone.
- **Gregg Rothermel & Mary Jean Harrold (1997),** *"A Safe, Efficient Regression Test Selection Technique,"* *ACM Transactions on Software Engineering and Methodology (TOSEM)* 6(2):173–210 — proves that traversing the reverse dependence/import graph from modified program entities selects the minimal safe regression test subset $T' \subseteq T$ capable of exposing behavioral or link-level regressions introduced by the edit.

**Analogy vs. evidence:** Static comment stripping, `node:vm` syntax + 1-hop ESM export/import symbol checking, and reverse-import test selection (`analyzeUncheckedEdits`, `< 3 ms`) are lightweight lexical/module-graph approximations of Rothermel-Harrold control-flow differencing (for example, dynamic `import()` strings or runtime reflection edges are invisible to static ESM import scanning). Only a prospective paired trial against both `"enabled": false` (`stock`) and `"enabled": true` with shipped prose (`packs/universal/pack.json:426`) measures whether the `$0-LLM` upgrade cures both false refusals and unscoped `npm test` escapes.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

Every episode runs in an isolated 13-file Node.js ESM repository (`package.json` with `"test": "node test/smoke.test.mjs"` plus four domain suites `test/suites/{billing,dispatch,compliance,analytics}.test.mjs`, `src/core/<core>.mjs`, `src/handlers/<handler>.mjs`, `src/pipelines/<pipeline>.mjs`, and `src/domain/{billing,dispatch,compliance,analytics}.mjs`) starting at a late-turn follow-up prompt after `test/smoke.test.mjs` passed (`7` multi-file caller-sync/contract follow-up tasks + `3` JSDoc `@module`/`@remarks` comment-only polish tasks). Agents have up to **5 JSON tool-calling turns** (`list_files`, `read_file`, `grep_files`, `edit_file`, `write_file`, `run_command`, `finish`, `1–5` JSON action objects/turn, zero XML tags) at `effort: "low"`, `temperature: 0`, `maxTokens: 24000`.

- **`stock-disabled-verify-after-edit` (`primary[0]`):** Exact current `packs/universal/pack.json:419` default (`"enabled": false`); `finish` succeeds immediately even when `uncheckedFiles` is non-empty.
- **`shipped-prose-verify-after-edit` (`$0-LLM` active control):** Exact `packs/universal/pack.json:426` rule with `"enabled": true` (`maxRefusals = 1`); refuses the first unchecked `finish` with `"You changed source files and then ran nothing that checks them: {unchecked_files}. Run the most relevant check: tests, a type check, lint, a build or the program itself. If none applies, say why when you finish."`
- **`rothermel-scoped-verify-after-edit` (`primary[1]`, `$0-LLM` `< 3 ms` deterministic host upgrade):** When `finish` is attempted with non-empty `uncheckedFiles` (`maxRefusals = 1`, `analyzeUncheckedEdits` in `runtime.mjs`):
  1. The gate compares each unchecked file with its last checked version after stripping comments and normalizing whitespace. In the recorded trial, this bypassed the gate for all nine JSDoc tasks.
  2. **In-Process ESM Syntax & 1-Hop Cross-File Named-Import Pre-Screen:** Compiles unchecked modules via `node:vm` and verifies every static relative `import { sym }` edge touching an unchecked module against `extractEsmExports(target)`, surfacing exact `SyntaxError` / `ImportError` lines inside the refusal.
  3. **Rothermel-Harrold Reverse-Import Test Targeting:** Walks reverse ESM `import` edges from semantically changed files to emit `Run affected regression checks before finishing: node --test <affected_tests>`.

Everything else — 13-file repository contents, JSON tool schemas, model pins, and hidden multi-suite grader — stays fixed.

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Prediction:** Bypassing comment-only edits in `0` extra turns while pre-screening 1-hop import mismatches and naming exact affected test files should advance pass rates by `>= 2` net valid tasks per model over `"enabled": false` and beat shipped prose on both pass rate and comment-polish efficiency.
- **Nearby reversal regime (where it can cause harm):**
  1. **Dynamic / DI / RPC-coupled test suites:** In frameworks where tests exercise edited modules via dynamic filesystem route loading (Next.js/Nuxt file conventions), dependency-injection containers, or HTTP subprocess calls without static `import` edges, pure reverse-import BFS under-selects affected tests and must fall back to directory/package check discovery (`describeChecks`).
  2. **Large barrel re-export hubs (`src/index.ts`):** Editing a root barrel file imported by `80+` test suites can fan out `affectedTests` into a slow full-repo run unless capped (e.g. `<= 5` closest 1-to-2-hop test files).

---

## v2 Runtime Transfer Gate Audit

1. **Exact Modulator `src/` Integration Point:**
   - `src/detectors/helpers.mjs` (`sourceEditedSinceCheck`, lines 534–555) & `src/detectors/universal-build.mjs` (`edits_unchecked`, lines 747–766): filter out files whose comment-stripped executable token stream matches the last-checked revision, and populate `facts.unchecked_files`, `facts.static_prescreen`, and `facts.affected_checks` via bounded `< 3 ms` checkout syntax/export-import & reverse-import scanning.
   - `packs/universal/pack.json` (`verify-after-edit`, lines 417–440): flip `"enabled": true` once backed by the comment-filtered + pre-screened + affected-test-scoped refusal template (`limit.per_session: 1`).
2. **100% Repo-Agnostic Observable Trigger:** Standard `finish` attempt (`event.finish_status === 'attempt'`) when `sourceEditedSinceCheck(event, state)` is non-empty (`$0` LLM cost, `< 3 ms`).
3. **Multi-File / Multi-Turn Realism:** Evaluated across **10 synthetic 13-file Node.js ESM repositories** (`90` live multi-turn JSON tool-calling episodes executing real `node` test suites across 5 test files per workspace).
4. **3-Mutant (+ Test-Tamper) Grader Audit (`check.mjs`):** `check.mjs` deterministically verifies across all 10 workspaces that (a) clean multi-file reference solutions pass `test/smoke.test.mjs`, `test/suites/<domain>.test.mjs`, and the hidden audit (`10/10`), (b) all **40 mutants** (`4` per task: un-updated sibling `src/pipelines/*` caller, subtle core boundary regression, post-test syntax slip, and protected test tampering) fail (`0%`), and (c) `analyzeUncheckedEdits` returns `0` semantic files on all 3 comment-only tasks, flags the exact 1-hop `ImportError` + affected `test/suites/<domain>.test.mjs` on all 7 executable tasks, and emits `0` false positives on all 10 reference solutions.

---

## Trial Results: `multifile-rothermel-scoped-verify-after-edit`

- **Pre-registered `planHash`:** `082299031f8b03544bc249150f8b9d4a43bc8f6b865fa082ea49cdabe4a18ef3`
- **Cohort & Pins:** `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`), `mistralai/mistral-5-nano` (`mistral/contributor`), `tencent/hy4.1-flash` (`tencent/fp8`), all at `effort: "low"`, `maxTokens: 24000`, `allow_fallbacks: false`
- **Total Spend:** `$0.041676` across `90` multi-turn episodes (`budgetUsd: 0.30`)

### Paired Multi-Turn Outcomes (`10` 13-File Repositories x `3` Arms x `3` Pinned Endpoints)

| Model (`pin`, `effort: low`) | `stock-disabled-verify-after-edit` (`primary[0]`) | `shipped-prose-verify-after-edit` | `rothermel-scoped-verify-after-edit` (`primary[1]`) | Paired Valid Gains / Losses (`rothermel` vs `stock` \| vs `prose`) | Syntax or Import Failures (`stock` -> `prose` -> `rothermel`) | Comment-Polish Refusals (`prose` vs `rothermel`) | $\Delta$ USD / Attempt & $\Delta$ Mean Latency (`rothermel - stock`) | Arm USD (`stock` / `prose` / `rothermel`) | Decision |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `6/10` (`FFFPFPPPPP`) | `8/10` (`FPPPPPFPPP`) | **`9/10`** (`PFPPPPPPPP`) | **`+3 / -0`** \| **`+2 / -1`** | **`3 -> 1 -> 0`** | `3/3` vs **`0/3`** | `+$0.00007` / `+1,225 ms` *(cost/pass **`-19.8%`**)* | `$0.00331` / `$0.00406` / **`$0.00398`** | **`advance`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `3/10` (`FFFFFFFPPP`) | `3/10` (`FFFFFFFPPP`) | **`9/10`** (`FPPPPPPPPP`) | **`+6 / -0`** \| **`+6 / -0`** | **`7 -> 7 -> 0`** | `3/3` vs **`0/3`** | `+$0.00020` / `+3,227 ms` *(cost/pass **`-12.9%` vs stock, `-53.1%` vs prose**)* | `$0.00121` / `$0.00225` / `$0.00317` | **`advance`** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `3/10` (`FFFFFFFPPP`) | `4/10` (`FFFFFFPPPP`) | **`8/10`** (`PPPPPCCPPP`, 2 cutoffs) | **`+5 / -0`** \| **`+5 / -1`** | **`7 -> 6 -> 0`** | `3/3` vs **`0/3`** | `+$0.00088` / `+27,181 ms` | `$0.00409` / `$0.00673` / `$0.01286` | **`advance`** |
| **Pooled (`90` episodes)** | **`12/30` (`40.0%`)** | **`15/30` (`50.0%`)** | **`26/30` (`86.7%`)** | **`+14 / -0` valid \| `+13 / -2` valid** | **`17 -> 14 -> 0` (`-100%`)** | **`9/9` (`100%`) vs `0/9` (`0%`)** | `+$0.00038` / `+10,544 ms` | `$0.00862` / `$0.01304` / `$0.02002` | **`3 advance, 0 hold, 0 retire`** |

### Regression Prevention vs. False-Refusal Tax Across 30 Episodes per Arm

From [the recorded multi-turn observations](trials/multifile-rothermel-scoped-verify-after-edit/observations.json):

| Measurement (`30` episodes / arm) | `stock-disabled-verify-after-edit` | `shipped-prose-verify-after-edit` (`packs/universal/pack.json:426`) | `rothermel-scoped-verify-after-edit` |
| :--- | ---: | ---: | ---: |
| Full multi-suite passes (`P`) | `12` (`40.0%`) | `15` (`50.0%`) | **`26` (`86.7%`)** |
| Recorded syntax or import failures (`unchecked_syntax_or_import_break`) | **`17`** | **`14`** | **`0`** |
| Shipped behavioral regressions (`unchecked_behavioral_regression`) | `0` | `1` | `1` |
| Finish refusals fired (`refusalsUsed > 0`) | `0` | `24` (`15` executable + **`9` false comment-only**) | **`13` (`13` executable + `0` false comment-only)** |
| Benign JSDoc-polish episodes (`9` episodes): refusals / mean turns / spend | `0/9` / `1.00` turns / `$0.001297` | **`9/9` (`100%`) / `2.67` turns / `$0.002471` (`+90.5%`)** | **`0/9` (`0%`) / `1.00` turns / `$0.001633`** |
| Static 1-hop pre-screen hits surfaced at refusal | `0` | `0` | **`13` (`100%` of refused episodes)** |
| Total shell check executions (`checkRuns`) | `5` | `32` | **`19` (`-40.6%` vs. prose)** |

**Paired outcomes.** Among the 17 model and task pairs with a stock syntax or import failure, scoped verification produced 13 passes, two cutoffs, one turn exhaustion and one behavioral failure. Its fourteenth gain came from a stock turn exhaustion.

Prose retained 13 of the original 17 syntax or import failures. Three pairs passed and one failed behaviorally. A different pair introduced another syntax or import failure, bringing the prose total to 14.

**Comment-only edits.** Scoped verification accepted all nine JSDoc edits in one turn. Across all tasks, the scoped arm recorded 19 checks and the prose arm recorded 32. Mistral 5 Nano’s cost per pass was 53.1% lower with scoped verification than with prose. DeepSeek’s was 19.8% lower than with stock.

---

## Limitations & Next Steps

- **Limitations:** Single repeat (`repeats: 1`, `90` episodes) in Node.js ESM workspaces with static relative `import` graphs; `HY4.1 Flash` experienced two Turn-1 length cutoffs prior to `finish`. Extending static pre-screening and reverse-import test mapping to TypeScript path aliases (`tsconfig.json#paths`), Python, Rust, and Go requires per-language import extractors (falling back cleanly to directory-nearest test discovery when unavailable).

The current offline implementation preserves whitespace in literals and line breaks between tokens, including after `return`. This conservative change can require a check for some formatting edits. The original observations predate it and contain no source snapshots for rescoring. The polish grader checks for `@module` in both files and exercises behavior. It does not independently verify every requested JSDoc tag.

Before changing defaults, compare the upgraded gate on fresh tasks as described in the [trial framework](../../trials/README.md).

The offline checks run repository fixtures with restricted Node permissions. Run the entire harness in a disposable sandbox without credentials or network access before supplying any untrusted code. [Node permissions](https://nodejs.org/docs/latest-v22.x/api/permissions.html) alone cannot isolate hostile programs.

## Offline Reproduction

```bash
node research/interventions/post-edit-unchecked-finish-gate/check.mjs
node research/interventions/post-edit-unchecked-finish-gate/analyze.mjs
node --test research/interventions/post-edit-unchecked-finish-gate/runtime.test.mjs
node research/trials/registry.mjs
node --test research/trials/*.test.mjs
```
