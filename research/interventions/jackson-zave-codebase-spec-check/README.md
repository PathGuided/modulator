# Jackson-Zave Codebase-Grounded Specification Ambiguity Check

## 1. What failure did you observe, and where is the evidence?

In `src/cli/check-spec.mjs` (`buildAmbiguityPrompt`, lines 74–88; `queryModelForAmbiguities`, lines 207–255), `modulator check-spec` runs its pre-build specification ambiguity inspection in a completely empty temporary directory (`mkdtempSync(join(tmpdir(), 'modulator-check-spec-'))`, line 210) with `--no-tools --no-context-files` (lines 217–218), passing **only `<specification>${specText}</specification>`**:
1. **Blindness to `W ∩ S` Spec-vs-Codebase Interface Collisions:** When a feature specification targets an existing multi-file repository, the highest-impact ambiguities reside at the shared boundary between the specification and existing codebase contracts—for example, whether *"reverse platform fees"* claws back non-refundable `CARD_NETWORK_PASSTHROUGH_CENTS` or only `PLATFORM_COMMISSION_BPS`, whether *"reject with shortfall/waitlist/freeze"* returns a plain status object or throws the specific `Error` subclass caught via `instanceof` in existing middleware (`NegativeReserveRecoveryError`, `QuotaRejectionError`, `ChangeFreezeBlockedError`, `StockShortfallError`), or how multi-tier domain constants (`GLACIER_MIN_BILLABLE_BYTES`, `STERILIZATION_TURNOVER_MIN`, `UPLIFT_MAX_BPS`, `SHIFT_KINDS.PAID_PTO`, `DEFAULT_MIN_REMAINING_SHELF_DAYS`) interact with new rules. Under stock `vacuum-spec-only-check`, `check-spec` surfaced only **`15/48` (`31.3%`)** `W ∩ S` collisions across all three models (`4/16` on `DeepSeek V4.1`, `4/16` on `Mistral 5 Nano`, `7/16` on `HY4.1 Flash`), yielding an end-to-end 12-file build pass rate of just **`7/24` (`29.2%`)** (`1/8` on `DeepSeek`, `3/8` on `Mistral`, `3/8` on `HY4.1`).
2. **File-Path Names Alone Are Insufficient:** Passing the repository's 12 file paths (`repo-filetree-spec-check` active control) barely moved `W ∩ S` collision recall (`15/48` $\to$ `17/48`, `35.4%`) because module filenames (`src/contracts/fee-schedule.mjs`, `src/middleware/gateway-pipeline.mjs`) do not expose exported constant splits or `instanceof` catch clauses (`12/24 = 50.0%` build pass rate).

## 2. Which concept might explain the failure?

- **Michael Jackson & Pamela Zave (1995), ["Deriving Specifications from Requirements: An Ontology"](https://doi.org/10.1145/234426.234431), *RE '95 / ACM Transactions on Software Engineering and Methodology* 6(1):1–30** — Under the $W, S \vdash R$ proof obligation (where $W$ is the existing domain/repository world, $S$ is the new specification, and $R$ is the desired system behavior), specification soundness cannot be decided from $S$ in a vacuum: phenomena already uniquely constrained by $W$ are non-ambiguous (asking the author about them produces false alarms), whereas unstated interactions over shared phenomena $W \cap S$ admit incompatible implementations unless surfaced and settled before synthesis.
- *Analogy vs. evidence:* The Jackson-Zave $W, S \vdash R$ ontology motivates injecting a compact `$0-LLM` slice of exported repository contracts into `buildAmbiguityPrompt`; empirical evidence comes from 72 paired end-to-end (`check-spec` $\to$ deterministic author settlement $\to$ multi-turn 12-file build) pipelines below.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

- **What changes (`extractor.mjs` extending `buildAmbiguityPrompt` in `src/cli/check-spec.mjs` lines 74–88):** Before the single tool-less `check-spec` call (`maxItems = 3`):
  - `vacuum-spec-only-check` (`primary[0]`): exact `buildAmbiguityPrompt(specText, { maxItems: 3 })` from `src/cli/check-spec.mjs` (zero repository context).
  - `repo-filetree-spec-check` (active `$0-LLM` control): `buildAmbiguityPrompt` plus `<repository_files>` listing all 12 workspace file paths.
  - `jackson-zave-contract-grounded-check` (`primary[1]`): runs `$0-LLM` deterministic `extractRepositoryContracts(files, specText, { maxLines: 55 })` in `< 4ms`, injecting `<repository_contracts>` (`<= 55` lines of `@settled-convention` headers, exported constants/enums, `Error` subclass constructors, function signatures/return keys, and middleware `instanceof` catch boundaries ranked by lexical overlap with `specText`) and instructing `check-spec` to skip conventions already settled by `<repository_contracts>` while prioritizing `W ∩ S` spec-vs-codebase collisions.
- **What stays fixed:** Identical `parseAmbiguityList`, `resolveSettledAnswers`, and `prependSettledReadings` from `src/cli/check-spec.mjs` (lines 97–205); identical deterministic human-author responder (`simulateAuthorSettlement`, which answers a `W ∩ S` collision *only* if the surfaced item explicitly identifies that collision's phenomenon); identical 12-file Node.js ESM workspaces; identical multi-turn builder harness (`maxTurns = 8`, up to `6` actions/turn, `effort = 'low'`, `temperature = 0.2`, `maxTokens = 16384`); and full end-to-end billing (both the `check-spec` call and all builder turns charged to each cell's `usd` and `elapsedMs`).

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Prediction:** `jackson-zave-contract-grounded-check` dramatically lifts `W ∩ S` collision recall while suppressing settled-convention false alarms, translating directly into higher end-to-end multi-file build pass rates and lower total USD cost per pass across all three models.
- **Nearby harm / reversal regime:**
  1. **Compound-Clause Partial-Option Settlement (Observed on `gitops-canary-rollout-gatekeeper`):** When a `W ∩ S` collision spans a 3-way interaction (`(requestCount < MIN_CANARY_REQUEST_SAMPLE) × (fatalCrashLoop | sloBreach | healthy)`), `check-spec` may frame `reading_a` vs `reading_b` around only one slice (e.g., *"low sample with 0 errors"* or *"low sample with fatalCrashLoop"*). Replying with bare `"A"` or `"B"` copies that partial scenario verbatim into `## Settled readings`, leaving the adjacent sub-case (`10` requests, `1` non-fatal error) under-specified (`-1` loss on `gitops-canary-rollout-gatekeeper`). Requesting full partition predicates in `reading_a`/`reading_b` or supplying custom author text (`resolveSettledAnswers` custom branch, `src/cli/check-spec.mjs:162`) resolves this cleanly.
  2. **Greenfield Repositories:** When `src/` does not exist yet (`<repository_contracts>` is empty), `jackson-zave-contract-grounded-check` gracefully degenerates to `vacuum-spec-only-check`.

---

## Mandatory Modulator `src/` Transfer Gates

1. **Exact Modulator Integration Point:**
   - `src/cli/check-spec.mjs`:
     - `buildAmbiguityPrompt(specText, { maxItems, repositoryContracts })` (lines 74–88): accept optional `repositoryContracts` string (`<= 55` lines extracted by `extractRepositoryContracts`) and include `<repository_contracts>` + Jackson-Zave skip-settled / prioritize-`W ∩ S` instructions whenever non-empty.
     - `queryModelForAmbiguities` / `cmdCheckSpec` (lines 207–215, 290–355): scan `cwd` (or optional `--repo <dir>`, defaulting to `process.cwd()` when a project root exists) in `< 4ms` in Node.js before launching the isolated `--no-tools` `scratchDir` model call—preserving `check-spec`'s zero-tool security sandbox while grounding the prompt in real exported contracts.
2. **100% Repo-Agnostic Observable Trigger:**
   - Triggers automatically at `modulator check-spec` invocation whenever tracked source files exist in the target workspace, using purely lexical stem overlap between `specText` and top-level `export` / `instanceof` / `throw new` declarations.
3. **Multi-File / Multi-Turn Realism:**
   - Evaluated end-to-end across **8 disjoint 12-file Node.js ES Module (`.mjs`) repositories** (`72` complete two-stage `check-spec` $\to$ `<= 8`-turn batched builder pipelines).
4. **3-Mutant Grader Audit (`check.mjs`):**
   - `check.mjs` deterministically verifies `<repository_contracts>` extraction (`<= 55` lines), author-settlement isolation, baseline failure on all `8` workspaces, `100%` pass on all `8` multi-file `referencePatch` implementations, and **`24/24` rejections (`0%` pass)** across `3` realistic buggy multi-file `mutantPatches` per task.

---

## Trial Results: `trials/multifile-world-grounded-spec-ambiguity-settling/`

- **Design:** Prospective paired 3-arm end-to-end `check-spec` + multi-turn 12-file build study (`8` 12-file ESM repositories $\times$ `3` arms $\times$ `3` pinned OpenRouter endpoints = `72` end-to-end pipelines; `planHash = d0fb8da5ae7fde812bb2168e09dcb11bb0b7a649ad4e36979538d1b72e33de73`).
- **Total Spend:** **`$0.15275`** across all 72 end-to-end pipelines (`budgetUsd = $0.30`).

### Paired Per-Model End-TO-End `check-spec` $\to$ Multi-Turn Build Scorecard

| Model | Arm | End-to-End Build Pass (`8`) | Paired $\Delta$ vs Vacuum | `W ∩ S` Collisions Surfaced (`16`) | Settled False Alarms | Total USD | Cost / Pass | Mean Latency | Verdict |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` | `vacuum-spec-only-check` | `1/8` (`12.5%`) | — | `4/16` (`25.0%`) | `1` | `$0.015999` | `$0.01600` | `64.23s` | — |
| `deepseek/deepseek-v4.1-flash-1214` | `repo-filetree-spec-check` | `2/8` (`25.0%`) | `+1 / -0` | `5/16` (`31.3%`) | `0` | `$0.016024` | `$0.00801` | `63.07s` | — |
| `deepseek/deepseek-v4.1-flash-1214` | **`jackson-zave-contract-grounded-check`** | **`5/8` (`62.5%`)** | **`+5 / -1` (`+4`)** | **`16/16` (`100.0%`!)** | **`0`** | **`$0.012402`** | **`$0.00248` (`0.15x`!)** | **`44.64s` (`-30.5%`)** | **`advance`** |
| `mistralai/mistral-5-nano` | `vacuum-spec-only-check` | `3/8` (`37.5%`) | — | `4/16` (`25.0%`) | `0` | `$0.012211` | `$0.00407` | `28.88s` | — |
| `mistralai/mistral-5-nano` | `repo-filetree-spec-check` | `5/8` (`62.5%`) | `+3 / -1` | `6/16` (`37.5%`) | `2` | `$0.009501` | `$0.00190` | `22.01s` | — |
| `mistralai/mistral-5-nano` | **`jackson-zave-contract-grounded-check`** | **`7/8` (`87.5%`)** | **`+5 / -1` (`+4`)** | **`16/16` (`100.0%`!)** | **`1`** | **`$0.008287`** | **`$0.00118` (`0.29x`!)** | **`19.63s` (`-32.0%`)** | **`advance`** |
| `tencent/hy4.1-flash` | `vacuum-spec-only-check` | `3/8` (`37.5%`) | — | `7/16` (`43.8%`) | `3` | `$0.027204` | `$0.00907` | `136.86s` | — |
| `tencent/hy4.1-flash` | `repo-filetree-spec-check` | `5/8` (`62.5%`) | `+2 / -0` | `6/16` (`37.5%`) | `0` | `$0.024624` | `$0.00492` | `118.48s` | — |
| `tencent/hy4.1-flash` | **`jackson-zave-contract-grounded-check`** | **`6/8` (`75.0%`)** | **`+4 / -1` (`+3`)** | **`12/16` (`75.0%`)** | **`0`** | **`$0.026499`** | **`$0.00442` (`0.49x`!)** | **`124.31s` (`-9.2%`)** | **`advance`** |
| **Pooled Cohort (`24` pipelines / arm)** | `vacuum-spec-only-check` | `7/24` (`29.2%`) | — | `15/48` (`31.3%`) | `4` | `$0.055414` | `$0.00792` | `76.66s` | — |
| **Pooled Cohort (`24` pipelines / arm)** | `repo-filetree-spec-check` | `12/24` (`50.0%`) | `+6 / -1` | `17/48` (`35.4%`) | `2` | `$0.050149` | `$0.00418` | `67.85s` | — |
| **Pooled Cohort (`24` pipelines / arm)** | **`jackson-zave-contract-grounded-check`** | **`18/24` (`75.0%`)** | **`+14 / -3` (`+11`)** | **`44/48` (`91.7%`!)** | **`1`** | **`$0.047188`** | **`$0.00262` (`0.33x`!)** | **`62.86s` (`-18.0%`)** | **`3 advance`** |

### Key Scientific & Production Runtime Insights

1. **Triple `ADVANCE` (`3/3` Models) — `+45.8` Percentage-Point End-to-End Build Lift (`29.2% -> 75.0%`) at `0.33x` (`-66.9%`) Cost/Pass:**
   - Grounding `buildAmbiguityPrompt` in `<repository_contracts>` (`<= 55` lines, `$0-LLM`, `< 4ms`) strictly beat **both** stock `vacuum-spec-only-check` and `repo-filetree-spec-check` on every single endpoint:
     - `deepseek/deepseek-v4.1-flash-1214`: **`1/8 -> 5/8` (`5.0x` pass rate, `+5/-1`)** while cutting total spend by `-22.5%`, latency by `-30.5%`, and cost/pass by **`-84.5%`** (`$0.01600 -> $0.00248`; `-69.0%` vs `repo-filetree` `$0.00801`).
     - `mistralai/mistral-5-nano`: **`3/8 -> 7/8` (`+5/-1`)** while cutting total spend by `-32.1%`, latency by `-32.0%`, and cost/pass by **`-71.0%`** (`$0.00407 -> $0.00118`; `-37.9%` vs `repo-filetree` `$0.00190`).
     - `tencent/hy4.1-flash`: **`3/8 -> 6/8` (`+4/-1`)** while cutting cost/pass by **`-51.3%`** (`$0.00907 -> $0.00442`; `-10.2%` vs `repo-filetree` `$0.00492`).
2. **`100.0%` (`16/16`) `W ∩ S` Collision Recall on Both `DeepSeek V4.1` and `Mistral 5 Nano` (`91.7%` Pooled vs. `31.3%` Stock & `35.4%` File-Tree):**
   - Stock `check-spec` missed `68.7%` (`33/48`) of spec-vs-codebase collisions, and `repo-filetree-spec-check` missed `64.6%` (`31/48`), proving that knowing *file paths* does not reveal *contract collisions*. Injecting exported constants, signatures, and middleware `instanceof` catch clauses raised `W ∩ S` collision detection to **`16/16` (`100%`)** on `DeepSeek V4.1` and `Mistral 5 Nano` and **`12/16` (`75%`)** on `HY4.1 Flash`, while also reducing settled-convention false alarms by **`-75%`** (`4 -> 1`, and `3 -> 0` on `HY4.1 Flash`).
3. **Require Full Partition Predicates in `reading_a` / `reading_b` (`src/cli/check-spec.mjs:80–82`):**
   - All three models' sole `-1` loss occurred on `gitops-canary-rollout-gatekeeper`, where `check-spec` surfaced `2/2` collisions (`MIN_CANARY_REQUEST_SAMPLE = 50` and `ChangeFreezeBlockedError`), but framed `reading_a`/`reading_b` on a single point example (*"10 requests, 0 errors"* or *"10 requests, fatalCrashLoop=true"*), leaving *"10 requests, 1 non-fatal error"* unset when resolved via binary `"A"`/`"B"`. Adding one sentence in `buildAmbiguityPrompt` instructing `reading_a`/`reading_b` to state the **complete rule across boundary cases** rather than a single point output closes this gap directly.

## Limitations & Next Steps

- **Multi-Language Contract Extraction:** `extractRepositoryContracts` currently scans JS/TS/ESM (`export`, `class`, `instanceof`, `throw new`); add lightweight regex/tree-sitter header extractors for Python (`def`/`class`/`raise`), Rust (`pub fn`/`pub struct`/`pub enum`), and Elixir (`def`/`@spec`) when shipping into `src/cli/check-spec.mjs`.

## Offline Reproduction & Verification

```bash
node research/interventions/jackson-zave-codebase-spec-check/check.mjs
node research/interventions/jackson-zave-codebase-spec-check/analyze.mjs
node research/trials/registry.mjs
```
