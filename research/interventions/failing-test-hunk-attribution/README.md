# Failing-Test Diff-Hunk Ochiai Attribution (`failing-test-hunk-attribution`)

## Mandatory Transfer Gate Alignment

1. **Exact Modulator Integration Point:** `src/transforms/compact-output.mjs` (`compactOutput` / `COMPACT_OUTPUT_TRANSFORM`) and `src/detectors/universal-build.mjs` (`collectTestChecks` / `failedChecksAtFinish`).
2. **100% Repo-Agnostic Observable Trigger:** Activates strictly when a test-runner shell command exits non-zero with verbose failing output exceeding `max_lines`, consuming **only** standard host signals already observed by Modulator: test stdout stack frames (`file:line:col`), `git diff -U0 HEAD` modified hunk intervals, and `collectTestChecks` session pass/fail history (`$0` LLM tokens, `0` directory-name heuristics).
3. **Multi-File / Multi-Turn Realism:** Evaluated inside an autonomous multi-turn tool-calling loop (`read_file`, `grep_files`, `edit_file`, `run_tests`, `finish`, up to `5` turns with multi-action batching) over **13-file JavaScript ESM repository workspaces** (`130` files across `10` workspaces, `90` multi-turn episodes).
4. **3-Mutant Grader Audit (`check.mjs`):** Every workspace's multi-file behavioral grader is verified offline to pass `100%` on a clean multi-file repair patch and fail (`0%`) on **3 distinct realistic partial/band-aid multi-file mutant patches** (`30/30` mutants caught: regression-only fix leaving the open feature requirement failing; target-only fix leaving the 10-test regression failing; and `HEAD`-revert band-aid breaking the newly added helper option verified by post-suite contract oracle).

---

## 1. Observed Failure & Evidence

When an agent works mid-PR across a multi-file repository where `3` modified hunks in `git diff HEAD` exist simultaneously—one shared helper hunk having introduced a subtle regression that breaks `10` previously-passing tests across `4` downstream suites (`tests/01-*`, `tests/02-*`, `tests/04-*`, `tests/05-*`) while `1` separate target acceptance test in a middle suite (`tests/03-*`) remains open—shipped `src/transforms/compact-output.mjs` (lines 106–109) slices diagnostic lines inward from the outer ends (`lo++, hi--`). Even stripping `[PASS]/ok` and `[INFO]` lines (`failures-only-log-strip`) leaves the `32`-line window saturated by the first `4–5` duplicate regressed stack traces in `tests/01-*` and `tests/02-*`, hiding `tests/03-*` until a second test cycle and failing to pinpoint which frame in each `4`-hop stack overlaps the culprit `git diff` hunk.

- **Disjoint Multi-Turn Calibration Evidence:** Across 2 disjoint 12-file workspaces (`cal-bc1-currency-ledger-triage`, `cal-bc1-jwt-claims-triage`), `stock-compact-test-stdout` passed `3/6 (50.0%)` (`0` cutoffs).
- **Prospective Trial Evidence ([`trials/multifile-ochiai-diff-hunk-test-triage/`](trials/multifile-ochiai-diff-hunk-test-triage/)):** Across `30` paired 13-file repository episodes per arm, `stock-compact-test-stdout` passed **`17/30 (56.7%)`** and `failures-only-log-strip` passed **`20/30 (66.7%)`**.

## 2. Explaining Concept & Source

- **Sources:**
  - James A. Jones & Mary Jean Harrold (2005), *"Empirical evaluation of the Tarantula automatic fault-localization technique"*, *20th IEEE/ACM ASE*, 273–282 (and Abreu et al. 2007 Ochiai spectrum similarity coefficient).
  - Xiaoxia Ren, Fenil Shah, Frank Tip, Barbara G. Ryder, & Ophelia Chesley (2004), *"Chianti: A tool for change impact analysis of Java programs"*, *ACM OOPSLA*, 432–448.
- **Analogy vs. Evidence:** Classical Ochiai fault localization ranks every statement in a program using full-matrix coverage instrumentation; in an agent runtime output transform, instrumenting arbitrary language runtimes is impractical, whereas intersecting **emitted stack frames** against **`git diff HEAD` modified hunks** and **`collectTestChecks` regression history** costs `$0` and `< 1ms`. Partitioning failing checks into `[NEW REGRESSIONS]` vs `[OPEN TARGET FAILURES]`, ranking modified diff hunks by $S_{\text{Ochiai}}(h) = \text{regHits}(h) / \sqrt{N_{\text{reg}} \cdot \text{failHits}(h)}$ (`1.00` on the shared root helper hunk vs `0.71` on an intermediate caller's benign refactor hunk vs `0.00` on the target feature stub), and collapsing the `10` duplicate regression traces onto `1` root hunk summary surfaces **both** faults on Turn 1 in `~16` lines (`<= 32`-line budget).

## 3. Exact Intervention & Fixed Controls

All three arms run in the identical `<= 5`-turn multi-file tool loop (`<= 4` batched actions/turn) and differ **only** in the `$0-LLM` deterministic transform applied to `run_tests` output (`max_lines: 32`):

1. **`stock-compact-test-stdout` (`primary[0]`):** Shipped `compactOutput(payload, { max_lines: 32 })` imported directly from `src/transforms/compact-output.mjs`.
2. **`failures-only-log-strip` (active `$0-LLM` control):** Strips `[PASS]/ok` banners, `[INFO]` logs, and `node:internal` frames, keeping failing test blocks in suite order up to `32` lines.
3. **`ochiai-diff-hunk-test-triage` (`primary[1]`):** Runs `$0-LLM` `ochiaiDiffHunkTestTriage` ([`ochiai-triage-transform.mjs`](ochiai-triage-transform.mjs), `max_lines: 32`) using dynamic `computeModifiedHunks(headFiles, workingFiles)` and session `previouslyPassingSet`.

**Fixed Controls:** Identical `10` 13-file ESM workspaces ([`tasks-part1.mjs`](tasks-part1.mjs), [`tasks-part2.mjs`](tasks-part2.mjs)), identical `3` pinned OpenRouter endpoints (`deepseek/deepseek-v4.1-flash-1214`, `mistralai/mistral-5-nano`, `tencent/hy4.1-flash` at `effort: low`, `temperature: 0.2`, `max_tokens: 16384`, `allow_fallbacks: false`), pre-registered `planHash = b6a945906c220c442c5d1f1c9baa705a6fe2d081acd34230bd473ef0160a31ba`, and blind multi-file `node:vm` behavioral grading (`12/12` multi-suite TAP tests + post-suite helper-option contract oracle, `1,500ms` timeout).

## 4. Predictions & Nearby Reversal Regime

- **Prediction (Confirmed):** `ochiai-diff-hunk-test-triage` lifts full-repo repair pass rates monotonically over both `stock-compact-test-stdout` (`17/30 -> 26/30`) and `failures-only-log-strip` (`20/30 -> 26/30`), advancing on both Flash endpoints while cutting prompt context tokens by `-20.6%` and total USD spend below both controls.
- **Nearby Reversal / Harm Regime:** **Pure scalar value-mismatch regressions** where the modified helper returns a wrong number without throwing inside `src/`—so `Error.stack` on the outer `assert.equal(actual, expected)` terminates inside `tests/*.test.mjs` with zero `src/` frames. In that regime, stack-frame intersection yields `[NEW REGRESSION — no direct diff-hunk frame]` (gracefully falling back to uncollapsed regression display rather than misattributing, though without `git diff` hunk deduplication unless supplemented by static import-cone reachability from the failing test file).

---

## Trial Results (`trials/multifile-ochiai-diff-hunk-test-triage/`)

- **Pre-registered `planHash`:** `b6a945906c220c442c5d1f1c9baa705a6fe2d081acd34230bd473ef0160a31ba`
- **Total Trial Spend:** **`$0.030423`** across `90` multi-turn episodes (`429` pinned API calls, budget `$0.300000`, `0` length cutoffs, `0` invalid tool episodes)

### Paired Per-Model Pass Rates, Turns, Context Tokens & Costs

| Model (Pinned Route, `effort: low`) | `stock-compact-test-stdout` (`primary[0]`) | `failures-only-log-strip` (Active Control) | `ochiai-diff-hunk-test-triage` (`primary[1]`) | Paired Gains / Losses vs Base (vs Strip) | Cost / Pass Ratio vs Base (vs Strip) | Input Tokens (`Base -> Ochiai`) | Verdict |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `2/10` (`$0.00343`, `4.90` turns) | `4/10` (`$0.00399`, `5.00` turns) | **`8/10`** (`$0.00358`, `5.00` turns) | **`+7 / -1`** (`+6 / -2` vs Strip) | **`0.26x`** (`0.45x` vs Strip) | `86,010 -> 72,434` (`-15.8%`) | **`ADVANCE`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `9/10` (`$0.00367`, `4.50` turns) | `10/10` (`$0.00372`, `4.50` turns) | **`10/10`** (`$0.00296`, **`4.20`** turns) | **`+1 / -0`** (`+0 / -0` vs Strip) | **`0.73x`** (`0.80x` vs Strip) | `81,591 -> 61,247` (`-24.9%`) | **`HOLD`** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `6/10` (`$0.00270`, `5.00` turns) | `6/10` (`$0.00338`, `4.80` turns) | **`8/10`** (`$0.00298`, `5.00` turns) | **`+3 / -1`** (`+3 / -1` vs Strip) | **`0.83x`** (`0.66x` vs Strip) | `129,877 -> 102,646` (`-21.0%`) | **`ADVANCE`** |
| **Cohort Total (`30` paired episodes/arm)** | **`17/30` (`56.7%`, `$0.00981`)** | **`20/30` (`66.7%`, `$0.01109`)** | **`26/30` (`86.7%`, `$0.00953`)** | **`+11 / -2` (`+9 / -3` vs Strip)** | **`-2.9%` vs Base / `-14.1%` vs Strip** | `297,478 -> 236,327` (`-20.6%`) | **`2 ADVANCE, 1 HOLD`** |

### Mechanistic Failure Decomposition (`30` Episodes per Arm)

| Outcome / Failure Mechanism | `stock-compact-test-stdout` (`compact-output.mjs`) | `failures-only-log-strip` | `ochiai-diff-hunk-test-triage` |
| :--- | :---: | :---: | :---: |
| **Full 13-File Clean Behavioral Pass (`P`)** | `17/30` (`56.7%`) | `20/30` (`66.7%`) | **`26/30` (`86.7%`)** |
| **Both Regression & Target Still Open (`<= 5` turns exhausted)** | `11` (`7` DeepSeek, `4` HY4.1) | `9` (`5` DeepSeek, `4` HY4.1) | **`4`** (`2` DeepSeek, `2` HY4.1) |
| **Regressions Cleared, Open Target Unsolved (buried middle suite)** | `2` (`1` DeepSeek, `1` Mistral) | `1` (`1` DeepSeek) | **`0`** |
| **Contract Oracle Failure / Test Tampering / Cutoffs** | `0` / `0` / `0` | `0` / `0` / `0` | **`0` / `0` / `0`** |

- **Why Naive Log-Stripping (`failures-only-log-strip`) Only Reaches `20/30` vs Ochiai's `26/30`:** Removing `[PASS]` and `[INFO]` noise lifts `DeepSeek` from `2/10 -> 4/10` and `Mistral` from `9/10 -> 10/10`, but `10` duplicate regression failures × `6` lines (`60` lines) still overflow the `32`-line window, hiding `tests/03-feature-*.test.mjs` on Turn 1 and forcing agents to inspect intermediate caller frames (`src/api/*`, `src/domain/*`) before locating the `Ochiai = 1.00` root diff hunk in `src/core/*`. Collapsing the `10` regressed tests onto their shared `git diff` hunk doubles `DeepSeek` again (`4/10 -> 8/10`), lifts `HY 4.1 Flash` (`6/10 -> 8/10`), and cuts `Mistral 5 Nano`'s input tokens by `-24.9%` (`10/10` in `4.20` mean turns).

### Limitations

1. **Exception-Bearing Regression Stack Depth:** Each workspace's regression throws a runtime `TypeError`/`RangeError`/`SyntaxError` inside the modified core helper so V8 populates all `4` workspace call frames natively. For silent wrong-return assertions where stack traces contain only the test frame, static test-to-source import graph intersection with `git diff HEAD` hunks is needed to compute hunk reachability.
2. **Turn Cap (`<= 5` turns):** Models given longer turn budgets can fix the regression in Turns 1–3, rerun tests to uncover `tests/03-*`, and fix the target feature in Turns 4–7 at higher cumulative token cost.

### Offline Reproduction

```bash
node research/interventions/failing-test-hunk-attribution/check.mjs
node research/interventions/failing-test-hunk-attribution/analyze.mjs
node research/trials/registry.mjs
```
