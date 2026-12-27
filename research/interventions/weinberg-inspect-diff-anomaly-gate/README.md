# Weinberg Differential Hygiene Anomaly Gate (`weinberg-inspect-diff-anomaly-gate`)

## 1. What failure did you observe, and where is the evidence?

The universal build pack disables both `inspect-diff` and `verify-after-edit`. This study simulates enabling `inspect-diff` after a passing test run and compares that reminder with a check for specific problems in the working tree.

- For eligible models, `inspect-diff` prompts the builder to inspect an unread diff of at least 40 lines after tests pass. Ignoring it can trigger one finish refusal (`packs/universal/pack.json`, lines 441–475).
- Meanwhile, Modulator's active `"diff-hygiene"` detector (`diff_unclean` in `src/detectors/universal-build.mjs`, lines 674–704; `captureGitObservation` and `RE_LEFTOVER_COPY` in `src/adapters/pi/observations.mjs`, lines 64–66 and 625–645) only checks three syntactic patterns: merge-conflict markers, `.only` test focusers, and untracked files ending in `.orig`, `.rej`, or `.bak`.

The trial starts from 10 synthetic checkpoints with passing unit tests. Seven contain exploratory changes that violate the task contract. Across 90 episodes, the logs show the following outcomes.

1. The prose arm issued a reminder on all nine clean builds. Pooled passes stayed at 23/30. DeepSeek dropped from 7/10 to 6/10, with three cutoffs versus one and 63.9% higher spend. No arm recorded a finish refusal.
2. With `inspect-diff` disabled, builders passed 15/21 dirty checkpoints and 8/9 clean ones. The dirty fixtures cover untracked scratch scripts, extra library output, weakened assertions and disconnected edits. The aggregate scores include exhausted turns and cutoffs, so a failed episode does not necessarily mean a builder submitted a dirty tree.

## 2. Which concept might explain the failure?

- **Author Confirmation Blindness** — Gerald M. Weinberg (1971), *The Psychology of Computer Programming* (Van Nostrand Reinhold): an author skimming an unannotated unified diff of code they just saw pass unit tests exhibits perceptual assimilation toward intended changes, overlooking peripheral debug statements, untracked scratch scripts (which `git diff HEAD` alone omits without `git status`), or commented-out guards.
- **Program-Slice Differential Hygiene** — Mark Weiser (1981), *"Program Slicing"*, *IEEE Transactions on Software Engineering* SE-10(4):352–357: comparing the modified file set against the forward static import closure of the passing test suite separates connected feature edits from disconnected exploratory-hypothesis residue in $O(|V| + |E|)$ time.
- **Analogy vs. evidence:** Weinberg's confirmation-blindness principle motivates replacing unconditional raw-diff re-reading with targeted differential anomaly extraction, while the prospective 90-episode paired matrix below provides the empirical test against both `stock-disabled-inspect-diff` and `shipped-prose-inspect-diff`.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

- **Fixed across all three arms:** Identical 10 13-file Node.js ESM repositories (`>= 42` changed lines against `HEAD` on every task: `2` `debug_and_untracked`, `3` `orphan_exploratory`, `2` `weakened_assertion`, `3` `clean_large_diff`), identical JSON multi-turn tool harness (`list_files`, `git_status`, `git_diff`, `read_file`, `edit_file`, `checkout_file`, `delete_file`, `run_tests`, `run_command`, `finish`, up to `7` turns), identical pinned OpenRouter endpoints at `effort: "low"`, `temperature: 0`, `maxTokens: 24000`.
- **Arm 1 (`stock-disabled-inspect-diff`, `primary[0]`)** simulates the disabled rule and checks conflict markers, focused tests and leftover copies.
- **Arm 2 (`shipped-prose-inspect-diff`)** simulates the pack’s prose, 40-line threshold and one possible refusal. The harness computes its own in-memory diff. The clean checkpoints have 48, 46 and 45 changed lines, all above the trigger but below the 50–70 range in the original hypothesis.
- **Arm 3 (`weinberg-diff-anomaly-hygiene-gate`, `primary[1]`, `$0-LLM`):** Fires on passing test execution and `finish` attempts, staying **100% silent (`0` notes, `0` holds) when zero anomalies exist** — even on `45–48`-line diffs — and emitting exact `path:L<line>` `+/-` hunk diagnostics (holding `finish` once if unresolved) only when one of four `$0-LLM` working-tree anomalies is detected:
  1. `[Untracked Scratch Script]`: untracked `debug*`/`repro*`/`scratch*`/`tmp*` or unimported root `.mjs`/`.js`/`.ts` files;
  2. `[Library Debug Instrumentation]`: newly added `console.log`/`console.debug`/`debugger` lines in non-test, non-CLI (`!^(scripts|bin|tools)/`) modules where `HEAD` had `0`;
  3. `[Weakened Pre-Existing Test Assertion]`: modified `test/*` files whose executable `assert` call count dropped below `HEAD`;
  4. `[Disconnected Exploratory Edit]`: modified source files sitting outside the static import cone of the executed test file(s).

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Prediction:** `weinberg-diff-anomaly-hygiene-gate` eliminates the `100%` clean-diff inspection tax of `shipped-prose-inspect-diff` while improving post-test residue cleanup on models that otherwise finish immediately after green unit tests (`DeepSeek V4.1 Flash`, `HY4.1 Flash`).
- **Nearby harm / reversal regime (observed on `mistralai/mistral-5-nano`):**
  1. Mistral 5 Nano averaged 1.8 spontaneous `git_diff` calls per stock episode. Passes fell from 9/10 to 8/10 with the gate. On `webhook-hmac-verifier-orphan-retention-edit`, the grader recorded `weakened_assertion_or_guard_residue`. The logs do not establish why the builder changed the test.
  2. **Intentional CLI stdout writers or dynamic plugin loaders:** Intentional `console.log` additions in CLI entrypoints outside `bin/`/`scripts/`/`tools/`, or dynamically loaded plugins without static ESM `import` edges, could trigger a one-time false warning unless CLI paths are exempted and `if_ignored.refuse` remains capped at `1` hold per session.

---

## v2 Multi-File Runtime Transfer Gate

1. **Exact Modulator Integration Point:**
   - `src/adapters/pi/observations.mjs` (`RE_LEFTOVER_COPY` at lines `64–66` and `captureGitObservation` at lines `625–645`)
   - `src/detectors/universal-build.mjs` (`diff_unclean` at lines `674–704` and `tests_passed_diff_unread` at lines `706–727`)
   - `packs/universal/pack.json` (`"diff-hygiene"` at lines `389–416` and disabled `"inspect-diff"` at lines `441–475`, gated per family in `src/config/family-policy.mjs`).
2. **Inputs.** The detector checks changes against `HEAD`, test paths and relative imports. The plan targets less than 2 ms per check. The logs measure whole episodes and do not establish detector latency.
3. **Multi-File / Multi-Turn Realism:** Evaluated in up-to-7-turn JSON tool-calling loops over 10 13-file Node.js ESM repositories (`90` live episodes).
4. **4-Mutant Grader Audit (`check.mjs`):** Verified offline across all 10 13-file workspaces (`10/10` clean references pass `100%`; `40/40` realistic buggy multi-file mutants — leftover debug/untracked residue, orphan secondary regression, reverted primary feature, and tampered test assertions — score `0%`).

---

## Prospective Trial Results (`trials/multifile-diff-anomaly-hygiene-gate/`)

- **Pre-registered `planHash`:** `c6b8f9211de0e9f4bd014a960fb07085bcb4dd2d92a7df464b2ea1c77374a5c4`
- **Disjoint 2-Task Calibration Gate (scratch, uncommitted):** `3/6` (`50.0%`, `0` cutoffs) on `stock-disabled-inspect-diff`
- **Total Prospective Spend:** `$0.194137` across `90` multi-turn episodes (`budgetUsd: 0.30`)

### Paired Results Across Pinned Low-Cost Endpoints (`10` 13-file tasks x `3` arms)

| Model (`effort: low`) | `stock-disabled-inspect-diff` (`primary[0]`) | `shipped-prose-inspect-diff` (`min_lines: 40`) | `weinberg-diff-anomaly-hygiene-gate` (`primary[1]`) | Paired vs Stock (`valid F->P / losses`) | Paired vs Shipped Prose (`gains / losses`) | Clean diffs with a reminder or refusal (`stock -> prose -> weinberg`) | Cost / Pass (`stock -> prose -> weinberg`) | Decision |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `7/10` (`4/7` dirty, `3/3` clean) | `6/10` (`4/7` dirty, `2/3` clean) | **`9/10`** (`6/7` dirty, `3/3` clean) | **`+2 / -0`** (`-$0.00032/att`, `-9.4s`) | **`+3 / -0`** | `0/3 -> 3/3 -> 0/3` | `$0.00194 -> $0.00370 -> $0.00115` (**`-40.5%`**) | **`advance`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `9/10` (`6/7` dirty, `3/3` clean) | `9/10` (`6/7` dirty, `3/3` clean) | `8/10` (`5/7` dirty, `3/3` clean) | `+0 / -1` (`-$0.00000/att`, `-0.6s`) | `+0 / -1` | `0/3 -> 3/3 -> 0/3` | `$0.00133 -> $0.00106 -> $0.00149` | **`retire`** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `7/10` (`5/7` dirty, `2/3` clean) | `8/10` (`6/7` dirty, `2/3` clean) | **`9/10`** (`6/7` dirty, `3/3` clean) | `+1 valid (+2 total) / -0` (`-$0.00070/att`, `-16.2s`) | **`+1 / -0`** | `0/3 -> 3/3 -> 0/3` | `$0.00609 -> $0.00454 -> $0.00395` (**`-35.1%`**) | **`hold`** |
| **Pooled (`30` episodes/arm)** | **`23/30` (`76.7%`)** | **`23/30` (`76.7%`)** | **`26/30` (`86.7%`)** | **`+3 valid (+4 total) / -1`** | **`+4 / -1`** | **`0/9 -> 9/9 -> 0/9`** | **`$0.00296 -> $0.00296 -> $0.00223` (`-24.8%`)** | `1 advance, 1 hold, 1 retire` |

### Key Mechanism Findings

1. The prose reminder reached all nine clean checkpoints. The anomaly gate stayed silent on all nine. No live episode used the one-time refusal, so its effect remains unmeasured.
2. The gate passed 26/30 tasks versus 23/30 with the rule disabled, at 15.0% lower spend. DeepSeek advanced from 7/10 to 9/10 with two gains over stock episodes that ran out of turns. HY4.1 Flash also rose from 7/10 to 9/10, but one gain recovered a cutoff, leaving only one valid gain under the registered rule.

---

## Offline Verification

The offline checks use the bundled fixtures and recorded observations. The harness runs unchanged fixtures with restricted Node permissions. It refuses inline probes and code from modified workspaces by default. Before supplying model actions, isolate the entire harness in a disposable sandbox without credentials or network access. Set `MODULATOR_STUDY_SANDBOX=1` only inside that sandbox. The flag acknowledges the isolation you provide. It cannot create or verify a sandbox.

```bash
node research/interventions/weinberg-inspect-diff-anomaly-gate/check.mjs
node research/interventions/weinberg-inspect-diff-anomaly-gate/analyze.mjs
node research/trials/registry.mjs
```
