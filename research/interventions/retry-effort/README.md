# One higher-effort turn after a retry edit

## Evidence and hypothesis

The [published retry trial](https://github.com/PathGuided/modulator/blob/3ba1fe2e75fed60fea49a7b911832fa1efbfea2b/research/interventions/helland-retry-sideeffect-idempotency-guard/trials/multifile-retry-sideeffect-amplification-guard/observations.json) reported 3/5 DeepSeek low passes on direct calls and 5/5 through staging helpers with its guard. Both direct failures reached seven turns with two deliveries, one edited file and **more** reasoning tokens than the direct passes. Those bounded synthetic builds leave timing, task difficulty and effort confounded. They do not show that extra thinking helps. They also do not establish which edits would receive the shipped Pi note.

Test an event-triggered control policy. A successful retry edit may require reconciling two effects even before a check fails. If the shipped guard names two distinct collaborators, spend one high request on that evidence. Keep the same prompt, tools, reminder delivery and subsequent effort. Unlike [phase control](../phase-adaptive-reasoning-controller/README.md), [first edit](../plan-turn-reasoning/README.md) or [accumulated errors](../blackbox-sprt-effort-escalator/README.md), this is specific to the newly delivered evidence. Counting names can miss a wrapper that does both jobs. Safe map assignments and attempt telemetry can consume a request unnecessarily.

## Transfer gate

- In active Pi builds, use the successful edit/write path in `src/adapters/pi/pi-hooks.mjs`. Carry distinct `origName` values from `src/adapters/pi/retry-guard.mjs` with the call ID to the existing steer delivery. In `extensions/modulator.ts`, require inherited DeepSeek low in build, honoring manual overrides and `src/config/family-policy.mjs`. Change only the outgoing reasoning effort on one matching request. No shipping change here.
- The isolated Pi extension can reanalyze the exact before/after text and match the resulting formatted note to a new custom reminder with the right call ID and to the request itself. No task ID, file naming convention, hidden test result or model-authored reminder suffices. Restrict this prototype to the specified sandbox and inherited low. No other family or provider.
- Script real native Pi edits and reads across workflow, state and gateway modules. Check arrival in the actual serialized payload at an offline transport. Include harmless, delayed, nested and already-safe edits. Compare low, first successful change, any delivered note and counting findings. A static high schedule would always violate the one-turn criterion and belongs in a subsequent behavioral study.
- Independently execute only authored fixtures under immediate success, transient failure and exhaustion. Verify a clean implementation and at least three faulty variants. Check schedule grading with early, late, missing and sticky effort. Calibrate on two separate projects before freezing the panel. Measure whether a high request coincides with two independently incorrect effects. This is a targeting proxy. Only new free-running builds could measure quality or cost per pass.

## [Pi delivery screen](trials/pi-delivery/plan.json) · hold

**Timing works. The warning alone cannot establish the need for higher effort.** Pi 1.10.0 delivered 12/14 warnings per schedule. The two exceptions were a failed edit and a clean change that deferred updates outside the retry. The distinct-name policy spent eight high requests. Five landed on the target, two on fully working implementations and one on a single defect.

| Schedule | Exact sequence | Dual defects reached / 8 | Off-target activations on controls / 6 |
|---|---:|---:|---:|
| Inherited low | 6/14 | 0 | 0 |
| First change | 8/14 | 7 | 5 |
| Any delivered guard | 10/14 | 8 | 4 |
| Two displayed findings | 9/14 | 7 | 4 |
| Two distinct names | 8/14 | 5 | 3 |

The first-change control also spent early on a limit edit before the retry code changed. Distinct names missed a helper with two mutations, two aliased functions both named `add` and an array assignment the detector did not recognize. It fired on two post-success updates, a quota-only error and keyed map replacements with terminal cleanup. These are off-target under the registered two-defect rule. A single defect can still warrant attention.

A post hoc check fixes the workflow path, input code and collaborators. Calling both updates before sending leaks quota and duplicates the journal. Calling them after a successful send passes all four gateway schedules in these fixtures. The entire guard result is identical. The gateway is the only throwing operation here. If the second update can fail after the first, even moving both after the send may be unsafe.

The [scorecard](trials/pi-delivery/result.json) counts correct request placement. The 70 scripted sessions cover 14 related variations on one contract, with 57 outgoing requests per schedule, all intercepted before network access. No model calls, cutoffs, invalid runs or billed cost. Local timings say nothing about model latency. No evidence here that low is the best effort or that a high request repairs an error. Keep inherited effort until a trigger distinguishes execution order and failure behavior.

## Replay

Use Node 24 and Pi 1.10.0 on PATH. From the repository root with a disposable scratch directory configured as `TMPDIR`, run

```sh
node research/interventions/retry-effort/check.mjs
node research/interventions/retry-effort/analyze.mjs
```

The first command checks two calibration projects, quota and journal mutants, early, late, missing and persistent effort, guard suppression and the identical-warning pair. The second recreates each Pi session and compares serialized effort with the frozen marks. Each service gets a native read, an optional limit edit, a workflow edit or write and another read. Scoring executes the authored expected code only, after exact checks of all project files. The transport stub returns scripted replies and checks the pin on every request. The pilot started at `2f27f024` and replayed after the read-coverage change at `2a1baeaa`.

[effort.mjs](effort.mjs) is a research extension for fresh isolated low-effort builds without user overrides. Supply a bounded, allowlisted snapshot reader and an observation sink. It repeats the local guard scan for measurement. A live product integration would need to reuse the original findings, preserve overrides and separately handle transport retries, other delivery channels and session boundaries. The offline transport in [pi.mjs](pi.mjs) is for a dedicated process with fixed steps only.
