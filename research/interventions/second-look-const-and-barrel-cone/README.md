# Second-Look Imported-Const & Barrel Re-Export Interface Cone

This study evaluated the second-look interface cone before [the production upgrade in #686](https://github.com/PathGuided/modulator/pull/686). The two control arms use the [historical extractor](historical-cone.mjs) so future production changes do not change the comparison.

## 1. What failure did you observe, and where is the evidence?

Unlike isolated review subagents (`src/adapters/pi/spawn-review.mjs`), `@pathguided/modulator`'s post-self-review second look ([`src/harness/second-look.mjs`](../../../src/harness/second-look.mjs), `modulator-harness build --second-look`) is **100% tool-less** (`lines 369, 518`): its single `<interface_cone>` slice (`extractInterfaceCone`, `lines 93–332`, `CONE_MAX_LINES = 55`) is the reviewer's **only** window into untouched repository files outside `<change>`.

The historical extractor exposed two deterministic topological blindspots where `<interface_cone>` emits zero lines of the governing cross-file contract—even when `maxLines` is widened by `+73%` (`55 -> 95`):

1. **100% Omission of Imported `export const` / `Object.freeze` Contracts (`lines 201–215`):** Section 2 (`// Untouched imported dependency`) filters untouched imported files exclusively with `/^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+|^(?:export\s+)?class\s+|^return\s+|^module\.exports\s*=/` (`line 206`). Any untouched configuration or constants module (`src/config/*-constants.mjs`) exporting `export const` scalars or `Object.freeze({...})` tables—such as micro-ratio denominators (`1_000_000` vs `10_000` bps), storage units (`KiB` vs raw bytes), duration units (`SECONDS` vs `ms`), or canonical tier enum keys (`platinum` vs `'enterprise'`)—evaluates `sigLines` to `[]`, emitting **`0` lines**. Moreover, because Section 1 (`callers`) runs before Section 2 without reserving dependency budget (`line 202: outLines.length >= maxLines`), verbose callers can starve Section 2 completely.
2. **100% Omission of 2-Hop Aliased Barrel Re-Export Callers (`lines 144 & 175–196`):** Section 1 only extracts `export function|class|const|let|var <sym>` (`line 144`, skipping `export { a, b as c }`) and scans untouched files for literal `\b<sym>\b`. When an untouched domain barrel (`src/domain/index.mjs`) re-exports `export { calculateInvoiceTotals as buildCheckoutTaxSummary } from './tax/invoice-tax.mjs'` (or `import { f } ...; export { f as alias }`), `extractInterfaceCone` prints only the 2–4 line barrel file (`meanConeLines = 4.4`) and **omits 100% of the actual 2-hop route and worker callers** (`src/routes/*.mjs`, `src/workers/*.mjs`).

In our 90-episode prospective two-stage trial (`trials/multifile-second-look-const-barrel-cone/`, 10 synthetic 14-file Node.js ESM workspaces: `4` imported `export const` mismatches + `3` broken 2-hop aliased barrel callers passing 1-hop `npm test` + `3` clean conforming controls), the historical `stock-1hop-function-only-cone` (`55L`) passed only **`16/30` (`53.3%`)** with **`0/9` (`0.0%`)** recall across all 2-hop barrel defects (`0/3` on every model), while `wider-95line-1hop-cone` (`95L`) scored **`17/30` (`56.7%`)** and **still `0/9` (`0.0%`)** on 2-hop barrel defects (`meanConeLines = 4.4` on both).

## 2. Which concept might explain the failure?

- **Interprocedural Program Slicing Across Value Bindings & Module Aliasing — Mark Weiser (1984), *"Program Slicing,"* *IEEE Trans. Software Engineering* SE-10(4):352–357, and Susan Horwitz, Thomas Reps & David Binkley (1990), *"Interprocedural Slicing Using Dependence Graphs,"* *ACM TOPLAS* 12(1):26–60:** A sound 1-boundary interface slice around a modified procedure $P$ must include both *incoming data-dependence definitions* (imported value constants $c \in \text{Defs}(\text{Imports}(P))$ scaling $P$'s arithmetic/predicates) and *outgoing call-graph edges modulo module-interface renaming* ($\text{Callers}(\alpha(P))$ across pass-through facade/barrel re-exports $\alpha: \text{orig} \mapsto \text{alias}$).
- **Distinguishing analogy from evidence:** Program-dependence theory proves that widening a line cap (`55 -> 95`) cannot recover edges pruned by syntactic filters (`function|class` without `const`, direct `\b<sym>\b` without barrel alias propagation). Whether restoring those two dependence edges inside the existing `55`-line cap improves end-to-end two-stage `second-look -> builder repair` accuracy without increasing false-positive reopens on clean builds is tested prospectively here.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

- **Exact Modulator Integration Point:** Direct `$0-LLM` (`< 2ms`) drop-in upgrade to `extractInterfaceCone` in [`src/harness/second-look.mjs`](../../../src/harness/second-look.mjs) (`lines 93–332`, specifically `lines 144–218`). Stage 1 (`buildSecondLookPrompt`, `parseSecondLookPicks`) and Stage 2 (`formatSecondLookMessage` + conditional multi-turn builder repair) are imported directly from `src/harness/second-look.mjs` (`lines 355–458`) and held 100% identical across all three arms.
- **100% Repo-Agnostic Observable Trigger:** Standard `modulator-harness build --second-look` invocation on `git diff HEAD` (`changeSnapshot`) after primary checks pass.
- **Three Arms Tested (prompts, models, `effort: low`, `temperature: 0`, `maxTokens: 24000`, and Stage-2 builder tools held strictly fixed):**
  1. `stock-1hop-function-only-cone` (`primary[0]`): Historical `extractInterfaceCone(cwd, diff, { maxLines: 55 })`.
  2. `wider-95line-1hop-cone` (active line-budget control): Historical `extractInterfaceCone(cwd, diff, { maxLines: 95 })` (`+73%` larger line budget). The 55- and 95-line caps produced identical cones on all ten tasks, so the wider arm repeated the same input with a separate model call.
  3. `transitive-const-and-barrel-cone` (`primary[1]`, `maxLines: 55`): Within the **exact same `55`-line cap**:
     - Extracts imported `export const` / `const` declarations (up to `6` lines for multi-line `Object.freeze` literals, preserving inline unit comments) from untouched `importedFiles`, reserving up to `22` lines so callers never starve dependency contracts;
     - Propagates exported symbols across up to `2` static relative barrel hops (`export { orig as alias } from './...'`, `export * from './...'`, `export * as ns from './...'`, and `import + export { orig as alias }`), slicing actual 2-hop route/worker call sites ahead of pass-through barrel lines.

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Prediction:** `transitive-const-and-barrel-cone` (`55L`) will lift defect recall across both `const_defect` and `barrel_defect` tasks over `stock-1hop-function-only-cone` (`55L`) and `wider-95line-1hop-cone` (`95L`), while preserving or improving `{"sections":[]}` abstentions on `clean_control` builds because seeing the true `export const` values and 2-hop callers eliminates defensive guessing.
- **Harm / Reversal Regimes:**
  1. **Large Generated Constant Maps (`> 50` keys):** Extracting entire generated lookup tables could crowd out sibling dependencies; capping each multi-line constant block at `<= 6` lines and prioritizing explicitly imported identifiers keeps mean cone size compact (`18.3` lines vs `55` max).
  2. **Deep Monorepo Package-Map Re-Exports (`> 2` hops or bare `@scope/pkg` specifiers):** Static relative resolution up to 2 hops does not traverse workspace `package.json` `"exports"` maps without manifest resolution (degrading cleanly to existing 1-hop behavior).

## 5. Prospective Multi-File Trial Results (`trials/multifile-second-look-const-barrel-cone/`)

- **Pre-Registration & 4-Mutant Grader Verification:** `planHash = 254392e63638123c7c4692778da7e0dff6132c1defce6c3366bf474778fe75d6` (`10` 14-file Node.js ESM workspaces: `4` `const_defect` + `3` `barrel_defect` + `3` `clean_control`; `40/40` mutants rejected at `0%`, `7/7` blindspot needles confirmed absent in `stock`/`wider` cones and present in `<= 55L` `transitive` cones; disjoint 3-task scratch calibration landed at `6/9 = 66.7%` [`3/6 = 50.0%` defective] with `0` cutoffs before freezing `plan.json`).
- **Total Spend:** `$0.101625` across 90 two-stage episodes (`budgetUsd: 0.24`).

### Pooled Summary (`30` episodes / arm)

| Arm | End-to-End Passes | Defect Recall (`21`) | Const Recall (`12`) | 2-Hop Barrel Recall (`9`) | Clean Passes (`9`) | Clean Abstentions (`9`) | Wasted Clean Builder Turns | Mean Cone Lines | Total USD |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `stock-1hop-function-only-cone` (`55L`, `primary[0]`) | `16/30` (`53.3%`) | `7/21` (`33.3%`) | `7/12` (`58.3%`) | `0/9` (`0.0%`) | `9/9` (`100%`) | `3/9` (`33.3%`) | `31` | `4.4` | `$0.041615` |
| `wider-95line-1hop-cone` (`95L`, `+73%` cap) | `17/30` (`56.7%`) | `8/21` (`38.1%`) | `8/12` (`66.7%`) | `0/9` (`0.0%`) | `9/9` (`100%`) | `3/9` (`33.3%`) | `31` | `4.4` | `$0.028368` |
| `transitive-const-and-barrel-cone` (`55L`, `primary[1]`) | **`25/30` (`83.3%`)** | **`16/21` (`76.2%`)** | **`11/12` (`91.7%`)** | **`5/9` (`55.6%`)** | **`9/9` (`100%`)** | **`5/9` (`55.6%`)** | **`21` (`-32.3%`)** | `18.3` | `$0.031643` |

### Per-Model Paired Outcomes (Unanimous `3/3 ADVANCE`, `0` Losses vs Stock!)

| Model (`provider pin`, `effort: low`) | `stock-1hop` (`55L`) | `wider-95line` (`95L`) | `transitive-const-barrel` (`55L`) | Valid `F->P` / Losses vs Stock | vs Wider-95L | Cost / Pass (Stock $\to$ Wider $\to$ Transitive) | Mean Time | Decision |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `5/10` (rec:`2/7` [c:`2/4`, b:`0/3`], wTurns:`5`) | `6/10` (rec:`3/7` [c:`3/4`, b:`0/3`], wTurns:`5`) | **`8/10`** (rec:**`5/7`** [c:`3/4`, b:**`2/3`**], wTurns:`5`) | **`+2` / `0`** (`+3` raw) | **`+3` / `-1`** | `$0.003343` $\to$ `$0.000989` $\to$ **`$0.000798` (`-76.1%`)** | `54.1s` $\to$ **`20.3s` (`-33.8s`)** | **`advance`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `6/10` (rec:`3/7` [c:`3/4`, b:`0/3`], wTurns:`15`) | `5/10` (rec:`2/7` [c:`2/4`, b:`0/3`], wTurns:`16`) | **`9/10`** (rec:**`6/7`** [c:**`4/4`**, b:**`2/3`**], wTurns:**`10`**) | **`+3` / `0`** | **`+4` / `0`** | `$0.000869` $\to$ `$0.000892` $\to$ **`$0.000590` (`-32.1%`)** | `9.8s` $\to$ **`8.5s` (`-1.3s`)** | **`advance`** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `5/10` (rec:`2/7` [c:`2/4`, b:`0/3`], wTurns:`11`) | `6/10` (rec:`3/7` [c:`3/4`, b:`0/3`], wTurns:`10`) | **`8/10`** (rec:**`5/7`** [c:**`4/4`**, b:**`1/3`**], wTurns:**`6`**) | **`+2` / `0`** (`+3` raw) | **`+2` / `0`** | `$0.003937` $\to$ `$0.002995` $\to$ **`$0.002493` (`-36.7%`)** | `67.9s` $\to$ `69.9s` (`+2.0s`) | **`advance`** |

### Key Mechanism Findings

1. **Aliased Callers and Constants Improved Repair on These Tasks (`meanConeLines: 4.4` at Both `55L` and `95L` vs `18.3` on Transitive `55L`):** Raising `maxLines` from `55 -> 95` (`wider-95line-1hop-cone`) produced **zero additional slice lines (`4.4 -> 4.4`)** and **`0/9` (`0.0%`)** recall on 2-hop barrel defects across all three models. Upgrading slice topology inside the existing `55`-line cap (`18.3` lines mean) achieved **`3/3` unanimous `advance` verdicts with `0/30` paired losses against `stock-1hop-function-only-cone`**, lifting total defect recall from `33.3% -> 76.2%` (`11/12 = 91.7%` on imported `export const` defects; `0/9 -> 5/9` on 2-hop barrel defects).
2. **Simultaneous Sensitivity AND Specificity Gain on Clean Builds (`wastedCleanTurns: 31 -> 21 [-32.3%]`, `9/9` Clean Passes):** When `<interface_cone>` omitted imported `export const` values and 2-hop barrel callers under `stock` and `wider`, `Mistral 5 Nano` (`0/3` clean abstentions, `15` wasted builder turns) and `HY4.1 Flash` (`1/3` clean abstentions, `11` wasted builder turns) defensively reopened clean builds to check unseen dependencies. Exposing the actual `export const` literals and 2-hop callers inside `<interface_cone>` allowed Stage 1 to verify conformance directly and abstain (`cleanAbstentions: 3/9 -> 5/9`, cutting wasted clean builder turns by **32.3%** while reducing cost per pass by **32.1%–76.1%** across every model).

## 6. Offline Verification

```bash
node research/interventions/second-look-const-and-barrel-cone/check.mjs
node research/interventions/second-look-const-and-barrel-cone/analyze.mjs
node research/trials/registry.mjs
```

To replay model-written workspaces, pass a synchronous `runIsolated(filesMap, command)` executor to `stepCa1BuilderActions` and as the second argument to `gradeRepository`. It must return `{ exitCode, output }` and run in a disposable OS sandbox with filesystem access limited to the synthetic workspace and runtime, bounded processes and time, and networking disabled. Keep provider credentials and host files outside that sandbox. The offline commands above execute only checked-in fixtures and replay saved scores.
