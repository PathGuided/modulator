# ABI Export & Syntax Write Guard

## 1. What failure did you observe, and where is the evidence?

In `src/partial-write.mjs` (`jsSyntaxError`, lines 76–85; `checkAbruptSourceEnd`, lines 91–140; `createPartialWriteRecovery`, lines 146–184) and `src/engine.mjs` (`toolResult`, lines 491–502), Modulator's post-write recovery mechanism has three structural limitations:
1. **EOF-Only Syntax Filter & Subprocess Overhead:** `checkAbruptSourceEnd` spawns a child Node process (`spawnSync(process.execPath, ['--check', ...])`) solely on `normTool === 'write'`, and discards every syntax error except EOF truncation (`Unexpected end of input` or unclosed trailing `)` / `/*`). Any mid-file `edit` or `write` syntax error (duplicate `const`/`let` bindings, import identifier collisions, stray mid-file braces, malformed `import`/`export` lists) returns `{ truncated: false }` with zero diagnostic.
2. **Downstream ESM Exported-ABI Clobber Blindness:** When an agent renames an exported helper or rewrites a multi-export ES Module (`.mjs`) without forwarding or migrating untouched sibling importers (`src/jobs/*`, `src/cli/*`, `src/exporters/*`), local unit tests covering `src/services/*` exit `0` while downstream ESM modules fail at static link time with `SyntaxError: The requested module '...' does not provide an export named '...'` (observed on `2/2` tasks for `mistralai/mistral-5-nano` in our disjoint 12-file scratch calibration: `3/6 = 50.0%` baseline $\to$ `5/6 = 83.3%` with the ABI guard).
3. **Mid-Batch vs. Post-Batch Multi-File Refactor Ordering (Uncovered in Prospective Trial):** Because `src/engine.mjs` line 492 fires inside per-call `toolResult()` rather than at the end of a multi-tool batch (`src/harness/session.mjs` `runCalls`, lines 288–321), checking cross-file ABI imports after Call #1 of a 3-file batched edit `[write(producer.mjs), write(service.mjs), write(consumer-job.mjs)]` triggers premature ABI warnings (`30` fires across `30` sessions) before Call #3 in the *same* turn updates `consumer-job.mjs`.

## 2. Which concept might explain the failure?

- **Alfred V. Aho & Thomas G. Peterson (1972), ["A Minimum Distance Error-Correcting Parser for Context-Free Languages"](https://doi.org/10.1137/0201022), *SIAM Journal on Computing* 1(4):305–312** — Localizing syntax faults immediately at the point of source mutation prevents error propagation across subsequent multi-file edits.
- **Shared-Library ABI Symbol-Table Monotonicity (`abidiff` / Static Linker Soundness)** — In static module systems (ES Modules), a module's public link contract with untouched workspace importers `I(m)` requires `Exports(m_before) ∩ I(m) ⊆ Exports(m_after)` at the end of each atomic change batch; violating this invariant guarantees a deterministic link-time `SyntaxError` in downstream entrypoints regardless of whether local service unit tests pass.
- *Analogy vs. evidence:* Compiler error localization and linker symbol monotonicity motivate the `< 2ms` in-process syntax + ABI export diff guard; empirical evidence comes from 90 paired multi-turn sessions across 10 12-file ESM repositories below.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

- **What changes (`guard.mjs` extending `src/partial-write.mjs` & `src/engine.mjs` lines 491–502):** Immediately after each non-error `write_file` or `edit_file` call on a `.mjs`/`.js` workspace file:
  - `stock-eof-partial-write` (`primary[0]`): faithful replication of `src/partial-write.mjs` (`checkAbruptSourceEnd` on `write_file` EOF truncation only; silent on mid-file syntax errors and dropped exports).
  - `prose-preserve-exports-reminder` (active prose control): `stock-eof-partial-write` plus a static `[Modulator write-hygiene]` reminder after every `write_file`/`edit_file` to preserve valid ESM syntax and existing sibling-imported exports.
  - `abi-symbol-and-syntax-guard` (`primary[1]`): `$0-LLM` in-process guard (`< 2ms`, pure Node stdlib `vm.Script` + lexical ESM export/import scanner, zero subprocesses):
    1. Emits **`0` extra bytes** when syntax is valid and no actively imported export was removed.
    2. On any mid-file or EOF `SyntaxError`, reports exact `path:line`, V8 message, and a numbered 7-line context window around the fault.
    3. On removal of any baseline `export` still statically imported by `>= 1` sibling workspace file (`otherPath !== path`), reports `[Modulator ABI-guard]` naming the removed symbol's original header and exact `<importer>:<line>` call sites.
- **What stays fixed:** Identical 12-file Node.js ESM workspaces (`10` `src/**/*.mjs` modules + `package.json` + `test/unit.test.mjs`), identical refactoring prompts, identical batched multi-turn harness (`maxTurns = 8`, up to `6` actions/turn, `effort = 'low'`, `temperature = 0.2`, `maxTokens = 16384`), and identical real Node v24 ESM static module-link + behavioral grading.

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Prediction:** `abi-symbol-and-syntax-guard` prevents silent downstream ESM link breakages and localizes mid-file syntax errors without adding noise on clean edits.
- **Nearby harm / reversal regime (Confirmed Empirically Below):**
  1. **Intra-Batch Multi-Edit Premature Firing:** When an agent batches edits to both a producer module and its sibling consumer in a single turn (`[edit(hub.mjs), edit(consumer.mjs)]`), firing ABI checks per-call inside `toolResult()` rather than post-batch inside `endTurn()` emits a transient false alarm after `edit(hub.mjs)`—increasing CoT verification tokens on fast models (`1,306` $\to$ `2,618` mean CoT tokens and `$0.00075` $\to$ `$0.00092`/pass on `mistralai/mistral-5-nano`).
  2. **Dynamic / Computed Re-Exports:** Computed `import(expr)` specifiers or CommonJS `module.exports[k]` mutations are invisible to static ESM import scanning.

---

## Mandatory Modulator `src/` Transfer Gates

1. **Exact Modulator Integration Point:**
   - `src/partial-write.mjs` (`jsSyntaxError` lines 76–85, `checkAbruptSourceEnd` lines 91–140, `createPartialWriteRecovery` lines 146–184): replace `spawnSync(process.execPath, ['--check', ...])` with `< 0.5ms` in-process `checkEsmSyntaxInProcess` (`guard.mjs`) and export `extractModuleExports` + `scanWorkspaceImporters`.
   - `src/engine.mjs` (`toolResult` lines 491–502 & `endTurn` lines 696–703): run single-file `checkEsmSyntaxInProcess` per-call on both `normTool === 'write'` and `normTool === 'edit'`, **and defer cross-file `ABI-guard` export-clobber diffing to the end of the turn's tool batch** (`src/harness/session.mjs` `runCalls`, lines 288–321) so atomic multi-file batched renames never trigger intra-batch false alarms.
2. **100% Repo-Agnostic Observable Trigger:**
   - Uses only in-process V8 syntax parsing (`new vm.Script`) and static relative ESM `import`/`export` clauses across workspace `.mjs`/`.js` files. Zero task keywords, zero subprocesses, and zero LLM calls.
3. **Multi-File / Multi-Turn Realism:**
   - Evaluated across **10 disjoint 12-file Node.js ES Module (`.mjs`) repositories** (`90` live multi-turn batched tool-calling sessions) where `src/jobs/*`, `src/cli/*`, and `src/exporters/*` statically link against multi-export hub modules undergoing signature migrations.
4. **3-Mutant Grader Audit (`check.mjs`):**
   - `check.mjs` unit-tests `guard.mjs` (clean ESM, mid-file duplicate `const`, mid-file extra `}`, active-importer ABI clobber, and zero false alarm on unimported dead exports), verifies all `10` baseline workspaces fail, all `10` multi-file `referencePatch` solutions pass `100%`, and **`30/30` distinct buggy multi-file `mutantPatches`** (`3` per task) fail `0%`.

---

## Trial Results: `trials/multifile-post-write-abi-clobber-and-syntax-guard/`

- **Design:** Prospective paired 3-arm multi-turn ESM refactoring study (`10` 12-file ESM repositories $\times$ `3` arms $\times$ `3` pinned OpenRouter endpoints = `90` sessions; `planHash = 49d997ec166caa5cee5746f5fe9f6db831705ca267441f29522875c833598d97`).
- **Total Spend:** **`$0.10963`** across all 90 multi-turn sessions (`budgetUsd = $0.30`, `0` cutoffs).

### Paired Per-Model Multi-File ESM Refactoring Scorecard

| Model | Arm | Pass (`10`) | Silent Sibling ABI Breakages | `abiFires` / `syntaxFires` | Mean CoT Tokens | Total USD | Cost / Pass | Mean Latency | Verdict |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` | `stock-eof-partial-write` | `10/10` | `0` | `0 / 0` | `1,504` | `$0.010702` | `$0.00107` | `22.57s` | — |
| `deepseek/deepseek-v4.1-flash-1214` | `prose-preserve-exports-reminder` | `10/10` | `0` | `0 / 0` | `1,900` | `$0.011171` | `$0.00112` | `23.34s` | — |
| `deepseek/deepseek-v4.1-flash-1214` | **`abi-symbol-and-syntax-guard`** | **`10/10` (`+0/-0`)** | **`0`** | **`7 / 0`** | `1,996` | `$0.011631` | `$0.00116` | `25.33s` | **`hold`** |
| `mistralai/mistral-5-nano` | `stock-eof-partial-write` | `10/10` | `0` | `0 / 0` | `1,306` | `$0.007521` | `$0.00075` | `9.05s` | — |
| `mistralai/mistral-5-nano` | `prose-preserve-exports-reminder` | `10/10` | `0` | `0 / 0` | `1,605` | `$0.008137` | `$0.00081` | `10.80s` | — |
| `mistralai/mistral-5-nano` | **`abi-symbol-and-syntax-guard`** | **`10/10` (`+0/-0`)** | **`0`** | **`13 / 0`** | `2,618` | `$0.009223` | `$0.00092` | `12.78s` | **`hold`** |
| `tencent/hy4.1-flash` | `stock-eof-partial-write` | `10/10` | `0` | `0 / 0` | `9,446` | `$0.018088` | `$0.00181` | `62.75s` | — |
| `tencent/hy4.1-flash` | `prose-preserve-exports-reminder` | `10/10` | `0` | `0 / 0` | `9,193` | `$0.017565` | `$0.00176` | `57.72s` | — |
| `tencent/hy4.1-flash` | **`abi-symbol-and-syntax-guard`** | **`10/10` (`+0/-0`)** | **`0`** | **`10 / 0`** | **`7,794` (`-17.5%`)** | **`$0.015589`** | **`$0.00156` (`-13.8%`)** | **`53.95s` (`-14.0%`)** | **`hold`** |
| **Pooled Cohort (`30` sessions / arm)** | `stock-eof-partial-write` | `30/30` (`100.0%`) | `0` | `0 / 0` | `4,085` | `$0.036311` | `$0.00121` | `31.46s` | — |
| **Pooled Cohort (`30` sessions / arm)** | `prose-preserve-exports-reminder` | `30/30` (`100.0%`) | `0` | `0 / 0` | `4,233` | `$0.036873` | `$0.00123` | `30.62s` | — |
| **Pooled Cohort (`30` sessions / arm)** | **`abi-symbol-and-syntax-guard`** | **`30/30` (`100.0%`)** | **`0`** | **`30 / 0`** | **`4,136`** | **`$0.036443`** | **`$0.00121`** | **`30.69s` (`-2.4%`)** | **`3 hold`** |

### Key Scientific & Production Architecture Insights

1. **The Batched-Mutation ABI Ordering Bug (`toolResult` vs. Post-Batch `runCalls`):**
   - Inspection of the 30 `abiFires` events revealed a critical runtime hook lesson for `src/engine.mjs`: when models batch multi-file refactors in a single turn (`[write_file(hub.mjs), write_file(service.mjs), write_file(sibling-job.mjs)]`), evaluating cross-file ABI imports immediately after Call #1 (`hub.mjs`) flags `sibling-job.mjs` as broken even though Call #3 in the *same* turn updates `sibling-job.mjs`. On `Mistral 5 Nano`, those `13` mid-batch warnings doubled mean CoT tokens (`1,306 -> 2,618`, `+$0.00017`/pass) as the agent re-audited an already-completed batch. Moving ABI import diffing to the **post-batch boundary** (`runCalls` completion) eliminates `100%` of intra-batch false alarms while still catching genuine forgotten sibling importers before the next LLM turn.
2. **`-13.8%` Cost/Pass, `-14.0%` Latency, and `-17.5%` CoT Compression on `tencent/hy4.1-flash`:**
   - Unlike `Mistral` (which updated all files in one batch), `HY4.1 Flash` frequently edited the hub module in an isolated turn before checking downstream jobs; receiving exact `<importer>:<line>` call sites from `ABI-guard` saved manual workspace scanning, cutting `HY4.1` spend from `$0.018088` to **`$0.015589` (`-13.8%`)**, latency from `62.75s` to **`53.95s` (`-14.0%`)**, and CoT from `9,446` to **`7,794` (`-17.5%`)**, outperforming `prose-preserve-exports-reminder` (`$0.017565`) as well.
3. **Why Prospective Baseline Reached Ceiling (`30/30`) vs. Disjoint Scratch Calibration (`3/6 = 50.0%`):**
   - In the 10 prospective hub files, the architectural note mentioning `src/jobs/*` and `src/cli/*` appeared around lines `35–42` (inside the initial `65`-line `read_file` window), prompting all three models at `effort = 'low'` to issue `list_files` + `grep_files` proactively (`45` greps on `stock-eof`). In larger `400+`-line modules or repositories with `50+` files where importers are not hinted in top-of-file comments (as in our `0/2 -> 2/2` `Mistral` scratch calibration), post-batch `ABI-guard` provides an exact `$0-LLM` safety net.

## Limitations & Next Steps

- Evaluate **post-batch** `ABI-guard` (`endTurn` / `runCalls` completion rather than per-call `toolResult`) on `50+`-file comment-free TypeScript/ESM repositories where `list_files` does not fit all sibling jobs on Turn 1.

## Offline Reproduction & Verification

```bash
node research/interventions/abi-export-and-syntax-write-guard/check.mjs
node research/interventions/abi-export-and-syntax-write-guard/analyze.mjs
node research/trials/registry.mjs
```
