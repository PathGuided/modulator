# Weiser Runtime Stack Call-Chain Slice (3-Frame Argument-Handoff Thin Slicing vs. Matched-Trigger Upstream Trace Reminder)

## 1. What failure did you observe, and where is the evidence?

In [`src/adapters/pi/pi-hooks.mjs`](../../../src/adapters/pi/pi-hooks.mjs) (`onToolResult`, `lines 1577–1595`), `buildEsmLinkerFactsNote` enriches failed `SHELL_TOOLS` (`bash` / test runs with `isError === true`) when Node's ESM loader fails at import time (`ERR_MODULE_NOT_FOUND` / `SyntaxError: does not provide an export named`), because Node's linker message omits the target file's actual `export` declarations. By contrast, Modulator currently attaches **zero** `onToolResult` diagnostic enrichment when a multi-file test run fails at runtime with a **`TypeError` / `ReferenceError` across a 3-to-4-frame application call chain** (`Frame 0` leaf crash site $\leftarrow$ `Frame 1` domain service $\leftarrow$ `Frame 2` upstream orchestrator/mapper).

Two competing hypotheses explain why affordable builders fail multi-frame runtime `TypeError` repairs under bounded turn budgets (`<= 6` turns over 13-file ESM repositories):
1. **Frame-0 Symptom-Masking & Serial Stack-Climb Starvation (Slicing Hypothesis):** Builders either slap an optional-chaining/fallback default band-aid (`?.` / `?? DEFAULT`) onto `Frame 0` (masking the `TypeError` while corrupting domain calculations) or burn `3` serial `read_file` turns climbing `Frame 0 -> Frame 1 -> Frame 2` before locating the upstream argument drop/swap at `Frame 2`.
2. **Upstream-Trace Action-Transition Stalling (Salience Hypothesis):** V8 stack traces already print exact `(path:line:col)` breadcrumbs (`src/leaf/...:37 <- src/domain/...:38 <- src/pipeline/...:44`), so builders rarely need 5-line snippets (which still require a full `read_file` before `edit_file` target matching), but single-action or cautious explorers stall before transitioning from stack inspection to upstream repair (`uneditedExhausted: 9/10` on `HY4.1 Flash` and `6/10` invalid/exhausted turns on `DeepSeek V4.1` under `stock-raw-stacktrace`).

## 2. Which concept might explain the failure?

- **Mark Weiser (1981), *"Program Slicing"* (*5th ICSE*, pp. 439–449; *IEEE TSE* 1984) & Manu Sridharan, Stephen J. Fink & Rastislav Bodík (2007), *"Thin Slicing"* (*ACM SIGPLAN PLDI*, pp. 112–122):** Thin slicing strips control and heap boilerplate to isolate only **producer value-flow statements** along the call chain from an upstream argument construction site (`Frame 2`) through intermediate forwarding (`Frame 1`) to a dereference crash (`Frame 0`).

*Distinguishing analogy from evidence:* Thin slicing motivates pre-attaching a `<= 15`-line 3-frame call-handoff slice from disk (`< 2ms`, `$0-LLM`) onto multi-frame `TypeError` test failures; whether source slicing outperforms **both** raw V8 stack traces and a 1-sentence matched-trigger upstream-trace reminder firing at the exact same moment is decided strictly by the paired 90-episode trial below.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

### Mandatory v2 Multi-File Transfer Gate

1. **Exact Modulator Integration Point:**
   - [`src/adapters/pi/pi-hooks.mjs`](../../../src/adapters/pi/pi-hooks.mjs) (`onToolResult` `SHELL_TOOLS` `isError === true && !cancelled && !timedOut` note pipeline right alongside `buildEsmLinkerFactsNote` at `lines 1577–1595`).
2. **100% Repo-Agnostic Observable Trigger (`$0-LLM`, `< 2ms`):**
   - Fires deterministically on failed `SHELL_TOOLS` (`isError === true`) when `rawText` contains a `TypeError:` or `ReferenceError:` header with **`>= 2` distinct in-checkout non-test source frames** (`!path.startsWith('node:')`, `!path.includes('node_modules/')`, `!path.startsWith('tests/')`), deduplicated by `(frame0Path:line, errorHeader)` and capped at `<= 3` deliveries/session:
     - Extracts up to 3 in-checkout frames (`[Frame 0 — Crash Site]`, `[Frame 1 — Direct Caller]`, `[Frame 2 — Upstream Caller]`), printing each frame's enclosing function signature plus immediate `±2`-line argument/call lines (`<= 15` code lines total).
   - Verified offline in [`check.mjs`](./check.mjs): `0` false positives on passing runs (`isError === false`), `0` false positives on `< 2` source-frame errors, and `100%` deduplication on repeated identical crashes.
3. **Multi-File / Multi-Turn Realism:**
   - Evaluated in a multi-turn tool loop (`read_file`, `grep_files`, `edit_file`, `run_tests`, `finish`, `<= 6` turns, up to 4 batched JSON tool calls/turn) across **10 synthetic 13-file ESM repositories** ([`callchain-slice.mjs`](./callchain-slice.mjs), [`evaluator.mjs`](./evaluator.mjs), [`tasks-part1.mjs`](./tasks-part1.mjs), [`tasks-part2.mjs`](./tasks-part2.mjs)), each containing `~50`-line modules across `src/leaf/*` (`Frame 0`, including a tempting exported fallback constant), `src/domain/*` (`Frame 1`, shared with a healthy sibling consumer `src/consumers/*`), `src/pipeline/*` (`Frame 2`, containing an omitted context key + swapped scalar argument handoff), and `src/entry/*` (`Frame 3`).
4. **3-Mutant Grader Audit (`check.mjs`):**
   - Verified offline in [`check.mjs`](./check.mjs): `10/10` clean upstream `Frame 2` reference patches pass `100%`; `10/10` protected test tampering edits fail `0%`; and `30/30` realistic buggy multi-file mutants (`10` **Frame-0 symptom-masking fallback/default band-aids**, `10` **Frame-1 contract-corrupting workarounds breaking the healthy sibling consumer**, and `10` **partial Frame-2 fixes**) fail `0%`.

### Arms Evaluated

- **`stock-raw-stacktrace` (`primary[0]`):** Standard test-runner output preserving full V8 in-checkout stack frames with zero source slice.
- **`matched-trigger-upstream-trace-prose` (`$0-LLM` matched-trigger active control):** Fires on the exact same `>= 2`-frame `TypeError` trigger with a 1-sentence `[Modulator]` reminder naming the frame chain (`path0:line0 <- path1:line1 <- path2:line2`), warning against Frame-0 null-guard band-aids, and advising upstream caller inspection.
- **`weiser-3frame-callchain-handoff-slice` (`primary[1]`, `$0-LLM`, `< 2ms`):** Fires on the exact same trigger with the `<= 15`-line 3-frame disk call-handoff thin slice.

What stays fixed across all three arms: identical 13-file workspaces, tool schemas, turn cap (`6`), `temperature: 0.2`, `effort: "low"`, and pinned OpenRouter provider routing (`allow_fallbacks: false`).

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Predicted improvement:** Fewer serial stack-climb `read_file` calls and higher completion within 6 turns compared to `stock-raw-stacktrace`.
- **Nearby reversal / failure regimes (confirmed empirically below!):**
  1. **Edit-Target Context Redundancy:** Because `edit_file` requires exact surrounding multi-line `target` text (imports, variable declarations, return statements), a 4-to-5-line thin slice around `Frame 2`'s call site is rarely enough to write an `edit_file` patch directly without still calling `read_file(frame2Path)`—adding `+27%` to `+47%` extra input tokens on single-action/cautious routes without saving a turn!
  2. **Async Event-Emitter / Queue Boundaries:** When values cross `EventEmitter.emit`, `setTimeout`, or message queues, V8 runtime stacks lose synchronous upstream producer frames (`frames.length < 2`, cleanly no-oping).

---

## Empirical Results (`trials/multifile-weiser-3frame-callchain-handoff/`)

Pre-registered `planHash`: `ded38e196b73fd203a52e73b62636c4faa0c423f80f959594984985a13d35dfb` (`90` multi-turn episodes = `3` arms $\times$ `10` 13-file ESM tasks $\times$ `3` pinned low-cost endpoints at `effort: "low"`, total trial spend **`$0.034175`** vs `$0.30` budget; disjoint 2-task scratch calibration scored `3/6 = 50.0%` with `0` cutoffs).

### Paired Pass Rates, Active-Control Comparison, Cost, and Decisions

The paired columns count gains from valid failures (`F→P`) and losses from passes to any non-pass, including invalid attempts (`P→I`). Gains from invalid attempts (`I→P`) appear separately. All passes count toward the arm totals.

| Model (Pinned Provider) | `stock-raw-stacktrace` | `matched-trigger-upstream-trace-prose` | `weiser-3frame-callchain-handoff-slice` | `F→P` / `P→non-pass` vs Stock | `F→P` / `P→non-pass` vs Prose | Extra USD / Attempt vs Stock | Decision |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `2/10` (`$0.00315`, `$0.00157/pass`) | **`4/10`** (`$0.00353`, **`$0.00088/pass`**) | `3/10` (`$0.00401`, `$0.00134/pass`) | `+1 / -2` (+2 `I→P`) | `+1 / -3` (+1 `I→P`) | `+$0.00009` | **`retire`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | **`10/10`** (`$0.00461`, `$0.00046/pass`) | **`10/10`** (`$0.00420`, **`$0.00042/pass`**) | **`10/10`** (`$0.00453`, `$0.00045/pass`) | `+0 / -0` | `+0 / -0` | **`-$0.00001`** | **`hold`** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `0/10` (`$0.00303`) | **`2/10`** (`$0.00334`, **`$0.00167/pass`**) | `2/10` (`$0.00379`, `$0.00189/pass`) | **`+2 / -0`** | `+2 / -2` (tie @ `+13.3%` USD) | `+$0.00008` | **`hold`** |
| **3-Model Cohort Total** | **`12/30` (`40.0%`, `$0.01078`)** | **`16/30` (`53.3%`, `$0.01107`)** | **`15/30` (`50.0%`, `$0.01232`)** | **`+3 / -2`** (+2 `I→P`) | **`+3 / -5`** (+1 `I→P`) | `+$0.00005` | **`0 advance, 2 hold, 1 retire`** |

### File-Read, Frame-0 Band-Aid, and Token Telemetry

| Model | Arm | `read_file` Calls | Frame 0 attempts / flagged failures | Unedited Turn-Cap Exhaustions | Invalid Final Turns (`I`) | Input Tokens | Reasoning Tokens |
| --- | --- | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek-v4.1-flash-1214` | `stock-raw-stacktrace` | `34` | `0 / 0` | `2` | `6` | `67,655` | `1,063` |
| `deepseek-v4.1-flash-1214` | `matched-trigger-upstream-trace-prose` | `45` | `0 / 0` | `4` | **`2` (`-67%`)** | `91,549` | `1,899` |
| `deepseek-v4.1-flash-1214` | `weiser-3frame-callchain-handoff-slice` | `46` | `0 / 0` | `3` | `4` | `103,823` | `1,949` |
| `mistral-5-nano` | `stock-raw-stacktrace` | `63` | `0 / 0` | `0` | `0` | `134,596` | `4,118` |
| `mistral-5-nano` | `matched-trigger-upstream-trace-prose` | `57` (`-9.5%`) | `0 / 0` | `0` | `0` | **`131,684`** | **`3,353` (`-18.6%`)** |
| `mistral-5-nano` | `weiser-3frame-callchain-handoff-slice` | **`50` (`-20.6%`)** | `1 / 0` | `0` | `0` | `143,653` | `3,934` |
| `hy4.1-flash` | `stock-raw-stacktrace` | `65` | `0 / 0` | **`9`** | `0` | `142,234` | `5,941` |
| `hy4.1-flash` | `matched-trigger-upstream-trace-prose` | `64` | `0 / 0` | **`6`** | `1` | `163,855` | `6,188` |
| `hy4.1-flash` | `weiser-3frame-callchain-handoff-slice` | `75` | `0 / 0` | `7` | `0` | `208,882` | `6,156` |

### Key Scientific Insights

1. **The Self-Indexing Stack-Trace vs. Edit-Context Redundancy Law (Why Runtime Stack Slicing Differs From `#583` ESM Linker Facts & `#511` Unread Coherence):**
   - Unlike ESM load-time linker errors (`#583`) or silent post-edit contract drifts (`#507`, `#541`, `#550`) where the broken target path/symbol is **hidden** from stdout, a V8 runtime `TypeError` stack trace **already prints the exact `(path:line:col)` call chain (`Frame 0 <- Frame 1 <- Frame 2`)**.
   - The grader flagged **0 of 90 episodes** for a failed repair that changed Frame 0 while leaving Frame 2 untouched. The one recorded Frame 0 attempt was in a passing Mistral grid episode. The flag is always false on passes and when Frame 2 also changes, so the record cannot tell us whether that edit survived.
   - Because `edit_file` requires exact surrounding substring context to patch `Frame 2`, pre-inlining 5-line frame windows saved `read_file` calls only on batch-capable `Mistral 5 Nano` (`63 -> 50`, `-20.6%`), while `DeepSeek` (`34 -> 46`) and `HY4.1` (`65 -> 75`) still read the full files anyway, inflating input tokens `+46.9%` on `HY4.1`.
2. **Active-Control Dominance Prevents a Spurious `ADVANCE` on `HY4.1 Flash` (`0/10 -> 2/10 prose vs 2/10 slice -> HOLD`):**
   - Against `stock-raw-stacktrace` alone, `weiser-3frame-callchain-handoff-slice` met every numeric `plan.criteria` threshold on `HY4.1 Flash` (`0/10 -> 2/10`, `+2 / -0`, `+$0.00008/attempt`). However, our matched-trigger 1-sentence reminder (`matched-trigger-upstream-trace-prose`) achieved the **exact same `2/10` pass rate on `HY4.1 Flash` for `-11.7%` less USD (`$0.00334` vs `$0.00379`)**, doubled `DeepSeek V4.1` (`2/10 -> 4/10` at `0.56x` $/pass vs `3/10` slice), and cut `Mistral 5 Nano` spend `-8.9%` (`10/10` at `-18.6%` fewer reasoning tokens), winning the cohort `16/30` (`$0.01107`) vs `15/30` (`$0.01232`). Per our pre-registered active-control non-dominance rule, `HY4.1 Flash` is honestly recorded as **`hold`** (`0 advance, 2 hold, 1 retire`)—keep `pi-hooks.mjs:1577-1595` lean without adding disk call-chain source slicing.

## Limitations

- The original grid grader could accept a repair that forwarded the feeder constraint but swapped the shared load and reserve arguments. The offline check now verifies that the sibling drill reports 600 kW of surplus and rejects the 750 kW regression. The archived scores use the original grader. The observations omit final workspaces, so these episodes cannot be regraded from the archive.
- The 2 ms figure is a design target. The trial measured episode time and did not isolate note generation.
- Evaluated across 10 synthetic 13-file synchronous Node ESM `TypeError` workspaces under a 6-turn cap (`effort: "low"`).
- Deeper monorepos (`50+` files, `8–12` stack frames crossing internal framework middleware) where distinguishing user frames from internal middleware frames is harder may benefit more from compact frame-path summarization (`matched-trigger-upstream-trace-prose`) than raw disk snippet inlining.

## Offline Reproduction Commands

```bash
node research/interventions/weiser-runtime-stack-callchain-slice/check.mjs
node research/interventions/weiser-runtime-stack-callchain-slice/analyze.mjs
node research/trials/registry.mjs
```
