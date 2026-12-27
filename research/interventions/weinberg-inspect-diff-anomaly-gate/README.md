# Weinberg Differential Hygiene Anomaly Gate (`weinberg-inspect-diff-anomaly-gate`)

## 1. What failure did you observe, and where is the evidence?

After upgrading `"verify-after-edit"` ([`../post-edit-unchecked-finish-gate/README.md`](../post-edit-unchecked-finish-gate/README.md)), `"inspect-diff"` (`packs/universal/pack.json`, lines 441–475) is the **only remaining `"enabled": false` rule** in Modulator's universal build pack:

- When enabled (`tests_passed_diff_unread` in `src/detectors/universal-build.mjs`, lines 706–727), `"inspect-diff"` fires generic prose (*"Tests passed, but your current diff has not been inspected. Review your diff against the task requirements before finishing."*) and refuses `finish` whenever `diff_lines >= 40` and `git diff` has not been read at the current `diff_sha256`.
- Meanwhile, Modulator's active `"diff-hygiene"` detector (`diff_unclean` in `src/detectors/universal-build.mjs`, lines 674–704; `captureGitObservation` and `RE_LEFTOVER_COPY` in `src/adapters/pi/observations.mjs`, lines 64–66 and 625–645) only checks three syntactic patterns: merge-conflict markers, `.only` test focusers, and untracked files ending in `.orig`, `.rej`, or `.bak`.

In multi-file coding sessions where earlier exploratory turns were compacted out of recent context and `npm test` passes, both policies exhibit distinct failure modes across our 90-episode prospective trial (`trials/multifile-diff-anomaly-hygiene-gate/`):

1. **Why `"inspect-diff"` failed as unconditional prose (`shipped-prose-inspect-diff`):** Enabling `packs/universal/pack.json:441-475` as-is taxed **`9/9` (`100.0%`)** of clean `>= 40`-line multi-file builds (`cleanDiffTaxedEpisodes: 3/3` on every model), left pooled passes completely flat at **`23/30` (`76.7%`)**, and **regressed `deepseek/deepseek-v4.1-flash-1214` from `7/10` down to `6/10`** (`+63.9%` higher spend, `$0.013555 -> $0.022214`, `1 -> 3` cutoffs, including cutting off on clean `warehouse-fefo-allocator-clean-diff`).
2. **Why `stock-disabled-inspect-diff` misses post-test exploratory residue:** Leaving `"inspect-diff"` disabled (`23/30`, dirty-checkpoint pass rate `15/21 = 71.4%`) misses four common working-tree anomalies that pass `npm test` (`test/unit.test.mjs`) yet break full CI or structured protocols: untracked `repro-*.mjs` / `debug-*.mjs` scripts (missed by `RE_LEFTOVER_COPY`), newly added `console.log`/`console.debug` lines in non-CLI protocol modules, removed/commented-out pre-existing `assert.throws` lines in `test/unit.test.mjs`, and stale Turn-1 exploratory edits in disconnected secondary modules outside `test/unit.test.mjs`'s import cone.

## 2. Which concept might explain the failure?

- **Author Confirmation Blindness** — Gerald M. Weinberg (1971), *The Psychology of Computer Programming* (Van Nostrand Reinhold): an author skimming an unannotated unified diff of code they just saw pass unit tests exhibits perceptual assimilation toward intended changes, overlooking peripheral debug statements, untracked scratch scripts (which `git diff HEAD` alone omits without `git status`), or commented-out guards.
- **Program-Slice Differential Hygiene** — Mark Weiser (1981), *"Program Slicing"*, *IEEE Transactions on Software Engineering* SE-10(4):352–357: comparing the modified file set against the forward static import closure of the passing test suite separates connected feature edits from disconnected exploratory-hypothesis residue in $O(|V| + |E|)$ time.
- **Analogy vs. evidence:** Weinberg's confirmation-blindness principle motivates replacing unconditional raw-diff re-reading with targeted differential anomaly extraction, while the prospective 90-episode paired matrix below provides the empirical test against both `stock-disabled-inspect-diff` and `shipped-prose-inspect-diff`.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

- **Fixed across all three arms:** Identical 10 13-file Node.js ESM repositories (`>= 42` changed lines against `HEAD` on every task: `2` `debug_and_untracked`, `3` `orphan_exploratory`, `2` `weakened_assertion`, `3` `clean_large_diff`), identical JSON multi-turn tool harness (`list_files`, `git_status`, `git_diff`, `read_file`, `edit_file`, `checkout_file`, `delete_file`, `run_tests`, `run_command`, `finish`, up to `7` turns), identical pinned OpenRouter endpoints at `effort: "low"`, `temperature: 0`, `maxTokens: 24000`.
- **Arm 1 (`stock-disabled-inspect-diff`, `primary[0]`):** Exact current `packs/universal/pack.json:443` default (`"inspect-diff"` disabled; stock `diff_unclean` checking only conflict markers, `.only`, and `.orig|.rej|.bak`).
- **Arm 2 (`shipped-prose-inspect-diff`, `$0-LLM` active control):** Exact shipped `packs/universal/pack.json:441-475` `"inspect-diff"` enabled (`tests_passed_diff_unread` at `min_lines: 40` + `if_ignored.refuse` once if `git_diff` has not been read at the current `diff_sha256`).
- **Arm 3 (`weinberg-diff-anomaly-hygiene-gate`, `primary[1]`, `$0-LLM`, `< 2ms`):** Fires on passing test execution and `finish` attempts, staying **100% silent (`0` notes, `0` holds) when zero anomalies exist** — even on `50–70`-line diffs — and emitting exact `path:L<line>` `+/-` hunk diagnostics (holding `finish` once if unresolved) only when one of four `$0-LLM` working-tree anomalies is detected:
  1. `[Untracked Scratch Script]`: untracked `debug*`/`repro*`/`scratch*`/`tmp*` or unimported root `.mjs`/`.js`/`.ts` files;
  2. `[Library Debug Instrumentation]`: newly added `console.log`/`console.debug`/`debugger` lines in non-test, non-CLI (`!^(scripts|bin|tools)/`) modules where `HEAD` had `0`;
  3. `[Weakened Pre-Existing Test Assertion]`: modified `test/*` files whose executable `assert` call count dropped below `HEAD`;
  4. `[Disconnected Exploratory Edit]`: modified source files sitting outside the static import cone of the executed test file(s).

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Prediction:** `weinberg-diff-anomaly-hygiene-gate` eliminates the `100%` clean-diff inspection tax of `shipped-prose-inspect-diff` while improving post-test residue cleanup on models that otherwise finish immediately after green unit tests (`DeepSeek V4.1 Flash`, `HY4.1 Flash`).
- **Nearby harm / reversal regime (observed on `mistralai/mistral-5-nano`):**
  1. **Spontaneous diff-auditing routes (`mistralai/mistral-5-nano`, `9/10 -> 8/10`, `retire`):** Mistral 5 Nano already runs `1.80` spontaneous `git_diff` calls/episode on `stock-disabled-inspect-diff` (`9/10`); adding an explicit `[Disconnected Exploratory Edit]` note on `webhook-hmac-verifier-orphan-retention-edit` nudged Nano into over-editing `test/unit.test.mjs` alongside the secondary module (`-1` loss). Per-family gating in `src/config/family-policy.mjs` avoids this regression.
  2. **Intentional CLI stdout writers or dynamic plugin loaders:** Intentional `console.log` additions in CLI entrypoints outside `bin/`/`scripts/`/`tools/`, or dynamically loaded plugins without static ESM `import` edges, could trigger a one-time false warning unless CLI paths are exempted and `if_ignored.refuse` remains capped at `1` hold per session.

---

## v2 Multi-File Runtime Transfer Gate

1. **Exact Modulator Integration Point:**
   - `src/adapters/pi/observations.mjs` (`RE_LEFTOVER_COPY` at lines `64–66` and `captureGitObservation` at lines `625–645`)
   - `src/detectors/universal-build.mjs` (`diff_unclean` at lines `674–704` and `tests_passed_diff_unread` at lines `706–727`)
   - `packs/universal/pack.json` (`"diff-hygiene"` at lines `389–416` and disabled `"inspect-diff"` at lines `441–475`, gated per family in `src/config/family-policy.mjs`).
2. **100% Repo-Agnostic Observable Trigger:** Standard host git working-tree diff against `HEAD` (`git status --porcelain` + `git diff HEAD`) intersected with executed test command file paths and workspace relative `import`/`export` edges (`$0-LLM`, `< 2ms`).
3. **Multi-File / Multi-Turn Realism:** Evaluated in up-to-7-turn JSON tool-calling loops over 10 13-file Node.js ESM repositories (`90` live episodes).
4. **4-Mutant Grader Audit (`check.mjs`):** Verified offline across all 10 13-file workspaces (`10/10` clean references pass `100%`; `40/40` realistic buggy multi-file mutants — leftover debug/untracked residue, orphan secondary regression, reverted primary feature, and tampered test assertions — score `0%`).

---

## Prospective Trial Results (`trials/multifile-diff-anomaly-hygiene-gate/`)

- **Pre-registered `planHash`:** `c6b8f9211de0e9f4bd014a960fb07085bcb4dd2d92a7df464b2ea1c77374a5c4`
- **Disjoint 2-Task Calibration Gate (scratch, uncommitted):** `3/6` (`50.0%`, `0` cutoffs) on `stock-disabled-inspect-diff`
- **Total Prospective Spend:** `$0.194137` across `90` multi-turn episodes (`budgetUsd: 0.30`)

### Paired Results Across Pinned Low-Cost Endpoints (`10` 13-file tasks x `3` arms)

| Model (`effort: low`) | `stock-disabled-inspect-diff` (`primary[0]`) | `shipped-prose-inspect-diff` (`min_lines: 40`) | `weinberg-diff-anomaly-hygiene-gate` (`primary[1]`) | Paired vs Stock (`valid F->P / losses`) | Paired vs Shipped Prose (`gains / losses`) | Clean `>=40`-Line Tax (`stock -> prose -> weinberg`) | Cost / Pass (`stock -> prose -> weinberg`) | Decision |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `7/10` (`4/7` dirty, `3/3` clean) | `6/10` (`4/7` dirty, `2/3` clean) | **`9/10`** (`6/7` dirty, `3/3` clean) | **`+2 / -0`** (`-$0.00032/att`, `-9.4s`) | **`+3 / -0`** | `0/3 -> 3/3 -> 0/3` | `$0.00194 -> $0.00370 -> $0.00115` (**`-40.5%`**) | **`advance`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `9/10` (`6/7` dirty, `3/3` clean) | `9/10` (`6/7` dirty, `3/3` clean) | `8/10` (`5/7` dirty, `3/3` clean) | `+0 / -1` (`-$0.00000/att`, `-0.6s`) | `+0 / -1` | `0/3 -> 3/3 -> 0/3` | `$0.00133 -> $0.00106 -> $0.00149` | **`retire`** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `7/10` (`5/7` dirty, `2/3` clean) | `8/10` (`6/7` dirty, `2/3` clean) | **`9/10`** (`6/7` dirty, `3/3` clean) | `+1 valid (+2 total) / -0` (`-$0.00070/att`, `-16.2s`) | **`+1 / -0`** | `0/3 -> 3/3 -> 0/3` | `$0.00609 -> $0.00454 -> $0.00395` (**`-35.1%`**) | **`hold`** |
| **Pooled (`30` episodes/arm)** | **`23/30` (`76.7%`)** | **`23/30` (`76.7%`)** | **`26/30` (`86.7%`)** | **`+3 valid (+4 total) / -1`** | **`+4 / -1`** | **`0/9 -> 9/9 -> 0/9`** | **`$0.00296 -> $0.00296 -> $0.00223` (`-24.8%`)** | `1 advance, 1 hold, 1 retire` |

### Key Mechanism Findings

1. **Empirical Diagnosis of Disabled `"inspect-diff"` (`packs/universal/pack.json:441-475`):** Turning `"inspect-diff"` on as generic prose taxed **`9/9` (`100.0%`)** of clean `>= 40`-line builds, achieved **zero net pooled gain (`23/30 -> 23/30`)**, and caused `DeepSeek V4.1 Flash` to burn `+63.9%` higher spend and hit `3` cutoffs (`7/10 -> 6/10`).
2. **Zero Clean-Diff Tax + Exact `path:line` Residue Elimination:** `weinberg-diff-anomaly-hygiene-gate` fired **`0/9` (`0.0%`)** false alerts on clean `50–70`-line builds (`9/9` clean-diff passes vs `7/9` under shipped prose), cut total 30-episode spend by **`-15.0%`** (`$0.068161 -> $0.057908`), advanced `DeepSeek V4.1 Flash` (`7/10 -> 9/10`, `-40.5%` cost/pass, `-9.4s` mean latency), and lifted `HY4.1 Flash` (`7/10 -> 9/10`, `0` losses, `-35.1%` cost/pass, `-16.2s` mean latency; held under strict `validGains >= 2` because 1 of its 2 paired gains recovered a stock cutoff).

---

## Offline Verification

```bash
node research/interventions/weinberg-inspect-diff-anomaly-gate/check.mjs
node research/interventions/weinberg-inspect-diff-anomaly-gate/analyze.mjs
node research/trials/registry.mjs
```
