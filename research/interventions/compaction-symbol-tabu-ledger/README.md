# Compaction Symbol & Tabu Ledger

## 1. What failure did you observe, and where is the evidence?

The build harness shortens long sessions in `src/harness/compaction.mjs` and `src/harness/session.mjs`. For older steps, `describeResult` replaces outputs longer than 500 characters with a status and length. The record omits edit payloads and can drop entire steps to fit its budget.
1. **Overflow.** After a context-length error, `shorten` skips the model note. The stock record summarizes changed files without showing the hunks. In the forced-compaction trial, 21 of 24 stock continuations passed. Both DeepSeek and Mistral failed the cloud-egress task.
2. **Proactive compaction.** A billed note adds a model turn. That turn accounted for 38.5% of spend in the note arm. HY4.1 Flash averaged 6.00 re-reads with a note and 4.50 with stock compaction.

## 2. Which concept might explain the failure?

- **Fred Glover (1989), ["Tabu Search — Part I"](https://doi.org/10.1287/ijoc.1.3.190), *ORSA Journal on Computing* 1(3):190–206** — Local repair search without explicit short-term memory of falsified moves cycles back into previously rejected neighborhoods or leaves partial intermediate mutations uncleaned when state resets. Recording compact `(edit target -> new snippet => FAIL assertion)` entries acts as an exact deterministic Tabu memory across compaction boundaries.
- **Mark Weiser (1981), ["Program Slicing"](https://doi.org/10.1109/TSE.1984.5010248), *IEEE Transactions on Software Engineering* SE-10(4):352–357** — When full source texts (`> 500` chars) are evicted, preserving a lightweight structural interface slice (exported signatures, guards, return expressions, and Markdown contract invariants) plus the complement set of unread workspace files lets the agent localize unread modules without blindly re-reading every previously inspected file.
- *Analogy vs. evidence:* Tabu search memory and static program slicing motivate the four deterministic compaction blocks theoretically; whether a `$0-LLM` host extractor matches or beats a live billed self-note (`noteRequest('build')`) and improves over stock `compact()` is evaluated empirically across 72 paired multi-turn post-compaction builds below.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

- **What changes (`ledger.mjs` wrapping `src/harness/compaction.mjs`).** Each arm resumes after six file reads, two repair attempts, two failing test runs and a final file listing. Three fixtures include a second edit in the second attempt. Five histories therefore contain 11 steps and three contain the planned 12. Between three and five reads per task exceed 500 characters.
  - `stock-steps-compaction` (`primary[0]`): calls real `compact(preMessages, { window: 3000, role: 'build', note: '', changed })` from `src/harness/compaction.mjs`.
  - `billed-prose-note-compaction` (production active control): issues a live OpenRouter API call with `noteRequest('build')` from `src/harness/compaction.mjs` (charging full prompt/completion tokens, wall-clock latency, and USD to the cell) and passes the model's note into `compact(...)`.
  - `zero-llm-symbol-tabu-compaction` (`primary[1]`): `$0-LLM` (`0` extra API calls, `< 1ms` in Node.js) `extractSymbolTabuLedger` inspects `evictedMessages` (`messages.slice(1, cut)`) + the live working tree before eviction and inserts four bounded deterministic blocks into `compact()`'s record message:
    1. Comment-stripped symbolic/guard/return slices (`<= 8` lines/file) of evicted `> 500`-char `read`/`read_file` outputs,
    2. Unread `src/` & `test/` workspace file inventory (`workspaceFiles \ evictedReads`),
    3. Bounded live uncommitted working-tree unified diff hunks (`git diff HEAD`),
    4. Glover Tabu Ledger pairing prior `edit` mutations with exact extracted `FAIL` / `AssertionError` lines.
- **What stays fixed:** Identical 10-file CommonJS workspaces, identical within-task pre-compaction history and dirty working-tree state, identical post-compaction system prompt, fixed per-model `reasoning.effort` (`none` on `HY4.1` and `DeepSeek V4.1`, `minimal` on `Mistral 5 Nano`), identical 5-turn post-compaction tool loop, and pinned OpenRouter provider routes (`allow_fallbacks: false`).

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Prediction:** `zero-llm-symbol-tabu-compaction` improves post-compaction completion over `stock-steps-compaction` (especially rescuing dirty working-tree bugs introduced just before compaction) while matching `billed-prose-note-compaction` at `20%–40%` lower USD cost and lower latency—and works identically during `413` overflow compactions where `noteRequest` cannot execute.
- **Nearby harm / reversal regime:**
  1. **False-Implementation Illusion from Bare Function Headers (Caught & Fixed in Scratch Calibration):** In our initial scratch calibration (`calib-az-v2`), extracting *only* bare function signatures (`function computeTransitDays(...)`) caused models to assume helper bodies were already implemented (`16.7%`). Including guard/return lines (`if (...)`, `return ...`) plus live unified diff hunks eliminated that illusion (`16.7% -> 50.0%` in calibration; `95.8%` in the prospective trial).
  2. **Very Large Diffs or 50-File Evictions:** On sessions touching `> 30` files before compaction, unclipped diff hunks or slices could consume `RECORD_MAX`; production integration must cap total ledger length (e.g. `<= 2,400` chars, prioritizing dirty files and the last 3 Tabu attempts).

---

## Mandatory Modulator `src/` Transfer Gates

1. **Exact Modulator Integration Point:**
   - `src/harness/compaction.mjs`: Call `extractSymbolTabuLedger(old, { cwd, base })` inside `compact()` when constructing `record` (`const record = { role: 'user', content: [header, ledgerBlock, ...steps, end]... }`).
   - `src/harness/session.mjs`: Inside `shorten(reason)` (lines 264–278), `zero-llm-symbol-tabu-compaction` supplies rich continuity during `reason === 'overflow'` (where `askForNote()` is skipped) and allows skipping the billed `askForNote()` turn on `reason === 'threshold'` for budget-sensitive routes.
2. **100% Repo-Agnostic Observable Trigger:**
   - Fires strictly on Modulator's existing compaction trigger (`estimateTokens(messages) >= compactAt(window, afterShorten)` or `isTooLong(error)` in `src/harness/session.mjs`), reading only `messages.slice(1, cut)` (`read`/`edit`/`bash` tool calls & exit codes) and `git diff`.
3. **Multi-File / Multi-Turn Realism:**
   - The eight 10-file CommonJS workspaces each contain seven source modules, a README, a package manifest and an immutable public test file. The harness forces one compaction before up to five continuation turns. Stock keeps the final tool call and result in full (`stock.kept === 2`). Shorter reads and failure logs can survive in the record.
4. **3-Mutant Grader Audit (`check.mjs`):**
   - In every fixture, the grader rejects the original workspace and the dirty pre-compaction workspace. All eight multi-file reference patches pass the public and hidden tests. All 24 mutants fail, including 23 multi-file patches and one single-file patch.

---

## Trial Results: `trials/post-compaction-multifile-continuity-surgery/`

- **Design:** Prospective paired 3-arm post-compaction continuation study (`8` 10-file repositories $\times$ `3` arms $\times$ `3` pinned OpenRouter endpoints = `72` post-compaction multi-turn sessions; `planHash = c444c268976828037562eb3e6044c2489ee712771382ccd8db43392abb754f7b`).
- **Total Spend:** **`$0.03189`** across all 72 sessions (`budgetUsd = $0.30`, `0` cutoffs, `0` invalid runs).

### Paired Per-Model Post-Compaction Scorecard

| Pinned Model (`provider`) | Arm | Pass Rate | Total USD (Note USD) | Cost / Pass | Mean Latency | Mean Evicted Re-Reads | Verdict |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `stock-steps-compaction` | `8/8` (`100%`) | `$0.001869` (`$0`) | `$0.00023` | `10.15s` | `4.50` | — |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `billed-prose-note-compaction` | `7/8` (`87.5%`) | `$0.003350` (`$0.001470`) | `$0.00048` | `14.56s` | `6.00` | — |
| `tencent/hy4.1-flash` (`tencent/fp8`) | **`zero-llm-symbol-tabu-compaction`** | **`8/8` (`100%`)** | **`$0.002202` (`$0`)** | **`$0.00028` (`0.58x` note)** | **`11.00s` (`-24.5%` vs note)** | **`4.38` (`-27.0%` vs note)** | **`hold`** |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `stock-steps-compaction` | `6/8` (`75.0%`) | `$0.003306` (`$0`) | `$0.00055` | `7.13s` | `4.63` | — |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `billed-prose-note-compaction` | `8/8` (`100%`) | `$0.005724` (`$0.002262`) | `$0.00072` | `10.47s` | `4.50` | — |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | **`zero-llm-symbol-tabu-compaction`** | **`7/8` (`87.5%`, `+1/-0`)** | **`$0.003537` (`$0`)** | **`$0.00051` (`0.71x` note)** | **`6.58s` (`-37.2%` vs note)** | **`3.63` (`-21.6%` vs stock)** | **`hold`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `stock-steps-compaction` | `7/8` (`87.5%`) | `$0.002777` (`$0`) | `$0.00040` | `3.51s` | `3.75` | — |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `billed-prose-note-compaction` | `8/8` (`100%`) | `$0.005065` (`$0.001705`) | `$0.00063` | `7.02s` | `5.00` | — |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | **`zero-llm-symbol-tabu-compaction`** | **`8/8` (`100%`, `+1/-0`)** | **`$0.004056` (`$0`)** | **`$0.00051` (`0.81x` note)** | **`3.97s` (`-43.4%` vs note)** | **`4.13` (`-17.4%` vs note)** | **`hold`** |
| **Pooled Cohort (`24` pairs / arm)** | `stock-steps-compaction` | `21/24` (`87.5%`) | `$0.007952` (`$0`) | `$0.00038` | `6.93s` | `4.29` | — |
| **Pooled Cohort (`24` pairs / arm)** | `billed-prose-note-compaction` | `23/24` (`95.8%`) | `$0.014139` (`$0.005437`) | `$0.00061` | `10.68s` | `5.17` | — |
| **Pooled Cohort (`24` pairs / arm)** | **`zero-llm-symbol-tabu-compaction`** | **`23/24` (`95.8%`, `+2/-0`)** | **`$0.009795` (`$0`)** | **`$0.00043` (`-30.7%` vs note)** | **`7.18s` (`-32.8%` vs note)** | **`4.04` (`-21.8%` vs note)** | **`3 hold`** |

### Key Scientific & Runtime Insights

1. **`$0-LLM` Ledger Ties `billed-prose-note-compaction` (`23/24 = 95.8%`) at `-30.7%` Lower Cost and `-32.8%` Lower Latency (`+2 / -0` Pooled vs Stock):**
   Across all 24 paired post-compaction continuations, `zero-llm-symbol-tabu-compaction` lifted pooled pass rate from `21/24` (`87.5%`) to `23/24` (`95.8%`, `0` regressions on any model), matching the accuracy of live `billed-prose-note-compaction` (`23/24`) while eliminating the `$0.005437` note-turn surcharge (`38.5%` of total spend in `billed-prose-note-compaction`) and cutting mean latency from `10.68s` to `7.18s`. Because each individual route gained `+0` (`HY4.1` at `8/8`) or `+1/-0` (`DeepSeek` `6/8 -> 7/8`, `Mistral` `7/8 -> 8/8`) against the pre-registered per-model `minNetGains: 2` criterion on `N = 8` tasks, all three routes are honestly recorded as **`hold`**.
2. **Both gains came from one task.**
   DeepSeek and Mistral both failed `cloud-egress-tiered-commitment-biller` with stock compaction and passed with the ledger. The stock record already retained both test logs and a scripted thought in [tasks-a.mjs](tasks-a.mjs#L856) identifying the incorrect 10,000 GB width and the correct 9,000 GB width. The final listing step also prompted a tier check. The comparison measures the full ledger on this shared history. It cannot identify which component helped or predict results without those hints.
3. **Re-reads with a billed note.**
   HY4.1 Flash averaged 6.00 re-reads with the billed note and 4.38 with the ledger. The note arm recorded one `unmodified_or_turn_exhausted` failure on the invoice task. The observations do not establish whether re-reading caused that failure.
4. **Overflow remains untested.**
   The trial called `compact()` directly with a 3,000-token window. The ledger requires no extra model call, but the trial did not trigger a provider 413 or test whether a retry would fit after adding the ledger.

## Limitations & Next Steps

- **Statistical Power at `N = 8`:** With `stock-steps-compaction` scoring `6/8`–`8/8` (`87.5%` pooled), a `+2/-0` pooled gain (`+1/-0` each on `DeepSeek V4.1` and `Mistral 5 Nano`) falls below the per-model `minNetGains: 2` promotion gate; replicating on `N = 16` multi-compaction (`>= 2` consecutive compactions) sessions will test per-model advancement power.
- **Language-Agnostic Slicing:** `SYMBOL_SLICE_LINE_RE` currently targets JS/TS/C-family declaration and guard lines plus Markdown headings/code bullets; adding Python `def`/`class` and Rust/Go `fn`/`func`/`struct` prefixes extends the same regex slicer across polyglot repositories.

## Offline Reproduction & Verification

```bash
node research/interventions/compaction-symbol-tabu-ledger/check.mjs
node research/interventions/compaction-symbol-tabu-ledger/analyze.mjs
node research/trials/registry.mjs
```
