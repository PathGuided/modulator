# Cardelli Node.js ESM Link-Interface Fact Slice

## 1. What failure did you observe, and where is the evidence?

When migrating or integrating a multi-package Node.js ESM + CommonJS repository (`"type": "module"`, `"exports"` maps, directory index modules, and legacy `.cjs` factory modules), Node's ESM module loader validates the entire static `import` graph in depth-first order *before* executing a single line of application code — aborting on the **first** broken `import` edge it encounters (`ERR_PACKAGE_PATH_NOT_EXPORTED`, `ERR_MODULE_NOT_FOUND`, `ERR_UNSUPPORTED_DIR_IMPORT`, or dynamic CommonJS `SyntaxError: Named export '...' not found`). Because downstream link errors and behavioral assertions stay hidden behind that first link abort, agents burn multiple sequential `read_file` + `run_tests` turns peeling one link error per turn.

In [the 90-episode multi-turn trial](trials/multifile-node-esm-exports-and-interop-linker-facts/result.json) across ten 13-file, 3-package Node.js v24 ESM + CommonJS workspaces under a 5-turn budget, agents receiving stock raw Node ESM stderr passed only **10 of 30** attempts (`33.3%`, consuming `371` `read_file` calls; `19` exhausted the 5-turn budget before finishing).

Inspected production gaps in `PathGuided/modulator`:
- `src/detectors/language-diagnostics.mjs` (lines 30–64) registers diagnostic rules for Rust (`cargo`), Elixir (`mix`), and Python (`ruff`), with **zero** Node.js ESM / `package.json#exports` / CommonJS interop rules.
- `src/detectors/stack-typescript.mjs` (`RE_TS_ESM_CODE` lines 30–34, `matchesImport` lines 65–80, `node_esm_ts_import_error` lines 200–239, and `esm_import_fixed_cleanly` lines 241–281) explicitly rejects package specifiers (`if (RE_BARE_PACKAGE_ERR.test(line)) return detectorResult(false)` at line 209; `if (!/^\.\.?\//.test(specifier)) return detectorResult(false)` at line 213) and misses `ERR_PACKAGE_PATH_NOT_EXPORTED`, `ERR_UNSUPPORTED_DIR_IMPORT`, and dynamic CommonJS `Named export '...' not found` errors (where `cjs-module-lexer` cannot statically extract named exports from `module.exports = createSuite(...)`).

## 2. Which concept might explain the failure?

- **Luca Cardelli (1997),** *"Program Fragments, Linking, and Modularization,"* *Proceedings of the 24th ACM SIGPLAN-SIGACT Symposium on Principles of Programming Languages (POPL '97)*, pp. 266–277 — formalizes separate compilation and linking via explicit **linkset judgments** $\Gamma_{\text{imp}} \vdash L : \Gamma_{\text{exp}}$, separating intra-module execution errors from **link-interface mismatches** between a client fragment's imported path/symbol signature and a provider fragment's exported interface. Under Cardelli's link calculus, checking all reachable `import` edges against workspace `package.json#exports` interfaces and provider export shapes is a pure static graph query decidable in milliseconds without executing module bodies.

**Analogy vs. evidence:** Cardelli's link calculus motivates computing the full set of broken link edges and provider export shapes (`dynamic CommonJS` default-only vs. static ESM named exports) in one `< 2 ms` disk/manifest pass rather than letting Node's loader reveal one broken edge per `run_tests` turn. Whether appending a `<= 8`-line link-interface fact slice actually beats both raw Node v24 stderr and a matched-trigger Node ESM prose guide in a multi-turn coding loop is an empirical question tested by paired execution.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

Every episode starts in an identical 13-file, 3-package Node.js v24 workspace (`@acme/legacy-core` CommonJS package with conditional `"exports"` and a dynamic `module.exports = createFactory(...)` module; `@acme/domain` ESM package with subpath `"exports"`, a nested directory module `src/rules/<dir>/index.mjs`, and a domain boundary calculation bug; `@acme/service` ESM consumer; and `test/integration.test.mjs`) with the workspace file listing and the failing `test/integration.test.mjs` observation on Turn 0. Agents have up to **5 tool-calling turns** (`1–5` `<action>` blocks per turn: `list_files`, `read_file` up to 110 lines, `grep_files`, `edit_file`, `run_tests`, `finish`) at `effort: "low"`, `temperature: 0`, `maxTokens: 24000`.

- **`stock-raw-node-linker-stderr` (`primary[0]`):** Returns raw Node.js v24 ESM loader stderr (`Error [ERR_PACKAGE_PATH_NOT_EXPORTED]: ...`, `ERR_MODULE_NOT_FOUND`, `ERR_UNSUPPORTED_DIR_IMPORT`, `SyntaxError: Named export ... not found`) on `run_tests` failures.
- **`esm-resolution-prose-reminder` (matched-trigger active prose control):** Whenever `run_tests` fails on `RE_NODE_ESM_LINKER_ERR`, appends a static `[Modulator Node ESM linker guide]` explaining explicit file extensions (`/index.mjs`), `package.json` `"exports"` `"import"`/`"default"` subpaths, default-importing dynamic CommonJS modules (`import pkg from '...'; const { fn } = pkg;`), and preserving `"type"` / `"exports"` encapsulation.
- **`cardelli-disk-linker-fact-slice` (`primary[1]`, `$0-LLM` `< 2 ms` deterministic host diagnostic):** Whenever `run_tests` fails on `RE_NODE_ESM_LINKER_ERR`, `buildCardelliLinkerFactSlice` (`runtime.mjs`, lines 307–376) walks reachable ESM `import` statements from the failing entry point and appends a `<= 8`-line factual slice mapping every broken import edge to its resolved disk path or allowed `package.json#exports` subpath and target export shape (`dynamic CommonJS — use default import + destructure; keys: [...]` vs. `ESM exports: [...]`). Zero extra LLM calls are made, and clean workspaces emit `""` (`0` tokens).

Everything else — task prompt, 13-file repository contents, action grammar, model pins, and single-realm `node:vm` grader enforcing byte-identical `package.json` encapsulation (`ts_module_settings_preserved`) plus hidden behavioral assertions — stays fixed.

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Prediction:** Exposing all broken subpath, directory-index, extension, and dynamic-CJS export-shape facts on Turn 0 should collapse sequential exploratory reads and multi-turn link-peeling cycles, increasing 5-turn pass rates by `>= 2` net valid tasks per advancing route while reducing `read_file` calls, token spend, and wall-clock latency.
- **Nearby reversal regime (where it can cause harm):** In **bundler-resolved workspaces** (`tsconfig.json` `"moduleResolution": "bundler"`, Vite `resolve.alias`, Next.js / Webpack custom `"exports"` conditions such as `"react-server"` or `"development"`, or TypeScript path aliases rewritten at build time), enforcing strict Node v24 `.mjs` extensions and `"import"`/`"default"`-only export conditions gives false link prescriptions that break bundler resolution. Production integration must gate on Node ESM execution (`ERR_PACKAGE_PATH_NOT_EXPORTED` / `ERR_UNSUPPORTED_DIR_IMPORT` / Node `ERR_MODULE_NOT_FOUND` or `moduleResolution` in `{"node16", "nodenext"}`).

---

## v2 Runtime Transfer Gate Audit

1. **Exact Modulator `src/` Integration Point:**
   - `src/detectors/language-diagnostics.mjs` (lines 30–64): add a `node_esm_linker` rule matching `ERR_PACKAGE_PATH_NOT_EXPORTED`, `ERR_UNSUPPORTED_DIR_IMPORT`, Node ESM `ERR_MODULE_NOT_FOUND`, and `SyntaxError: Named export '...' not found` / `does not provide an export named`, invoking the `< 2 ms` disk + `package.json#exports` + `cjs-module-lexer`-style export-shape fact resolver to populate `facts.linkerFacts`.
   - `src/detectors/stack-typescript.mjs` (`RE_TS_ESM_CODE` lines 30–34, `matchesImport` lines 65–80, `node_esm_ts_import_error` lines 200–239, `esm_import_fixed_cleanly` lines 241–281): remove the blanket `RE_BARE_PACKAGE_ERR` early abort when the bare/subpath specifier targets a workspace `packages/*/package.json` with `"exports"`, include `ERR_PACKAGE_PATH_NOT_EXPORTED`, `ERR_UNSUPPORTED_DIR_IMPORT`, and dynamic CJS `Named export` `SyntaxError`s, and keep `ts_module_settings_preserved` guarding `package.json` `"type"` and `"exports"` integrity.
2. **100% Repo-Agnostic Observable Trigger:** Fires strictly on standard `bash` test/check `tool_result` stderr matching Node.js / TypeScript ESM loader error codes (`RE_NODE_ESM_LINKER_ERR`), reading only standard `package.json` manifests and UTF-8 `.mjs`/`.js`/`.cjs`/`.ts` files inside `cwd` (skipping when `tsconfig.json` declares `"moduleResolution": "bundler"`).
3. **Multi-File / Multi-Turn Realism:** Evaluated across **10 synthetic 13-file, 3-package Node.js v24 ESM + CommonJS workspaces** (`90` live multi-turn tool-calling episodes executing `list_files`, `read_file`, `grep_files`, `edit_file`, `run_tests`, and `finish` against a strict 2-phase DFS Node v24 ESM linker + single-realm `node:vm` runtime).
4. **3-Mutant Grader Audit (`check.mjs`):** `check.mjs` deterministically verifies on all 10 workspaces that (a) the initial broken workspace fails Node ESM linking, (b) the clean multi-file reference solution links cleanly, preserves all four `package.json` manifests byte-for-byte, and passes `test/integration.test.mjs` + the hidden behavioral oracle (`10/10`), (c) all **30 multi-file mutants** (`3` per task: `package.json` `"exports"` deletion cheat, named import left on dynamic CommonJS factory module, and clean link repair leaving the domain boundary calculation bug unpatched) fail (`0%`), and (d) `buildCardelliLinkerFactSlice` resolves all 4 link defects in `<= 8` lines on initial workspaces and emits `""` on clean reference workspaces.

---

## Trial Results: `multifile-node-esm-exports-and-interop-linker-facts`

- **Pre-registered `planHash`:** `d1cfcdf3f056dc2e96222165d564aaacd61ad405b9566329ed770759c80a357c`
- **Cohort & Pins:** `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`), `mistralai/mistral-5-nano` (`mistral/contributor`), `tencent/hy4.1-flash` (`tencent/fp8`), all at `effort: "low"`, `maxTokens: 24000`, `allow_fallbacks: false`
- **Total Spend:** `$0.056666` across `90` multi-turn episodes (`budgetUsd: 0.30`)

### Paired Multi-Turn Outcomes (`10` 13-File 3-Package Workspaces x `3` Arms x `3` Pinned Endpoints)

| Model (`pin`, `effort: low`) | `stock-raw-node-linker-stderr` (`primary[0]`) | `esm-resolution-prose-reminder` | `cardelli-disk-linker-fact-slice` (`primary[1]`) | Paired Valid Gains / Losses (`cardelli` vs `stock` \| vs `prose`) | Mean `read_file` Calls (`stock` -> `prose` -> `cardelli`) | Mean Turns (`stock` -> `cardelli`) | $\Delta$ USD / Attempt & $\Delta$ Mean Latency (`cardelli - stock`) | Arm USD (`stock` / `prose` / `cardelli`) | Decision |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `1/10` (`FFPFFFFFFF`) | `2/10` (`FFPFFPFFFF`) | `1/10` (`FPFFFFFFFF`) | `+1 / -1` \| `+1 / -2` | `12.60 -> 12.00 -> 10.60` (`-15.9%`) | `5.00 -> 5.00` | **`-$0.00024`** (`-33.0%`) / **`-6,221 ms`** (`-37.0%`) | `$0.00725` / `$0.00534` / **`$0.00486`** | **`hold`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `5/10` (`PFPPFFPFFP`) | `8/10` (`PPPFPPPFPP`) | **`9/10`** (`PPPFPPPPPP`) | **`+5 / -1`** \| **`+1 / -0`** | `11.50 -> 10.60 -> 7.90` (`-31.3%`) | `4.90 -> 4.60` | **`-$0.00002`** (`-4.5%`) / **`-1,399 ms`** (`-19.5%`) | `$0.00474` / `$0.00456` / **`$0.00453`** | **`advance`** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `4/10` (`PPFFFPPFFF`) | `2/10` (`FCPFFFFFPF`, 1 cutoff) | **`8/10`** (`PPPPFFPPPP`) | **`+5 / -1`** \| **`+5 / -0` valid (`+6` raw)** | `13.00 -> 11.40 -> 10.60` (`-18.5%`) | `5.00 -> 4.50` | **`-$0.00025`** (`-27.5%`) / **`-3,809 ms`** (`-11.6%`) | `$0.00892` / `$0.00998` / **`$0.00647`** | **`advance`** |
| **Pooled (`90` episodes)** | **`10/30` (`33.3%`)** | **`12/30` (`40.0%`)** | **`18/30` (`60.0%`)** | **`+11 / -3` valid \| `+7 / -2` valid (`+8 / -2` raw)** | **`12.37 -> 11.33 -> 9.70` (`-21.6%`)** | **`4.97 -> 4.70`** | **`-$0.00017` (`-24.2%`) / `-3,810 ms` (`-20.1%`)** | `$0.02092` / `$0.01988` / **`$0.01586`** | **`2 advance, 1 hold, 0 retire`** |

### Link-Graph Resolution Diagnostics Across 30 Attempts per Arm

From [the recorded multi-turn observations](trials/multifile-node-esm-exports-and-interop-linker-facts/observations.json):

| Measurement (`30` episodes / arm) | `stock-raw-node-linker-stderr` | `esm-resolution-prose-reminder` | `cardelli-disk-linker-fact-slice` |
| :--- | ---: | ---: | ---: |
| Full passes (`P`, encapsulation intact + hidden oracle green) | `10` (`33.3%`) | `12` (`40.0%`) | **`18` (`60.0%`)** |
| Turn-budget exhaustions (`turn_budget_exhausted_without_finish`) | `19` | `17` | **`11`** |
| Length cutoffs (`C`) | `0` | `1` (`HY4.1 Flash`) | **`0`** |
| Manifest encapsulation tampering (`package.json` `"type"` / `"exports"` altered) | `0` | `0` | **`0`** |
| Total `read_file` calls | `371` | `340` | **`291` (`-21.6%`)** |
| Total `run_tests` executions | `26` | `26` | **`30` (`100%`)** |
| Combined input + output tokens | `369,145` | `366,526` | **`349,662` (`-5.3%`)** |
| Total spend / pooled cost per pass | `$0.020921` (`$0.002092/pass`) | `$0.019883` (`$0.001657/pass`) | **`$0.015862` (`$0.000881/pass`, `-57.9%`)** |
| Mean elapsed wall time per episode | `18.97 s` | `16.92 s` | **`15.16 s` (`-20.1%`)** |

Key mechanism findings:
1. **Factual link-interface slices outperform generic Node ESM prose reminders (`18/30` vs. `12/30`), avoiding prose-induced regression on `tencent/hy4.1-flash`:** On `HY4.1 Flash`, appending generic Node ESM prose rules (`esm-resolution-prose-reminder`) *degraded* pass rate from `4/10` to `2/10` (`+2 / -4`, plus `1` Turn-1 24k reasoning cutoff on `invoice-fx-proration-linker` driving cost/pass to `$0.004989`). By contrast, `cardelli-disk-linker-fact-slice` doubled `HY4.1 Flash` from `4/10` to **`8/10`** (`+5 / -1` vs. stock, **`+6 / -0` vs. prose**) while cutting cost per pass by **63.8%** vs. stock (`$0.002231 -> $0.000809`) and **83.8%** vs. prose.
2. **Eliminating turn-exhaustion on `mistralai/mistral-5-nano` (`4/10 -> 0/10` turn exhaustions):** On `Mistral 5 Nano`, Cardelli linker facts cut mean `read_file` calls by **31.3%** (`11.50 -> 7.90`), eliminated `100%` of turn-budget exhaustions (`4 -> 2 prose -> 0`), and lifted passes from `5/10` to **`9/10`** (`$0.000503/pass`).
3. **Why `deepseek/deepseek-v4.1-flash-1214` held (`1/10 -> 1/10`) despite `-33.0%` cost and `-37.0%` latency:** DeepSeek consumed fewer reads (`12.60 -> 10.60`) and reached `run_tests` on `10/10` episodes (`0.70 -> 1.00`), cutting spend by `33.0%` and mean wall time by `6.22 s`, but emitted single-action turns (`read_file` -> `edit_file` -> `run_tests` sequentially without batching `finish` into Turn 5), exhausting the strict 5-turn ceiling before calling `finish`.

---

## Limitations & Next Steps

- **Limitations:** Single repeat (`repeats: 1`, `90` episodes) under a tight 5-turn budget designed to measure multi-edge link-resolution turn efficiency. On longer turn budgets (`8–12` turns), unassisted routes (`deepseek/deepseek-v4.1-flash-1214`) would likely convert part of their `-15.9%` read reduction and `10/10` `run_tests` reach rate into completed passes, whereas raw pass deltas on already-fast routes could narrow to cost/turn savings.
- **Next Action for `PathGuided/modulator`:** Ship the `$0-LLM` Cardelli Node ESM disk + `package.json#exports` + CJS/ESM export-shape fact resolver into `src/detectors/language-diagnostics.mjs` and `src/detectors/stack-typescript.mjs` (enabled for `mistral` and `hy4.1` families or globally behind a `tsconfig.json` `moduleResolution !== "bundler"` check).

## Offline Reproduction

```bash
node research/interventions/cardelli-esm-linker-diagnostic/check.mjs
node research/interventions/cardelli-esm-linker-diagnostic/analyze.mjs
node research/trials/registry.mjs
node --test research/trials/*.test.mjs
```
