# Fielding URI-Template HTTP Route-to-Consumer Contract Guard (`fielding-http-route-consumer-guard`)

## 1. What failure did you observe, and where is the evidence?

In multi-package full-stack repositories (`services/api/routes/*.mjs`, `packages/sdk/*-client.mjs`, `services/bff/loaders/*.mjs`), server HTTP route handlers and client/BFF request callers share **zero ESM `import` edges** and **zero exact URL string literals** in the trial fixtures. The frozen controls simulate a plain edit acknowledgment and an OpenAPI-style notice on the same trigger as the prototype. Current Pi includes an HTTP consumer guard from [#647](https://github.com/PathGuided/modulator/pull/647). Measuring gains against that implementation would require a separate comparison.

1. **Invisible to Symbol/Import Post-Edit Guards (`src/adapters/pi/pi-hooks.mjs:1596-1675`):**
   The symbol-based post-`edit` guards (export signature headers, Liskov return-object record width, async function-color infection, JSON wire-serialization replacer sinks) traverses static ESM `import` / symbol references. Because `packages/sdk/*` and `services/bff/loaders/*` invoke the API over HTTP (the fixtures use `httpRequest`), zero symbol or `import` edges connect `services/api/routes/*` to SDK or BFF consumers.
2. **OpenAPI-File-Only Trigger & Parameterized URI Mismatch (`src/adapters/openapi-signals.mjs:90-126` & `packs/stack/openapi/pack.json:36-61`):**
   Modulator's shipped `openapi-input-edit` rule fires *only* when an agent edits an OpenAPI YAML/JSON specification or `@ApiProperty` decorator—never when editing raw HTTP route modules—and emits only generic prose. Even when an agent tries to grep for callers, server routes declare parameterized templates (`'/v1/projects/:projectId/webhooks/:hookId/rotate'`, `'/api/clusters/:clusterId/indices/:indexName/health'`) whereas SDK and BFF modules interpolate runtime expressions (`` `${baseUrl}/v1/projects/${projId}/webhooks/${webhookId}/rotate` ``), so literal path greps return `0` hits.
   In Trial 2 (`multifile-unprompted-http-route-consumer-tunnel-vision`), across 30 realistic endpoint-contract tickets on 14-file full-stack workspaces, `stock-edit-hook` passed isolated route unit tests on **`27/30` (`90.0%`)** builds (`10/10` on `DeepSeek`, `10/10` on `Mistral`, `7/10` on `HY4.1`) and immediately called `finish`, achieving only **`4/30` (`13.3%`)** end-to-end HTTP wire consistency (`0/10` on `Mistral` with `0/20` consumers migrated!).

## 2. Which concept might explain the failure?

- **Source:** Roy T. Fielding (2000), *"Architectural Styles and the Design of Network-based Software Architectures"*, Ph.D. Dissertation, University of California, Irvine, Chapter 5 (*Representational State Transfer [REST]* — Uniform Interface & Resource Identifier Decoupling, [ics.uci.edu/~fielding/pubs/dissertation/rest_arch_style.htm](https://ics.uci.edu/~fielding/pubs/dissertation/rest_arch_style.htm)), together with **RFC 6570 URI Template** structural path-segment equivalence.
- **Analogy vs. Evidence:** REST deliberately decouples producers and consumers behind a Uniform Interface keyed by `(HTTP Method, URI Resource Template, Representation Media/Schema)` rather than programming-language module imports. Canonicalizing dynamic URI path segments (`:param`, `{param}`, `${expr}`) to `*` per path segment turns decoupled producer/consumer URLs into an exact `$0-LLM` (`< 2ms`) relational join key `('POST', '/v1/projects/*/webhooks/*/rotate')`. That architectural mapping is an analogy until tested prospectively; the two paired 90-episode trials below provide the direct causal evidence.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

- **Moment & Trigger:** Post-`edit_file` hook (`http-route-guard.mjs`, `< 2ms`, `$0-LLM`) comparing the edited file against `HEAD`. Fires ONLY when an edited HTTP server route module alters its HTTP wire contract — success HTTP status code (`200 -> 201 | 202`), response `body` keys or envelope nesting (`body.data` / `body.payload`), newly required `req.query.*` / `req.body.*` fields, or string-to-object error envelope (`error: { code, ... }`) — AND at least one non-test client/BFF HTTP call site matching `(METHOD, normalizedPathTemplate)` remains unadapted (deduplicated per `(editedPath, routeSignature)`, `<= 4` deliveries/session).
- **Arms Compared (fixed model routes, `reasoning.effort = "low"`, `temperature = 0.2`, `maxTokens = 24000`, identical 14-file workspaces and graders):**
  1. `stock-edit-hook` (`primary[0]`): Simulated plain `edit_file` acknowledgment (`Applied edit in <path>.`).
  2. `shipped-openapi-consumer-prose` (matched-trigger active control): Fires on the exact same HTTP contract delta trigger and appends generic OpenAPI-pack prose (*"This edit modifies an HTTP endpoint contract (status code, request parameters, or response payload fields). Check client/SDK callers and BFF consumers across the workspace so HTTP wire contracts remain aligned."*).
  3. `fielding-route-template-consumer-slice` (`primary[1]`): Appends a compact `[Modulator: HTTP Route Consumer Contract Guard]` block naming `(METHOD, normalizedTemplate)` and exact 4-line code slices (`file:line`) of each unadapted SDK and BFF consumer (with `0` false positives on sibling endpoints under the same resource prefix).

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Prediction:** On realistic endpoint-scoped contract tickets where isolated route unit tests turn `100%` green after editing the route handler, `fielding-route-template-consumer-slice` will cure Green-Route-Unit-Test Tunnel Vision and substantially outperform both `stock-edit-hook` and `shipped-openapi-consumer-prose` (eliminating multi-turn partial-URL grepping and half-migrated SDK/BFF splits) at lower cost per pass.
- **Harm Boundary & Prompt-Spoiler Interaction:**
  - When user tickets *already* explicitly instruct `"keeping workspace HTTP consumers consistent"` (Trial 1), frontier-like tool batchers (`DeepSeek V4.1` `10/10`, `Mistral 5 Nano` `7/10 -> 8/10`) grep for consumers *before* editing the route, making post-edit advisories largely redundant (`hold`), while exposing unconstrained `list_dir` alongside broad workspace-audit phrasing causes `HY4.1 Flash` to burn `6.30` `list_dir` calls across a 6-turn cap.
  - Dynamically constructed URL paths assembled via opaque runtime string helpers (rather than route strings or template literals) or reverse-proxy prefix rewrites (`/public/v1/* -> /internal/*`) could miss normalization unless prefix aliases are stripped.

---

## Mandatory v2 Multi-File Transfer Gate

1. **Current Modulator Integration:**
   - `src/adapters/pi/pi-hooks.mjs` calls the shipped HTTP route consumer guard after edits, complementing the ESM symbol guards.
2. **100% Repo-Agnostic Observable Trigger:**
   - Post-`edit` diff of server route modules (`router.<method>("...")`, `app.<method>("...")`, `ROUTE_SPEC`) changing HTTP status codes, JSON response keys/envelopes, or `req.query` / `req.body` guards, joined via canonical `(METHOD, '/seg/*')` URI-template normalization against workspace `httpRequest` or `client`/`apiClient` method calls with literal or template-literal paths.
3. **Multi-File / Multi-Turn Realism:**
   - Evaluated across 10 disjoint **14-file full-stack Node.js ESM workspaces** (`services/api/routes/*` target + sibling route, `services/api/router.mjs`, `packages/sdk/transport.mjs` + domain SDK client, `services/bff/loaders/*` target + sibling loader, config/middleware modules, and protected `tests/*.unit.mjs`), explicitly verified to have **zero ESM `import` edges** between `services/api/*` and `packages/sdk/*` or `services/bff/*`.
4. **3-Mutant Grader Audit (`check.mjs`):**
   - Verified offline across both trials (`10/10` reference patches pass `100%`; test tampering fails `0%`; `30/30` partial/buggy multi-file mutants pass isolated route unit tests `100%` yet fail end-to-end HTTP wire verification `0%`; `20/20` unadapted SDK+BFF consumers detected with `0/10` sibling-route false positives and `0` residual warnings post-migration).

---

## Prospective Empirical Results

### Trial 1: `multifile-http-route-template-consumer-slice` (Explicitly Consumer-Prompted Ticket Baseline)
- **Frozen `planHash`:** `e9c9f966e901eff26d763d8b9aa31a1de19082b793876173941ee1007865570c`
- **Scratch Disjoint Calibration (2 disjoint tasks $\times$ 3 models):** `3/6` (`50.0%`), `0` cutoffs (`$0.00213`).
- **Total Spend:** `$0.0308` across `90` episodes (`<= $0.25` budget).

| Model (Pinned Provider) | `stock-edit-hook` | `shipped-openapi-consumer-prose` | `fielding-route-template-consumer-slice` | Consumer Files Edited (`stock -> prose -> slice`) | Verdict |
| :--- | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`Pareto Inference`) | `10/10` (`$0.00351`) | `10/10` (`$0.00337`) | `10/10` (`$0.00328`) | `20/20 -> 20/20 -> 20/20` | **`hold`** |
| `mistralai/mistral-5-nano` (`Mistral`) | `7/10` (`$0.00295`) | `7/10` (`$0.00304`) | `8/10` (`$0.00302`) | `18/20 -> 20/20 -> 20/20` | **`hold`** |
| `tencent/hy4.1-flash` (`Tencent`) | `0/10` (`$0.00476`)* | `1/10` (`$0.00192`)* | `0/10` (`$0.00493`)* | `0/20 -> 2/20 -> 0/20` | **`hold`** |
| **Total (`90` episodes)** | **`17/30`** (`$0.01122`) | **`18/30`** (`$0.00833`) | **`18/30`** (`$0.01123`) | **`38/60 -> 42/60 -> 40/60`** | **`0A / 3H / 0R`** |

*\*Diagnostic insight from Trial 1:* Including the clause `", keeping workspace HTTP consumers consistent"` directly in every user ticket caused `DeepSeek V4.1` (`2.20` greps/episode, `10/10` stock) and `Mistral 5 Nano` (`1.47` greps/episode, `18/20` consumers migrated on stock, `20/20` on prose/slice) to audit HTTP consumers *before* editing the route, while causing `HY4.1 Flash` to spend `6.30` `list_dir` calls per 6-turn episode browsing directories before reaching `edit_file` (`edRoute = 2/10`). Trial 2 removed the user-prompt consumer-audit spoiler (matching standard endpoint tickets and our calibration toolset) to isolate unprompted Green-Route-Unit-Test Tunnel Vision.

---

### Trial 2: `multifile-unprompted-http-route-consumer-tunnel-vision` (Unprompted Endpoint Tickets — Unanimous 3-for-3 `ADVANCE`)
- **Frozen `planHash`:** `43821c0bf4c0b6e1d62cc4e9d7b2c3e08ff513e2444c026d861c6d31b78f53fe`
- **Scratch Disjoint Calibration (2 disjoint tasks $\times$ 3 models):** `1/6` (`16.7%` E2E wire pass vs `6/6 = 100%` isolated route unit test green!), `0` cutoffs (`$0.00143`).
- **Total Spend:** `$0.0239` across `90` episodes (`<= $0.20` budget).

| Model (Pinned Provider) | `stock-edit-hook` (`primary[0]`) | `shipped-openapi-consumer-prose` (Active Control) | `fielding-route-template-consumer-slice` (`primary[1]`) | Route Unit Green vs Consumer Files Edited (`stock -> prose -> slice`) | `grep_files` Calls (`prose -> slice`) | Cost / Pass vs Prose | Verdict |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`Pareto Inference`) | `3/10` (`$0.00216`, `$0.00072`/P) | `8/10` (`$0.00341`, `$0.00043`/P) | **`10/10`** (`$0.00314`, **`$0.00031`/P**, `+7G / 0L`) | Route green `10->10->10`; Consumer files edited `6/20 -> 18/20 -> 20/20` | `15 -> 7` (**`-53.3%`**) | **`0.74x` (`-26.4%`)** | **`advance`** |
| `mistralai/mistral-5-nano` (`Mistral`) | `0/10` (`$0.00136`, `N/A`) | `7/10` (`$0.00330`, `$0.00047`/P) | **`9/10`** (`$0.00302`, **`$0.00034`/P**, `+9G / 0L`) | Route green `10->10->10`; Consumer files edited `0/20 -> 18/20 -> 18/20` | `11 -> 4` (**`-63.6%`**) | **`0.71x` (`-28.9%`)** | **`advance`** |
| `tencent/hy4.1-flash` (`Tencent`) | `1/10` (`$0.00193`, `$0.00193`/P) | `4/10` (`$0.00246`, `$0.00061`/P) | **`8/10`** (`$0.00313`, **`$0.00039`/P**, `+7G / 0L`) | Route green `7->8->9`; Consumer files edited `2/20 -> 8/20 -> 16/20` | `33 -> 28` (**`-15.2%`**) | **`0.64x` (`-36.4%`)** | **`advance`** |
| **Total (`90` episodes)** | **`4/30` (`13.3%`)** (`$0.00545`) | **`19/30` (`63.3%`)** (`$0.00917`) | **`27/30` (`90.0%`)** (`$0.00929`, **`+23G / 0L`**) | **Consumer files edited `8/60 -> 44/60 -> 54/60` (`0/90` sibling edits)** | **`59 -> 39` (`-33.9%`)** | **`0.71x` (`-28.6%`)** | **`3 ADVANCE / 0 HOLD / 0 RETIRE`** |

### Key Mechanistic Findings
1. **Unanimous 3-for-3 `ADVANCE` Across Zero-Import HTTP Wire Boundaries (`4/30 -> 19/30 prose -> 27/30`, `0` Losses):** On standard endpoint-contract tickets without user-prompt consumer-audit spoilers, agents under `stock-edit-hook` turned route unit tests green on `27/30` (`90.0%`) builds and immediately called `finish`, editing only `8/60` decoupled SDK and BFF consumer files (`4/30 = 13.3%` E2E pass). Canonical `(METHOD, '/seg/*')` URI-template consumer slicing multiplied end-to-end HTTP wire accuracy **`6.75x` (`4/30 -> 27/30 = 90.0%`)** with **`+23` gains and `0` losses** across all 30 paired builds and **`0/90`** accidental edits to sibling endpoints.
2. **URI-Template Slicing Outperforms Matched-Trigger OpenAPI Prose for Each Model at `-26%` to `-36%` Lower Cost/Pass:** Because `:param` server routes and `` `${id}` `` client template URLs share no literal URL substring, generic prose (`shipped-openapi-consumer-prose`) forced `59` exploratory `grep_files` calls and still stalled at `19/30` (`8/10` `DeepSeek`, `7/10` `Mistral`, `4/10` `HY4.1`). Injecting the exact 4-line consumer slices cut `grep_files` calls `-33.9%` (`59 -> 39`), reduced absolute total spend on `DeepSeek` (`$0.00341 -> $0.00314`) and `Mistral` (`$0.00330 -> $0.00302`), doubled `HY4.1 Flash` pass rate over prose (`4/10 -> 8/10`), and lowered cost/pass by **`-26.4%`** (`DeepSeek`), **`-28.9%`** (`Mistral`), and **`-36.4%`** (`HY4.1`) relative to the matched-trigger prose active control.

## Limitations & Offline Reproduction

- **Limitations:** Static URI-template extraction targets string/template-literal server route declarations and client HTTP calls; programmatic URL builders assembling path segments dynamically at runtime or external API gateways rewriting path prefixes require route-prefix configuration.
- The original multi-turn runner and exact production baseline revision are absent from the study artifacts. These commands check the committed fixtures and rescore stored observations. Replaying the original episodes or establishing production parity would require the runner and baseline.
- **Offline Verification Commands:**
  ```bash
  node research/interventions/fielding-http-route-consumer-guard/check.mjs
  node research/interventions/fielding-http-route-consumer-guard/analyze.mjs
  node research/trials/registry.mjs
  ```
