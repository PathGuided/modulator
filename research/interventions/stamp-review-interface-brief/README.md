# STAMP Cross-Boundary Interface Review Brief (`stamp-review-interface-brief`)

## Mandatory Transfer Gate Alignment

1. **Exact Modulator Integration Point:** `src/adapters/review-brief.mjs` (`readChange`, lines 56–112; `buildReviewBrief`, lines 129–149) paired with `src/harness/review.mjs` (`REVIEW_AUDIT_GUIDE` & `REVIEW_PROMPT`, lines 5–20) and `src/adapters/pi/pi-hooks.mjs` (`agent_before_settle` review verdict settlement).
2. **100% Repo-Agnostic Observable Trigger:** Computed once at isolated review session start (`buildReviewBrief`) from `git diff HEAD` modified/untracked files and static ES-module workspace imports (`$0` LLM tokens, `< 3ms`).
3. **Multi-File / Multi-Turn Realism:** Evaluated inside an autonomous multi-turn isolated review tool loop (`git_diff`, `read_file`, `grep_files`, `submit_review`, up to `5` exploration turns + `1` tool-free `agent_before_settle` verdict turn when needed) over **14–15-file JavaScript ESM repository workspaces** (`7` subtle cross-boundary interface regressions + `3` genuinely clean multi-file refactorings = `141` files across `10` workspaces, `90` multi-turn episodes).
4. **3-Mutant Grader Audit (`check.mjs`):** Every workspace's runtime ground truth (`local modified unit tests pass` + `untouched cross-boundary consumer fails at runtime` on defective diffs; `all unit & consumer checks pass` on clean diffs) is verified in `node:vm`, and the review grader passes `100%` on ground-truth verdicts while rejecting (`0%`) **3 distinct buggy review mutants per task** (`30/30` mutants caught: rubber-stamp `"pass"` / false-alarm `"needs-fix"`, wrong clean file flagged, and noisy co-attribution / wrong-mechanism blocking claims).

---

## 1. Observed Failure & Evidence

In `src/adapters/review-brief.mjs` (lines 56–149), isolated reviewers start with only `git diff --numstat` (`+A -D "path"`) and untracked filenames. When a multi-file change updates a producer export and `2` direct callers + local unit tests cleanly while leaving `1` barrel-aliased sibling consumer untouched (or leaving a newly created security module unwired from the runtime pipeline), reviewers under tight turn limits can exhaust exploration turns before finding untouched consumers (`3/6 = 50.0%` in un-settled 6-turn calibration where `3/3` misses were turn-exhaustion non-verdicts).

Crucially, once Modulator's production `agent_before_settle` tool-free verdict settlement turn is active alongside `src/harness/review.mjs`'s `REVIEW_AUDIT_GUIDE` line 7 (*"Trace changed values across callers and producers..."*), prospective evaluation ([`trials/multifile-isolated-review-boundary-caller-brief/`](trials/multifile-isolated-review-boundary-caller-brief/)) reveals a sharp **Role-Asymmetric Search Discovery**: unlike **Builders** (which executed only `1` spontaneous `grep_files` across `20` `DeepSeek`+`Mistral` episodes in `caller-impact-radar-transform` due to Green-Unit-Test Tunnel Vision), **Isolated Reviewers** spontaneously execute **`92` `grep_files` calls (`3.07` greps/episode)** and **`191` `read_file` calls** under `stock-numstat-review-brief`, achieving a high **`27/30 (90.0%)`** baseline!

## 2. Explaining Concept & Source

- **Source:** Nancy G. Leveson (2011), *Engineering a Safer World: Systems Thinking Applied to Safety*, MIT Press (STAMP Interface Control Document `[ICD]` cross-boundary hazard analysis).
- **Analogy vs. Evidence:** STAMP predicts that modular software defects cluster at asymmetric producer/consumer interface boundaries where Producer A updates an exported contract (`sync -> async`, renamed key, `-1 -> null` sentinel, `sec -> ms`, `throw -> { ok: false }`, positional $\to$ options) while Consumer B retains stale assumptions. Testing a `$0-LLM` `[STAMP Interface-Boundary Delta Summary]` inside `review-brief.mjs` against both `stock-numstat-review-brief` and a 1-paragraph `caller-audit-emphasis-brief` separates two effects: (a) **exploration token/turn compression** (eliminating manual `grep_files` calls), vs (b) **producer-vs-consumer blame attribution** when an interface change breaks an untouched caller.

## 3. Exact Intervention & Fixed Controls

All three arms execute in the identical multi-turn isolated review loop (`<= 5` exploration turns + `1` settle verdict turn if `submit_review` was not yet called) with identical `REVIEW_PROMPT` (`src/harness/review.mjs`) and differ **only** in the initial checkout brief ([`stamp-brief-builder.mjs`](stamp-brief-builder.mjs)):

1. **`stock-numstat-review-brief` (`primary[0]`):** Faithful `src/adapters/review-brief.mjs` `numstat` + untracked file list.
2. **`caller-audit-emphasis-brief` (active prose control):** Appends 1 prose paragraph reminding the reviewer to grep modified exports (including `index.mjs` barrels/aliases) and check unwired new modules before returning `"pass"`.
3. **`stamp-interface-delta-brief` (`primary[1]`):** Appends `$0-LLM` `[STAMP Interface-Boundary Delta Summary]` listing modified producer export signatures, untouched direct + 2-hop barrel consumer call sites outside the diff (or confirming `0` untouched consumers on clean diffs), and `[UNWIRED NEW MODULE]` warnings for `0`-importer `src/` files.

**Fixed Controls:** Identical `10` 14–15-file ESM workspaces (`7` defective + `3` clean, [`tasks-part1.mjs`](tasks-part1.mjs), [`tasks-part2.mjs`](tasks-part2.mjs)), identical `3` pinned OpenRouter endpoints (`deepseek/deepseek-v4.1-flash-1214`, `mistralai/mistral-5-nano`, `tencent/hy4.1-flash` at `effort: low`, `temperature: 0.2`, `max_tokens: 16384`, `allow_fallbacks: false`), pre-registered `planHash = 4b761a0ec0cc3a4f3168fff4646c0cc57b6e951afe19ada969060111b1898aec`, and strict precision+recall grading.

## 4. Predictions & Observed Harm / Reversal Mechanism

- **Token/Turn Efficiency Confirmed, Accuracy Ceiling Hit (`27/30` Base vs `30/30` Prose Control vs `28/30` STAMP Brief — `2 HOLD, 1 RETIRE`):**
  - On `DeepSeek V4.1 Flash`, `stamp-interface-delta-brief` lifted accuracy from `9/10 -> 10/10` (`7/7` defective, `3/3` clean) while **cutting `grep_files` calls by `-42.9%` (`42 -> 24`), cutting mean turns from `5.80 -> 4.50` (`-22.4%`), and cutting input context tokens by `-22.4%` (`126,842 -> 98,382`)** (`HOLD`, `+1` net gain on `9/10` baseline).
  - On `Tencent HY 4.1 Flash`, `stamp-interface-delta-brief` lifted accuracy from `8/10 -> 9/10` (`0` clean-diff false alarms vs `1` on baseline) while **cutting USD spend by `-26.6%` (`$0.00633 -> $0.00465`) and input tokens by `-15.2%`** (`HOLD`, trailing `caller-audit-emphasis-brief`'s `10/10`).
  - **Observed Harm Regime (Producer Co-Attribution Bias):** On `Task 10` (`discount-cap-options-object-positional-caller`), labeling the diff header `Modified producer export: src/pricing/promo.mjs :: (subtotalCents, pctBps) ==> ({ subtotalCents, ... })` caused both `Mistral 5 Nano` (`10/10 -> 9/10`, `RETIRE`) and `HY 4.1 Flash` to file blocking findings on **both** the broken untouched consumer (`src/cli/quote-simulator.mjs`) **and** the clean modified producer (`src/pricing/promo.mjs`), whereas `caller-audit-emphasis-brief` achieved **`30/30 (100.0%)`** across all 3 models with `0` false-file attributions!

---

## Trial Results (`trials/multifile-isolated-review-boundary-caller-brief/`)

- **Pre-registered `planHash`:** `4b761a0ec0cc3a4f3168fff4646c0cc57b6e951afe19ada969060111b1898aec`
- **Total Trial Spend:** **`$0.043651`** across `90` multi-turn isolated review episodes (`452` pinned API calls, budget `$0.300000`, `0` length cutoffs, `0` invalid verdicts)

### Paired Per-Model Accuracy (`7` Defective + `3` Clean), Turns, Greps & Costs

| Model (Pinned Route, `effort: low`) | `stock-numstat-review-brief` (`primary[0]`) | `caller-audit-emphasis-brief` (Prose Control) | `stamp-interface-delta-brief` (`primary[1]`) | Defective Recall (`Base/Prose/STAMP`) | Clean Specificity (`Base/Prose/STAMP`) | `grep_files` (`Base/Prose/STAMP`) | Input Tokens (`Base -> STAMP`) | Verdict |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `9/10` (`$0.00492`, `5.80` turns) | **`10/10`** (`$0.00498`, `5.80` turns) | **`10/10`** (`$0.00484`, **`4.50`** turns) | `6/7` / `7/7` / **`7/7`** | `3/3` / `3/3` / **`3/3`** | `42` / `51` / **`24`** | `126,842 -> 98,382` (**`-22.4%`**) | **`HOLD`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | **`10/10`** (`$0.00445`, `4.30` turns) | **`10/10`** (`$0.00436`, `4.00` turns) | `9/10` (`$0.00453`, `4.20` turns) | `7/7` / `7/7` / `6/7` | `3/3` / `3/3` / **`3/3`** | `20` / `23` / `22` | `84,642 -> 84,025` (`-0.7%`) | **`RETIRE`** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `8/10` (`$0.00633`, `5.80` turns) | **`10/10`** (`$0.00459`, `5.60` turns) | `9/10` (`$0.00465`, **`5.20`** turns) | `6/7` / `7/7` / `6/7` | `2/3` / `3/3` / **`3/3`** | `30` / `26` / **`23`** | `150,364 -> 127,527` (**`-15.2%`**) | **`HOLD`** |
| **Cohort Total (`30` paired reviews/arm)** | **`27/30` (`90.0%`, `$0.01570`)** | **`30/30` (`100.0%`, `$0.01393`)** | **`28/30` (`93.3%`, `$0.01402`)** | `19/21` / **`21/21`** / `19/21` | `8/9` / **`9/9`** / **`9/9`** | `92` / `100` / **`69` (`-25.0%`)** | `361,848 -> 309,934` (**`-14.3%`**) | **`2 HOLD, 1 RETIRE`** |

### Key Architectural Takeaways

1. **Production `REVIEW_PROMPT` + Verdict Settlement Already Drives Proactive Multi-File Grepping (`27/30` Baseline, `30/30` with Prose Emphasis):** Unlike build sessions where passing local unit tests prematurely terminates search (`0/20` in `caller-impact-radar-transform`), isolated review sessions naturally execute `3+` `grep_files` calls per review (`92` total) and reach `100%` (`30/30`) with a single cross-boundary audit sentence (`caller-audit-emphasis-brief`, `-11.3%` lower USD spend than stock).
2. **Clean-Diff Specificity (`9/9 = 100%`):** Confirming `Untouched consumers outside diff: 0` eliminated `HY 4.1 Flash`'s clean-diff false positive (`2/3 -> 3/3`), achieving `9/9 (100%)` specificity across all 3 models, though printing `Modified producer export: <producer>` induced `1` producer co-attribution error on `Task 10`.

### Limitations

1. **14-File Static ESM Graph Size:** On `14`-file repositories, `3` spontaneous `grep_files` calls fit comfortably inside `5` exploration turns (`27/30` baseline); on `1,000+`-file monorepos with `40+` callers per export, pre-computed untouched-consumer filtering may yield larger turn-budget rescues than observed at `14`-file scale.
2. **Strict Clean-File Blocking Penalty:** Co-flagging the intentionally migrated producer file (`src/pricing/promo.mjs`) alongside the broken untouched consumer (`src/cli/quote-simulator.mjs`) was scored as `'F'` (`wrong_file_or_noisy_blocking_claim`) because `SPEC.md` explicitly requested the options-object signature in `promo.mjs`.

### Offline Reproduction

```bash
node research/interventions/stamp-review-interface-brief/check.mjs
node research/interventions/stamp-review-interface-brief/analyze.mjs
node research/trials/registry.mjs
```
