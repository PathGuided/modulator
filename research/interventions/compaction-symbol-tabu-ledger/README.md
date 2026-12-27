# Compaction Symbol & Tabu Ledger

## 1. What failure did you observe, and where is the evidence?

In `src/harness/compaction.mjs` (`describeResult`, lines 114–121) and `src/harness/session.mjs` (`shorten`), Modulator compacts an overflowing multi-file session by replacing every tool result longer than `SHORT_OUTPUT = 500` characters with `ok (N characters removed)` or `exit code 1 (N characters removed)` and stripping all `edit` payloads:
1. **Dirty-Tree & Evicted-Failure Amnesia (`shorten('overflow')` / `note = ''`):** When `isTooLong` triggers reactive overflow compaction (`src/harness/session.mjs` line 267: `const note = reason === 'threshold' ? await askForNote() : '';`), no LLM note can be requested because the prompt already exceeds the context limit. Resuming from `stock-steps-compaction` (`note = ''`), agents wake up with evicted `> 500`-char `read` and test-failure logs, only a `git diff --stat` line count (no diff hunks), and no record of which modules remain unread—causing models to miss subtle bugs left inside dirty uncommitted pre-compaction edits (e.g., `cloud-egress-tiered-commitment-biller`, where both `deepseek/deepseek-v4.1-flash-1214` and `mistralai/mistral-5-nano` failed under `stock-steps-compaction`) or burn turns re-reading already-inspected files (`33.3%` pass rate in disjoint 2-task scratch calibration; `21/24 = 87.5%` in the prospective 8-task trial).
2. **Billed Pre-Compaction Note Overhead & Re-Read Inflation (`shorten('threshold')`):** Proactive `noteRequest('build')` (`billed-prose-note-compaction`) sends the entire pre-compaction context (`~80%` of the window) for an extra billed LLM turn (`38.5%` of total post-compaction spend in our trial) and instructs the agent to mark unchecked items and re-read files, inflating evicted-file re-reads on `tencent/hy4.1-flash` from `4.50` to `6.00` and causing a turn-exhaustion regression (`8/8 -> 7/8`).

## 2. Which concept might explain the failure?

- **Fred Glover (1989), ["Tabu Search — Part I"](https://doi.org/10.1287/ijoc.1.3.190), *ORSA Journal on Computing* 1(3):190–206** — Local repair search without explicit short-term memory of falsified moves cycles back into previously rejected neighborhoods or leaves partial intermediate mutations uncleaned when state resets. Recording compact `(edit target -> new snippet => FAIL assertion)` entries acts as an exact deterministic Tabu memory across compaction boundaries.
- **Mark Weiser (1981), ["Program Slicing"](https://doi.org/10.1109/TSE.1984.5010248), *IEEE Transactions on Software Engineering* SE-10(4):352–357** — When full source texts (`> 500` chars) are evicted, preserving a lightweight structural interface slice (exported signatures, guards, return expressions, and Markdown contract invariants) plus the complement set of unread workspace files lets the agent localize unread modules without blindly re-reading every previously inspected file.
- *Analogy vs. evidence:* Tabu search memory and static program slicing motivate the four deterministic compaction blocks theoretically; whether a `$0-LLM` host extractor matches or beats a live billed self-note (`noteRequest('build')`) and improves over stock `compact()` is evaluated empirically across 72 paired multi-turn post-compaction builds below.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

- **What changes (`ledger.mjs` wrapping `src/harness/compaction.mjs`):** Right at the mid-session compaction boundary (after 12 realistic tool steps: reading 6 `> 500`-char repository files, executing 2 flawed repair attempts leaving a dirty uncommitted working-tree hunk that fails tests, and listing files):
  - `stock-steps-compaction` (`primary[0]`): calls real `compact(preMessages, { window: 3000, role: 'build', note: '', changed })` from `src/harness/compaction.mjs`.
  - `billed-prose-note-compaction` (production active control): issues a live OpenRouter API call with `noteRequest('build')` from `src/harness/compaction.mjs` (charging full prompt/completion tokens, wall-clock latency, and USD to the cell) and passes the model's note into `compact(...)`.
  - `zero-llm-symbol-tabu-compaction` (`primary[1]`): `$0-LLM` (`0` extra API calls, `< 1ms` in Node.js) `extractSymbolTabuLedger` inspects `evictedMessages` (`messages.slice(1, cut)`) + the live working tree before eviction and inserts four bounded deterministic blocks into `compact()`'s record message:
    1. Comment-stripped symbolic/guard/return slices (`<= 8` lines/file) of evicted `> 500`-char `read`/`read_file` outputs,
    2. Unread `src/` & `test/` workspace file inventory (`workspaceFiles \ evictedReads`),
    3. Bounded live uncommitted working-tree unified diff hunks (`git diff HEAD`),
    4. Glover Tabu Ledger pairing prior `edit` mutations with exact extracted `FAIL` / `AssertionError` lines.
- **What stays fixed:** Identical 10-file CommonJS workspaces, identical 12-step pre-compaction history and dirty working-tree state, identical post-compaction system prompt, fixed per-model `reasoning.effort` (`none` on `HY4.1` and `DeepSeek V4.1`, `minimal` on `Mistral 5 Nano`), identical 5-turn post-compaction tool loop, and pinned OpenRouter provider routes (`allow_fallbacks: false`).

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
   - Evaluated across **8 disjoint 10-file CommonJS service repositories** (`7` `src/` modules + `README.md` + `package.json` + immutable `test/*.test.js`), resuming mid-task after 12 pre-compaction steps (`stock.kept === 2` verified in `check.mjs`, stripping 100% of `> 500`-char reads and failing test logs) for up to `5` live post-compaction tool turns.
4. **3-Mutant Grader Audit (`check.mjs`):**
   - `check.mjs` verifies offline that every task's base workspace AND dirty mid-session pre-compaction workspace fail (`0%`), every multi-file `referencePatch` passes public + hidden tests (`100%`), and **`24/24` distinct multi-file `mutantPatches`** (`3` per task, including mutants retaining the dirty pre-compaction Attempt #2 off-by-one/span bugs) fail (`0%`).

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
2. **Rescuing Dirty Pre-Compaction Working-Tree Bugs (`cloud-egress-tiered-commitment-biller`):**
   On `cloud-egress-tiered-commitment-biller`, pre-compaction Attempt #2 left a subtle `10000 / 11000` bracket-2 width bug inside `src/pricing/tieredRates.js` that passed the public 2,000-GB test while failing 12,500-GB over-10k tiering. Under `stock-steps-compaction` (which provides only `git diff --stat` line counts), **both `DeepSeek V4.1` and `Mistral 5 Nano` failed**; under `zero-llm-symbol-tabu-compaction`, surfacing the live uncommitted unified diff hunks alongside the unread `src/commitments/drawdown.js` path rescued **both models (`3/3` passes)**.
3. **Note-Induced Re-Read Inflation on `HY4.1 Flash` (`4.50 -> 6.00` Re-Reads):**
   `noteRequest('build')` explicitly instructs the model to write `"not checked"` where uncertain, followed by `HOW_TO_READ`'s `"Read a file or run a command again"`. On `tencent/hy4.1-flash`, that self-authored uncertainty note caused the agent to re-read **all `6.00` evicted files** on every task (vs `4.38` on `zero-llm-symbol-tabu-compaction`), exhausting the 5-turn budget on `b2b-edi-invoice-three-way-matcher` (`8/8 -> 7/8`).
4. **Immediate Value for `413 / isTooLong` Overflow Compaction:**
   In `src/harness/session.mjs` (`shorten('overflow')`), Modulator *cannot* call `askForNote()` because the conversation has already exceeded the provider's context limit. `extractSymbolTabuLedger` requires zero API calls and upgrades overflow compaction directly from `stock-steps-compaction` (`87.5%`) to `95.8%`.

## Limitations & Next Steps

- **Statistical Power at `N = 8`:** With `stock-steps-compaction` scoring `6/8`–`8/8` (`87.5%` pooled), a `+2/-0` pooled gain (`+1/-0` each on `DeepSeek V4.1` and `Mistral 5 Nano`) falls below the per-model `minNetGains: 2` promotion gate; replicating on `N = 16` multi-compaction (`>= 2` consecutive compactions) sessions will test per-model advancement power.
- **Language-Agnostic Slicing:** `SYMBOL_SLICE_LINE_RE` currently targets JS/TS/C-family declaration and guard lines plus Markdown headings/code bullets; adding Python `def`/`class` and Rust/Go `fn`/`func`/`struct` prefixes extends the same regex slicer across polyglot repositories.

## Offline Reproduction & Verification

```bash
node research/interventions/compaction-symbol-tabu-ledger/check.mjs
node research/interventions/compaction-symbol-tabu-ledger/analyze.mjs
node research/trials/registry.mjs
```
