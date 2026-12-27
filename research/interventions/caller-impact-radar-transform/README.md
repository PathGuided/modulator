# Post-Edit Deterministic Caller-Impact Radar (`caller-impact-radar-transform`)

## Mandatory Transfer Gate Alignment

1. **Exact Modulator Integration Point:** `src/adapters/pi/pi-hooks.mjs` and `src/detectors/universal-build.mjs` (post-`edit` `EDIT_TOOLS` `tool_result` enrichment when `event.is_error === false`).
2. **100% Repo-Agnostic Observable Trigger:** Fires **only** when comparing pre-edit vs post-edit file text (`git diff -U0 -- <editedPath>`) reveals an altered `export` declaration header line (`export function`, `export async function`, `export class`, `export const`)—emitting **`0` characters of noise on internal body edits** and consuming `$0` LLM tokens.
3. **Multi-File / Multi-Turn Realism:** Evaluated inside an autonomous multi-turn tool-calling loop (`read_file`, `grep_files`, `edit_file`, `run_checks`, `finish`, up to `7` turns with multi-action batching) over **13-file multi-directory JavaScript ESM repository workspaces** (`src/core/`, `src/core/index.mjs` barrel, `src/api/`, `src/workers/`, `src/cli/`, `src/jobs/`, `tests/` — `130` files across `10` workspaces, `90` multi-turn episodes).
4. **3-Mutant Grader Audit (`check.mjs`):** Every workspace's multi-file behavioral grader is verified offline to pass `100%` on a clean 5-file reference patch and fail (`0%`) on **3 distinct realistic buggy/partial multi-file mutant patches** (`30/30` mutants caught: unit-only tunnel vision leaving `workers/`+`cli/`+`jobs/` broken while `run_checks` unit tests pass; missed barrel-aliased `src/cli/` caller; and core boundary-invariant regression).

---

## 1. Observed Failure & Evidence

When a feature or refactoring ticket evolves an exported function's parameter or return contract in `src/core/<module>.mjs` and updates the primary caller `src/api/<route>.mjs` exercised by the fast local unit test (`tests/<module>.unit.mjs`), coding agents exhibit **Green-Unit-Test Tunnel Vision**: once `run_checks` reports `PASS` on the local unit file, they immediately invoke `finish` without searching sibling directories (`src/workers/`, `src/cli/`, `src/jobs/`), or grep only for the original symbol name and miss callers importing via `src/core/index.mjs` under an `as` alias.

- **Disjoint Multi-Turn Calibration Evidence:** Across 2 disjoint 12-file repositories (`cal-ay2-v2-retry-backoff`, `cal-ay2-v2-money-formatter`), `stock-edit-ack` passed `2/6 (33.3%)` (`0` cutoffs).
- **Prospective Trial Evidence ([`trials/multifile-export-signature-caller-radar/`](trials/multifile-export-signature-caller-radar/)):** Across `30` paired 13-file repository episodes under `stock-edit-ack`, **`DeepSeek V4.1 Flash` (`0/10`, `1` grep across 10 episodes, `4.70` mean turns) and `Mistral 5 Nano` (`0/10`, `0` greps across 10 episodes, `4.00` mean turns) failed `20/20 (100%)` episodes** by stopping the instant `tests/<module>.unit.mjs` turned green—whereas `Tencent HY 4.1 Flash` spontaneously executed `34` `grep_files` calls (`3.4/episode`) and passed `5/10` unguided.

## 2. Explaining Concept & Source

- **Sources:**
  - Rolf Adams, Walter Tichy, & Annette Weinert (1994), *"The cost of selective recompilation and environment processing"*, *ACM Transactions on Software Engineering and Methodology (TOSEM)*, 3(1), 3–28 (export-interface change propagation cones vs interface-preserving body edits).
  - Susan Horwitz, Thomas Reps, & David Binkley (1990), *"Interprocedural slicing using dependence graphs"*, *ACM TOPLAS*, 12(1), 26–60.
- **Analogy vs. Evidence:** Selective recompilation theory proves that downstream modules depend on an upstream module's edits if and only if its exported interface summary changes. Translating this principle to an agent post-`edit` hook requires testing two distinct mechanisms separately: (a) the **`export`-header diff trigger** itself (reminding the agent at the exact moment an exported declaration changes), and (b) **pre-computed 1-hop lexical + barrel-alias call-site slicing** (injecting untouched sibling call sites directly into the `edit_file` result to avoid extra `grep_files` round-trips and barrel-alias blind spots).

## 3. Exact Intervention & Fixed Controls

All three arms run in the identical `<= 7`-turn multi-file tool loop and differ **only** in the deterministic `$0-LLM` `edit_file` tool response ([`caller-radar.mjs`](caller-radar.mjs)) when `detectModifiedExportSymbols(prevContent, nextContent)` detects an altered `export` declaration line:

1. **`stock-edit-ack` (`primary[0]`):** Standard `"Applied edit in <path>."` acknowledgment on every edit.
2. **`generic-caller-check-reminder` (matched-trigger active prose control):** Fires on the **exact same `$0-LLM` `detectModifiedExportSymbols` trigger** and appends 1 static sentence: `"[Modulator] You modified an exported declaration (<sym>); remember to search for and update all callers across the repository before finishing."`
3. **`deterministic-caller-impact-radar` (`primary[1]`):** Fires on `detectModifiedExportSymbols` and runs `$0-LLM` `scanUntouchedCallSites` (resolving direct ES-module imports **plus** 1-hop `index.mjs` barrel re-exports and `import { sym as alias }` renamings across untouched non-test files), appending up to `8` exact `path:line: code [imported via ... as '...']` call sites.

**Fixed Controls:** Identical `10` 13-file multi-directory ESM workspaces ([`tasks-part1.mjs`](tasks-part1.mjs), [`tasks-part2.mjs`](tasks-part2.mjs)), identical `3` pinned OpenRouter endpoints (`deepseek/deepseek-v4.1-flash-1214`, `mistralai/mistral-5-nano`, `tencent/hy4.1-flash` at `effort: low`, `temperature: 0.2`, `max_tokens: 16384`, `allow_fallbacks: false`), pre-registered `planHash = a9a1cf6b92fff50ab42db9a567c35c5fb2a5f1b14fdb7762d713d1b016239add`, and blind multi-file `node:vm` integration grading (`unit suite` + legacy-overload rejection + `3` sibling entrypoints in `workers/`, `jobs/`, and barrel-aliased `cli/`, `1,500ms` timeout).

## 4. Predictions & Nearby Reversal Regime

- **Prediction vs. Observed Decomposition:** Both `export`-diff-triggered arms rescued the `0/20` Green-Unit-Test Tunnel Vision collapse on `DeepSeek` and `Mistral`. Full call-site slicing (`deterministic-caller-impact-radar`) **`ADVANCE`d on `Mistral 5 Nano` (`0/10 -> 9/10`)**—matching `9/10` while eliminating `reminder`'s barrel-aliased `cli/` miss (`1 -> 0`), cutting `grep_files` calls by `-76.9%` (`13 -> 3`), cutting turns `7.00 -> 6.10`, and cutting cost/pass by `-16.2%` vs `generic-caller-check-reminder`. On `DeepSeek V4.1 Flash`, the lighter 1-line `generic-caller-check-reminder` outperformed full excerpt injection (`8/10` vs `6/10`), earning an honest **`HOLD`** for full radar on `DeepSeek`. On `Tencent HY 4.1 Flash` (which already runs `3.4` spontaneous greps/episode under `stock-edit-ack`), full radar tied baseline (`5/10` vs `5/10` with `+3 / -3` swaps) and is **`RETIRE`d**.
- **Nearby Reversal / Harm Regime:**
  1. **Models that already grep proactively (`HY 4.1 Flash`, `3.4` greps/episode):** Injecting pre-computed caller excerpts duplicates the model's own grep workflow (`5/10 -> 5/10`).
  2. **High-fanout ubiquitous utility exports (`> 50` callers) or staged backward-compatible wrappers:** Listing untouched callers when an engineer intentionally adds an optional default parameter can induce unnecessary multi-file churn unless gated on breaking arity/parameter-destructuring changes and capped at `<= 8` sites.

---

## Trial Results (`trials/multifile-export-signature-caller-radar/`)

- **Pre-registered `planHash`:** `a9a1cf6b92fff50ab42db9a567c35c5fb2a5f1b14fdb7762d713d1b016239add`
- **Total Trial Spend:** **`$0.038721`** across `90` multi-turn episodes (`566` pinned API calls, budget `$0.300000`, `0` length cutoffs, `0` invalid tool episodes)

### Paired Per-Model Pass Rates, Turns, Grep Calls & Costs

| Model (Pinned Route, `effort: low`) | `stock-edit-ack` (`primary[0]`) | `generic-caller-check-reminder` (Matched-Trigger Control) | `deterministic-caller-impact-radar` (`primary[1]`) | Paired Gains / Losses vs `primary[0]` (vs Reminder) | `grep_files` Calls (`Base` / `Rem` / `Radar`) | Mean Turns (`Base` / `Rem` / `Radar`) | Verdict (`analyze.mjs`) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `0/10` (`$0.00339`) | **`8/10`** (`$0.00488`, `$0.000610/pass`) | `6/10` (`$0.00448`, `$0.000747/pass`) | `+6 / -0` (`+0 / -2` vs Rem) | `1` / `10` / **`3`** | `4.70` / `7.00` / `6.80` | **`HOLD`** *(1-line trigger wins `8/10`)* |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `0/10` (`$0.00241`) | `9/10` (`$0.00544`, `$0.000605/pass`) | **`9/10`** (`$0.00456`, **`$0.000507/pass`**) | **`+9 / -0`** (`+1 / -1`, **`-16.2%` $/pass** vs Rem) | `0` / `13` / **`3`** | `4.00` / `7.00` / **`6.10`** | **`ADVANCE`** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `5/10` (`$0.00508`) | `7/10` (`$0.00409`, `$0.000584/pass`) | `5/10` (`$0.00438`, `$0.000876/pass`) | `+3 / -3` (`+0 / -2` vs Rem) | `34` / `31` / `28` | `7.00` / `7.00` / `7.00` | **`RETIRE`** |
| **Cohort Total (`30` paired episodes/arm)** | **`5/30` (`16.7%`, `$0.01088`)** | **`24/30` (`80.0%`, `$0.01442`)** | **`20/30` (`66.7%`, `$0.01342`)** | **`+18 / -3` vs Base** | `35` / `54` / **`34`** | `5.23` / `7.00` / **`6.63`** | **`1 ADVANCE, 1 HOLD, 1 RETIRE`** |

### Mechanistic Decomposition: Why the Matched-Trigger Control Separates Trigger Value from Slice Value

| Failure Mode Across `30` Paired Episodes | `stock-edit-ack` | `generic-caller-check-reminder` | `deterministic-caller-impact-radar` |
| :--- | :---: | :---: | :---: |
| **Full 13-File Caller-Consistent Pass (`P`)** | `5/30` (`16.7%`) | **`24/30` (`80.0%`)** | **`20/30` (`66.7%`)** |
| **Missed Direct Sibling Callers (`src/workers/`, `src/jobs/`)** | `23` (`10` DeepSeek, `10` Mistral, `3` HY4.1) | `3` (`2` DeepSeek, `0` Mistral, `1` HY4.1) | `6` (`2` DeepSeek, `1` Mistral, `3` HY4.1) |
| **Missed Barrel-Aliased Caller (`src/cli/` via `src/core/index.mjs` `as` alias)** | `1` *(masked on 23 tasks failing direct worker first)* | `1` (`Mistral` on `quota-lease-options-contract`) | **`0/30` (`0` across all 3 models)** |
| **Core / Primary Unit Test Failure** | `1` | `2` | `4` |

1. **The `$0-LLM` `export`-Header Diff Trigger Is Universally High-Leverage (`5/30 -> 24/30`):** Detecting when an `edit_file` call modifies an `export` declaration line (`detectModifiedExportSymbols`) and emitting even a 1-sentence reminder eliminates premature Turn-4 `finish` calls on `DeepSeek` (`0/10 -> 8/10`) and `Mistral` (`0/10 -> 9/10`) and lifts `HY 4.1 Flash` (`5/10 -> 7/10`), while producing **`0` noise on ordinary body edits**.
2. **Model-Specific Prescription Split (`Mistral 5 Nano` vs `DeepSeek V4.1 Flash`):**
   - On `Mistral 5 Nano`, attaching the pre-computed 1-hop lexical + barrel-alias call-site list (`deterministic-caller-impact-radar`) saves an entire `grep_files` turn (`meanTurns: 7.00 -> 6.10`, `inputTokens: 116,740 -> 91,748` [`-21.4%`], `cost/pass: -16.2%`) and catches barrel-aliased `import { allocateQuota as grantUnits } from '../core/index.mjs'` call sites that `Mistral`'s symbol-name `grep_files` missed (`ADVANCE`).
   - On `DeepSeek V4.1 Flash` and `HY 4.1 Flash`, the 1-sentence `export`-diff trigger (`generic-caller-check-reminder`, `8/10` and `7/10`) outperforms multi-line call-site injection (`6/10` and `5/10`), showing that Modulator's per-model profile architecture should bind the full call-site slice specifically to `mistralai/mistral-5-nano` and use the lightweight 1-line `export`-diff trigger elsewhere.

### Limitations

1. **1-Hop Static ES-Module Barrel Depth:** `scanUntouchedCallSites` resolves direct relative imports and 1-hop `export { x as y } from './...'` barrels (`src/core/index.mjs`). Nested `2+`-hop re-export chains, TypeScript `tsconfig.json` path aliases (`@core/*`), `export * from`, and CommonJS dynamic destructuring require chaining barrel resolution to fixed-point closure (`<= 4` hops).
2. **Turn Cap (`<= 7` turns):** Refactoring `5` files (`core` + `api` + `worker` + `cli` + `job`) plus reading and running checks requires careful action batching within `7` turns; models that do not batch `read_file`/`edit_file` actions can run out of turns on their final sibling caller edit.

### Offline Reproduction

```bash
node research/interventions/caller-impact-radar-transform/check.mjs
node research/interventions/caller-impact-radar-transform/analyze.mjs
node research/trials/registry.mjs
```
