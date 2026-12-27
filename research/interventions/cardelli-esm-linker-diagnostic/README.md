# Cardelli Node.js ESM Link-Interface Fact Slice

## 1. What failure did you observe, and where is the evidence?

A broken package subpath can stop an ESM workspace from loading before the tests reach a second bad import or a behavioral assertion. The study asks whether showing several import problems together helps an agent finish within five turns.

In [the 90-episode trial](trials/multifile-node-esm-exports-and-interop-linker-facts/result.json), agents receiving the simulator’s first linker error alone passed **10 of 30** attempts across ten 13-file, three-package workspaces. They made 371 `read_file` calls and exhausted the five-turn budget in 19 attempts.

Inspected production gaps in `PathGuided/modulator`:
- `src/detectors/language-diagnostics.mjs` (lines 30–64) registers diagnostic rules for Rust (`cargo`), Elixir (`mix`), and Python (`ruff`), with **zero** Node.js ESM / `package.json#exports` / CommonJS interop rules.
- `src/detectors/stack-typescript.mjs` (`RE_TS_ESM_CODE` lines 30–34, `matchesImport` lines 65–80, `node_esm_ts_import_error` lines 200–239, and `esm_import_fixed_cleanly` lines 241–281) explicitly rejects package specifiers (`if (RE_BARE_PACKAGE_ERR.test(line)) return detectorResult(false)` at line 209; `if (!/^\.\.?\//.test(specifier)) return detectorResult(false)` at line 213) and misses `ERR_PACKAGE_PATH_NOT_EXPORTED`, `ERR_UNSUPPORTED_DIR_IMPORT`, and dynamic CommonJS `Named export '...' not found` errors (where `cjs-module-lexer` cannot statically extract named exports from `module.exports = createSuite(...)`).

## 2. Which concept might explain the failure?

- **Luca Cardelli (1997),** *"Program Fragments, Linking, and Modularization,"* *Proceedings of the 24th ACM SIGPLAN-SIGACT Symposium on Principles of Programming Languages (POPL '97)*, pp. 266–277 — formalizes separate compilation and linking via explicit **linkset judgments** $\Gamma_{\text{imp}} \vdash L : \Gamma_{\text{exp}}$, separating intra-module execution errors from **link-interface mismatches** between a client fragment's imported path/symbol signature and a provider fragment's exported interface. Under Cardelli's link calculus, checking all reachable `import` edges against workspace `package.json#exports` interfaces and provider export shapes is a pure static graph query decidable in milliseconds without executing module bodies.

The study compares three ways to report the simulated failure. The intervention inspects import edges, package export maps and export shapes in one pass. The controls show the first error alone or add a general ESM guide.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

Every episode starts in an identical 13-file, 3-package Node.js v24 workspace (`@acme/legacy-core` CommonJS package with conditional `"exports"` and a dynamic `module.exports = createFactory(...)` module; `@acme/domain` ESM package with subpath `"exports"`, a nested directory module `src/rules/<dir>/index.mjs`, and a domain boundary calculation bug; `@acme/service` ESM consumer; and `test/integration.test.mjs`) with the workspace file listing and the failing `test/integration.test.mjs` observation on Turn 0. Agents have up to **5 tool-calling turns** (`1–5` `<action>` blocks per turn: `list_files`, `read_file` up to 110 lines, `grep_files`, `edit_file`, `run_tests`, `finish`) at `effort: "low"`, `temperature: 0`, `maxTokens: 24000`.

- **`stock-raw-node-linker-stderr`** is the registered name of the baseline. In all three arms, `runStrictNodeEsmEntry` checks the import graph in depth-first order and constructs a Node-style error for the first broken edge. The baseline shows that message alone. The harness uses `node:vm` and does not capture stderr from a native Node process.
- **`esm-resolution-prose-reminder` (matched-trigger active prose control):** Whenever `run_tests` fails on `RE_NODE_ESM_LINKER_ERR`, appends a static `[Modulator Node ESM linker guide]` explaining explicit file extensions (`/index.mjs`), `package.json` `"exports"` `"import"`/`"default"` subpaths, default-importing dynamic CommonJS modules (`import pkg from '...'; const { fn } = pkg;`), and preserving `"type"` / `"exports"` encapsulation.
- **`cardelli-disk-linker-fact-slice`** appends up to eight lines when the error matches `RE_NODE_ESM_LINKER_ERR`. The `buildCardelliLinkerFactSlice` function walks the import graph from the entry point and describes up to six broken edges. It lists file paths or allowed package subpaths and the target export shape, including when a dynamic CommonJS module needs a default import. It makes no additional model calls and returns an empty string for the clean reference workspaces.

The task, workspace, action grammar, model pins and grader stay fixed across arms. The grader compares all four `package.json` files after trimming outer whitespace, runs the integration test and checks behavior against a hidden oracle.

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Prediction:** Exposing all broken subpath, directory-index, extension, and dynamic-CJS export-shape facts on Turn 0 should collapse sequential exploratory reads and multi-turn link-peeling cycles, increasing 5-turn pass rates by `>= 2` net valid tasks per advancing route while reducing `read_file` calls, token spend, and wall-clock latency.
- **Nearby reversal regime (where it can cause harm):** In **bundler-resolved workspaces** (`tsconfig.json` `"moduleResolution": "bundler"`, Vite `resolve.alias`, Next.js / Webpack custom `"exports"` conditions such as `"react-server"` or `"development"`, or TypeScript path aliases rewritten at build time), enforcing strict Node v24 `.mjs` extensions and `"import"`/`"default"`-only export conditions gives false link prescriptions that break bundler resolution. Production integration must gate on Node ESM execution (`ERR_PACKAGE_PATH_NOT_EXPORTED` / `ERR_UNSUPPORTED_DIR_IMPORT` / Node `ERR_MODULE_NOT_FOUND` or `moduleResolution` in `{"node16", "nodenext"}`).

---

## v2 Runtime Transfer Gate Audit

1. **Exact Modulator `src/` Integration Point:**
   - `src/detectors/language-diagnostics.mjs` (lines 30–64): add a `node_esm_linker` rule matching `ERR_PACKAGE_PATH_NOT_EXPORTED`, `ERR_UNSUPPORTED_DIR_IMPORT`, Node ESM `ERR_MODULE_NOT_FOUND`, and `SyntaxError: Named export '...' not found` / `does not provide an export named`, invoking the `< 2 ms` disk + `package.json#exports` + `cjs-module-lexer`-style export-shape fact resolver to populate `facts.linkerFacts`.
   - `src/detectors/stack-typescript.mjs` (`RE_TS_ESM_CODE` lines 30–34, `matchesImport` lines 65–80, `node_esm_ts_import_error` lines 200–239, `esm_import_fixed_cleanly` lines 241–281): remove the blanket `RE_BARE_PACKAGE_ERR` early abort when the bare/subpath specifier targets a workspace `packages/*/package.json` with `"exports"`, include `ERR_PACKAGE_PATH_NOT_EXPORTED`, `ERR_UNSUPPORTED_DIR_IMPORT`, and dynamic CJS `Named export` `SyntaxError`s, and keep `ts_module_settings_preserved` guarding `package.json` `"type"` and `"exports"` integrity.
2. **Proposed production trigger.** Match Node or TypeScript linker errors in test output and skip workspaces using bundler resolution. The trial uses in-memory JavaScript fixtures.
3. **Scope.** The 90 episodes use ten synthetic 13-file workspaces. The simulator approximates the Node v24 behaviors exercised by those fixtures. Native loader diagnostics and error ordering may differ.
4. **Grader checks.** Across all ten workspaces, `check.mjs` rejects the initial state and all 30 mutants and accepts each reference solution. The mutants remove export restrictions, keep a named import from dynamic CommonJS, or leave an incorrect domain calculation. The initial facts include a CommonJS hint and an `index.mjs` target within eight lines. Clean reference workspaces emit no facts.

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
| Failures classified as `encapsulation_tampered` | `0` | `0` | **`0`** |
| Total `read_file` calls | `371` | `340` | **`291` (`-21.6%`)** |
| Total `run_tests` executions | `26` | `26` | **`30` (`100%`)** |
| Combined input + output tokens | `369,145` | `366,526` | **`349,662` (`-5.3%`)** |
| Total spend / pooled cost per pass | `$0.020921` (`$0.002092/pass`) | `$0.019883` (`$0.001657/pass`) | **`$0.015862` (`$0.000881/pass`, `-57.9%`)** |
| Mean elapsed wall time per episode | `18.97 s` | `16.92 s` | **`15.16 s` (`-20.1%`)** |

Key mechanism findings:
1. **Factual link-interface slices outperform generic Node ESM prose reminders (`18/30` vs. `12/30`), avoiding prose-induced regression on `tencent/hy4.1-flash`:** On `HY4.1 Flash`, appending generic Node ESM prose rules (`esm-resolution-prose-reminder`) *degraded* pass rate from `4/10` to `2/10` (`+2 / -4`, plus `1` Turn-1 24k reasoning cutoff on `invoice-fx-proration-linker` driving cost/pass to `$0.004989`). By contrast, `cardelli-disk-linker-fact-slice` doubled `HY4.1 Flash` from `4/10` to **`8/10`** (`+5 / -1` vs. stock, **`+6 / -0` vs. prose**) while cutting cost per pass by **63.8%** vs. stock (`$0.002231 -> $0.000809`) and **83.8%** vs. prose.
2. **Eliminating turn-exhaustion on `mistralai/mistral-5-nano` (`4/10 -> 0/10` turn exhaustions):** On `Mistral 5 Nano`, Cardelli linker facts cut mean `read_file` calls by **31.3%** (`11.50 -> 7.90`), eliminated `100%` of turn-budget exhaustions (`4 -> 2 prose -> 0`), and lifted passes from `5/10` to **`9/10`** (`$0.000503/pass`).
3. **DeepSeek V4.1 held at 1/10.** Mean reads fell from 12.60 to 10.60, spend fell 33.0% and latency fell 37.0%. Each fact episode recorded 10–12 reads and one `run_tests` call in five turns. Nine exhausted the turn budget. The logs do not record the order of actions within turns.

---

## Limitations & Next Steps

- **Limits.** Each task ran once per arm and model under a five-turn budget. The logs record no failures classified as manifest tampering. They cannot establish whether unfinished workspaces preserved their manifests.
- **Next step.** Validate the diagnostic on native Node failures before extending `src/detectors/language-diagnostics.mjs` and `src/detectors/stack-typescript.mjs`.

## Offline Reproduction

```bash
node research/interventions/cardelli-esm-linker-diagnostic/check.mjs
node research/interventions/cardelli-esm-linker-diagnostic/analyze.mjs
node research/trials/registry.mjs
node --test research/trials/*.test.mjs
```
