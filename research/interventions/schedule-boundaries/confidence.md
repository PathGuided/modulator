# Does verification still work on proposed files?

We asked Ember 1.1 and HY4.1 Flash for inclusive UTC ranges describing daily run windows. The [first study](trials/confidence/plan.json) used eight schedules aligned to five-minute ticks. All 32 calls passed. The [second study](trials/offgrid/plan.json) kept the same criteria on eight new schedules with windows between ticks. Some windows contain no sampled tick. A sub-tick window can also contain exactly one tick.

Each route sees every request once with and once without a request for a confidence estimate. The prompt comparison measures correct files, lost passes and model charges per pass. The separate checker comparison uses the **same submitted file** for both algorithms. Confidence never changes the checks.

The [runner](confidence.mjs) reads the proposed file from a disposable directory. The simulated reference service answers individual tick queries using local time. One checker reads from tick zero to the first difference or the end. The [other checker](window-check.mjs) counts the configured windows and applies the [transition bound with fallback](transition-bound.md). The grading oracle paints every minute of each run onto the UTC grid and compares all 288 decisions independently. Sampling at fixed instants preserves the two-change bound per window, even when a window contains no tick.

## Observations

| Schedule and model | Plain passes | With estimate | Plain USD per pass | Estimate USD per pass | Scan reads | Bound reads | Fallback files |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Aligned, Ember | 8/8 | 8/8 | 0.000338 | 0.000309 | 4,608 | 1,812 | 6/16 |
| Aligned, Flash | 8/8 | 8/8 | 0.000211 | 0.000337 | 4,608 | 1,812 | 6/16 |
| Between ticks, Ember | 8/8 | 8/8 | 0.000323 | 0.000314 | 4,608 | 1,246 | 4/16 |
| Between ticks, Flash | 8/8 | 7/8 | 0.000234 | 0.000421 | 4,320 | 1,235 | 4/15 |

**Hold both interventions on both routes.** Asking for confidence added no passes. Flash hit its output limit on the second study's `last` ticket when asked for an estimate. That call counts against model spend and produced no file to check. The 64 calls cost $0.01946782 in total.

The verifier reduced reference reads from 18,144 to 6,105 across 63 files, a 66.4% saving. It agreed with both the scan and the independent grader throughout. But every delivered file passed. All 31 returned estimates were between 97 and 100, so **neither trial tested a confidently wrong submission**. The registered decision required at least one actual wrong file per route. The [first](trials/confidence/result.json) and [second](trials/offgrid/result.json) scorecards both keep the checker on hold.

One label read is the unit of verification cost. The results exclude local scans, obtaining the configuration size, service latency and the cost of making the proposal. All reference labels came from a local simulation. With a cheap local reference, direct comparison may be faster. These studies used one draw per condition and model, with shared schedules across arms. They cannot establish an effect on total cost or a real-world error rate.

## Checks and next test

From this directory run `node confidence-results.mjs` to replay decisions, costs and verdict counts from recorded observations. Raw responses were discarded. Run `node check-verification.mjs` to derive each target independently by rounding the start and exclusive end up to the next grid point. It checks all 16 targets and all 4,608 one-tick changes against both methods. Both reject every injected error. This is an offline check of the verifier, separate from the model trials.

The next question is whether the same reasoning saves work on historical configurations with known mistakes and a genuinely expensive reference. Measure the cost of validating metadata and compare with both full execution and local reconstruction. Keep a full scan when the configuration or service version cannot be verified. A pause, exception day or time change can invalidate the bound.
