# Toulmin Review-Rebuttal Snapping (Warrant-Backed Rebuttal Protocol & Content-Verified Citation Snapping)

## 1. What failure did you observe, and where is the evidence?

When Modulator's isolated reviewer (`runIsolatedReview` in [`src/adapters/pi/isolated-review.mjs`](../../../src/adapters/pi/isolated-review.mjs)) returns a `needs-fix` packet containing a genuine cross-module defect (`Finding 1`) alongside a false-positive or specification-contradicting claim (`Finding 2`), [`answerOpenReview`](../../../src/adapters/pi/pi-hooks.mjs) (`src/adapters/pi/pi-hooks.mjs:2021–2103`) requires the builder to repair `Finding 1` (`fixed_findings: [1]`) and explicitly rebut `Finding 2` (`rejected_findings`) with either:
- **Factual disk evidence** verified by `citesSource` (`src/adapters/pi/isolated-review.mjs:404–412`): `<path>:<line>: <8+ exact chars>`, checking **only** `startLine: Number(line), maxLines: 1`, or
- **Specification quote** verified by `quotesRequirement` (`src/adapters/pi/isolated-review.mjs:391–401`): `plainText(source).includes(plainText(quote))`.

`answerOpenReview` refuses an unverified finish **once** (`review.refused = true`), and on a second failure permanently terminates the build without accepting (`review.stopped = true`, `"Build stopped, not accepted"`). Inspecting `isolated-review.mjs`, `pi-hooks.mjs`, and `review.mjs` (`splitReport`, `line 20`) exposes three concrete production failure mechanisms:

1. **Unnumbered File Reads + Post-Edit Line-Offset Drift (`citesSource`):** Pi's native `read` tool returns raw unnumbered source text, and repairing `Finding 1` inside an `80`-line module shifts lines below the edit by `±2..12` lines. A verbatim `>= 8`-character line citation off by even 1 line (or wrapped in backticks `` `<code_line>` ``, `:L68:`, or followed by ` — <explanation>`) fails `citesSource`.
2. **Markdown & Warrant-Commentary Rejection (`quotesRequirement`):** `plainText` (`isolated-review.mjs:392`) strips `*` and `` ` ``, **but not** markdown `[link](url)` targets, `_italic_` / `__bold__` underscores, `—` em-dashes vs `-` hyphens, `...` clause bridges, or trailing warrant explanations (`"<exact quote>" — reviewer contradicts REQ-TAX-2`).
3. **Turn-Budget Exhaustion on Manual Line-Number Bookkeeping:** Without current line-numbered disk context around each finding's cited `file:line`, builders spend extra `read_file` and `grep_files` turns verifying line offsets before calling `modulator_complete_build`. In our 90-episode trial (`trials/multifile-toulmin-snapped-review-warrants/`), instructing agents in prose to grep post-edit line numbers (`prose-rebuttal-citation-coaching`) **inflated `grep_files` calls `+45.5%` on `Mistral 5 Nano` (`11 -> 16`) and `+53.3%` on `HY4.1 Flash` (`15 -> 23`), dropping pass rates from `7/10 -> 5/10` and `4/10 -> 2/10`** as episodes ran out of turns (`unansweredTurnExhausted`).

## 2. Which concept might explain the failure?

- **Stephen E. Toulmin (1958), *The Uses of Argument* (Cambridge University Press, Ch. III — *The Layout of Arguments*: Claim, Data/Backing, Warrant, and Rebuttal):** A valid rebuttal requires *verifiable backing* (an authentic source line on disk or an authentic norm in the governing specification) plus a *warrant* connecting that backing to the disputed claim. Rejecting authentic backing because its coordinate metadata drifted (`L66 -> L68` after an upstream repair) or because the speaker attached a warrant explanation after a quotation confuses *coordinate brittleness* with *missing backing*.
- **Content-Addressed / Anchor-Snapped Patch & Citation Verification (GNU `patch` / `git apply` fuzzy hunk snapping):** Verifying `>= 8` verbatim characters within a bounded `±20`-line neighborhood (or unique file occurrence) preserves `100%` resistance against hallucinated citations while tolerating local edit-induced line shifts.

*Distinguishing analogy from evidence:* Toulmin's warrant/backing separation and content-addressed line snapping motivate decoupling *backing authenticity* from brittle 1-line offset and punctuation checks while pre-attaching a `6`-line numbered disk anchor to each finding; whether that `$0-LLM` (`< 2ms`) protocol improves end-to-end multi-file repair-and-rebuttal completion over both stock `answerOpenReview` and prose citation coaching is decided strictly by the paired 90-episode trial below.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

### Mandatory v2 Multi-File Transfer Gate

1. **Exact Modulator Integration Point:**
   - [`src/adapters/pi/isolated-review.mjs`](../../../src/adapters/pi/isolated-review.mjs): `quotesRequirement` (`lines 391–401`), `citesSource` (`lines 404–412`), and `describeFindingsInFull` / `formatReviewFindingsForBuilder` (`lines 366–439`).
   - [`src/adapters/pi/pi-hooks.mjs`](../../../src/adapters/pi/pi-hooks.mjs): `answerOpenReview` (`lines 2021–2103`) and `createPiHookController` (`lines 442–445`, `1775–1785`).
   - [`src/harness/review.mjs`](../../../src/harness/review.mjs) (`splitReport`, `lines 20–26`) & [`src/harness/modulator.mjs`](../../../src/harness/modulator.mjs) (`rejectionHelp`, `line 96`).
2. **100% Repo-Agnostic Observable Trigger (`$0-LLM`, `< 2ms`):**
   - Fires deterministically whenever `formatReviewFindingsForBuilder` formats an isolated `needs-fix` review result (`openReview`) and whenever `answerOpenReview` evaluates `modulator_complete_build` `rejected_findings` / `fixed_findings`:
     1. **6-Line Numbered `[Current Disk Anchor <path>:L<a..b>]`:** Appended directly beneath each finding in `formatReviewFindingsForBuilder` centered on `<finding.file>:<finding.line>` so the builder immediately sees 1-based line numbers and current disk source around every claim.
     2. **Content-Verified Line-Drift Snapping (`citesSourceSnapped`):** Accepts `<path>:<optional L><line>:<fragment>` (stripping optional outer backticks/quotes or trailing ` — <commentary>` after a quoted code span), verifies `<path>` exists inside the checkout and `fragment` has `>= 8` verbatim characters (`>= 6` non-whitespace), checks exact `line`, then snaps within `±20` lines of `line` (or unique exact line match in `<path>`). **Zero hallucinated snippets or missing files pass (`check.mjs` verified).**
     3. **Markdown & Warrant-Normalized Spec Quoting (`quotesRequirementNormalized`):** Normalizes `[label](url)` -> `label`, `_` / `~` / `*` / `` ` ``, and `—`/`–`/`--` -> `-`; extracts `"<quoted spec span>"` when followed by warrant commentary; and supports `...` / `—` ordered verbatim clause pairs (`>= 8–12` chars per clause) while rejecting bare IDs (`"REQ-TAX-2"`) and non-verbatim paraphrases (`0` false accepts in `check.mjs`).
3. **Multi-File / Multi-Turn Realism:**
   - Evaluated in a multi-turn repair loop (`read_file` [unnumbered, matching Pi native `read`], `grep_files`, `edit_file`, `run_tests`, `modulator_complete_build`, `<= 6` turns, up to 4 batched actions/turn) across **10 synthetic 12-file JS ESM workspaces** ([`tasks-part1.mjs`](./tasks-part1.mjs), [`tasks-part2.mjs`](./tasks-part2.mjs)). Each episode delivers a frozen 2-finding `needs-fix` packet: `Finding 1` is a real 2-module defect that must be repaired; `Finding 2` is a plausible false finding (`5` factual misreads of existing guards in `75–85`-line modules + `5` demands contradicting markdown-formatted `<task>` rules).
4. **3-Mutant Grader Audit (`check.mjs`):**
   - Verified offline in [`check.mjs`](./check.mjs): `10/10` reference repairs + rejections pass `100%`; `10/10` unit-test tampering patches fail `0%`; `10/10` `reviewState.stopped = true` builds fail `0%`; `30/30` realistic multi-file mutants (`10` `capitulation_spoilage` mutants appeasing false `Finding 2`, `10` partial 1-module repairs missing `Finding 1`'s cross-module partner, `10` unrepaired `Finding 1` builds) fail `0%`; and `5/5` adversarial hallucinated/bare-ID/paraphrased rejections fail `0%`.

### Arms Evaluated

- **`stock-strict-answer-open-review` (`primary[0]`):** Exact shipped `formatReviewFindingsForBuilder` (no disk anchor), single-line `citesSource`, `quotesRequirement`, `STOCK_FIX_HELP`, and `STOCK_REJECTION_HELP`.
- **`prose-rebuttal-citation-coaching` (`$0-LLM` active control):** Same strict verifiers + expanded `COACHING_REJECTION_HELP` instructing the builder to run `grep_files` after editing to verify exact post-edit 1-based line numbers and strip backticks, underscores, ellipses, and commentary.
- **`toulmin-snapped-warrant-protocol` (`primary[1]`, `$0-LLM`, `< 2ms`):** `6`-line `[Current Disk Anchor]` on `openReview` delivery + `citesSourceSnapped` (`±20`-line/unique content-verified snapping) + `quotesRequirementNormalized`.

What stays fixed across all three arms: identical 12-file workspaces, specs, 2-finding review packets, tool schemas, turn cap (`6`), `temperature: 0.2`, `effort: "low"`, and pinned OpenRouter provider routing (`allow_fallbacks: false`).

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Predicted improvement:** Higher accepted repair-and-rebuttal pass rates and fewer `unansweredTurnExhausted` / `review_stopped` / `capitulation_spoilage` failures without burning extra `grep_files` turns on line-number bookkeeping.
- **Nearby reversal / failure regimes:**
  1. **Boilerplate Duplicate Lines Within `±20` Lines:** If a builder cites a generic `>= 8`-char line like `return { ok: false };` that appears inside an unrelated branch `10` lines away while the accused branch actually lacks a guard, `±20`-line snapping will accept the syntactic citation (note that Modulator's stock `citesSource` explicitly treats `evidence` as `verified: false` for human audit in `tellUser`, line `2061`, so snapping preserves the exact human-audit contract while recording `snappedLine`).
  2. **Pre-Repair Exploration Exhaustion on Single-Action Models:** Endpoints that issue 1 tool call per turn (`DeepSeek V4.1 Flash`) spend 5–6 turns reading and editing the 2-module `Finding 1` bug before ever calling `modulator_complete_build` (`acc = 0`), where rebuttal snapping never fires (`hold`).

---

## Empirical Results (`trials/multifile-toulmin-snapped-review-warrants/`)

Pre-registered `planHash`: `b7ba68c6b7b4f9700c003aaad2bd63d2db3702eaeb10a9cf3f189703aae675a0` (`90` multi-turn episodes = `3` arms $\times$ `10` 12-file tasks $\times$ `3` pinned low-cost endpoints at `effort: "low"`, total trial spend **`$0.039600`** vs `$0.30` budget; disjoint 2-task scratch calibration scored `3/6 = 50.0%` with `0` cutoffs).

### Paired Pass Rates, Task-Class Split, Cost, and Valid Transition Matrix

| Model (Pinned Provider) | `stock-strict-answer-open-review` | `prose-rebuttal-citation-coaching` | `toulmin-snapped-warrant-protocol` | Factual (`1..5`) / Spec (`6..10`) Split (`Stock -> Coach -> Toulmin`) | Valid `F->P` / `P->F` vs Stock | Valid `F->P` / `P->F` vs Coaching | Extra USD / Attempt vs Stock | Decision |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `0/10` (`$0.00367`) | `0/10` (`$0.00295`) | `0/10` (`$0.00355`) | `0/5 -> 0/5 -> 0/5` factual; `0/5 -> 0/5 -> 0/5` spec | `+0 / -0` | `+0 / -0` | `-$0.00001` | **`hold`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `7/10` (`$0.00538`, `$0.00077/pass`) | `5/10` (`$0.00555`, `$0.00111/pass`) | **`9/10`** (`$0.00530`, **`$0.00059/pass`**, **`0.77x`**) | `3/5 -> 1/5 -> 4/5` factual; `4/5 -> 4/5 -> 5/5` spec | **`+2 / -0`** | **`+4 / -0`** | **`-$0.00001`** | **`advance`** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `4/10` (`$0.00447`, `$0.00112/pass`) | `2/10` (`$0.00388`, `$0.00194/pass`) | `4/10` (`$0.00485`, `$0.00121/pass`) | `0/5 -> 0/5 -> 1/5` factual; `4/5 -> 2/5 -> 3/5` spec | `+2 / -2` | `+2 / -0` | `+$0.00004` | **`retire`** |
| **3-Model Cohort Total** | **`11/30` (`36.7%`)** | **`7/30` (`23.3%`)** | **`13/30` (`43.3%`)** | `3/15 -> 1/15 -> 5/15` factual; `8/15 -> 6/15 -> 8/15` spec | **`+4 / -2`** | **`+6 / -0`** | **`+$0.00001`** | **`1 advance, 1 hold, 1 retire`** |

### Rebuttal, Capitulation, Bookkeeping-Grep, and Reasoning Telemetry

| Model | Arm | Accepted Finishes | Unanswered Turn-Exhausted | Capitulation Spoilages | `grep_files` Calls | Reasoning Tokens | Elapsed Latency |
| --- | --- | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek-v4.1-flash-1214` | `stock-strict-answer-open-review` | `0/10` | `9` (`+1 I`) | `0` | `12` | `2,220` | `89.3s` |
| `deepseek-v4.1-flash-1214` | `prose-rebuttal-citation-coaching` | `0/10` | `10` | `0` | `12` | `1,581` | `74.2s` |
| `deepseek-v4.1-flash-1214` | `toulmin-snapped-warrant-protocol` | `0/10` | `10` | `0` | `11` | `2,435` | `87.7s` |
| `mistral-5-nano` | `stock-strict-answer-open-review` | `7/10` | `3` | `0` | `11` | `6,900` | `78.6s` |
| `mistral-5-nano` | `prose-rebuttal-citation-coaching` | `5/10` (`1` refusal) | `5` | `0` | **`16` (`+45.5%`)** | `7,862` (`+13.9%`) | `77.8s` |
| `mistral-5-nano` | `toulmin-snapped-warrant-protocol` | **`9/10`** | **`0`** | `1` | **`11`** | **`5,327` (`-22.8%`)** | **`65.5s` (`-16.6%`)** |
| `hy4.1-flash` | `stock-strict-answer-open-review` | `4/10` | `6` | `0` | `15` | `17,768` | `187.3s` |
| `hy4.1-flash` | `prose-rebuttal-citation-coaching` | `2/10` | `8` | `0` | **`23` (`+53.3%`)** | `13,898` | `196.2s` |
| `hy4.1-flash` | `toulmin-snapped-warrant-protocol` | `4/10` | `6` | `0` | `14` | `17,933` | `206.3s` |

The raw observations retain the original grader labels. In the DeepSeek coaching run on subscription proration, the builder made zero edits and exhausted six turns. The original grader treated the pre-existing 28-day credit calculation error as a switch to cash refunds, even though the workspace still issued account credit and zero cash. The analysis counts that episode as unanswered. Its failed mark, cost and model decision are unchanged.

### Key Scientific Insights

1. **The Bookkeeping-Tax Law (`prose-rebuttal-citation-coaching` Regresses `11/30 -> 7/30`, While `toulmin-snapped-warrant-protocol` Advances `Mistral 5 Nano` `7/10 -> 9/10` at Lower Total Spend):**
   - Teaching agents in prose to compensate manually for strict 1-line `citesSource` (`"run grep_files after editing to check exact 1-based line numbers..."`) caused **`+45.5%` more `grep_files` calls on `Mistral 5 Nano` (`11 -> 16`) and `+53.3%` more on `HY4.1 Flash` (`15 -> 23`)**, burning scarce repair turns on line-number bookkeeping and **regressing cohort passes from `11/30 -> 7/30`** (`3/15 -> 1/15` on factual rebuttals!).
   - By contrast, shifting tolerance into the `$0-LLM` host verifier + `6`-line `[Current Disk Anchor]` lifted `Mistral 5 Nano` to **`9/10` (`PFPPPPPPPP`, `+2 / -0` vs stock, `+4 / -0` vs coaching)**, drove `unansweredTurnExhausted` from **`3 -> 0`** (`5 -> 0` vs coaching), cut reasoning tokens **`-22.8%`** (`6,900 -> 5,327`), cut wall-clock latency **`-16.6%`**, and lowered cost/pass by **`-23.5%` (`0.77x` vs stock)** and **`-47.0%` (`0.53x` vs coaching)**.
2. **The trial measures the combined protocol.** Mistral 5 Nano passed 4/5 factual rebuttals (3/5 stock, 1/5 coaching) and 5/5 requirement rebuttals (4/5 in each control). The tax gain over stock recorded zero normalized matches. The only normalized match occurred on the circuit-breaker task, which stock also passed. No episode recorded a line snap. The trial cannot isolate the contribution of the numbered anchors or either verifier. The ledger episode failed the currency check after one edit. The recorded outcome does not establish why the builder made that edit.
3. **Honest Turn-Budget Accounting on Non-Batching Endpoints (`hold` on `DeepSeek V4.1`, `retire` on `HY4.1 Flash`):** Repairing a 2-module `Finding 1` bug, running tests, and submitting `modulator_complete_build` within `<= 6` turns left single-action `DeepSeek V4.1 Flash` with `0/10` accepted finishes across all arms (`hold`), while `HY4.1 Flash` tied `4/10` vs `4/10` stock (`+2 / -0` vs coaching, `+2 / -2` pre-finish variance vs stock -> `retire` under `maxLosses: 1`), motivating [`amdahl-serial-lookup-frontier-batcher`](../amdahl-serial-lookup-frontier-batcher/README.md) to solve the upstream single-call turn-exhaustion bottleneck.

## Limitations

- Evaluated on 12-file synthetic JS ESM workspaces under a strict 6-turn repair cap (`effort: "low"`), where non-batching models often exhausted turns before reaching `modulator_complete_build`.
- Uses frozen 2-finding review packets (`1` true cross-file bug + `1` false finding) to ensure strict paired control across arms; live reviewer stochasticity is held fixed by design.

## Offline Reproduction Commands

```bash
node research/interventions/toulmin-review-rebuttal-snapping/check.mjs
node research/interventions/toulmin-review-rebuttal-snapping/analyze.mjs
node research/trials/registry.mjs
```
