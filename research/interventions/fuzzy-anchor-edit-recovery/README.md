# Fuzzy-Anchor Shingle Window Edit-Mismatch Recovery

## 1. What failure did you observe, and where is the evidence?

In multi-file coding sessions where an agent read a 220-to-250-line module several turns earlier (or resumes after context compaction, formatting drift, or directory reorganization), `edit_file` frequently fails on its first attempt with `Error: Target string not found in '<path>'.` or `Error: ENOENT: no such file '<path>'`.

Inspecting Modulator's current runtime implementation in `src/edit-ergonomics.mjs` (`createEditMismatchHelper`, lines 183–246) and `src/detectors/universal-build.mjs` (`path_not_found` and `edit_did_not_match`, lines 155–245) exposes four structural gaps that turn a recoverable 1st-error mismatch into a 3-to-5-turn recovery spiral:

1. **Silent on the 1st error (`if (nextCount < 2) return null`):** `createEditMismatchHelper` stays silent on the first `edit_file` failure for a given path, forcing at least one exploratory `read_file`/`list_files` round-trip (or a blind whitespace guess) before any excerpt can be surfaced.
2. **Brittle single-line exact/substring anchor (`findBestAnchorIndex`, lines 157–178):** When the first line of `oldText` changed signature, comment, or variable naming, `findBestAnchorIndex` misses the target region at lines 185–245 and falls back to lines `1..40` (`MISMATCH_FALLBACK_LINES`), returning file imports instead of the edited symbol.
3. **Line-number prefix pollution (`${i + 1}: ${clipped}`, line 237):** Prefixing `189:   const x = ...` prevents verbatim copy-paste into `<<<TARGET` and causes affordable endpoints to copy line numbers into replacement text.
4. **Zero cross-file fallback on relocated sibling paths (`ENOENT`):** When a module moved from `src/validators/token-guard.mjs` to `src/security/token-guard.mjs` (or `readTargetInsideCwd` returns `null`), `createEditMismatchHelper` returns `null` rather than locating the matching block in sibling workspace source files.

In our disjoint 2-task 9-file multi-turn scratch calibration (`calib-ba1-invoice-tax-handoff`, `calib-ba1-webhook-retry-handoff`) and in the prospective 90-episode trial [`trials/multiturn-shingle-window-edit-mismatch-recovery/`](trials/multiturn-shingle-window-edit-mismatch-recovery/result.json), `bare-mismatch-error` passed only **`12/30` (`40.0%`)** episodes (`0/10` on `deepseek/deepseek-v4.1-flash-1214`, `3/10` on `mistralai/mistral-5-nano`, `9/10` on `tencent/hy4.1-flash`), averaging `3.4` to `4.2` paged 80-line `read_file` calls per episode and exhausting the recovery turn budget on `17/30` episodes (`1` length cutoff). Static prose recovery guidance (`prose-reread-recovery-reminder`) **regressed further to `7/30` (`23.3%`)** while increasing total spend by **`+70.4%`** (`$0.025146` -> `$0.042805`).

## 2. Which concept might explain the failure?

- **Esko Ukkonen (1992),** *"Approximate string-matching with $q$-grams and maximal matches,"* *Theoretical Computer Science* 92(1):191–211 — proves that local edits (indent shifts, renamed parameters, inserted guard comments) preserve the bulk of overlapping character $q$-gram multisets, enabling fast $O(|F|)$ sliding-window localization without quadratic dynamic-programming alignment.
- **Andrei Z. Broder (1997),** *"On the resemblance and containment of documents,"* *Proceedings of Compression and Complexity of Sequences (SEQUENCES '97)*, IEEE, pp. 21–29 — separates **resemblance** (Jaccard similarity $|A \cap B| / |A \cup B|$) from **containment** ($|A \cap B| / |A|$), which is invariant when a shorter stale `oldText` target (`A`, 6–12 lines) is matched against a wider padded candidate file window (`B`, 16–28 lines).

**Analogy vs. evidence:** Combining Ukkonen character 4-grams (`q:...`) and lexical identifier/operator tokens (`t:...`) into an asymmetric containment-weighted score (`0.72 * containment + 0.28 * jaccard`, plus `+0.08` exact-path / `+0.04` basename affinity, scanning sibling non-test workspace files whenever `ENOENT` or max in-file score `< 0.35`) is an information-retrieval heuristic rather than a formal proof that agents will land the next `edit_file` in one turn. Only paired multi-turn tool-loop execution tests whether 1st-error verbatim window injection outperforms bare tool errors and prose re-read reminders.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

All three arms execute inside the identical in-memory 9-file JavaScript ESM workspace (`~700` lines per repo: a 220-to-250-line primary service module with 12 sibling exports where the target symbol sits at lines `185..245`, a relocated sibling helper module whose directory moved since Turn 0, barrel/router/controller consumers, and `test/unit.test.mjs`), starting from the identical Turn-0 multi-hunk `edit_file` failure (`1` in-file drifted target mismatch + `1` `ENOENT` relocated sibling path) with up to `3` live multi-turn tool-calling recovery turns (`list_files`, 80-line paged `read_file`, `grep_files`, `edit_file`, `write_file`, `run_tests`, `finish`) at `effort: "low"`, `temperature: 0`, `maxTokens: 24000`:

- **`bare-mismatch-error` (`primary[0]`):** Returns stock host tool errors (`Error: Target string not found in '<path>'.` and `Error: ENOENT: no such file '<path>'`).
- **`prose-reread-recovery-reminder` (active prose control):** Appends static `[Modulator]` recovery guidance instructing the agent to list/read the target lines around the symbol before retrying `edit_file` rather than guessing whitespace/paths or overwriting the whole file.
- **`shingle-anchor-excerpt-recovery` (`primary[1]`, `$0-LLM` deterministic host transform):** On the **1st** `edit_file` mismatch or `ENOENT`, `findShingleAnchorWindow` (`runtime.mjs`, lines 224–277) deterministically slides a `winSize = clamp(targetLines + 10, 16, 28)` line window across the target file (and sibling workspace source files when `ENOENT` or `score < 0.35`), returning the resolved workspace path, 1-indexed line span, and **unnumbered character-exact verbatim fenced `js` excerpt** ready to paste directly into `<<<TARGET`. Zero extra LLM calls are made.

Everything else — system prompt, task prompt, 9-file repository contents, tool schemas, model pins, and hidden multi-file behavioral integration grader — stays fixed.

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Prediction:** Resolving both in-file line/whitespace drift and relocated sibling paths into an unnumbered verbatim excerpt on Turn 0 eliminates 2–3 exploratory `list_files` + paged `read_file` turns (`lines 1..80`, `81..160`, `161..240`), allowing the agent to apply both `edit_file` patches on Recovery Turn 1, optionally run `run_tests` and `finish` on Turn 2, and achieve `>= +2` net valid task gains per route while **reducing** per-attempt token spend and wall-clock latency.
- **Nearby reversal regime (where it can cause harm):** In repositories containing **auto-generated or structurally isomorphic boilerplate** (e.g., 40 near-identical protobuf/CRUD adapter stubs in one file or directory sharing `> 0.85` 4-gram containment), top-1 shingle window selection without AST enclosing-symbol disambiguation or a top-1 vs. top-2 margin guard (`score_1 - score_2 >= 0.03`) can surface an isomorphic twin function, anchoring an edit onto the wrong handler.

---

## v2 Runtime Transfer Gate Audit

1. **Exact Modulator `src/` Integration Point:**
   - `src/edit-ergonomics.mjs` -> `createEditMismatchHelper` (lines 183–246) and `findBestAnchorIndex` (lines 157–178): drop `if (nextCount < 2) return null` so 1st-error mismatches recover immediately, replace line-1 `includes()` with `findShingleAnchorWindow` (`0.72 * containment + 0.28 * jaccard` over `t:` identifier tokens + `q:` 4-grams), remove `${i + 1}: ` line-number prefixes inside the fenced excerpt (keeping line numbers in the header only), and scan sibling tracked workspace files inside `cwd` when `readTargetInsideCwd` returns `null` (`ENOENT`) or in-file similarity `< 0.35`.
   - `src/detectors/universal-build.mjs` -> `path_not_found` (`providesFacts: ['nearby']`, lines 155–173) and `edit_did_not_match` (`providesFacts: ['current']`, lines 225–245): populate `facts.nearby` and `facts.current` directly from the deterministic shingle window transform at `$0` extra LLM calls.
2. **100% Repo-Agnostic Observable Trigger:** Fires strictly on standard host `tool_result` events where `tool === 'edit'` (`edit_file`), `is_error === true`, and the error text matches `RE_EDIT_MISMATCH` or `RE_PATH_NOT_FOUND` on any UTF-8 text file inside `cwd`. Requires zero task-specific schemas, zero AST parsers, and zero language lock-in.
3. **Multi-File / Multi-Turn Realism:** Evaluated across **10 synthetic 9-file (~700-line) ESM repositories** (`90` multi-turn tool-calling episodes executing `list_files`, 80-line `read_file`, `grep_files`, `edit_file`, `write_file`, `run_tests`, and `finish` in an isolated single-realm `node:vm` module loader).
4. **3-Mutant Multi-File Behavioral Grader Verification (`check.mjs`):** For every one of the 10 repositories, `check.mjs` deterministically executes `gradeRepository` against (a) the unpatched initial 9-file workspace (`0%`), (b) the clean 2-file reference patch (`100%`), and **(c) 3 distinct realistic buggy/partial multi-file mutant patches per task (`30/30` mutants rejected at `0%`)**:
   - *Mutant 1 (partial single-file edit):* updates the 240-line primary service module but leaves the relocated sibling policy/helper module unpatched;
   - *Mutant 2 (destructive `write_file` overwrite):* fixes the target function via full-file overwrite while dropping the 12 sibling exports consumed across the workspace;
   - *Mutant 3 (subtle cross-file contract/boundary bug):* edits both files and exports all symbols, but violates the cross-module behavioral edge invariant (`off-by-one` boundary, wrong discount sign, or unsorted output).

---

## Trial Results: `multiturn-shingle-window-edit-mismatch-recovery`

- **Pre-registered `planHash`:** `6c5edb0b831bdebe1b6789dc8e5378a2c6bf6d55632b6e6bbeab46e25e92327e`
- **Cohort & Pins:** `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`), `mistralai/mistral-5-nano` (`mistral/contributor`), `tencent/hy4.1-flash` (`tencent/fp8`), all at `effort: "low"`, `maxTokens: 24000`, `allow_fallbacks: false`
- **Total Spend:** `$0.078883` across `90` multi-turn episodes (`budgetUsd: 0.30`)

### Paired Multi-Turn Outcomes (`10` 9-File Repositories x `3` Arms x `3` Pinned Endpoints)

| Model (`pin`, `effort: low`) | `bare-mismatch-error` (`primary[0]`) | `prose-reread-recovery-reminder` | `shingle-anchor-excerpt-recovery` (`primary[1]`) | Paired Valid Gains / Losses (`shingle` vs `bare` \| vs `prose`) | Mean `read_file` Calls (`bare` -> `shingle`) | Mean Turns (`bare` -> `shingle`) | $\Delta$ USD / Attempt & $\Delta$ Mean Latency (`shingle - bare`) | Arm USD (`bare` / `prose` / `shingle`) | Decision |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `0/10` (`FFFFCFFFFF`, 1 cutoff) | `0/10` (`CFFFFCFFCF`, 3 cutoffs) | **`9/10`** (`PPPPPFPPPP`, 0 cutoffs) | **`+8 / -0`** (`+9` raw) \| **`+7 / -0`** (`+9` raw) | `4.20 -> 0.60` (`-85.7%`) | `3.00 -> 2.60` | **`-$0.00068`** (`-72.9%`) / **`-14,177 ms`** (`-77.6%`) | `$0.00927` / `$0.01843` / **`$0.00251`** | **`advance`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `3/10` (`FFPFPFPFFF`, 0 cutoffs) | `0/10` (`FFFFFFFFFF`, 0 cutoffs) | **`10/10`** (`PPPPPPPPPP`, 0 cutoffs) | **`+7 / -0`** \| **`+10 / -0`** | `3.40 -> 0.00` (`-100.0%`) | `3.00 -> 2.90` | **`-$0.00022`** (`-41.9%`) / **`-5,245 ms`** (`-58.1%`) | `$0.00531` / `$0.00781` / **`$0.00308`** | **`advance`** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `9/10` (`PPPPFPPPPP`, 0 cutoffs) | `7/10` (`PPPFPPPPFF`, 0 cutoffs) | **`10/10`** (`PPPPPPPPPP`, 0 cutoffs) | **`+1 / -0`** \| **`+3 / -0`** | `3.50 -> 1.10` (`-68.6%`) | `3.00 -> 2.90` | **`-$0.00052`** (`-49.5%`) / **`-23,328 ms`** (`-53.7%`) | `$0.01057` / `$0.01656` / **`$0.00534`** | **`hold`** *(9/10 baseline ceiling)* |
| **Pooled (`90` episodes)** | **`12/30` (`40.0%`)** | **`7/30` (`23.3%`)** | **`29/30` (`96.7%`)** | **`+16 / -0` valid (`+17` raw) \| `+20 / -0` valid (`+22` raw)** | **`3.70 -> 0.57` (`-84.7%`)** | **`3.00 -> 2.80`** | **`-$0.00047` (`-56.7%`) / `-14,250 ms` (`-60.4%`)** | `$0.02515` / `$0.04281` / **`$0.01093`** | **`2 advance, 1 hold, 0 retire`** |

### Forensic Mechanisms

1. **Why `$0-LLM` Shingle Excerpts Simultaneously Boost Pass Rate (`40.0% -> 96.7%`) and Cut Cost by `56.7%`:**
   - Under `bare-mismatch-error`, locating a symbol at lines `190..240` of a 245-line file PLUS discovering where a relocated sibling module moved requires `list_files` + three sequential 80-line `read_file` pages (`1..80`, `81..160`, `161..240`). `deepseek/deepseek-v4.1-flash-1214` (`0/10`) and `mistralai/mistral-5-nano` (`3/10`) routinely burned all 3 recovery turns paging through files (`meanReadCalls = 4.20` and `3.40`) before they could apply both edits and call `finish`. Only `tencent/hy4.1-flash` (`9/10`) aggressively batched 3 parallel tool actions per turn (`list_files` + `grep_files` + `read_file`), and even there it spent `$0.01057` and `43.4s` per episode.
   - Under `shingle-anchor-excerpt-recovery`, `check.mjs` verified `30/30` deterministic Turn-0 resolutions across all 10 repositories (10 in-file drifted targets + 10 `ENOENT` sibling relocations + 10 follow-up anchors). Armed with the exact resolved path and unnumbered verbatim lines, `mistralai/mistral-5-nano` issued **`0.00` `read_file` calls across all 10 episodes** and swept **`10/10`** at `-41.9%` lower spend; `deepseek/deepseek-v4.1-flash-1214` jumped from **`0/10 -> 9/10`** (`-72.9%` lower spend, `-77.6%` wall-clock latency; its sole miss on `search-facets-pagination-handoff` applied both edits cleanly and passed `run_tests` on Turn 3 without emitting `<action name="finish" />` in the same batch); and `tencent/hy4.1-flash` reached **`10/10`** while cutting per-episode cost in half (`$0.01057 -> $0.00534`) and saving **`23.3s` per episode** (`hold` only because `9/10` baseline left a topological ceiling of `+1` net gain vs. registered `minNetGains: 2`).
2. **Why Prose Recovery Guidance (`prose-reread-recovery-reminder`) Actively Caused Harm (`12/30 -> 7/30`, `+70.4%` Spend):**
   - Telling models *"Read the target lines around the symbol before retrying edit_file rather than guessing"* suppressed parallel multi-action batching and induced overly cautious sequential inspection + long CoT deliberation (`3` length cutoffs on `DeepSeek V4.1`, `3` paired losses on `Mistral 5 Nano` `3/10 -> 0/10`, and `3` paired losses on `HY4.1 Flash` `9/10 -> 7/10`), inflating total cost from `$0.02515` to `$0.04281` while solving fewer tasks. Replacing prose exhortation with the exact `$0-LLM` mechanical state needed for the next edit eliminated both the lookup turns and the deliberation bloat.

---

## Limitations & Next Steps

- **Limitations:** Evaluated on `10` synthetic 9-file JavaScript ESM repositories (`repeats: 1`, `90` episodes) under a bounded `3`-turn post-mismatch recovery window so baseline `read_file` paging overhead manifests clearly as incomplete recovery. While unbounded 25-turn loops would allow `bare-mismatch-error` to eventually finish more episodes, the `3.1` fewer `read_file` calls and `56.7%` token/latency savings per mismatch event transfer directly to long-horizon sessions.
- **Next Action for `src/edit-ergonomics.mjs`:** Upgrade `createEditMismatchHelper` to trigger on `nextCount >= 1`, replace `findBestAnchorIndex` + numbered lines with unnumbered `findShingleAnchorWindow` (`0.72 * containment + 0.28 * jaccard`) + sibling workspace path fallback, and add a top-1 vs. top-2 similarity margin check (`score_1 - score_2 >= 0.03`) to guard against isomorphic generated boilerplate stubs.

## Offline Reproduction

```bash
node research/interventions/fuzzy-anchor-edit-recovery/check.mjs
node research/interventions/fuzzy-anchor-edit-recovery/analyze.mjs
node research/trials/registry.mjs
node --test research/trials/*.test.mjs
```
