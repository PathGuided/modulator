# Shannon Distinct-Syndrome Runtime Output Compaction

## 1. What failure did you observe, and where is the evidence?

In `packs/universal/pack.json` (`shell-output-compact`, lines `197–227`), every shell `tool_result` exceeding `120` lines or `8,192` bytes (`min_lines: 121`, `min_bytes: 8193`) is routed through `compactOutput(payload, { max_lines: 120, max_bytes: 8192 })` in `src/transforms/compact-output.mjs`. While compiler errors (`rankCompilerDiagnostics`, lines `48–163`) receive per-file/per-code deduplication, **all runtime and test-runner outputs** (`node --test`, Mocha/Vitest/TAP/custom test harnesses where `rankedCompiler === null`) fall through to the non-compiler selection loop at `src/transforms/compact-output.mjs:306–335`:

```js
for (const tier of [primaryDiagnostics, appStackFrames, internalStackFrames]) {
  let lo = 0;
  let hi = tier.length - 1;
  while (lo <= hi && linesLeft > 0 && bytesLeft > 0) {
    tryKeep(tier[lo++], true);
    if (lo <= hi && linesLeft > 0 && bytesLeft > 0) tryKeep(tier[hi--], true);
  }
}
```

Inspecting lines `306–335` exposes **two coupled runtime starvation defects**:
1. **Middle-of-Log Distinct-Syndrome Starvation (`0/60` Recall):** Because `lo++, hi--` slices `primaryDiagnostics` purely from the first and last lines inward without equivalence clustering, whenever outer-edge parameterized or table-driven suites (`tests/01-*` and `tests/06-*`) fail across `>= 20–23` inputs from one root bug (`~4` diagnostic lines per subtest: `✖ header`, `AssertionError`, `actual`, `expected`), duplicate copies of that single outer syndrome consume `100%` of `linesLeft = 119`, completely erasing distinct bug syndromes sitting in middle suites (`tests/03-*`, `tests/04-*`).
2. **Tier-2 `appStackFrames` Starvation:** Because `primaryDiagnostics` runs to exhaustion before `appStackFrames` (Tier 2) begins, `>= 30` failing subtests leave `linesLeft === 0` before **even a single `at fn (src/...:line:col)` stack frame** is retained.

In our 90-episode prospective trial across 10 13-file Node.js ESM repositories (`trials/multifile-distinct-syndrome-runtime-output-compaction/`), `stock-outer-edge-compact-output` (`max_lines: 120`) exposed **`0/60` (`0.0%`)** of middle-suite failure syndromes on Turn 1 and scored `17/30` (`56.7%`). Even widening `max_lines` by `+42%` (`120 -> 170` in `wider-170line-unclustered-compact`) still exposed **`0/60` (`0.0%`)** middle syndromes and degraded pooled accuracy to `14/30` (`46.7%`) due to duplicate-line crowding on `tencent/hy4.1-flash` (`8/10 -> 3/10`).

## 2. Which concept might explain the failure?

- **Claude E. Shannon (1948), ["A Mathematical Theory of Communication"](https://doi.org/10.1002/j.1538-7305.1948.tb01338.x), *Bell System Technical Journal* 27(3):379–423** — Repeating $K$ identical symbol realizations from a high-frequency source class carries $\approx 0$ incremental mutual information about unobserved fault states while consuming channel capacity $C = \text{max\_lines}$; run-length / equivalence coding (`1` exemplar + multiplicity count $+K$) maximizes distinct-syndrome entropy transmitted across a fixed-capacity channel.
- **Andy Podgurski, David Leon, Patrick Francis, Wes Masri, Melinda Minch, Jiayang Sun, & Bin Wang (2003), ["Automated Support for Classifying Software Failure Reports"](https://doi.org/10.1109/ICSE.2003.1201224), *ICSE 2003*, pp. 465–475** — Execution failures caused by the same underlying defect cluster tightly under normalized `(exceptionClass, topApplicationLocation, messageTemplate)` signatures; sampling one representative per equivalence cluster uncovers rare/interior faults hidden behind high-multiplicity failure floods.
- *Analogy vs. evidence:* Source-coding theory and automated failure clustering motivate replacing `lo++, hi--` with a two-pass distinct-syndrome quota; whether that `< 1ms` `$0-LLM` transform improves bounded-turn multi-file debugging over both stock `120`-line compaction and a `+42%` wider `170`-line unclustered window is tested empirically across 90 paired episodes below.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

- **What changes (`syndrome-compact.mjs` upgrading `src/transforms/compact-output.mjs:306–335`):**
  Whenever `run_tests` produces `> 120` lines on a 13-file repository, the `tool_result` passes through the arm's deterministic output compactor:
  1. `stock-outer-edge-compact-output` (`primary[0]`): Exact production `compactOutput(payload, { max_lines: 120, max_bytes: 8192 })` from `src/transforms/compact-output.mjs`.
  2. `wider-170line-unclustered-compact` (`$0-LLM` token-budget active control): Exact production `compactOutput(payload, { max_lines: 170, max_bytes: 11600 })` (`+42%` line and byte budget without syndrome clustering).
  3. `shannon-distinct-syndrome-compact-output` (`primary[1]`): `$0-LLM` (`< 1ms` in Node.js) `compactOutputShannonSyndrome(payload, { max_lines: 120, max_bytes: 8192 })` partitions contiguous runtime failure blocks (`✖ / not ok / FAIL` header + `ErrorClass: message` + up to `2` `actual/expected` lines + top `src/` stack frame + top `tests/` stack frame, reset on passing `✔ / ok / PASS` lines) by normalized Syndrome Key `${errClass}::${topAppOrTestLoc}::${normalizedMessageTemplate}`:
     - **Pass 1 (Distinct-Syndrome Quota):** Retains `1` complete representative block (including its `src/...:line` stack frame!) for **every distinct syndrome** across `[0 .. originalLines - 1]`, appending `  [syndrome-collapsed: +K identical <ErrorClass> failures at <loc>]` whenever a cluster has `>= 3` duplicate failures.
     - **Pass 2 (Head/Tail Context):** Fills remaining budget (`<= 120` lines, `<= 8,192` bytes) with tail summary counts and head suite banners, falling back cleanly to stock `compactOutput` when `< 2` structured failure blocks exist.
- **What stays fixed:** Identical 13-file Node.js ESM workspaces (`package.json`, `6` `src/` modules, `6` immutable `tests/01..06` suites emitting `> 250` raw lines initially), identical `BUILDER_SYSTEM` and `<task>` prompts, identical `maxTurns = 4` multi-turn debugging loop (`run_tests`, `list_files`, `read_file`, `grep_files`, `edit_file`, `write_file`, `finish`), `reasoning.effort = "low"`, `temperature = 0.2`, `maxTokens = 32768`, and pinned OpenRouter endpoints (`allow_fallbacks: false`).

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Prediction:** `shannon-distinct-syndrome-compact-output` raises Turn-1 middle-syndrome recall from `0%` to `100%` while shrinking Turn-1 compacted output from `120` lines (`170` in active control) to `~35–46` lines, enabling builders to repair all `3` broken subsystems in a single coordinated batch and improving multi-file pass rate and cost/pass across all three models.
- **Nearby harm / reversal regime:**
  1. **Over-Aggressive Syndrome Merging on Same-Line Table Assertions:** If two genuinely distinct defects threw the *same* `AssertionError` class at the *same* helper assertion line with identical message templates, aggressive normalization could merge them into one cluster. Including `topAppFrame` (`src/<module>.mjs:<line>`) ahead of `topTestFrame` in the Syndrome Key separates distinct `src/` faults even when tested through shared assertion helpers.
  2. **Unstructured Crash/Log Dumps Without Failure Headers:** Raw stdout logs lacking `not ok` / `✖` / `FAIL` markers yield `< 2` blocks and automatically delegate unchanged to stock `compactOutput`.

---

## Mandatory Modulator `src/` Transfer Gates

1. **Exact Modulator Integration Point:**
   - `src/transforms/compact-output.mjs`: Inside `compactOutput` (lines `306–335`), when `!rankedCompiler` and `blocks.length >= 2`, run Pass-1 distinct-syndrome clustering (`compactOutputShannonSyndrome`) before falling back to the unclustered `lo++, hi--` tier scan. Requires **zero** schema changes to `packs/universal/pack.json` (`shell-output-compact`, lines `197–227`, stays at `max_lines: 120, max_bytes: 8192`).
2. **100% Repo-Agnostic Observable Trigger:**
   - Fires strictly on Modulator's existing `shell-output-compact` `tool_result` threshold (`min_lines: 121` or `min_bytes: 8193` on non-compiler command output), inspecting only raw stdout/stderr text and exit code.
3. **Multi-File / Multi-Turn Realism:**
   - Evaluated across `10` disjoint 13-file Node.js ESM repositories (`6` `src/` modules + `6` `tests/*.test.mjs` suites where `3` separate `src/` subsystems contain runtime defects and `tests/01-*` + `tests/06-*` are `23`-case parameterized regression tables framing `tests/03-*` and `tests/04-*`) inside a live `4`-turn debugging loop.
4. **3-Mutant Grader Audit (`check.mjs`):**
   - `check.mjs` verifies offline that all `10` initial workspaces fail `tests/` (`> 180` raw lines, `0/20` stock middle recall vs `20/20` Shannon middle recall inside `<= 120` lines), `10/10` multi-file `referencePatches` pass (`100%`), `10/10` independent open-DOF `altValidPatches` pass (`100%`), test tampering fails (`0%`), and **`30/30` distinct partial/buggy multi-file `mutantPatches`** (`3` per task, each spanning `>= 2` `src/` modules) fail (`0%`).

---

## Trial Results: `trials/multifile-distinct-syndrome-runtime-output-compaction/`

- **Pre-Registration & Disjoint Calibration:** Disjoint 2-task scratch calibration (`calib-bu2-elevator-dispatch-bank`, `calib-bu2-optical-dwdm-channel-mux`; enforced disjoint by `FORBIDDEN_CALIB_RE` in `check.mjs`) scored `4/6` (`66.7%`) on `stock-outer-edge-compact-output` (`0` cutoffs) vs `6/6` (`100.0%`, `-51.7%` cost/pass) on `shannon-distinct-syndrome-compact-output`. Prospective `plan.json` was frozen prior to all 90 trial cells (`planHash = 38dcfc7ebc0394033a52166bf8174ed7c454f58f46306de842b1aadf384b7b37`).
- **Total Prospective Spend:** **`$0.04581`** across 90 multi-turn episodes (`budgetUsd = $0.30`, `0` cutoffs, `0` invalid cells).

### Paired Per-Model Scorecard (`N = 10` 13-File Repositories per Model $\times$ `3` Arms = `90` Episodes)

| Pinned Model (`provider`) | Arm | Pass Rate | Net vs Stock | Turn-1 Middle Recall | Mean Turn-1 Lines | Total USD | Cost / Pass | Mean Latency | Verdict |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `stock-outer-edge-compact-output` | `6/10` (`60.0%`) | — | `0/20` (`0%`) | `120` | `$0.004059` | `$0.00068` | `7.17s` | — |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `wider-170line-unclustered-compact` | `6/10` (`60.0%`) | `+2 / -2` | `0/20` (`0%`) | `170` | `$0.004402` | `$0.00073` | `6.39s` | — |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | **`shannon-distinct-syndrome-compact-output`** | **`8/10` (`80.0%`)** | **`+3 / -1`** | **`20/20` (`100%`)** | **`37` (`-69.2%`)** | **`$0.003899`** | **`$0.00049` (`0.72x` stock)** | **`6.93s`** | **`advance`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `stock-outer-edge-compact-output` | `3/10` (`30.0%`) | — | `0/20` (`0%`) | `120` | `$0.004910` | `$0.00164` | `7.97s` | — |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `wider-170line-unclustered-compact` | `5/10` (`50.0%`) | `+3 / -1` | `0/20` (`0%`) | `170` | `$0.005662` | `$0.00113` | `8.07s` | — |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | **`shannon-distinct-syndrome-compact-output`** | **`8/10` (`80.0%`)** | **`+5 / -0`** | **`20/20` (`100%`)** | **`37` (`-69.2%`)** | **`$0.004214`** | **`$0.00053` (`0.32x` stock)** | **`6.72s` (`-15.7%`)** | **`advance`** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `stock-outer-edge-compact-output` | `8/10` (`80.0%`) | — | `0/20` (`0%`) | `120` | `$0.005570` | `$0.00070` | `21.59s` | — |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `wider-170line-unclustered-compact` | `3/10` (`30.0%`) | `+0 / -5` | `0/20` (`0%`) | `170` | `$0.006752` | `$0.00225` | `28.55s` | — |
| `tencent/hy4.1-flash` (`tencent/fp8`) | **`shannon-distinct-syndrome-compact-output`** | **`10/10` (`100.0%`)** | **`+2 / -0`** | **`20/20` (`100%`)** | **`37` (`-69.2%`)** | **`$0.006343`** | **`$0.00063` (`0.90x` stock)** | **`25.26s`** | **`advance`** |
| **Pooled Cohort (`30` pairs / arm)** | `stock-outer-edge-compact-output` | `17/30` (`56.7%`) | — | `0/60` (`0%`) | `120` | `$0.014539` | `$0.00086` | `12.24s` | — |
| **Pooled Cohort (`30` pairs / arm)** | `wider-170line-unclustered-compact` | `14/30` (`46.7%`) | `+5 / -8` | `0/60` (`0%`) | `170` | `$0.016816` | `$0.00120` | `14.34s` | — |
| **Pooled Cohort (`30` pairs / arm)** | **`shannon-distinct-syndrome-compact-output`** | **`26/30` (`86.7%`)** | **`+10 / -1`** | **`60/60` (`100%`)** | **`37` (`-69.2%`)** | **`$0.014456`** | **`$0.00056` (`-35.0%` stock)** | **`12.97s`** | **`3 advance`** |

### Per-Task Paired Marks (`stock-120 / wider-170 / shannon-120`)

| 13-File ESM Repository Task | `deepseek-v4.1-flash-1214` | `mistral-5-nano` | `hy4.1-flash` |
| :--- | :---: | :---: | :---: |
| `hvac-chiller-psychrometric-loop` | `P / P / P` | `F / F / P` | `P / P / P` |
| `canbus-automotive-uds-diagnostics` | `F / F / P` | `F / F / P` | `P / F / P` |
| `fix-protocol-order-book-gateway` | `P / F / P` | `F / F / F` | `P / P / P` |
| `gnss-rtk-geofence-corridor` | `F / P / P` | `P / F / P` | `F / F / P` |
| `battery-bms-cell-balancing-pack` | `F / P / P` | `F / F / P` | `F / F / P` |
| `dicom-radiology-dose-exposure` | `P / P / P` | `P / P / P` | `P / F / P` |
| `voip-rtp-jitter-plc-buffer` | `P / F / P` | `P / P / P` | `P / P / P` |
| `rail-etcs-braking-curve-supervision` | `P / P / P` | `F / P / P` | `P / F / P` |
| `semiconductor-lithography-wafer-stepper` | `F / F / F` | `F / P / P` | `P / F / P` |
| `aquaculture-recirculating-biofilter` | `P / P / F` | `F / P / F` | `P / F / P` |

### Key Scientific & Architectural Findings

1. **Unanimous 3-for-3 `ADVANCE` (`17/30 -> 26/30`, `+10 / -1` Net Gains) at Lower Total USD Spend (`$0.01454 -> $0.01446`) and `-35.0%` Lower Cost/Pass:**
   Every model in the low-cost cohort met `plan.criteria` and strictly beat both `stock-outer-edge-compact-output` and `wider-170line-unclustered-compact`:
   - `mistralai/mistral-5-nano`: **`3/10 -> 8/10`** (`+5 / -0`, `2.67x` pass rate) at **`0.32x` (`-67.7%`) cost/pass** (`$0.00164 -> $0.00053`) and `-15.7%` faster mean latency (`7.97s -> 6.72s`).
   - `deepseek/deepseek-v4.1-flash-1214`: **`6/10 -> 8/10`** (`+3 / -1`) at **`0.72x` (`-27.9%`) cost/pass** (`$0.00068 -> $0.00049`) and lower total spend (`$0.00406 -> $0.00390`).
   - `tencent/hy4.1-flash`: **`8/10 -> 10/10`** (`+2 / -0`, `100%` ceiling) at **`0.90x` (`-9.1%`) cost/pass** vs stock and **`0.28x` (`-71.8%`) cost/pass** vs `wider-170line-unclustered-compact`.
2. **Active-Control Proof — Why Token Inflation Fails (`14/30` at `170` Lines vs `26/30` at `37` Lines):**
   Widening `max_lines` by `+42%` (`120 -> 170`) without syndrome clustering spent `+15.7%` more USD, still achieved **`0/60` (`0.0%`)** Turn-1 middle-syndrome recall (`46` outer subtest failures $\times 4$ lines = `184` `primaryDiagnostics` lines `> 170`), and severely degraded `tencent/hy4.1-flash` (`8/10 -> 3/10`) by flooding Turn-1 context with `170` repetitive assertion lines lacking `src/` stack frames. By contrast, `shannon-distinct-syndrome-compact-output` achieved **`60/60` (`100%`)** Turn-1 middle recall AND preserved `src/...:line` stack frames in an average of just **`37` lines (`-69.2%` line footprint vs stock)**—eliminating the cascade of Turn-2/Turn-3 discovery test reruns needed to peel back outer bugs before discovering interior bugs.

## Limitations & Next Steps

- **Multi-Language Stack Frame Normalization (`Pytest` / `Cargo Test` / `Go Test`):** `extractLocationKey` currently targets V8 `at fn (file:line:col)` frames and TAP/Node/Vitest/Jest failure headers (`not ok`, `✖`, `✗`, `FAIL`); adding Python `File "...", line N` and Rust/Go `--> src/...:line:col` / `foo_test.go:line:` patterns extends Pass-1 syndrome clustering across polyglot test suites inside `src/transforms/compact-output.mjs`.
- **Single-Loss Inspection (`aquaculture-recirculating-biofilter` on `DeepSeek V4.1`):** On `aquaculture-recirculating-biofilter`, `DeepSeek V4.1` saw all `3` syndromes on Turn 1 and edited all `3` `src/` files in one batch, but left `orpMv <= MAX_SAFE_ORP_MV` instead of strict `< MAX_SAFE_ORP_MV` on `350 mV` boundary without running a final post-edit `run_tests` check before `finish`.

## Offline Reproduction & Verification

```bash
node research/interventions/shannon-runtime-syndrome-compact-output/check.mjs
node research/interventions/shannon-runtime-syndrome-compact-output/analyze.mjs
node research/trials/registry.mjs
```
