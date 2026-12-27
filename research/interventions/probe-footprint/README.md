# Can loaded modules narrow final witness rechecks?

[Sequential witnesses](https://github.com/PathGuided/modulator/pull/682) left five scripted builds with two recorded passes and a broken earlier behavior. Replaying a trusted first probe after any change caught every reversal but required eleven extra executions. File overlap between repairs missed three. The first repair's write set differs from what its probe actually read.

Borrow dependency tracking from [incremental builds](https://bazel.build/reference/skyframe). During a trusted Node witness replay in [runProbe](../../../src/adapters/pi/witness.mjs), request [V8 coverage](https://nodejs.org/api/cli.html#node_v8_coveragedir) in disposable storage. Extract only project script names after the child exits. At the last [witness check](../../../src/harness/witness.mjs), compare those paths with changed project files since the recorded observation. No fixture name, probe-specific dependency hint or expected outcome enters selection. Use this as a scheduling hypothesis only. Arbitrary probes can corrupt observations. Production would need explicit authority for a final rerun, trusted instrumentation and reliable coverage of inputs.

Compare no rerun, any change, overlap with the previous repair, observed scripts, and observed scripts with conservative treatment of file additions, removals and non-script changes. Add a random audit of a quarter of skips in expectation. All variants share the same fixed probes and fresh isolated copies of multi-file Node projects. Grade using an independent final execution and the authored product contract. Include the cost of tracing the initial check. Calibration requires an accepted reference and rejection of at least three faulty schedules or outcomes before registration.

Expect fewer redundant probes when a later repair changes a separate module. A loaded module may have no effect on this case. Reads of data, existence tests, new overrides and code interpreted as data can silently escape observation. A strict probe can reject acceptable behavior. Do not treat an absence of evidence as authorization to skip mandatory tests or run additional commands. Only fixed local fixtures and hand-authored checks are executed here.

## Results

**Retire script coverage as permission to skip.** The [comparison](trials/selection/result.json) covers 19 second changes to one service, including one unchanged checkout. The baseline probe accepted a standard fee of 5 after a discount repair. Nine subsequent changes broke the contract. One valid alternative charged 6 and failed that probe. Each selector reuses the same measurements.

| Selector | Correct | Final probes | Misses | False alarms | Projected seconds |
| --- | ---: | ---: | ---: | ---: | ---: |
| Keep the old result | 10/19 | 0 | 9 | 0 | 10.55 |
| Same file as first repair | 11/19 | 2 | 8 | 0 | 11.61 |
| Loaded scripts | 12/19 | 7 | 6 | 1 | 14.83 |
| Also new, deleted or non-script files | 17/19 | 14 | 1 | 1 | 18.93 |
| Every changed checkout | 18/19 | 18 | 0 | 1 | 20.42 |

The conservative selector still missed an existing JavaScript file read as a text label. It eliminated four of eighteen probes, below the [25% target](trials/selection/plan.json). Independently sampling a quarter of its four skips gives 15 expected final probes and a 75% probability of missing the one unobserved regression. Expected total time is 19.47 seconds. These are exact conditional expectations for the observed panel.

Each case ran the same authored Node probe on three fresh copies using the production replay function. The first two runs measured initial evidence with and without tracing in alternating order. The last measured the result after the second change. Each policy's projected time includes one initial observation plus selected final checks. The recorded initial totals were 10.55 seconds plain and 11.21 traced. V8 wrote 1,874,996 bytes over 19 runs. The timing includes copying, process launch, reading results and parsing coverage. It excludes the trial's snapshot comparison and final scratch cleanup. Single-run wall times vary with machine load.

These cases deliberately concentrate on dependency boundaries. Timing and frequency estimates cannot transfer directly to a live cohort. Only an existing first pass is modeled. No live builder, witness search, instrumentation of third-party code or production policy is involved. A complete replay can still disagree with the product contract.

## Reproduction

From the repository root use Git and Node 24.9. The calibration runs the production replay with fixed local probes. The analyzer checks the recorded arithmetic. Replay verifies fresh decisions while retaining the original timing sample. Use `--measure` to print a new sample separately.

```sh
D=research/interventions/probe-footprint
node "$D/check.mjs"
node "$D/analyze.mjs"
node "$D/analyze.mjs" --replay
```
