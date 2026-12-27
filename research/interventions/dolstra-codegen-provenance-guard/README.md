# Dolstra Build-Derivation Codegen Provenance Guard

## 1. What failure did you observe, and where is the evidence?

In repositories containing compiled or generated source artifacts (JSON-Schema validators, OpenAPI fetch bindings, RPC wire codecs, RBAC policy matrices, state-machine transition tables, error catalogs, CLI flag schemas, route manifests, event serializers, and SQL query bindings), builders debugging a failing stack frame routinely patch the generated module directly, pass `npm test` (which runs fast unit tests without re-running codegen), and call `finish` — only for CI regeneration (`npm run <codegen> && git diff --exit-code && npm test`) to clobber the hand-edited file.

In [the 90-episode multi-turn trial](trials/multifile-codegen-derivation-provenance-guard/result.json) across ten 13-file Node.js ESM repositories (`<= 6` turns), `mistralai/mistral-5-nano` under the unguarded baseline passed only **1 of 10** tasks, calling `finish` with **7 clobbered hand-edits to generated artifacts** (`clobberedHandEditFails = 7/10`), while `deepseek/deepseek-v4.1-flash-1214` passed **0 of 10** (`4/10` clobbered hand-edits, attempting codegen on only `2/10` tasks).

The trial used the behavior before Pi added its [generated-artifact guard](../../../src/adapters/pi/codegen-provenance.mjs). At that point the following checks covered specific generators.
- `src/adapters/openapi-signals.mjs` checked TypeScript files in `.openapi-generator/FILES`. The Go and Prisma checks in `src/adapters/stack-signals.mjs` also left the trial’s local Node.js generators uncovered.
- Even when `packs/stack/openapi/pack.json` (line 27) fires, it emits ungrounded ownership prose (`"Regeneration can overwrite this OpenAPI client edit. Trace the change to its owner..."`), naming neither the upstream authoritative schema/template paths nor the workspace generator command.

## 2. Which concept might explain the failure?

- **Eelco Dolstra (2004),** *"The Purely Functional Software Deployment Model"* (PhD thesis, Utrecht University; Nix store derivation provenance) & **Stuart I. Feldman (1979),** *"Make — A Program for Maintaining Computer Programs,"* *Software: Practice and Experience* 9(4):255–265 — formalize build artifacts as pure derived outputs $t = f(s_1, \dots, s_k)$ of an executable derivation graph. Mutating target $t$ directly violates derivation soundness; a valid persistent update requires inverting the derivation edge $t \leftarrow (f, \{s_i\})$ to edit upstream prerequisites $\{s_i\}$ (or generator $f$) and re-evaluating $f$.

**Analogy vs. evidence:** Deterministically inverting `package.json#scripts` and local generator entrypoints (`writeFileSync` targets $\leftarrow$ `readFileSync` / `import` prerequisites) in `< 2 ms` is a static build-graph operation, not a proof that agents will complete upstream edits and regeneration within a bounded turn budget. Paired multi-turn execution against both stock unguarded editing and a matched-trigger prose ownership reminder (`packs/stack/openapi/pack.json:27`) tests whether explicit inverse-derivation provenance improves regeneration-clean pass rates.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

Every episode starts at the same post-failure investigation checkpoint in an isolated 13-file Node.js ESM repository (`package.json`, `definitions/<domain>/<spec>.json`, `definitions/<domain>/shared-defaults.json`, `scripts/<generator>.mjs`, `scripts/repo-health.mjs`, `src/contracts/<target>.mjs`, `src/contracts/index.mjs`, `src/domain/types.mjs`, `src/domain/errors.mjs`, `src/services/<service>.mjs`, `src/services/audit-trail.mjs`, `src/app.mjs`, `test/unit.test.mjs`) and runs up to **6 multi-turn JSON tool-calling turns** (`list_files`, `read_file`, `grep_files`, `edit_file`, `write_file`, `run_tests`, `run_command`, `finish`, `1–5` JSON action objects/turn, zero XML tags) at `effort: "low"`, `temperature: 0`, `maxTokens: 24000`.

- **`stock-no-universal-codegen-guard` (`primary[0]`)** returns the usual edit acknowledgement without a generated-file advisory.
- **`shipped-prose-codegen-ownership-tell` (`$0-LLM` matched-trigger active control modeled on `packs/stack/openapi/pack.json:27`):** Fires on the exact same `resolveCodegenProvenance` trigger whenever `edit_file`/`write_file` mutates a generated target, returning `"Regeneration can overwrite this generated file edit. Trace the change to its authoritative source or generator, run the approved generation workflow, and verify affected consumers."`
- **`dolstra-derivation-provenance-slice` (`primary[1]`, `$0-LLM` `< 2 ms` deterministic host mechanism):** Fires on the exact same trigger (`resolveCodegenProvenance`, in `runtime.mjs`, leading 40-line generated comment banner OR `writeFileSync` target of a `package.json#scripts` generator command) and appends a 4-line provenance slice naming `[Generated Artifact Edited]`, resolved `Upstream Authoritative Source(s)`, and `Generator Command: npm run <script> (node scripts/<generator>.mjs)`. Emits **zero** warnings (`0` bytes) when editing authoritative schemas, generator scripts, or handwritten modules.

Everything else — 13-file repository contents, JSON tool schemas, model pins, and CI grader running actual Node.js regeneration + drift check + `test/unit.test.mjs` + hidden integration audit — stays fixed.

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Prediction:** Naming exact upstream prerequisites and the `npm run <generator>` command at the moment a builder touches a generated artifact should eliminate clobbered hand-edits, push generator execution near `100%`, and yield `>= 2` net valid gains over stock on routes prone to hand-patching generated code while beating generic ownership prose.
- **Nearby reversal regime (where it can cause harm):**
  1. **Stale `@generated` banners after manual takeover / one-time scaffolding:** If a team scaffolded a module once (`Code generated by create-app`) and later deleted or decoupled the generator to maintain the file by hand, redirecting edits to an obsolete script causes destructive clobbering.
  2. **Externally vendored generated bindings:** When bindings are pushed from another repository or remote schema registry with no local generator script in `package.json#scripts`, `resolveCodegenProvenance` must fall back to ownership prose rather than guessing an unverified build script.

---

## v2 Runtime Transfer Gate Audit

1. **The original transfer proposal** targeted the following components.
   - `src/adapters/openapi-signals.mjs` (lines 81–126) & `src/adapters/stack-signals.mjs` (`hasGeneratedHeader` lines 59–69, `checks` lines 139–153): add a universal `generated-artifact-edit` check scanning the top-40-line leading comment region (`@generated`, `AUTO-GENERATED`, `Code generated by`, `auto-generated by`, `DO NOT EDIT`) and nearest `package.json#scripts` generator write targets, populating `facts.generated_target`, `facts.upstream_sources`, and `facts.generator_command`.
   - `packs/stack/openapi/pack.json` (lines 10–35) / `packs/universal/pack.json`: surface the resolved 4-line provenance slice when local derivation facts resolve, falling back to the existing ownership prose when no local generator script matches.
   - `src/config/family-policy.mjs`: enable on builder routes prone to direct generated-file edits (`mistral`, `deepseek`), keeping zero overhead on routes that never edit generated outputs.
2. **100% Repo-Agnostic Observable Trigger:** Standard `tool_result` on `edit` / `write` modifying a non-test checkout file matching a leading 40-line generated comment marker or `package.json#scripts` generator `writeFileSync` target (`< 2 ms`, `$0` LLM cost).
3. **Multi-File / Multi-Turn Realism:** Evaluated across **10 synthetic 13-file Node.js ESM repositories** spanning 10 distinct codegen architectures (`90` live multi-turn JSON tool-calling episodes executing real `node scripts/<generator>.mjs` child processes in isolated checkouts).
4. **3-Mutant (+ Test-Tamper) Grader Audit (`check.mjs`):** `check.mjs` deterministically verifies across all 10 workspaces that (a) initial repositories fail (`10/10`), (b) regeneration-clean reference solutions pass (`10/10`), (c) all **40 mutants** (`4` per task: hand-patched generated file clobbered on CI codegen, upstream spec edited without running codegen, partial upstream spec edit regenerated cleanly with behavioral regression, and `test/unit.test.mjs` tampering) fail (`0%`), and (d) `resolveCodegenProvenance` resolves exact upstream sources + generator commands with `0` false positives on authoritative specs, generator scripts, and handwritten services (`10/10`).

---

## Trial Results: `multifile-codegen-derivation-provenance-guard`

- **Pre-registered `planHash`:** `ba5767739c780cbc2ee94744d455a537526579263e6821f3c65c428756dfd387`
- **Cohort & Pins:** `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`), `mistralai/mistral-5-nano` (`mistral/contributor`), `tencent/hy4.1-flash` (`tencent/fp8`), all at `effort: "low"`, `maxTokens: 24000`, `allow_fallbacks: false`
- **Total Spend:** `$0.048005` across `90` multi-turn episodes (`budgetUsd: 0.30`)

### Paired Multi-Turn Outcomes (`10` 13-File Codegen Repositories x `3` Arms x `3` Pinned Endpoints)

| Model (`pin`, `effort: low`) | `stock-no-universal-codegen-guard` (`primary[0]`) | `shipped-prose-codegen-ownership-tell` | `dolstra-derivation-provenance-slice` (`primary[1]`) | Paired Valid Gains / Losses (`dolstra` vs `stock` \| vs `prose`) | Clobbered Hand-Edits (`stock` -> `prose` -> `dolstra`) | Codegen Attempted (`stock` -> `prose` -> `dolstra`) | $\Delta$ USD / Attempt & $\Delta$ Mean Latency (`dolstra - stock`) | Arm USD (`stock` / `prose` / `dolstra`) | Decision |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `0/10` (`FFFFFFFFFF`) | `0/10` (`FFFFFFFFFF`) | `1/10` (`FPFFFFFFFF`) | `+1 / -0` \| `+1 / -0` | **`4 -> 0 -> 0`** | **`2/10 -> 9/10 -> 10/10`** | `+$0.00003` / `+577 ms` | `$0.00310` / `$0.00383` / `$0.00344` | **`hold`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `1/10` (`FFFFFPFFFF`) | `3/10` (`FFPFFPFPFF`) | **`5/10`** (`PPFFFPFPFP`) | **`+4 / -0`** \| **`+3 / -1`** | **`7 -> 1 -> 0`** | **`3/10 -> 9/10 -> 10/10`** | `+$0.00025` / `+2,935 ms` *(cost/pass **`-63.9%`**)* | `$0.00308` / `$0.00540` / `$0.00557` | **`advance`** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `9/10` (`PPPPPPFPPP`) | `10/10` (`PPPPPPPPPP`) | `7/10` (`PPPPPCCFPP`, 2 cutoffs) | `+0 / -2` \| `+0 / -3` | `0 -> 0 -> 0` | `10/10 -> 10/10 -> 8/10` | `+$0.00064` / `+9,502 ms` | `$0.00595` / `$0.00531` / `$0.01231` | **`retire`** |
| **Pooled (`90` episodes)** | **`10/30` (`33.3%`)** | **`13/30` (`43.3%`)** | **`13/30` (`43.3%`)** | **`+5 / -2` valid \| `+4 / -4` valid** | **`11 -> 1 -> 0` (`-100%`)** | **`15/30 -> 28/30 -> 28/30`** | `+$0.00031` / `+4,338 ms` | `$0.01214` / `$0.01455` / `$0.02132` | **`1 advance, 1 hold, 1 retire`** |

**HY4.1 Flash.** Matching [observations](trials/multifile-codegen-derivation-provenance-guard/observations.json) by task shows two losses against stock. The error catalog went from pass to cutoff and the route table from pass to turn exhaustion. The other cutoff, on CLI flags, was already a failure under stock. All three Dolstra episodes recorded zero generated-file edits and zero advisories. The recorded token counts differ between arms, and the logs cannot establish the cause of the losses. The registered decision remains `retire`.

### Codegen Clobber & Derivation-Pivot Telemetry (`30` Episodes / Arm)

| Measurement (`30` episodes / arm) | `stock-no-universal-codegen-guard` | `shipped-prose-codegen-ownership-tell` | `dolstra-derivation-provenance-slice` |
| :--- | ---: | ---: | ---: |
| Regeneration-clean full passes (`P`) | `10` (`1/20` on DeepSeek+Mistral) | `13` (`3/20` on DeepSeek+Mistral) | **`13` (`6/20` on DeepSeek+Mistral, `6x` stock / `2x` prose)** |
| Clobbered hand-edits (`codegen_clobbered_hand_edit`) | **`11` (`36.7%`)** | `1` (`3.3%`) | **`0` (`0.0%` — `100%` eliminated)** |
| Episodes editing a generated target (`generatedFileEdits > 0`) | `16` | `15` | `15` |
| Episodes with a codegen attempt (`codegenRuns > 0`) | `15` (`5/20` on DeepSeek+Mistral) | `28` (`18/20` on DeepSeek+Mistral) | **`28` (`20/20 = 100%` on DeepSeek+Mistral)** |
| Turn-budget exhaustions (`<= 6` turns) | `9` | `16` | `15` |
| Length cutoffs (`C`, all at `provenanceWarnings === 0`) | `0` | `0` | `2` |
| Protected test/manifest tampering | `0` | `0` | `0` |

`codegenRuns` counts commands that match a generator name or command before execution. A positive count establishes an attempt. The grader independently checks regeneration and behavior.

- Mistral 5 Nano passed 1/10 under stock, 3/10 with prose and 5/10 with provenance. Cost per pass fell from $0.003085 to $0.001801 and $0.001113 respectively. The grader recorded seven clobbered edits under stock, one with prose and none with provenance.
- DeepSeek attempted codegen on 2/10 stock tasks and 10/10 provenance tasks. Nine provenance episodes exhausted the turn budget. The remaining episode passed.

---

## Limitations & Next Steps

Each model ran each task once per arm with a six-turn limit. The single repeat leaves uncertainty about how often the observed gains and losses will recur.

A follow-up can compare the current Pi guard against the historical baseline on fresh tasks and check the cost of advisories by route.

The offline checks run repository fixtures with restricted Node permissions. Run the entire harness in a disposable sandbox without credentials or network access before supplying any untrusted code. [Node permissions](https://nodejs.org/docs/latest-v22.x/api/permissions.html) alone cannot isolate hostile programs.

## Offline Reproduction

```bash
node research/interventions/dolstra-codegen-provenance-guard/check.mjs
node research/interventions/dolstra-codegen-provenance-guard/analyze.mjs
node research/trials/registry.mjs
node --test research/trials/*.test.mjs
```
