# Untracked `--no-index` Review Diff (`spawn-review.mjs` `reviewDiff` vs. `readChange` Active-Inspection Asymmetry)

## 1. What failure did you observe, and where is the evidence?

Inspecting [`src/adapters/pi/spawn-review.mjs`](../../../src/adapters/pi/spawn-review.mjs) reveals an apparent asymmetry between Modulator's two Git change extractors:
- **Tool-less `second-look` (`readChange`, `spawn-review.mjs:364-378`):** Queries `git ls-files --others --exclude-standard -z` and appends `git diff --no-index -- /dev/null <path>` for every newly created untracked file (paired with `<interface_cone>` slices of untouched dependencies).
- **Tool-equipped isolated self-reviewer (`reviewDiff`, `spawn-review.mjs:21-54`, powering `modulator_review_diff` under `REVIEW_TOOLS = ['read', 'grep', 'find', 'ls', 'modulator_review_diff', 'modulator_complete_review']` at `line 16`):** Runs ONLY `git status --short -uall` (`line 44`) and tracked `git diff --no-ext-diff --no-textconv --no-color HEAD --` (`line 46`).

Whenever a multi-file feature build creates `3–4` new untracked modules (`?? src/<feature>/*.mjs`, `?? tests/<feature>.test.mjs`) and adds a 3-line wiring import to an existing tracked route (`M src/routes/*.mjs`), `modulator_review_diff` prints only `?? <path>` headers and the 3-line tracked wiring diff. Under tight 2-file scratch calibration (`calibrate-track-bv.mjs`), isolated reviewers scored `2/6` (`33.3%`) end-to-end repair passes when untracked module defects interacted with tracked constants. This motivated testing whether streaming `git diff --no-index` hunks for untracked files directly inside `reviewDiff(cwd, offset)` improves end-to-end defect catch-and-repair without inducing false-alarm spoilage on clean untracked feature builds.

## 2. Which concept might explain the failure?

- **Michael E. Fagan (1976), *"Design and Code Inspections to Reduce Errors in Program Development"* (*IBM Systems Journal* 15(3):182–211) & Peter C. Rigby & Christian Bird (2013), *"Convergent Contemporary Software Peer Review Practices"* (*ESEC/FSE*):** Effective differential inspection requires complete visibility of newly introduced code *together with* the external module contracts and constants those new modules reference.
- **Competing explanation.** Inlining untracked files could discourage reviewers from looking up the tracked dependencies those files import.

The trial measures reads and end-to-end passes. Testing the dependency lookup explanation would also require recording which files reviewers opened.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

### Mandatory v2 Multi-File Transfer Gate

1. **Exact Modulator Integration Point:**
   - [`src/adapters/pi/spawn-review.mjs`](../../../src/adapters/pi/spawn-review.mjs) (`REVIEW_TOOLS` at `line 16`, `reviewDiff(cwd, offset)` at `lines 21–54` vs `readChange` at `lines 364–378`), [`src/adapters/review-brief.mjs`](../../../src/adapters/review-brief.mjs) (`readChange` at `lines 56–118`), and [`src/harness/review.mjs`](../../../src/harness/review.mjs) (`REVIEW_PROMPT` at `lines 1–18`).
2. **100% Repo-Agnostic Observable Trigger (`$0-LLM`, `< 3ms`):**
   - Fires inside `modulator_review_diff` (`computeReviewDiff` in [`review-diff-engine.mjs`](./review-diff-engine.mjs)) whenever `git ls-files --others --exclude-standard -z` returns `>= 1` non-ignored untracked path in the disposable Git checkout, streaming `git diff --no-ext-diff --no-textconv --no-color --no-index -- /dev/null <path>` (accepting exit codes `[0, 1]`) through `reviewDiff`'s `DIFF_PART_CHARS = 60_000` offset paginator.
   - Verified offline in [`check.mjs`](./check.mjs) against real `git init` checkouts: `.gitignore` excluded paths (`--exclude-standard`) never leak into the diff, and `DIFF_PART_CHARS` pagination emits exact `offset` continuation notices.
3. **Multi-File / Multi-Turn Realism:**
   - Evaluated across **90 two-stage `Isolated Multi-Turn Reviewer (REVIEW_TOOLS, <=4 turns) -> Conditional Multi-Turn Builder Repair (<=4 turns)` episodes** over **10 real `git init` 13-file Node.js ESM repositories** ([`evaluator.mjs`](./evaluator.mjs), [`review-diff-engine.mjs`](./review-diff-engine.mjs), [`tasks-part1.mjs`](./tasks-part1.mjs), [`tasks-part2.mjs`](./tasks-part2.mjs)):
     - **`7` Seeded Multi-File Feature Builds (`Tasks 1–7`):** `9` tracked `HEAD` files (`1` modified with a 3-line wiring import) + `4` untracked `??` files (`3` new feature modules where `2` contain subtle spec/tracked-config boundary bugs + `1` happy-path test suite passing `100%` green).
     - **`3` Clean Multi-File Feature Builds (`Tasks 8–10`):** `9` tracked `HEAD` files + `4` clean untracked `??` files (`0` bugs), penalizing false-alarm capitulation spoilage.
4. **3-Mutant Grader Audit (`check.mjs`):**
   - Verified offline in [`check.mjs`](./check.mjs): `10/10` reference states pass `100%`; `10/10` tracked test tampering edits fail `0%`; and `30/30` realistic multi-file mutants (`7` unreviewed/missed-defect checkouts, `14` partial 1-of-2 untracked-module fixes, and `9` clean-build false-alarm spoilage corruptions) fail `0%`.

### Arms Evaluated

- **`stock-tracked-only-review-diff` (`primary[0]`):** Exact production `reviewDiff(cwd, offset)` (`git status --short -uall` + tracked `git diff HEAD --`).
- **`review-brief-read-untracked-prose` (`$0-LLM` active control):** Stock `reviewDiff()` + explicit review-brief directive instructing the reviewer to manually `read` every `??` untracked file in `git status` before calling `modulator_complete_review`.
- **`unified-noindex-untracked-review-diff` (`primary[1]`, `$0-LLM`, `< 3ms`):** Streams `git ls-files --others --exclude-standard -z` via `git diff --no-index -- /dev/null <path>` directly inside `reviewDiff(cwd, offset)`.

What stays fixed across all three arms: identical 13-file Git repositories, Stage-1 `REVIEW_TOOLS` and Stage-2 builder tools, turn caps (`4` review + `4` repair), `temperature: 0.2`, `effort: "low"`, and pinned OpenRouter routing (`allow_fallbacks: false`).

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Initial prediction:** Fewer manual `read` turns spent opening `??` files in Stage 1 and higher untracked defect recall.
- **Possible downside.** Reviewers may stop exploring too early when the diff includes the entire new feature and its passing tests.

---

## Empirical Results (`trials/multifile-untracked-review-diff-repair/`)

Pre-registered `planHash`: `50f38fe96342d75b748d40d017568d383f5009ca557994c6a81e6f6b2f5412ba` (`90` two-stage review+repair episodes = `3` arms $\times$ `10` real 13-file Git checkouts $\times$ `3` pinned low-cost endpoints at `effort: "low"`, total trial spend **`$0.052243`** vs `$0.25` budget; disjoint 2-task scratch calibration scored `2/6 = 33.3%` with `0` cutoffs).

### End-to-end pass rates, cost and decisions

The [observations](trials/multifile-untracked-review-diff-repair/observations.json) record 591 calls. Of eight stock passes lost with the unified diff, five became failures, two became invalid reviewer completions (`I`) and one ended in a cutoff (`C`). One invalid completion and the cutoff occurred on clean builds.

| Model (Pinned Provider) | `stock-tracked-only-review-diff` (Repaired / Clean) | `review-brief-read-untracked-prose` (Repaired / Clean) | `unified-noindex-untracked-review-diff` (Repaired / Clean) | Reviewer `read` Calls (`Stock -> Prose -> Unified`) | `F->P` / `P->non-pass` vs Stock | Extra USD / Attempt vs Stock | Decision |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `7/10` (`4/7` / `3/3`, `$0.00487`) | **`9/10`** (`6/7` / `3/3`, `$0.00601`) | `6/10` (`3/7` / `3/3`, `$0.00537`) | **`52 -> 50 -> 15` (`-71.2%`)** | `+1 / -2` | `+$0.00005` | **`retire`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | **`10/10`** (`7/7` / `3/3`, `$0.00419`, `$0.00042/pass`) | `6/10` (`4/7` / `2/3`, `$0.00359`) | `7/10` (`5/7` / `2/3`, `$0.00390`) | **`53 -> 50 -> 14` (`-73.6%`)** | `+0 / -3` | `-$0.00003` | **`retire`** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | **`8/10`** (`5/7` / `3/3`, `$0.00572`, `$0.00072/pass`) | `5/10` (`3/7` / `2/3`, `$0.00929`) | `6/10` (`4/7` / `2/3`, `$0.00930`) | **`48 -> 50 -> 38` (`-20.8%`)** | `+1 / -3` | `+$0.00036` | **`retire`** |
| **3-Model Cohort Total** | **`25/30` (`83.3%`, `$0.01479`)** | **`20/30` (`66.7%`, `$0.01889`)** | **`19/30` (`63.3%`, `$0.01856`)** | **`153 -> 150 -> 67` (`-56.2%`)** | **`+2 / -8`** | `+$0.00013` | **`0 advance, 0 hold, 3 retire`** |

### Review flags, repair turns and reasoning tokens

`flaggedNeedsFix` records whether the reviewer requested a repair for a build. A flag gives no count of individual defects identified. The two unflagged seeded Mistral builds in the unified arm were one missed build and one invalid completion.

| Model | Arm | Seeded Builds Flagged (`/7`) | Clean False Alarms (`/3`) | Reviewer Turns / Reads | Builder Repair Turns | Reasoning Tokens | Elapsed Latency |
| --- | --- | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek-v4.1-flash-1214` | `stock-tracked-only-review-diff` | **`7/7`** | **`0/3`** | `40 / 52` | `28` | `2,739` | `107.7s` |
| `deepseek-v4.1-flash-1214` | `review-brief-read-untracked-prose` | **`7/7`** | **`0/3`** | `40 / 50` | `28` | `7,029` | `144.6s` |
| `deepseek-v4.1-flash-1214` | `unified-noindex-untracked-review-diff` | **`7/7`** | **`0/3`** | `35 / 15` | `28` | `6,313` | `134.8s` |
| `mistral-5-nano` | `stock-tracked-only-review-diff` | **`7/7`** | **`0/3`** | `40 / 53` | `28` | `6,132` | `81.0s` |
| `mistral-5-nano` | `review-brief-read-untracked-prose` | `4/7` | `1/3` | `40 / 50` | `20` | `5,726` | `71.0s` |
| `mistral-5-nano` | `unified-noindex-untracked-review-diff` | `5/7` | **`0/3`** | `37 / 14` | `20` | `5,087` | `76.0s` |
| `hy4.1-flash` | `stock-tracked-only-review-diff` | **`7/7`** | **`0/3`** | `40 / 48` | `27` | `25,610` | `289.2s` |
| `hy4.1-flash` | `review-brief-read-untracked-prose` | **`7/7`** | `1/3` | `40 / 50` | `32` | `49,273` (`+92.4%`) | `377.5s` |
| `hy4.1-flash` | `unified-noindex-untracked-review-diff` | **`7/7`** | **`0/3`** | `40 / 38` | `28` | `50,442` (`+97.0%`) | `377.0s` |

### Interpretation

Reviewers made 153 `read` calls with the stock diff and 67 with the unified diff. They flagged 21 of 21 seeded builds with stock and 19 of 21 with unified. Builders repaired 16 and 12 respectively. The records do not identify which paths reviewers read or which defects they reported.

Overall passes fell from 25/30 to 19/30. All three models met the retirement rule for the unified diff. The results support keeping the current tracked diff and untracked file list for tool-equipped reviewers. The trial did not compare changes to the tool-less `readChange()` path.

## Limitations

- Evaluated on 13-file Git checkouts with 4 untracked files per build under a 4-turn review + 4-turn builder repair cap (`effort: "low"`).
- Note that on single-action `DeepSeek V4.1`, `review-brief-read-untracked-prose` improved end-to-end passes `7/10 -> 9/10` while degrading `Mistral 5 Nano` (`10/10 -> 6/10`) and `HY4.1 Flash` (`8/10 -> 5/10` with `1` clean false alarm each).

## Offline Reproduction Commands

```bash
node research/interventions/untracked-noindex-review-diff/check.mjs
node research/interventions/untracked-noindex-review-diff/analyze.mjs
node research/trials/registry.mjs
```
