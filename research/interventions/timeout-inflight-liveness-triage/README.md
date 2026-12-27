# Timeout in-flight liveness triage (`timeout-inflight-liveness-triage`)

## 1. What failure did we observe, and where is the evidence?

When a builder's test suite hangs during a multi-file build (non-advancing `while` loop variant, unsettled `new Promise` branch, or unclosed `setInterval`/`setTimeout` handle blocking Node's event loop), `SIGKILL` terminates the process without a stack trace (`exitCode === null`), leaving only previously flushed passing test lines followed by `Command timed out after <N> seconds`.

In `@pathguided/modulator` today:
1. `src/adapters/pi/pi-hooks.mjs` (`line 80` `RE_COMMAND_TIMED_OUT` and `lines 1343–1344`) accurately detects `timedOut = true` from that exact shell footer.
2. However, **every detector in `src/detectors/universal-build.mjs`** (`lines 159, 179, 223, 240, ...`) immediately bails out via `if (isCancelledOrTimedOut(event)) return unknownResult();`, delivering **zero** structured localization when a test run times out!

In our 90-cell multi-turn trial across `10` `14`-file ESM repositories with `4`-file uncommitted working diffs (`trials/multifile-hung-test-span-and-liveness-hunk-triage/`), `stock-timeout-tail` left `10/30` (`33.3%`) sessions still timing out at Turn 5 (`tencent/hy4.1-flash` collapsed to `2/10`, `deepseek/deepseek-v4.1-flash-1214` missed `2/10`), burned `6` wasted unedited `run_tests` reruns, and required `5.57` file reads per session across unrelated modules.

## 2. Which concept explains the failure?

- **Leslie Lamport (1977), *"Proving the Correctness of Multiprocess Programs,"* *IEEE Transactions on Software Engineering* SE-3(2):125–143:** Distinguishes *safety* faults (which violate an assertion at a concrete program counter and print a stack trace) from *liveness* faults ("something good eventually happens": a well-founded loop variant strictly decreases, an awaited `Promise` eventually settles, or active event-loop handles eventually drain). Because `SIGKILL` interrupts liveness hangs externally with no exception frame, the agent receives *last-completed* progress rather than *current-fault* location.
- **Flight-Recorder Last-Open-Span Attribution $\cap$ Change-Impact Cone Slicing:** Diffing the ordered test spans declared in the test suite against completed spans flushed to stdout before `SIGKILL` deterministically names the exact unclosed span (`[HUNG IN-FLIGHT TEST]` or `[HUNG EVENT-LOOP HANDLE]`). Intersecting that test file's symbol-aware transitive import cone (tracing named barrel re-exports through `src/index.mjs`) with `git diff HEAD` hunks containing liveness primitives (`while`/`do`/`for`, `new Promise`, `setInterval`/`setTimeout`) collapses a 14-file workspace + 4-file dirty diff down to the single defective modified hunk (`10/10` exact hunk recall in `check.mjs`).
- **Analogy vs. Direct Evidence:** Lamport's liveness framework motivates the three target primitive classes; the direct causal evidence comes from isolating `$0-LLM` span-and-hunk attribution against both `stock-timeout-tail` and a matched anti-rerun prose warning (`timeout-anti-rerun-prose`) that names the exact same three primitive classes (`while`/`for`, `new Promise`, `setInterval`/`setTimeout`) without structural localization.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

Whenever a shell test `tool_result` matches `timedOut === true` / `RE_COMMAND_TIMED_OUT` (`src/adapters/pi/pi-hooks.mjs:80, 1343–1344`), `$0-LLM` host code ([`triage.mjs`](triage.mjs)) appends a compact (`<= 16`-line) deterministic diagnostic block:

1. **In-Flight Span Attribution (`attributeHungInflightTestSpan`):** Diffs ordered subtests declared across the executed test suite against `ok N - ...` lines flushed prior to `SIGKILL`, emitting either `[HUNG IN-FLIGHT TEST: <testFile> -> subtest #K ("...") never terminated]` or `[HUNG EVENT-LOOP HANDLE: process exit blocked by active timer/handle after subtests completed]`.
2. **Symbol-Aware Import-Cone $\cap$ `git diff HEAD` Liveness Hunk Slicing (`computeTransitiveImportCone` + `extractModifiedLivenessHunks`):** Traces named ESM imports (filtering barrel `src/index.mjs` re-exports by imported symbol so sibling subsystems are pruned!) and extracts modified `git diff HEAD` hunks inside that cone ranked by Lamport liveness hazard (`setInterval`/`setTimeout`, `new Promise`, `while`/`do`, `for`).

**What stays fixed:** Identical `14`-file workspaces and `4`-file uncommitted `git diff HEAD` snapshots, identical `1.5s` `SIGKILL` timeout semantics, identical pinned single-provider OpenRouter endpoints (`effortOverride: "low"`, `temperature: 0.2`, `maxTokens: 32768`), and identical 5-turn multi-turn command loop (`maxReadsPerTurn: 2`).

## 4. What improvement did we predict, and where can the intervention cause harm?

- **Predicted improvement:** Eliminates wasted blind test reruns (`6 -> 0`), cuts exploratory file reads (`5.57 -> 4.07` files/session, `-26.9%`), and boosts multi-turn liveness-repair pass rates while lowering reasoning spend relative to generic anti-rerun prose. Confirmed with **`advance` on 2 of 3 models**: `deepseek/deepseek-v4.1-flash-1214` (`8/10 -> 10/10 = 100%`, `+2/-0` vs stock, `-68.6%` spend & `-54.0%` latency vs prose control) and `tencent/hy4.1-flash` (`2/10 -> 8/10`, `+6/-0` vs stock, `95% CI [+23.1%, +96.9%]`, `0.21x` cost/pass).
- **Where it causes harm (Clipped-Hunk Premature Focus on `mistral-5-nano`):** Capping a modified hunk preview at `12` lines (`sliceLines.slice(0, 12)`) caused `mistralai/mistral-5-nano` (`8/10 -> 6/10`, `retire`) to focus only on the top lines of a modified 42-line module (`bi2-07`, missing the second unsettle bug in `abort()` at lines 33–38) and once batch a premature `finish` in Turn 1 (`bi2-06`). Production graduation should either scope the preview to `deepseek-v4.1-flash` / `hy4.1-flash` or emit `path:Lstart-Lend` pointers (or full changed hunks) without mid-file 12-line clipping.

---

## Mandatory v2 Transfer Gate Audit

1. **Exact Modulator Integration Point:** `src/adapters/pi/pi-hooks.mjs` (`RE_COMMAND_TIMED_OUT` at `line 80`; `timedOut` observation synthesis at `lines 1343–1344`) paired with a new `test_command_timed_out` detector in `src/detectors/universal-build.mjs` (which does *not* short-circuit on `isCancelledOrTimedOut(event)`).
2. **100% Repo-Agnostic Observable Trigger:** Triggered exclusively when `tool === 'bash'`, the command is a test run, and `timedOut === true` (`RE_COMMAND_TIMED_OUT.test(rawText)`), consuming only flushed partial stdout, test files on disk, static workspace `import`/`export` statements, and `git diff HEAD`.
3. **Multi-File / Multi-Turn Realism:** Evaluated in 5-turn interactive tool-calling loops (`list_files`, `read_file`, `grep_files`, `edit_file`, `run_tests`, `finish`) over `10` distinct `14`-file ESM repositories (`4` loop-variant hangs, `3` unsettled-`Promise` hangs, `3` active timer-handle hangs; `90` live multi-turn sessions total).
4. **3-Mutant Grader Audit (`check.mjs`):** Offline `check.mjs` verifies all `10/10` `referenceFiles` complete and pass `100%` within `1.5s`, all `10/10` `initialFiles` deterministically time out matching `RE_COMMAND_TIMED_OUT` with zero V8 OOM crashes, all `30/30` realistic multi-file mutants (`unrepaired-hang`, `early-break-bandaid`, `partial-fix`) fail (`0%`), and all `10/10` `$0-LLM` triage blocks pinpoint the exact hung test span and buggy modified file.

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

| Arm | Pass Rate | Still Timed Out at Turn 5 | Blind Unedited `run_tests` Reruns | Mean Files Read / Session | Mean Builder Turns | Total Arm Spend |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `stock-timeout-tail` | `18/30` (`60.0%`) | `10/30` | `6` | `5.57` | `4.50` | `$0.0369` |
| `timeout-anti-rerun-prose` | `22/30` (`73.3%`) | `6/30` | `0` | `5.00` | `4.33` | `$0.0510` (`+38.2%`) |
| `inflight-span-liveness-hunk-triage` | **`24/30` (`80.0%`)** | **`5/30`** | **`0`** | **`4.07` (`-26.9%`)** | **`4.20`** | **`$0.0318` (`-13.9%`)** |

## Limitations

1. Last-open-span test attribution relies on the test runner flushing completed subtest lines to stdout prior to `SIGKILL`; when a test harness buffers 100% of stdout in userland memory until suite exit, attribution gracefully falls back to the full test-command transitive import cone intersected with `git diff HEAD`.
2. Static ESM import-cone resolution does not trace dynamic computed `import(variablePath)` expressions, and diff-hunk prioritization assumes the liveness regression was introduced in uncommitted or branch changes relative to `HEAD`.

## Offline Reproduction

```bash
node research/interventions/timeout-inflight-liveness-triage/check.mjs
node research/interventions/timeout-inflight-liveness-triage/analyze.mjs
node research/trials/registry.mjs
```
