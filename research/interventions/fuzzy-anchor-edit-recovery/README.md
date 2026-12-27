# Fuzzy-Anchor Shingle Window Edit-Mismatch Recovery

## 1. What failure did you observe, and where is the evidence?

After formatting or a file move, an `edit_file` request can fail because the old text or path no longer matches. In [the 90-episode trial](trials/multiturn-shingle-window-edit-mismatch-recovery/result.json), agents given only the error passed 12 of 30 attempts. Seventeen ran out of turns without finishing and one hit a length cutoff.

The trial varies mismatch feedback starting with the first error. Modulator’s `createEditMismatchHelper` in `src/edit-ergonomics.mjs` waits for a second consecutive edit error on the same path before offering numbered lines. It tries the first nonblank target line and then other candidate lines. If none matches, it starts at the top of the file. If the path cannot be read, it offers no excerpt. The bare control omits that later assistance.

## 2. Which concept might explain the failure?

- **Esko Ukkonen (1992),** *"Approximate string-matching with $q$-grams and maximal matches,"* *Theoretical Computer Science* 92(1):191–211 — proves that local edits (indent shifts, renamed parameters, inserted guard comments) preserve the bulk of overlapping character $q$-gram multisets, enabling fast $O(|F|)$ sliding-window localization without quadratic dynamic-programming alignment.
- **Andrei Z. Broder (1997),** *"On the resemblance and containment of documents,"* *Proceedings of Compression and Complexity of Sequences (SEQUENCES '97)*, IEEE, pp. 21–29 — separates **resemblance** (Jaccard similarity $|A \cap B| / |A \cup B|$) from **containment** ($|A \cap B| / |A|$), which is invariant when a shorter stale `oldText` target (`A`) is matched against a wider padded candidate file window (`B`, 16–28 lines).

**Analogy vs. evidence:** Combining Ukkonen character 4-grams (`q:...`) and lexical identifier/operator tokens (`t:...`) into an asymmetric containment-weighted score (`0.72 * containment + 0.28 * jaccard`, plus `+0.08` exact-path / `+0.04` basename affinity, scanning sibling non-test workspace files whenever `ENOENT` or max in-file score `< 0.35`) is an information-retrieval heuristic rather than a formal proof that agents will land the next `edit_file` in one turn. Only paired multi-turn tool-loop execution tests whether 1st-error verbatim window injection outperforms bare tool errors and prose re-read reminders.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

Each task starts all three arms with the same nine-file JavaScript ESM workspace and three failed `edit_file` actions on Turn 0. Two targets have drifted in existing files and one helper has moved to a different path (`ENOENT`). The agent has up to three recovery turns with `list_files`, `read_file` (up to 80 lines), `grep_files`, `edit_file`, `write_file`, `run_tests` and `finish`. The trial uses low reasoning effort, temperature 0 and a 24,000-token limit.

- **`bare-mismatch-error` (`primary[0]`):** Returns stock host tool errors (`Error: Target string not found in '<path>'.` and `Error: ENOENT: no such file '<path>'`).
- **`prose-reread-recovery-reminder` (active prose control):** Appends static `[Modulator]` recovery guidance instructing the agent to list/read the target lines around the symbol before retrying `edit_file` rather than guessing whitespace/paths or overwriting the whole file.
- **`shingle-anchor-excerpt-recovery` (`primary[1]`, `$0-LLM` deterministic host transform):** On the **1st** `edit_file` mismatch or `ENOENT`, `findShingleAnchorWindow` (`runtime.mjs`, lines 224–277) deterministically slides a `winSize = clamp(targetLines + 10, 16, 28)` line window across the target file (and sibling workspace source files when `ENOENT` or `score < 0.35`), returning the resolved workspace path, 1-indexed line span, and **unnumbered character-exact verbatim fenced `js` excerpt** ready to paste directly into `<<<TARGET`. Zero extra LLM calls are made.

Everything else — system prompt, task prompt, 9-file repository contents, tool schemas, model pins, and hidden multi-file behavioral integration grader — stays fixed.

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Prediction** — Providing all three matching windows immediately should reduce exploratory reads, cost and latency, with at least two net valid gains per route.
- **Nearby reversal regime (where it can cause harm):** In repositories containing **auto-generated or structurally isomorphic boilerplate** (e.g., 40 near-identical protobuf/CRUD adapter stubs in one file or directory sharing `> 0.85` 4-gram containment), top-1 shingle window selection without AST enclosing-symbol disambiguation or a top-1 vs. top-2 margin guard (`score_1 - score_2 >= 0.03`) can surface an isomorphic twin function, anchoring an edit onto the wrong handler.

---

## v2 Runtime Transfer Gate Audit

1. **Exact Modulator `src/` Integration Point:**
   - `src/edit-ergonomics.mjs` -> `createEditMismatchHelper` (lines 183–246) and `findBestAnchorIndex` (lines 157–178): drop `if (nextCount < 2) return null` so 1st-error mismatches recover immediately, replace the line-based lookup with `findShingleAnchorWindow` (`0.72 * containment + 0.28 * jaccard` over `t:` identifier tokens + `q:` 4-grams), remove `${i + 1}: ` line-number prefixes inside the fenced excerpt (keeping line numbers in the header only), and scan sibling tracked workspace files inside `cwd` when the requested file is missing or in-file similarity `< 0.35`.
   - `src/detectors/universal-build.mjs` -> `path_not_found` (`providesFacts: ['nearby']`, lines 155–173) and `edit_did_not_match` (`providesFacts: ['current']`, lines 225–245): populate `facts.nearby` and `facts.current` directly from the deterministic shingle window transform at `$0` extra LLM calls.
2. **100% Repo-Agnostic Observable Trigger:** Fires strictly on standard host `tool_result` events where `tool === 'edit'` (`edit_file`), `is_error === true`, and the error text matches `RE_EDIT_MISMATCH` or `RE_PATH_NOT_FOUND` on any UTF-8 text file inside `cwd`. Requires zero task-specific schemas, zero AST parsers, and zero language lock-in.
3. **Multi-File / Multi-Turn Realism:** Evaluated across **10 synthetic 9-file (~700-line) ESM repositories** (`90` multi-turn tool-calling episodes executing `list_files`, 80-line `read_file`, `grep_files`, `edit_file`, `write_file`, `run_tests`, and `finish` in an isolated single-realm `node:vm` module loader).
4. **Behavioral checks** — `check.mjs` runs `gradeRecoveredWorkspace` on all ten tasks. The initial workspaces all fail and all ten three-file reference patches pass. The grader rejects 30 mutants covering partial repairs, service overwrites that drop sibling exports, and incorrect behavior. Some mutants contain multiple faults, so rejection alone does not identify which fault mattered.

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
| **Pooled (`90` episodes)** | **`12/30` (`40.0%`)** | **`7/30` (`23.3%`)** | **`29/30` (`96.7%`)** | **`+16 / -0` valid (`+17` raw) \| `+20 / -0` valid (`+22` raw)** | **`3.70 -> 0.57` (`-84.7%`)** | **`3.00 -> 2.80`** | **`-$0.00047` (`-56.5%`) / `-14,250 ms` (`-60.4%`)** | `$0.02515` / `$0.04281` / **`$0.01093`** | **`2 advance, 1 hold, 0 retire`** |

### Recovery within three turns

Across 30 attempts per arm, the [recorded calls](trials/multiturn-shingle-window-edit-mismatch-recovery/observations.json) show how the outcomes differed.

| Measurement | Bare error | Prose reminder | Shingle excerpt |
| --- | ---: | ---: | ---: |
| Passes | 12 | 7 | 29 |
| Total `read_file` calls | 111 | 99 | 17 |
| Input and output tokens combined | 310,736 | 431,641 | 220,871 |
| Total spend | $0.025146 | $0.042805 | $0.010931 |
| Mean elapsed time per attempt | 23.58 s | 37.64 s | 9.33 s |

Relative to bare errors, excerpts reduced reads by 84.7%, tokens by 28.9%, spend by 56.5% and mean elapsed time by 60.4%. Mistral passed all ten excerpt attempts without calling `read_file`. Tencent spent $0.01057 on ten bare attempts and $0.00534 on ten excerpt attempts. Its nine bare passes left room for only one gain, below the two required to advance.

The prose arm cost 70.2% more than bare errors and passed five fewer tasks. The records include read counts and per-call usage but omit action sequences and test output. They cannot tell us whether the reminder changed batching or when tests passed.

---

## Limitations & Next Steps

- **Limitations** — Each model attempted each task once per arm. Longer sessions could give agents time to recover from a bare error. The trial does not measure how much of the observed savings would persist.
- **Next Action for `src/edit-ergonomics.mjs`:** Upgrade `createEditMismatchHelper` to trigger on `nextCount >= 1`, replace `findBestAnchorIndex` + numbered lines with unnumbered `findShingleAnchorWindow` (`0.72 * containment + 0.28 * jaccard`) + sibling workspace path fallback, and add a top-1 vs. top-2 similarity margin check (`score_1 - score_2 >= 0.03`) to guard against isomorphic generated boilerplate stubs.

## Offline Reproduction

```bash
node research/interventions/fuzzy-anchor-edit-recovery/check.mjs
node research/interventions/fuzzy-anchor-edit-recovery/analyze.mjs
node research/trials/registry.mjs
node --test research/trials/*.test.mjs
```
