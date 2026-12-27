# Timeout in-flight liveness triage (`timeout-inflight-liveness-triage`)

## 1. What failure did we observe, and where is the evidence?

When a builder's test suite hangs during a multi-file build (non-advancing `while` loop variant, unsettled `new Promise` branch, or unclosed `setInterval`/`setTimeout` handle blocking Node's event loop), `SIGKILL` terminates the process without a stack trace (`exitCode === null`), leaving only previously flushed passing test lines followed by `Command timed out after <N> seconds`.

In `@pathguided/modulator` today:
1. `src/adapters/pi/pi-hooks.mjs` (`line 80` `RE_COMMAND_TIMED_OUT` and `lines 1343–1344`) accurately detects `timedOut = true` from that exact shell footer.
2. However, **every detector in `src/detectors/universal-build.mjs`** (`lines 159, 179, 223, 240, ...`) immediately bails out via `if (isCancelledOrTimedOut(event)) return unknownResult();`, delivering **zero** structured localization when a test run times out!

In 90 sessions across ten 14-file ESM repositories, each workspace had four modified files. With `stock-timeout-tail`, 10 of 30 sessions ended with a timeout and six test reruns occurred without an intervening edit. Builders visited 5.57 files per session on average.

## 2. Which concept explains the failure?

- **Leslie Lamport (1977), *"Proving the Correctness of Multiprocess Programs,"* *IEEE Transactions on Software Engineering* SE-3(2):125–143:** Distinguishes *safety* faults (which violate an assertion at a concrete program counter and print a stack trace) from *liveness* faults ("something good eventually happens": a well-founded loop variant strictly decreases, an awaited `Promise` eventually settles, or active event-loop handles eventually drain). Because `SIGKILL` interrupts liveness hangs externally with no exception frame, the agent receives *last-completed* progress rather than *current-fault* location.
- **Last completed test.** For these sequential fixtures, the next declared subtest after the last flushed `ok` line identifies a likely hang. If all subtests have completed, a handle may be keeping the process alive. The diagnostic ranks modified files reachable through test imports by the loops, promises and timers near the changes.
- **What the trial measured.** The comparison covers the whole diagnostic against stock and a prose warning. In the original implementation a preceding `node:assert/strict` import caused the matcher to follow every export of `src/index.mjs`. On `bi2-01`, for example, it ranked `next-tick.mjs` ahead of the faulty `expand-range.mjs`. The faulty file appeared among the top two candidates on all ten fixtures. The scorecard does not measure the corrected symbol filtering.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

The offline prototype in [`triage.mjs`](triage.mjs) appends a diagnostic when `timedOut` is true and the output matches `RE_COMMAND_TIMED_OUT`. It shows up to two modified files with at most 12 lines of source per file.

1. `attributeHungInflightTestSpan` compares declared subtests with completed `ok N - ...` lines. It reports the next unfinished subtest or a possible open handle after all subtests have completed. With no matching progress it leaves the span unknown and searches the full suite.
2. `computeTransitiveImportCone` traces static imports and uses named imports to select re-exports from a barrel module. `extractModifiedLivenessHunks` checks the span from the first to last change per reachable file, with surrounding context, for loops, promises and timers.

**What stays fixed:** Identical `14`-file workspaces and `4`-file uncommitted `git diff HEAD` snapshots, identical `1.5s` `SIGKILL` timeout semantics, identical pinned single-provider OpenRouter endpoints (`effortOverride: "low"`, `temperature: 0.2`, `maxTokens: 32768`), and identical 5-turn multi-turn command loop (`maxReadsPerTurn: 2`).

## 4. What improvement did we predict, and where can the intervention cause harm?

- **Predicted improvement:** Eliminates wasted blind test reruns (`6 -> 0`), cuts exploratory file reads (`5.57 -> 4.07` files/session, `-26.9%`), and boosts multi-turn liveness-repair pass rates while lowering reasoning spend relative to generic anti-rerun prose. Confirmed with **`advance` on 2 of 3 models**: `deepseek/deepseek-v4.1-flash-1214` (`8/10 -> 10/10 = 100%`, `+2/-0` vs stock, `-68.6%` spend & `-54.0%` latency vs prose control) and `tencent/hy4.1-flash` (`2/10 -> 8/10`, `+6/-0` vs stock, `95% CI [+23.1%, +96.9%]`, `0.21x` cost/pass).
- **Mistral regression.** Mistral lost `bi2-06` and `bi2-07` relative to stock. The first session ended after one turn without an edit. On `bi2-07` Mistral edited `inflight-gate.mjs` but the test still timed out. The fixture handles synchronous throws. Its `abort()` method at lines 29–34 deletes the entry without rejecting the promise, outside the 12-line preview. A longer preview might help, but the study did not vary preview length independently.

---

## Mandatory v2 Transfer Gate Audit

1. **Exact Modulator Integration Point:** `src/adapters/pi/pi-hooks.mjs` (`RE_COMMAND_TIMED_OUT` at `line 80`; `timedOut` observation synthesis at `lines 1343–1344`) paired with a new `test_command_timed_out` detector in `src/detectors/universal-build.mjs` (which does *not* short-circuit on `isCancelledOrTimedOut(event)`).
2. **100% Repo-Agnostic Observable Trigger:** Triggered exclusively when `tool === 'bash'`, the command is a test run, and `timedOut === true` (`RE_COMMAND_TIMED_OUT.test(rawText)`), consuming only flushed partial stdout, test files on disk, static workspace `import`/`export` statements, and `git diff HEAD`.
3. **Multi-File / Multi-Turn Realism:** Evaluated in 5-turn interactive tool-calling loops (`list_files`, `read_file`, `grep_files`, `edit_file`, `run_tests`, `finish`) over `10` distinct `14`-file ESM repositories (`4` loop-variant hangs, `3` unsettled-`Promise` hangs, `3` active timer-handle hangs; `90` live multi-turn sessions total).
4. **Offline checks.** `check.mjs` verifies all ten reference workspaces, rejects 30 mutants and reproduces the ten initial timeouts. It checks the expected subtest or post-suite hang and requires that the faulty file appear among the top two candidates. `triage.test.mjs` checks the corrected import handling and missing-progress fallback.

---

## Trial Results: `multifile-hung-test-span-and-liveness-hunk-triage`

- **Frozen `planHash`:** `eac0b6b24fe4124677bf379792d3884fbf91244da1e5e2869f77537964c71de5`
- **Total Trial Spend:** `$0.11974` across `90` multi-turn sessions (`budgetUsd: $0.30`)

### Per-Model Paired Scorecard

| Model (`pin`) | `stock-timeout-tail` (`primary[0]`) | `timeout-anti-rerun-prose` (active prose control) | `inflight-span-liveness-hunk-triage` (`primary[1]`) | Primary $\Delta$ (`+G/-L`) | vs. Active Prose (`+G/-L`) | Verdict |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `8/10` (`$0.0033`, `9.19s`) | `9/10` (`$0.0120`, `19.29s`) | **`10/10`** (`$0.0038`, `8.88s`) | **`+2 / -0`** (`0.92x` $/pass) | **`+1 / -0`** (`-68.6%` $, `-54.0%` ms) | **`advance`** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `2/10` (`$0.0300`, `61.72s`) | `5/10` (`$0.0355`, `73.07s`) | **`8/10`** (`$0.0250`, `50.42s`) | **`+6 / -0`** (`0.21x` $/pass) | **`+4 / -1`** (`-29.7%` $, `-31.0%` ms) | **`advance`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `8/10` (`$0.0037`, `7.18s`) | `8/10` (`$0.0035`, `8.48s`) | `6/10` (`$0.0031`, `6.73s`) | `+0 / -2` (`-17.5%` $, `-6.3%` ms) | `+0 / -2` (`-11.6%` $) | **`retire`** |
| **Cohort Total (`30` cells/arm)** | **`18/30` (`60.0%`, `$0.0369`)** | **`22/30` (`73.3%`, `$0.0510`)** | **`24/30` (`80.0%`, `$0.0318`)** | **`+8 / -2` (`-13.9%` $)** | **`+5 / -3` (`-37.6%` $)** | **2 `advance`, 1 `retire`** |

### Multi-Turn Search & Liveness Telemetry Breakdown

| Arm | Pass Rate | Still Timed Out at Session End | Blind Unedited `run_tests` Reruns | Mean Files Visited / Session | Mean Builder Turns | Total Arm Spend |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `stock-timeout-tail` | `18/30` (`60.0%`) | `10/30` | `6` | `5.57` | `4.50` | `$0.0369` |
| `timeout-anti-rerun-prose` | `22/30` (`73.3%`) | `6/30` | `0` | `5.00` | `4.33` | `$0.0510` (`+38.2%`) |
| `inflight-span-liveness-hunk-triage` | **`24/30` (`80.0%`)** | **`5/30`** | **`0`** | **`4.07` (`-26.9%`)** | **`4.20`** | **`$0.0318` (`-13.9%`)** |

## Limitations

1. Without recognizable progress the original code could blame the first test or report a handle leak without evidence. The full-suite fallback and the import correction were checked offline after the trial. `analyze.mjs` reproduces the original scores. A fresh comparison is needed before recommending the revised diagnostic for a live profile.
2. Static ESM import-cone resolution does not trace dynamic computed `import(variablePath)` expressions, and diff-hunk prioritization assumes the liveness regression was introduced in uncommitted or branch changes relative to `HEAD`.

## Offline Reproduction

```bash
node --test research/interventions/timeout-inflight-liveness-triage/triage.test.mjs
node research/interventions/timeout-inflight-liveness-triage/check.mjs
node research/interventions/timeout-inflight-liveness-triage/analyze.mjs
node research/trials/registry.mjs
```
