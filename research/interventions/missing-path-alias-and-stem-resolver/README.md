# Alias & Morphologically-Decompounded Stem Missing-Path Resolver (`missing-path-alias-and-stem-resolver`)

## 1. What failure did you observe, and where is the evidence?

Direct inspection of Modulator's production `missing-path` recovery pipeline uncovered **two compounding failure modes** whenever a file/directory tool (`read`, `edit`, `ls`) hits `ENOENT` in a multi-package monorepo:

1. **Parent-Directory `ENOENT` Blank-Out (`src/adapters/pi/observations.mjs:3195-3204` & `packs/universal/pack.json:103-135`):**
   When `path_not_found` triggers, `observations.mjs` invokes `captureDirectoryListing(cwd, dirname(path))`. Whenever the guessed parent directory `dirname(path)` *itself* does not exist on disk — e.g., opening a Node.js `package.json#imports` subpath alias (`#auth/audienceValidator`), a `tsconfig.json#compilerOptions.paths` alias (`@domain/tax/vatRounding`), a workspace package specifier (`@acme/crypto-keys/jwksThumbprint`), a compiled artifact path from an incident stack trace (`dist/billing/invoiceReconciler.js`), or a flat `src/<domain>/<camelCase>.mjs` guess (`src/payroll/overtimeAccrual.mjs`) when the repository stores modules under `packages/<pkg>/src/<kebab-or-snake>.mjs` — `captureDirectoryListing` returns `cap.listing = null`. That leaves `facts.nearby = undefined` (zero candidate files shown to the agent) and pushes `'directory_listing_failed'` into `missing_observations` (which `observations.mjs:3224` notes blocks open-check resolution).
   In our 20-probe offline audit (`check.mjs`) and all 60 initial `ENOENT` events per model cohort in Trial 2 (`multifile-triggered-enoent-alias-stem-recovery`), stock `dirname(path)` listing suffered **`20/20` (`100%`) `directory_listing_failed` blank-outs**, forcing **`224` blind `list_dir` calls** (`7.47/episode`) and collapsing 5-turn monorepo repair accuracy to **`8/30` (`26.7%`)**.
2. **Contiguous-Stem & `topSeg` Distractor Bias (`src/habit-guards.mjs:524-546` `selectNearbyCheckoutFiles`):**
   Even when `selectNearbyCheckoutFiles` runs over the checkout file list, `if (topSeg && file.startsWith(`${topSeg}/`)) score += 30` awards `+30` points to unrelated `src/auth/*`, `src/ui/*`, and `src/http/*` distractors whenever the agent guesses `src/<domain>/...`, while `file.toLowerCase().includes(stem)` requires a **contiguous substring match** (`invoiceReconciler` -> `invoicereconciler`), scoring **`0`** against `packages/fin-ledger/src/reconcile-invoice.mjs` or `packages/tax-rules/src/vat_rounding.mjs` (`20/20` top-1 misses in `check.mjs`). On small checkouts (`<= 20` files), `maxNearby = 20` masks this ranking bug only by dumping the *entire* repository inventory into every `ENOENT` error (`+52.7%` prompt token inflation over targeted top-6 resolution), which breaks as soon as repository size exceeds 20 files.

## 2. Which concept might explain the failure?

- **Source:** Stephen Robertson & Hugo Zaragoza (2009), *"The Probabilistic Relevance Framework: BM25 and Beyond"*, *Foundations and Trends in Information Retrieval* 3(4):333–389 ([DOI: 10.1561/1500000019](https://doi.org/10.1561/1500000019) — morphological compound-identifier splitting and inverse-document-frequency `[IDF]` sub-token weighting), combined with deterministic **Compiler Module Specifier Resolution** (`Node.js` `package.json#imports` subpath pattern matching, `TypeScript` `compilerOptions.paths` wildcard substitution, and monorepo `packages/*/package.json#name` workspace mapping).
- **Analogy vs. Evidence:** Compiler module resolution and BM25/IDF identifier decompounding motivate *why* contiguous-substring matching fails across `camelCase` (`invoiceReconciler`), `kebab-case` (`reconcile-invoice.mjs`), and `snake_case` (`vat_rounding.mjs`) naming conventions and why `#*` / `@*` / `dist/*` paths cannot be resolved by `fs.readdir(dirname(path))`. That theoretical motivation is an analogy until tested prospectively; the paired 90-episode multi-turn trials below provide the direct empirical evidence.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

- **Moment & Trigger:** Fires reactively (`$0-LLM`, `< 1.5ms` host execution) ONLY when a file or directory tool (`read_file`, `edit_file`, `list_dir`) fails with `ENOENT` on a missing checkout path or module specifier.
- **Arms Compared (fixed model routes, `reasoning.effort = "low"`, `temperature = 0.2`, `maxTokens = 24000`, identical workspaces and behavioral graders):**
  1. `stock-dirname-missing-path` (`primary[0]`): Exact `src/adapters/pi/observations.mjs:3195-3204` single-level `dirname(path)` listing; blanks out (`directory_listing_failed`) whenever `dirname(path)` does not exist.
  2. `shipped-habit-nearby-inventory` (active control): Exact `src/habit-guards.mjs:524-557` `formatMissingPathInventoryGuard` + `selectNearbyCheckoutFiles(allFiles, target, 20)`.
  3. `alias-and-decompounded-stem-path-resolver` (`primary[1]`, implemented in `path-resolver.mjs`): Resolves `package.json#imports`, `tsconfig.json#compilerOptions.paths`, `packages/*/package.json#name`, and `dist/|build/|out/ -> src/ + packages/*/src/` mappings, ranks checkout files by morphological sub-token IDF + exported symbol names (returning at most the **top 6** resolved checkout paths with provenance tags), and falls back to the **nearest existing ancestor directory** so `directory_listing_failed` never occurs.

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Prediction:** Conditional on an `ENOENT` event occurring on an aliased, compiled, or cross-convention monorepo path, `alias-and-decompounded-stem-path-resolver` will lift immediate Turn-1 target-file reads from `0%` to `>90%`, eliminate `directory_listing_failed` blank-outs and blind `list_dir` tree-walks, match or exceed `shipped-habit-nearby-inventory` accuracy while cutting input prompt tokens by `>30%`, and significantly lift bounded-turn monorepo repair pass rates.
- **Harm Boundary & Trigger-Incidence Law:**
  - When a ticket already quotes exact internal identifiers/manifest subpaths and full-repo `grep_files` is available (Trial 1), agents resolve files via `grep_files` / `package.json` without hitting `ENOENT` (`95%` dormant trigger rate), yielding zero gain (and zero cost overhead, since the resolver fires only on `ENOENT`).
  - Over-broad morphological stemming on generic tokens (`index`, `src`, `utils`) could surface noisy candidates in 5,000-file monorepos if stop-tokens were unpruned; IDF weighting and manifest-alias priority (`+200` exact alias boost, top-6 cap) bound candidate noise.

---

## Mandatory v2 Multi-File Transfer Gate

1. **Exact Modulator Integration Point:**
   - `src/adapters/pi/observations.mjs` (`captureDirectoryListing(cwd, dirname(path))`, lines `3195–3204`, walking up to the nearest existing checkout ancestor directory instead of failing with `directory_listing_failed` when `dirname(path)` is missing).
   - `src/habit-guards.mjs` (`selectNearbyCheckoutFiles` & `formatMissingPathInventoryGuard`, lines `517–557`, adding manifest alias expansion + morphological sub-token IDF ranking and tightening `maxNearby` from `20` to `6–8`).
   - `packs/universal/pack.json` (`missing-path`, lines `103–135`).
2. **100% Repo-Agnostic Observable Trigger:**
   - Standard host `ENOENT` / `path_not_found` error on `read` / `edit` / `ls`, combined with read-only checkout manifest inspection (`package.json#imports`, `tsconfig.json#compilerOptions.paths`, `packages/*/package.json#name`) and cached checkout file inventory.
3. **Multi-File / Multi-Turn Realism:**
   - Evaluated across 10 disjoint **18-file multi-package Node.js ESM monorepos** (`6` workspace packages under `packages/*` in Trial 2 + `src/*` distractors + `package.json#imports` + `tsconfig.json#paths` + cross-package orchestrator + protected `tests/*.test.mjs`) in multi-turn JSON tool-calling loops.
4. **3-Mutant Grader Audit (`check.mjs`):**
   - Verified offline across both trials (`10/10` reference multi-file patches pass `100%`; protected unit-test tampering fails `0%`; `30/30` buggy/partial multi-file mutants fail `0%`; `20/20` missing-path probes rank `expectedResolvedPaths[i]` at `#1` under `path-resolver.mjs` vs `20/20` `stock` blank-outs and `20/20` `shipped` top-1 misses).

---

## Prospective Empirical Results

### Trial 1: `multifile-missing-path-alias-stem-resolver` (Open `grep_files` + Manifest Hints — Dormant Trigger Discovery)
- **Frozen `planHash`:** `1fa7fda8f7eb14e1340c40d4cac0fd3f05fd033339107606d2630782e8fb0f11`
- **Total Spend:** `$0.0164` across `90` episodes (`<= $0.25` budget).

| Model (Pinned Provider) | `stock-dirname-missing-path` | `shipped-habit-nearby-inventory` | `alias-and-decompounded-stem-path-resolver` | `ENOENT` Events (`stock / habit / resolver`) | Verdict |
| :--- | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`Pareto Inference`) | `0/10` (`$0.00221`)* | `1/10` (`$0.00264`)* | `1/10` (`$0.00201`)* | `0 / 0 / 0` | **`hold`** |
| `mistralai/mistral-5-nano` (`Mistral`) | `9/10` (`$0.00171`) | `10/10` (`$0.00169`) | `7/10` (`$0.00158`) | `0 / 0 / 1` (`1/1` rec) | **`hold`** |
| `tencent/hy4.1-flash` (`Tencent`) | `7/10` (`$0.00138`) | `8/10` (`$0.00160`) | `8/10` (`$0.00155`) | `0 / 2 / 0` (`0/2` rec) | **`hold`** |
| **Total (`90` episodes)** | **`16/30`** (`$0.00530`) | **`19/30`** (`$0.00593`) | **`16/30`** (`$0.00514`) | **`0 / 2 / 1`** | **`0A / 3H / 0R`** |

*\*Diagnostic note from Trial 1:* Two empirical findings emerged in Trial 1 and motivated Trial 2: (1) When ticket prompts explicitly quote internal local variable names and `(#subpath)` hints alongside full-repo `grep_files`, `Mistral` and `HY4.1` read `package.json` or grep variable names directly, triggering `ENOENT` on only **`3/60` (`5.0%`)** episodes (`0` triggered losses; the single `ENOENT` on `Mistral resolver` recovered immediately on Turn+1 `1/1`). (2) Without native tool schemas, `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) emitted native `DSML invoke` markup on `24/30` episodes (`I` marks), which we resolved cleanly via a zero-prompt `DSML`-to-JSON canonicalizer in Trial 2.

---

### Trial 2: `multifile-triggered-enoent-alias-stem-recovery` (Conditional Post-`ENOENT` Recovery Across 6-Package 18-File Monorepos)
- **Frozen `planHash`:** `42bd0b68dad218f450432363703eb62f42411bc1af3ea2971f3f3bf5f075422d`
- **Scratch Disjoint Calibration (2 disjoint tasks $\times$ 3 models):** `2/6` (`33.3%`), `0` cutoffs (`$0.00066`).
- **Total Spend:** `$0.0161` across `90` episodes (`<= $0.20` budget).

| Model (Pinned Provider) | `stock-dirname-missing-path` (`primary[0]`) | `shipped-habit-nearby-inventory` (Active Control) | `alias-and-decompounded-stem-path-resolver` (`primary[1]`) | Turn-1 Target Reads (`stock -> habit -> resolver`) | `list_dir` Calls (`stock -> habit -> resolver`) | Prompt Tokens (`habit -> resolver`) | Verdict |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`Pareto Inference`) | `5/10` (`$0.00197`, `$0.00039`/P) | `10/10` (`$0.00236`, `$0.00024`/P) | **`10/10`** (`$0.00219`, **`$0.00022`/P**, `+5G / 0L`) | `0/20 -> 20/20 -> 20/20` | `71 -> 0 -> 0` | `53,734 -> 34,273` (**`-36.2%`**) | **`advance`** |
| `mistralai/mistral-5-nano` (`Mistral`) | `1/10` (`$0.00127`, `$0.00127`/P) | `10/10` (`$0.00227`, `$0.00023`/P) | **`9/10`** (`$0.00193`, **`$0.00021`/P**, `+8G / 0L`) | `0/20 -> 20/20 -> 18/20` | `76 -> 0 -> 7` | `44,273 -> 35,702` (**`-19.4%`**) | **`hold`** *(9/10 vs 10/10 active control)* |
| `tencent/hy4.1-flash` (`Tencent`) | `2/10` (`$0.00103`, `$0.00052`/P) | `10/10` (`$0.00168`, `$0.00017`/P) | **`10/10`** (`$0.00141`, **`$0.00014`/P**, `+8G / 0L`) | `0/20 -> 20/20 -> 20/20` | `77 -> 0 -> 5` | `66,923 -> 38,039` (**`-43.2%`**) | **`advance`** |
| **Total (`90` episodes)** | **`8/30` (`26.7%`)** (`$0.00427`) | **`30/30` (`100%`)** (`$0.00631`) | **`29/30` (`96.7%`)** (`$0.00553`, **`+21G / 0L`**) | **`0/60 -> 60/60 -> 58/60`** | **`224 -> 0 -> 12` (`-94.6%`)** | **`164,930 -> 108,014` (`-34.5%`)** | **`2 ADVANCE / 1 HOLD / 0 RETIRE`** |

### Key Mechanistic Findings
1. **Eliminating `observations.mjs:3196` Blank-Outs Multiplies Post-`ENOENT` Monorepo Recovery `3.6x` (`8/30 -> 29/30`, `0` Losses):** Under stock `dirname(path)` listing, `60/60` initial `ENOENT` probes hit `directory_listing_failed`, forcing `224` blind `list_dir` tree-walks and stranding `22/30` builds at the 5-turn limit. Resolving manifest aliases + morphologically decompounded sub-token stems lifted Turn-1 direct target reads from **`0/60` (`0%`) to `58/60` (`96.7%`)** and cut `list_dir` exploration by **`-94.6%` (`224 -> 12`)**.
2. **Top-6 Alias/Decompounded-Stem Resolution Beats Full-Inventory Dumping on Cost & Context (`-34.5%` Prompt Tokens):** On an 18-file checkout, `shipped-habit-nearby-inventory` (`maxNearby = 20`) only succeeded by dumping *every file in the repository* into each `ENOENT` reply (`164,930` prompt tokens), whereas in larger monorepos (`> 20` files) its `topSeg` (`+30` to `src/*`) and contiguous `includes(stem)` bug misses `20/20` Rank-`#1` targets (`check.mjs`). `alias-and-decompounded-stem-path-resolver` achieved **`10/10` (`100%`)** on both `DeepSeek V4.1` (`-36.2%` prompt tokens, `-7.2%` cost/pass -> **`ADVANCE`**) and `HY4.1 Flash` (`-43.2%` prompt tokens, `4.80 -> 4.20` mean turns, `-16.1%` cost/pass -> **`ADVANCE`**), while recording an honest active-control **`hold`** on `Mistral 5 Nano` (`1/10 -> 9/10` at `$0.00021`/pass vs `10/10` at `$0.00023`/pass).

## Limitations & Offline Reproduction

- **Limitations:** Manifest resolution currently parses `package.json#imports`, `tsconfig.json#compilerOptions.paths`, `packages/*/package.json#name`, and `dist/|build/|out/ -> src/` conventions; custom Webpack/Vite alias plugins or Bazel/Python import roots require their corresponding manifest readers.
- **Offline Verification Commands:**
  ```bash
  node research/interventions/missing-path-alias-and-stem-resolver/check.mjs
  node research/interventions/missing-path-alias-and-stem-resolver/analyze.mjs
  node research/trials/registry.mjs
  ```
