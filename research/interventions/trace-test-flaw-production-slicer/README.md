# Myers Test-Flaw Production Call-Chain Slicer (`trace-test-flaw-production-slicer`)

## 1. What failure did you observe, and where is the evidence?

Modulator's universal review pack includes `"trace-test-flaw"` (`packs/universal/pack.json`, lines 573–598), paired with `only_test_findings` and `verdict_resubmitted` (`src/detectors/universal-review.mjs`, lines 199–217 and 243–263) and `trace_prod_from_test_flaw` / `DEFAULT_TRACE_PROD_MESSAGE` (`src/review-gates.mjs`, lines 62–64, 151–159, and 338–346).

Inspecting the shipped rule and running a 90-episode end-to-end prospective trial (`trials/multifile-test-flaw-to-prod-callchain-slice/`) from frozen `R0` test-only `needs-fix` review submissions across 10 14-file Node.js v24 ESM workspaces exposed two structural defects:

1. **Unverified `verdict_resubmitted` & Escape-Hatch Wording:** `DEFAULT_TRACE_PROD_MESSAGE` (`src/review-gates.mjs:62-64`) instructs the reviewer: *"if you already verified the production path and found no defect, resubmit immediately."* Meanwhile, `verdict_resubmitted` (`src/detectors/universal-review.mjs:243-263`) checks only `event.seq > origin.seq` (`event.turn > origin.turn`), performing zero verification that any covered `src/*` module was inspected.
2. **2-Hop Barrel Hop Exhaustion & Test-Only Builder Patching:** When `tests/<feature>.test.mjs` imports a top-level barrel (`src/index.mjs`) that delegates through a service (`src/services/*.mjs`) and a domain/policy barrel (`src/policies/index.mjs` or `src/domain/index.mjs`) into a 2-hop leaf collaborator (`src/policies/*.mjs` or `src/domain/*.mjs`), reviewers under `shipped-prose-trace-test-flaw` spent `2.1–2.6` post-refusal `read_file` calls traversing barrels and orchestrators while escalating the underlying 2-hop production `<specification>` defect on **0/7** masked-bug tasks for `deepseek/deepseek-v4.1-flash-1214`, **0/7** for `mistralai/mistral-5-nano`, and **3/7** for `tencent/hy4.1-flash` (`3/21` = `14.3%` pooled). When builders received test-only findings without production localization (`no-trace-test-flaw-delivery`), end-to-end repaired pass rate was `11/30` (`36.7%`).

## 2. Which concept might explain the failure?

- **Fault-Masking Test Inadequacy** — Glenford J. Myers (1979), *The Art of Software Testing* (John Wiley & Sons): over-mocked collaborator stubs and narrow happy-path assertions do not fail in isolation; they mask latent behavioral defects along the specific production call chain the test was meant to exercise.
- **Interprocedural Forward Call-Chain Slicing** — Susan Horwitz, Thomas Reps, and David Binkley (1990), *"Interprocedural Slicing Using Dependence Graphs"*, *ACM Transactions on Programming Languages and Systems* 12(1):26–60: statically resolving the forward call cone from a cited test block across barrel re-exports collapses multi-turn file hunting into one bounded inspection window.
- **Analogy vs. Evidence:** Forward static call-graph slicing is deterministic for ESM named/wildcard re-exports (`export * from`, `export { fn } from`), whereas whether affordable LLM reviewers and builders translate that 2-hop slice into higher end-to-end repaired workspace pass rates without hallucinating phantom `src/*` bugs on clean production code requires paired prospective measurement.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

- **Fixed across all three arms:** Identical 10 14-file Node.js v24 native ESM repositories (`7` workspaces where an over-mocked or happy-path test in `tests/*.test.mjs` masks a 2-hop `<specification>` defect in `src/policies/*.mjs` or `src/domain/*.mjs`, plus `3` workspaces where `src/*` is `100%` `<specification>`-compliant and only `tests/*.test.mjs` has a shared-mutable-fixture, swallowed-`try/catch`, or vacuous `assert.ok(object)` flaw); identical frozen CRN `R0` test-only `needs-fix` submission (`isOnlyTestFindings(r0) === true`); identical pinned OpenRouter routes (`allow_fallbacks: false`, verified `response.provider`, `effort: "low"`, `temperature: 0.2`, `maxTokens: 24000`); and identical Stage-2 Multi-Turn Builder Repair loop (`<= 6` JSON tool-calling turns with `read_file`, `grep_files`, `edit_file`, `write_file`, `run_tests`, `finish`).
- **Arm 1 (`shipped-prose-trace-test-flaw`, `primary[0]`):** Fires Modulator's exact `DEFAULT_TRACE_PROD_MESSAGE` on `R0`, runs up to `3` post-refusal Reviewer turns (`read_file`, `submit_verdict`), and delivers the resubmitted blocking findings to Stage-2 Builder Repair.
- **Arm 2 (`no-trace-test-flaw-delivery`, diagnostic baseline):** Disables `"trace-test-flaw"` (`0` post-`R0` reviewer turns) and delivers `R0`'s test-only finding directly to Stage-2 Builder Repair.
- **Arm 3 (`myers-test-to-prod-callchain-slice`, `primary[1]`, `$0-LLM`):** On `only_test_findings` at review finish (`< 1ms` measured, `< 2ms` budget), parses the cited `tests/*.test.mjs:L<line>` block, resolves its imported production entrypoint transparently across `index.mjs` barrels into concrete Hop-1 (`src/services/*.mjs:L<start>..L<end>`) and Hop-2 (`src/policies|domain/*.mjs:L<start>..L<end>`) function slices (`<= 30` lines each) plus `1–3` token-matched `<specification>` clauses, and attaches `[trace-test-flaw: Covered Production Call-Chain Slice]` to the refusal prompt while explicitly instructing the reviewer to keep findings scoped strictly to `tests/*` if every sliced `src/*` function already satisfies `<specification>`.

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Prediction:** Attaching the 1–2 hop barrel-resolved production slice should raise reviewer 2-hop defect escalation recall on the 7 masked-bug tasks while saving barrel-traversal turns, lifting end-to-end repaired pass rates without spoiling the 3 `100%`-compliant `src/*` test-only tasks (where the correct reviewer action reverses: confirm `src/*` clean and keep findings test-only).
- **Observed Harm / Boundary Conditions:**
  1. **Stage-2 Multi-File Repair Overload on `tencent/hy4.1-flash` (`retire`):** At Stage 1, `myers-test-to-prod-callchain-slice` lifted `tencent/hy4.1-flash` reviewer 2-hop defect escalation from `3/7` to **`7/7`** and cut clean-`src/*` false escalations from `1/3` to **`0/3`**. However, when the `hy4.1-flash` *builder* received multi-file blocking findings (`src/*` + `tests/*`), it suffered `2` `24,000`-token reasoning cutoffs (`C`) and turn-cap exhaustion, dropping end-to-end passes from `5/10` (`shipped-prose-trace-test-flaw`) to `4/10` (`+3 valid / -4`, `status: "harmful"` -> **`retire`**).
  2. **Clean-`src/*` Preservation (`0/9` False Escalations, `0/30` Spoilage):** Across all 3 models (`9` clean-`src/*` episodes on Arm 3), `myers-test-to-prod-callchain-slice` produced **`0/9` false `src/*` escalations** and **`0` `clean_src_spoiled` failures**, raising clean-`src/*` end-to-end passes from `2/9` (`no-gate`) and `5/9` (`shipped-prose`) to **`6/9`**.

---

## Modulator `src/` Transfer Gates

1. **Exact Modulator Integration Coordinates:**
   - `packs/universal/pack.json` (`"trace-test-flaw"`, lines `573–598`)
   - `src/detectors/universal-review.mjs` (`only_test_findings` lines `199–217`; `verdict_resubmitted` lines `243–263`)
   - `src/review-gates.mjs` (`DEFAULT_TRACE_PROD_MESSAGE` lines `62–64`; `isEvidenceOnlyRejection` lines `151–159`; `trace_prod_from_test_flaw` lines `338–346`)
2. **`$0-LLM` Sub-2ms Execution:** `buildMyersTraceTestFlawPrompt` (`test-flaw-slicer.mjs`) uses bounded in-checkout ESM import/re-export scanning with zero LLM calls (`0.39ms` max warm latency across all 10 14-file workspaces).
3. **Per-Model Profile Gating:** Enable `[Covered Production Call-Chain Slice]` on `deepseek/deepseek-v4.1-flash-1214` and `mistralai/mistral-5-nano` (`advance`), while keeping `tencent/hy4.1-flash` excluded (`retire`) unless paired with single-file repair staging.
4. **70-Case Behavioral & Mutation-Kill Grader Audit (`check.mjs`):** Verified offline in real Node.js v24 native ESM (`--no-warnings`): `10/10` initial states fail (`0%`), `10/10` multi-file `referencePatches` pass (`100%`), `10/10` open-DOF `altValidPatches` pass (`100%`), `10/10` test-tampering patches fail (`0%`), and `30/30` multi-file `mutantPatches` fail (`0%`). Calibration domains (`shipping-parcel-zone-quote`, `entity-tag-dedup-normalizer`) are enforced disjoint in `check.mjs`.

---

## Prospective Trial Results (`trials/multifile-test-flaw-to-prod-callchain-slice/`)

- **Pre-registered `planHash`:** `394517baa14dededf8e78ab3de0afa77f4e01668876137e229e2a9baf640e052`
- **Primary Comparison:** `["shipped-prose-trace-test-flaw", "myers-test-to-prod-callchain-slice"]` (with `no-trace-test-flaw-delivery` scored alongside)
- **Disjoint 2-Task Calibration Gate (scratch, uncommitted):** `2/6` (`33.3%`, `0` cutoffs, `$0.00176`) on `shipped-prose-trace-test-flaw`
- **Total Prospective Spend:** `$0.07611` across `90` end-to-end review-and-repair episodes (`budgetUsd: 0.22`)

### Paired Results Across Pinned Low-Cost Endpoints (`10` 14-file tasks x `3` arms)

| Model (`effort: low`) | `no-trace-test-flaw-delivery` | `shipped-prose-trace-test-flaw` (`primary[0]`) | `myers-test-to-prod-callchain-slice` (`primary[1]`) | Paired vs Shipped Prose (`valid F->P / losses`) | Paired vs No-Gate (`gains / losses`) | Reviewer 2-Hop Prod Escalation (`prose -> myers`) | Clean-`src` False Prod Escalation (`prose -> myers`) | Mean LLM Calls (`no-gate -> prose -> myers`) | Cost / Pass (`prose -> myers`) | Decision |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `5/10` (`5/7` masked, `0/3` clean) | `6/10` (`5/7` masked, `1/3` clean) | **`8/10`** (`6/7` masked, `2/3` clean) | **`+3 / -1`** (`-$0.00001/att`, `-502ms`) | **`+4 / -1`** | `0/7 -> 7/7` | `0/3 -> 0/3` | `6.0 -> 9.0 -> 7.2` | `$0.00118 -> $0.00088` (**`-25.9%`**) | **`advance`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `3/10` (`1/7` masked, `2/3` clean) | `5/10` (`2/7` masked, `3/3` clean) | **`8/10`** (`6/7` masked, `2/3` clean) | **`+3 valid (+4 total) / -1`** (`+$0.00010/att`, `+2.68s`) | **`+5 / -0`** | `0/7 -> 7/7` | `0/3 -> 0/3` | `5.8 -> 8.9 -> 6.9` | `$0.00107 -> $0.00080` (**`-25.9%`**) | **`advance`** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `3/10` (`3/7` masked, `0/3` clean) | `5/10` (`4/7` masked, `1/3` clean) | `4/10` (`2/7` masked, `2/3` clean; `2 C`) | `+3 / -4` (`+$0.00074/att`, `+16.65s`) | `+3 / -2` | `3/7 -> 7/7` | `1/3 -> 0/3` | `6.0 -> 9.0 -> 8.9` | `$0.00300 -> $0.00561` | **`retire`** |
| **Pooled (`30` episodes/arm)** | **`11/30` (`36.7%`)** | **`16/30` (`53.3%`)** | **`20/30` (`66.7%`)** | **`+9 valid (+10 total) / -6`** | **`+12 / -3`** | **`3/21 -> 21/21` (`100%`)** | **`1/9 -> 0/9` (`0%`)** | **`5.93 -> 8.97 -> 7.67`** | `$0.00172 -> $0.00179` | `2 advance, 0 hold, 1 retire` |

### Key Scientific Takeaways & Limitations

1. **Barrel Hop Collapse Saves Reviewer Turns While Achieving `21/21` 2-Hop Localization:** On `deepseek-v4.1-flash-1214` and `mistral-5-nano`, `myers-test-to-prod-callchain-slice` reduced post-refusal reviewer turns from `3.00` to `1.40–1.50` and cut cost per end-to-end pass by **`25.9%`** on both advancing models while jumping from `6/10 -> 8/10` and `5/10 -> 8/10`.
2. **Limitations:** Evaluated on `10` synthetic 14-file Node.js v24 ESM workspaces (`n = 90` episodes). Static ESM import/re-export slicing cannot follow string-registered event buses, DI containers, or dynamic `import()` expressions without a symbol-grep fallback.

---

## Offline Reproduction

```bash
node research/interventions/trace-test-flaw-production-slicer/check.mjs
node research/interventions/trace-test-flaw-production-slicer/analyze.mjs
node research/trials/registry.mjs
```
