# Witness Head-Assertion & 1-2-Hop Callee Target Anchor (`witness-head-assertion-and-target-anchor`)

## 1. What failure did you observe, and where is the evidence?

In `src/adapters/pi/witness.mjs` (`lines 531–570`), independent witness verification failures suffer from two coupled diagnostic bottlenecks when a probe fails on a multi-field object or batch DTO (`node:assert/strict` `assert.deepStrictEqual`):

1. **Blind Tail Truncation Excises the `AssertionError` Header and `+ actual / - expected` Delta (`failureOutput`, `src/adapters/pi/witness.mjs:532–537`):**
   ```js
   export function failureOutput({ run }, max) {
     const text = cleanBlock(run.output);
     ...
     return `${how} Output:\n${codeBlock(text.length > max ? `[... cut by Modulator] ${text.slice(-max).replace(/^[\udc00-\udfff]/, '')}` : text)}`;
   }
   ```
   `formatWitnessMessage` (`line 552`) passes `max = 1000` and `formatReplayMessage` (`line 566`) passes `max = 1500`. When Node.js v24 prints an `AssertionError [ERR_ASSERTION]` on a structured DTO (`2,000–3,200` chars including unchanged trailing fields and `node:internal/modules/esm/*` loader stack frames), `text.slice(-max)` cuts off the entire top of the failure—losing the `AssertionError` header, the `+ actual / - expected` field diff, and the failing probe line—while retaining trailing unchanged object keys and `node:internal/*` stack frames. In `formatWitnessMessage` (`line 551`), `clipText(cleanBlock(witness.code), 2400)` also truncates multi-scenario regression probes (`> 2,400` chars) before trailing edge-case assertions.
2. **Outside-Checkout Probe Blindness on `[modulator witness: replay]` (`formatReplayMessage`, `src/adapters/pi/witness.mjs:558–569`):**
   `runProbe` (`lines 311–329`) executes each frozen probe inside a disposable copy of the repository and stores the frozen probe file at `/tmp/.../witness/pass-k/probes/probe-i.mjs` strictly outside the builder's checkout. When `[modulator witness: replay]` fires (or after session compaction strips the initial witness message), `formatReplayMessage` omits both `witness.quote` and `witness.code`, printing only `Probe: /tmp/.../probes/probe-i.mjs` (which checkout-confined `read_file` cannot read) alongside tail-sliced `failureOutput(witness, 1500)`, with zero mapping from barrel entrypoints (`src/index.mjs`) to 2-hop internal policy/calculator collaborators (`src/policies/*`, `src/calculators/*`).

In our [90-episode paired evaluation](trials/multifile-witness-head-diff-and-replay-anchor/observations.json) across `10` 14-file Node.js ESM repositories, offline verification in `check.mjs` confirms that stock `failureOutput` (`slice(-1000)` / `slice(-1500)`) preserves `0/12` `AssertionError` headers across the `12` frozen `W0` probes (`2,050–3,200` chars). Under stock delivery, the cohort passed `22/30` (`73.3%`) episodes (`5/10` on `deepseek/deepseek-v4.1-flash-1214`, `7/10` on `mistralai/mistral-5-nano`, `10/10` on `tencent/hy4.1-flash`) and required `260` file reads across the cohort to hunt manually through 14-file repositories. Widening the tail slice to `2,400` chars (`wider-2400char-tail-witness-delivery`) lifted `mistral-5-nano` to `10/10` (`25/30 = 83.3%` pooled) but left `deepseek-v4.1-flash-1214` stalled at `5/10` (`0/3` on `> 2,450`-char multi-scenario matrix probes and `1/3` on `> 3,100`-char `AUDIT_26` replay DTOs).

## 2. Which concept might explain the failure?

- **Andreas Zeller (2009), *Why Programs Fail: A Guide to Systematic Debugging* (2nd ed., Morgan Kaufmann, Ch. 5–6: Infection-Chain State Deltas)** — Localizing a functional defect from a failed test execution requires the *infected state delta* (`+ actual / - expected` field values and the input scenario that triggered them) at the point of assertion failure; retaining bottom runtime-loader stack boilerplate while discarding the top state delta forces blind static code auditing against the prose specification.
- **Mark Weiser (1981), ["Program Slicing"](https://dl.acm.org/doi/10.5555/800078.802557), *ICSE 1981*, pp. 439–449** — When an external black-box probe imports a public barrel facade (`src/index.mjs`), resolving the 1–2-hop static export-and-call cone (`entrypoint -> service -> policy/calculator`) bounds the repair search space inside multi-file repositories without modifying the probe or spending model turns on barrel traversal.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

- **What changes (`witness-anchor.mjs` upgrading `src/adapters/pi/witness.mjs:531–570`):**
  Whenever `[modulator witness]` (`formatWitnessMessage`) or `[modulator witness: replay]` (`formatReplayMessage`) formats failing frozen probes `W0`:
  1. `stock-tail-slice-witness-delivery` (`primary[0]`): Exact production `formatWitnessMessage` (`clipText(code, 2400)`, `failureOutput(w, 1000)`) and `formatReplayMessage` (omits `quote` and `code`, prints `Probe: /tmp/...`, `failureOutput(w, 1500)`) imported directly from `src/adapters/pi/witness.mjs`.
  2. `wider-2400char-tail-witness-delivery` (`$0-LLM` token-budget active control): Widens `failureOutput` tail limit from `1000`/`1500` to `2400` chars without `node:internal/*` frame pruning, head-diff anchoring, failing-assertion probe windowing, or 1–2-hop callee resolution.
  3. `head-diff-and-callee-anchored-witness` (`primary[1]`): Deterministic `$0-LLM` formatting strictly within the **exact same `1000` / `1500`-char `failureOutput` budgets**:
     - `failureOutputAnchored(witness, max)` strips `node:internal/*` ESM loader frames and allocates `68%` head budget (`AssertionError` header + `+ actual / - expected` diff lines + top probe/checkout stack frames) and `32%` tail budget separated by `[... middle cut by Modulator ...]`, never exceeding `max` (`1000` or `1500` chars).
     - `formatReplayMessageAnchored` (and `formatWitnessMessageAnchored` whenever `cleanBlock(witness.code).length > 2400`) includes `witness.quote` plus a numbered `10–12`-line `Failing probe assertion window` centered on the failing `:line:col` extracted from `witness.code` in host memory—respecting checkout confinement without requiring `/tmp` reads.
     - `resolveProbeCheckoutCone(witness.code, files)` traces relative imports from the probe's checkout entrypoint (`src/index.mjs`) across barrel re-exports (`export { ... } from`) and 1–2-hop internal function call sites (`Checkout target cone: fn -> src/services/...:Ln -> [src/policies/...:Lm, src/calculators/...:Lk]`).
- **What stays fixed:** Identical 14-file Node.js ESM repositories, identical frozen Common-Random-Numbers `W0` probes executed in disposable copies outside the checkout (`evaluateFrozenProbes`), identical checkout-confined tools (`list_files`, `read_file`, `grep_files`, `edit_file`, `write_file`, `run_tests`, `finish`), identical `maxTurns` (`4` on Tasks 1–5; `3` on Tasks 6–10), `reasoning.effort = "low"`, `temperature = 0.2`, `maxTokens = 24576`, and pinned OpenRouter providers (`allow_fallbacks: false`).

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Prediction:** Preserving `12/12` `AssertionError` `+ actual / - expected` diffs inside `<= 1000/1500` chars alongside the failing probe assertion window and 1–2-hop callee cone improves witness-repair pass rate over both `stock-tail-slice-witness-delivery` and `wider-2400char-tail-witness-delivery` while reducing exploratory file reads across 14-file workspaces.
- **Nearby harm / reversal regime:**
  1. **Runner Summary Only at Tail After Massive Stdout Prefix:** If a probe logs hundreds of `console.log` debug lines before throwing an error at the very end of `run.output`, a pure head slice would capture `console.log` noise instead of the error. `failureOutputAnchored` retains a `32%` tail slice and prioritizes `at ...` frame injection; in production graduation, starting the head slice at the first `Error` / `AssertionError` / `FAIL` / `not ok` line (when present) further guards against noisy debug prefixes.
  2. **Over-Asserted Unentailed Witness Probes:** Exposing an assertion delta more clearly could increase compliance pressure if an adversary probe asserts an unentailed detail; pairing this formatter upgrade with textual specification-entailment filtering (`PR #518` / `PR #606`) prevents iatrogenic spoilage.

---

## Mandatory Modulator `src/` Transfer Gates

1. **Exact Modulator Integration Point:**
   - `src/adapters/pi/witness.mjs`: Replace `failureOutput` (`lines 532–537`) with `failureOutputAnchored`, and enrich `formatWitnessMessage` (`lines 540–555`) and `formatReplayMessage` (`lines 558–569`) with `extractFailingProbeWindow` and `resolveProbeCheckoutCone` (reading the checkout root `root` already passed to `findWitnesses` and `replayWitnesses` at `lines 436` and `495`).
2. **100% Repo-Agnostic Observable Trigger:**
   - Fires deterministically on every failing frozen probe in `formatWitnessMessage` and `formatReplayMessage` using only `{ witness.code, witness.quote, witness.path, witness.run.output }` and on-disk workspace files under `root`.
3. **Multi-File / Multi-Turn Realism:**
   - Evaluated across `10` disjoint 14-file Node.js ESM repositories (`Tasks 1–3`: initial `[modulator witness]` delivery with `> 2,450`-char multi-scenario matrix probes + `[modulator witness: replay]` on `finish`; `Tasks 4–10`: post-compaction `[modulator witness: replay]` with `2,050–3,200`-char Node v24 DTO assertions) in a live checkout-confined multi-turn repair loop.
4. **3-Mutant Grader Audit (`check.mjs`):**
   - `check.mjs` verifies offline that all `10` initial workspaces have `14` files, pass `test/unit.test.mjs` green, fail all `12` frozen `W0` probes (`0/12` stock `AssertionError` header retention vs `12/12` anchored retention within `<= 1000/1500` chars), pass `10/10` multi-file `referencePatches` (`100%`), pass `10/10` open-DOF `altValidPatches` (`100%`), reject test tampering and leftover `__witness_probe_*` files (`0%`), and reject **`30/30` distinct partial/buggy multi-file `mutantPatches`** (`0%`).

---

## Trial Results: `trials/multifile-witness-head-diff-and-replay-anchor/`

- **Pre-Registration & Disjoint Calibration:** Disjoint 2-task scratch calibration (`calib-cc1-royalty-streaming-split`, `calib-cc1-solar-netmetering-tariff`; enforced disjoint by `FORBIDDEN_CALIB_RE` in `check.mjs`) scored `2/6` (`33.3%`, `0` cutoffs) on `stock-tail-slice-witness-delivery` vs `6/6` (`100.0%`, `-72.7%` cost/pass) on `head-diff-and-callee-anchored-witness`. Prospective `plan.json` was frozen before any trial calls (`planHash = 7714be9e4eae41075607bb2d2fdc0a912ee360114cb70ba454944c5f4fbcdb8c`).
- **Total Prospective Spend:** **`$0.05190`** across 90 multi-turn episodes (`budgetUsd = $0.25`, `0` cutoffs, `0` invalid cells).

### Paired Per-Model Scorecard (`N = 10` 14-File Repositories per Model $\times$ `3` Arms = `90` Episodes)

| Pinned Model (`provider`) | Arm | Pass Rate | Net vs Stock | Total File Reads | Total Turns | Total USD | Cost / Pass | Mean Latency | Verdict |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `stock-tail-slice-witness-delivery` | `5/10` (`50.0%`) | — | `83` | `35` | `$0.002951` | `$0.00059` | `7.17s` | — |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `wider-2400char-tail-witness-delivery` | `5/10` (`50.0%`) | `+1 / -1` | `80` | `35` | `$0.003443` | `$0.00069` | `8.02s` | — |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | **`head-diff-and-callee-anchored-witness`** | **`10/10` (`100.0%`)** | **`+5 / -0`** | **`52` (`-37.3%`)** | **`35`** | **`$0.004693`** | **`$0.00047` (`0.80x` stock)** | **`12.95s`** | **`advance`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `stock-tail-slice-witness-delivery` | `7/10` (`70.0%`) | — | `81` | `35` | `$0.004387` | `$0.00063` | `5.74s` | — |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `wider-2400char-tail-witness-delivery` | `10/10` (`100.0%`) | `+3 / -0` | `76` | `35` | `$0.004642` | `$0.00046` | `5.32s` | — |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | **`head-diff-and-callee-anchored-witness`** | **`10/10` (`100.0%`)** | **`+3 / -0`** | **`63` (`-22.2%`)** | **`32` (`-8.6%`)** | **`$0.005102`** | **`$0.00051` (`0.81x` stock)** | **`7.84s`** | **`advance`** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `stock-tail-slice-witness-delivery` | `10/10` (`100.0%`) | — | `96` | `35` | `$0.008021` | `$0.00080` | `41.16s` | — |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `wider-2400char-tail-witness-delivery` | `10/10` (`100.0%`) | `+0 / -0` | `95` | `35` | `$0.008484` | `$0.00085` | `31.99s` | — |
| `tencent/hy4.1-flash` (`tencent/fp8`) | **`head-diff-and-callee-anchored-witness`** | **`10/10` (`100.0%`)** | **`+0 / -0`** | **`101`** | **`35`** | **`$0.010175`** | **`$0.00102` (`1.27x` stock)** | **`40.16s`** | **`hold`** |
| **Pooled Cohort (`30` pairs / arm)** | `stock-tail-slice-witness-delivery` | `22/30` (`73.3%`) | — | `260` | `105` | `$0.015359` | `$0.00070` | `18.02s` | — |
| **Pooled Cohort (`30` pairs / arm)** | `wider-2400char-tail-witness-delivery` | `25/30` (`83.3%`) | `+4 / -1` | `251` | `105` | `$0.016569` | `$0.00066` | `15.11s` | — |
| **Pooled Cohort (`30` pairs / arm)** | **`head-diff-and-callee-anchored-witness`** | **`30/30` (`100.0%`)** | **`+8 / -0`** | **`216` (`-16.9%`)** | **`102`** | **`$0.019970`** | **`$0.00067` (`0.95x` stock)** | **`20.32s`** | **`2 advance, 1 hold`** |

### Per-Task Paired Marks (`stock-1000-1500 / wider-2400 / head-diff-and-callee-anchored`)

| 14-File ESM Repository Task | Delivery Mode (`AUDIT` Size) | `deepseek-v4.1-flash-1214` | `mistral-5-nano` | `hy4.1-flash` |
| :--- | :--- | :---: | :---: | :---: |
| `freight-ltl-density-accessorial-settlement` | Initial `>2.4k` matrix + replay (`15`) | `F / F / P` | `P / P / P` | `P / P / P` |
| `clinical-pharmacy-copay-accumulator-claim` | Initial `>2.4k` matrix + replay (`26`) | `F / F / P` | `P / P / P` | `P / P / P` |
| `saas-usage-commit-trueup-invoice` | Initial `>2.4k` matrix + replay (`15`) | `F / F / P` | `P / P / P` | `P / P / P` |
| `maritime-demurrage-weather-laytime-statement` | Post-compaction 2-probe replay (`26`) | `P / P / P` | `P / P / P` | `P / P / P` |
| `derivatives-span-portfolio-margin-call` | Post-compaction 2-probe replay (`15`) | `P / P / P` | `F / P / P` | `P / P / P` |
| `airline-eu261-disruption-compensation` | Post-compaction replay (`26`) | `F / F / P` | `P / P / P` | `P / P / P` |
| `ecommerce-vat-oss-marketplace-remittance` | Post-compaction replay (`15`) | `P / F / P` | `F / P / P` | `P / P / P` |
| `insurance-workers-comp-emr-premium` | Post-compaction replay (`26`) | `P / P / P` | `F / P / P` | `P / P / P` |
| `telecom-5g-slice-sla-credit-settlement` | Post-compaction replay (`15`) | `P / P / P` | `P / P / P` | `P / P / P` |
| `payroll-401k-match-fica-wagebase` | Post-compaction replay (`26`) | `F / P / P` | `P / P / P` | `P / P / P` |

### Key Scientific & Architectural Findings

1. **`30/30` (`100.0%`) Cohort Sweep with Zero Losses (`+8 / -0` vs Stock, `+5 / -0` vs `wider-2400`) Inside the Existing `1000` / `1500`-Char `failureOutput` Budget:**
   - `deepseek/deepseek-v4.1-flash-1214` [**`ADVANCE`**]: **`5/10 -> 10/10`** (`+5 / -0`, `2.0x` pass rate) at **`0.80x` (`-20.3%`) cost/pass** vs stock (`$0.00059 -> $0.00047`) and **`0.68x` (`-31.9%`) cost/pass** vs `wider-2400` (`$0.00069 -> $0.00047`), while cutting total file reads by **`-37.3%`** (`83 -> 52` reads).
   - `mistralai/mistral-5-nano` [**`ADVANCE`**]: **`7/10 -> 10/10`** (`+3 / -0`, non-inferior `10/10` tie against `wider-2400`) at **`0.81x` (`-19.0%`) cost/pass** vs stock (`$0.00063 -> $0.00051`), cutting file reads by **`-22.2%`** (`81 -> 63` reads; `-17.1%` vs `wider-2400`'s `76` reads) and turns from `35 -> 32`.
   - `tencent/hy4.1-flash` [**`HOLD`**]: Already at `10/10` ceiling across all three arms (`+0 / -0`), compensating for truncated witness diffs under stock by reading `96` files (`9.6` of `14` files per repo) to audit every module directly against `<task>`.
2. **Why Widening the Tail Window (`wider-2400char-tail-witness-delivery`) Failed to Rescue `DeepSeek V4.1` (`5/10 -> 5/10`):**
   - On all three `> 2,450`-char multi-scenario matrix tasks (`Tasks 1–3`), `DeepSeek` scored **`0/3` under stock, `0/3` under `wider-2400`, and `3/3` under `head-diff-and-callee-anchored`**: widening `failureOutput` alone left `clipText(witness.code, 2400)` clipping the failing bottom scenarios and `AUDIT_26` (`> 3,100` chars on Task 2) exceeding `2,400` chars.
   - On `airline-eu261-disruption-compensation` (post-compaction replay with `AUDIT_26`, `> 3,100` chars), `wider-2400` also failed (`F / F / P`) because `slice(-2400)` still truncated the top `AssertionError` diff while `formatReplayMessage` omitted `witness.quote` and the failing probe assertion snippet.

## Limitations & Next Steps

- **Noisy Debug Stdout Prefixes:** If a failing probe prints `> 700` chars of `console.log` banner output before throwing an error, slicing from offset `0` of `pruned` could capture banner lines ahead of the `AssertionError`; anchoring the head window at the first `AssertionError` / `Error` / `FAIL` / `not ok` line (falling back to offset `0` if none matches) hardens `failureOutputAnchored` for verbose probes.
- **Polyglot Witness Cones:** `failureOutputAnchored` and `extractFailingProbeWindow` are language-neutral, whereas `resolveProbeCheckoutCone` currently parses JS/TS ESM `import`/`export` statements; non-JS repositories retain full head-diff and replay-window gains with `cone = null`.

## Offline Reproduction & Verification

```bash
node research/interventions/witness-head-assertion-and-target-anchor/check.mjs
node research/interventions/witness-head-assertion-and-target-anchor/analyze.mjs
node research/trials/registry.mjs
```
