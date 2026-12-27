# Can a CPU sample locate a hung check before the harness kills it?

**Failure.** In [the earlier timeout study](../timeout-inflight-liveness-triage/README.md), ten of 30 stock runs still timed out. The static alternative inspects recently changed loops near a test. Its authors point out that a computed import or a fault already present at checkout can hide the responsible function. There may be no check output to follow.

**Transfer.** Statistical profiling estimates where the processor spends time. Use a [Node inspector session](https://nodejs.org/api/inspector.html#sessionconnecttomainthread) inside an unreferenced worker to record a short interval near the command deadline. Retain only relative file and declaration line for a dominant repository frame. A hot frame is a place to inspect, never proof of fault.

**Intervention.** For a deliberately profiled direct Node check in a trusted workspace, the integration point is the command launch and timeout result in `src/harness/bash.mjs`. Preload the worker at launch. It uses a private pipe and no network listener. Show the hint only if that same command times out. No automatic rerun, interrupt, deadline extension or change to verification credit. Limit to a single Node entry point. The harness would need an explicit opt-in because the preload can change timing, startup and process behavior.

**Decision and reversals.** Compare the same multi-file checks before and after a change. Score the location of a known non-advancing operation or abstention when the process is idle or finished. Include the earlier static detector and test whether combining the signals helps. A slow computation may legitimately dominate a run. An idle wait after busy work, a shared helper, profiler startup or an unresponsive inspector may hide or misidentify the defect. Require reference locations and reject at least three mutated outcomes during disjoint calibration before freezing the comparison.

## Does the observer cause failures?

A healthy 860 ms operation completed in 918 ms bare and 983 ms profiled. Waiting for the inspector can shift a correct check beyond its original timeout. Compare the same worker started in the background with no handshake. Preserve deadlines, command body and outputs. The reversal is that CPU work that began before the profiler attached can disappear from the profile. Grade recovery and preservation together, and veto any policy causing an extra timeout. Use fixed waits, fixed finite calculations, early hangs and delayed hangs in separate multi-file fixtures.

## Evidence and scope

An [npm workspace installation](https://github.com/npm/cli/issues/3933) stalled until [a change to dependency placement](https://github.com/npm/arborist/pull/343). A [Vue formatting hang](https://github.com/prettier/prettier/issues/12112) led to a [fix in the caller](https://github.com/prettier/prettier/pull/12113). These reports motivate the scenarios. The trial uses original fixtures and does not reproduce those incidents.

The [location screen](trials/locations/result.json) found the repair file or correctly abstained on **9/12** with two frames, **7/12** with one, **8/12** with the full interval, **6/12** with the earlier static hints and **5/12** with no hint. Adding static hints to the tail stack tied at 9/12. The seven planted stalls have terminating single-file repairs. The two scanner cases use the same loop with different import and progress signals. Both caller fixes came from the second frame. Sampling missed the peer traversal and the helper that returned a non-advancing step. It highlighted the deliberately long but finite computation. Timeout status and output matched in all twelve pairs.

The experiment uses direct child processes, fixed scripts and a dedicated file descriptor. No model output or arbitrary workspace code runs. It does not modify Bash execution or the Pi adapter. A result can narrow an inspection, but says nothing about whether a model would repair the bug.

The first timing attempt stopped before scoring because the runner expected every `ETIMEDOUT` to include a kill signal. Count the timeout even if completion races with the kill. The complete rerun uses the same registered comparison, logging each command as it completes.

The [timing screen](trials/timing/result.json) recovered all four hang locations when waiting for startup, but that approach also timed out on three of eight passing commands. Retire it. Background startup located three hangs and preserved all eight passing commands. The immediate loop eluded it. A passing operation finished in 992 ms against the one-second kill. There is little margin to infer timing safety.

## Repeatability

Before a model study, repeat the background comparison on six existing timing conditions. Run a second plain command as a negative control for local scheduling jitter. Rotate the three placements at each duration. Count adverse transitions where both plain checks succeed and profiling times out. A change also seen between plain runs is a warning about the measurement. Neither type of transition proves what caused one specific timeout. Use the timing calibration and grader unchanged.

All 36 finite commands in the [repeat](trials/repeat/result.json) finished, including 12 with profiling. All three delayed hangs were localized and none of the three immediate hangs were. These are repeats of six earlier conditions. Keep ordinary calls unchanged. Advance background collection only to a separate opt-in study of whether builders act on the right location.

## Reproduction

From this directory with Node 24.9.0 and project dependencies, run `node check.mjs`, `node analyze.mjs`, `node timing.mjs` and `node timing.mjs --repeat`. The latter three verify the recorded marks from observations. Append `--replay` to any of those three to collect new timings. Scheduling, optimization and CPU contention can change which checks finish or yield a dominant frame. The one-second limit is specific to the deliberately stalled commands. The separate termination checks use a three-second sandbox guard.
