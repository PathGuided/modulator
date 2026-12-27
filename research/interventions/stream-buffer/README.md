# Can the shell keep diagnostics before the output index runs?

## Observed failure

The [stored-output study](../store-reference-landmark-toc/README.md) gave the transform complete reports. The [new index](../../../src/transforms/store-and-reference.mjs) can point only into the text it receives. In the headless harness, `src/harness/bash.mjs` retains the first and last 32,768 JavaScript characters. The freight fixture's first discrepancy starts beyond character 33,000 in a 102,804-character stream. Its details can already be gone before storage. These positions are known, so replay those ten reports only as an unscored transfer check.

## Why a rolling buffer?

The [existing diagnostic prioritizer](../../../src/transforms/compact-output.mjs) exploits sparse error lines in long reports. Apply that idea while reading the stream. Reserve room for windows around failure markers before discarding the middle. Compare with simply spending twice the output space. Neither architecture changes how the model reads a stored file.

## Transfer gate

- At the two decoded stream handlers in `src/harness/bash.mjs`, retain bounded diagnostic windows alongside the current ends. Emit them in order, marking gaps, only for failed commands that overflow. Keep `src/harness/session.mjs` delivery and the shipped `storeAndReference` preview unchanged. No new calls or access to files, task text or prior test labels.
- Test the actual shell collector on commands captured from independent Node processes. Use multi-file Node suites with input matrices, real TAP, a check before the edit and an overflowing check afterward. The offline comparison sends each capture through the current storage transform and inspects the text a later tool call could retrieve. No simulated agent or claim of delivery through every adapter.
- Require a clean reference and three independently failing code changes before registration. Calibrate with two disjoint failure locations. Grade the exact failure evidence against full output. Include ordinary successful output, split characters and adversarial line boundaries in checks.
- Expect fewer missing failures when verbose passing tests bracket a failed check. A burst of noise can saturate the buffer. Giving up characters at the edges may discard context or an unrecognized failure. Count the latter as losses. Increased working memory, output disclosure and readability require separate review before deployment. The study measures recoverability and output space, not task success or speed.

## [TAP matrix](trials/tap-matrix/plan.json)

**Advance to independent feasibility.** Each of 12 rate changes produced ten failed parcel quotes per affected zone in a suite of 800 to 2,000 tests. A pass requires at least one named example with both expected and actual values together for **every** affected zone. All cases share one generated three-file project. These are deliberately varied positions and densities, with no estimate of population frequency.

| Shell collector | Complete evidence | Returned text larger than stock |
| --- | ---: | ---: |
| Two 32,768-character ends | 3/12 | 0/12 |
| Two 65,536-character ends | 7/12 | 12/12 |
| Up to eight triggered windows | 9/12 | 0/12 |

[Paired results](trials/tap-matrix/result.json) show six gains and no losses against stock. With three or four interior bursts, keeping the first four and last four windows can crowd out a whole group. This is a limit of the selection rule. The collector still buffers the usual ends while reserving up to 7,168 additional characters plus a partial line. Matching the returned text budget does not imply equal working memory.

Separately, the earlier ten stored-output fixtures each have two predefined discrepancy snippets. Passing their full reports through the shell first left both snippets in only **1/10** stock results. Doubling the ends and using windows each recovered **10/10**. The prototype recognizes discrepancy markers used by those fixtures and the shipped index. These are descriptive replays, excluded from the paired trial.

## Reproduce

From the repository root with Node 24.9.0, Bash and the trial dependencies, run

```sh
node research/interventions/stream-buffer/check.mjs
node research/interventions/stream-buffer/analyze.mjs
```

The scripts run trusted tests in disposable directories. The matrix command runs once before and once after the rate change. The harness then replays the same captured output and exit status per arm. Only the in-memory collector changes. Grading inspects the storage descriptor produced by the default transform, before any adapter writes, redaction or model reads. No raw output is retained. The marker positions can vary with Node version, path length and reporter formatting.

## Follow-up design

The first screen lost every case with three or more interior bursts. Like [sparse output indexing](../store-reference-landmark-toc/README.md), the second screen varies placement. When a ninth window arrives, discard the interior window whose two neighbors span the shortest distance in the decoded stream. Keep the earliest and most recent. Compare with fixed early/late slots, stock, and a fixed minimum separation between retained markers. The trigger, capture width and production integration remain unchanged.

Use disjoint zone counts and failure positions, including dense faults, a late burst already present in the tail, and more faults than slots. Verify the actual external artifact through the active Pi build controller used by the headless harness. Count missing pointers as failures. Calibrate on two new matrices after validating the same clean code and mutants. The selector sees only stream offsets. It cannot recognize concepts, and close but independent faults may compete. Separate edge probes check whether unrelated output displaced by a marker would have survived stock.

## [Clustered delivery](trials/clustered-delivery/plan.json)

The active build controller returned a usable pointer in **48/48** replays. The [new marks](trials/clustered-delivery/result.json) grade the actual file behind that pointer. These 12 matrices use the same generator at new counts and locations, separate from the first 12. Each command was captured once and replayed as a harness-shaped test event. The universal pack was active except for the isolated review rule unavailable to this replay adapter.

| Selector | Artifacts with complete evidence |
| --- | ---: |
| Stock ends | 1/12 |
| First and last four windows | 3/12 |
| Minimum distance of 8,192 characters | 7/12 |
| Discard the most crowded window | 11/12 |

**Hold the choice of selector.** The registered native run cleared the bar for more research. Spacing recovered eight cases over early and late windows with no scored losses or larger returned text than stock. The one miss had nine affected zones. Returning a path does not establish whether a builder will follow it.

**Two unscored counterexamples block deployment.** The check script places an unfamiliar diagnostic after character 30,000. One unrelated failure in the middle displaces that diagnostic from all three window policies. A second failure starting one character before a window closes can also disappear. A separate, bounded supplement could preserve both original ends. Test this before changing the shell collector. These tests do not address mixed stdout and stderr, sensitive output, model latency or peak memory.

To repeat the additional calibration and scored artifact checks, run

```sh
node research/interventions/stream-buffer/adapter.mjs
node research/interventions/stream-buffer/delivery.mjs
```


### Sensitivity to output formatting

A second native replay changed the fixed-gap result from 7/12 to 8/12. In a **post hoc** check, we replaced each temporary path with a constant path label and fixed the width of all duration fields in the captured TAP **before** replaying it through each arm. This changed no test result. It did change the offsets of the diagnostics.

| Delivery screen | Stock | Early and late | Fixed gap | Remove crowded |
| --- | ---: | ---: | ---: | ---: |
| Registered native output | 1/12 | 3/12 | 7/12 | 11/12 |
| Same matrices, normalized output | 1/12 | 3/12 | 11/12 | 9/12 |

The relative ranking **reversed**. The first screen's marks were unchanged. This is one sensitivity analysis of the same tasks. The registry preserves the original decisions. Retaining middle evidence merits more study, but choosing either spacing rule from these data would be premature.

The commands above replay the normalized streams by default for repeatability. Append `--native --report` to either analysis command to see fresh unnormalized scores. These can vary even on the same machine. Native calibrations accept `--native` as well.
