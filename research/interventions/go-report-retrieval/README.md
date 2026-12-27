# Can a builder diagnose a failed test without rerunning the suite?

## Observed gap

The [Go recorder study](https://github.com/PathGuided/modulator/pull/542) recovered a test name and source diagnostic in nine of ten edited builds. Stock shell storage retained that evidence for all qualifying tests in one. A builder might never retrieve the added text, or might spend more searching than a second run would cost. The selector can also include unrelated output.

## Intervention and transfer gate

- At `src/harness/bash.mjs` supplement truncated, failed Go JSON results with bounded earlier output captured on failure. At `src/transforms/store-and-reference.mjs` compare the standard stored preview with the same preview over supplemented output. A further control puts an observed source line and failing test in the preview. That arm tests whether direct visibility matters. It has no access to reference answers.
- Use only Test, Package, Action and Output in command output, the exit code and the existing character cutoff. A live system must verify the reporter and keep supplementary records separate from the test observer. Nothing here authorizes running new commands or indicates who caused the failure.
- Recreate the same development checkout and native multi-file test runs. Offer both a line reader and a literal search of the stored artifact. Permit requesting a filtered rerun in every arm. The replay then returns the original captured failing-case records as a controlled stand-in for running the command again. No model can execute code, choose a filesystem path or change the project.
- Predict more correct test and source identifications before asking to rerun, potentially at higher token cost. A too-confident guess or a misleading excerpt can hurt accuracy. Score final correctness separately, including after rerun, and count reruns, turns, cutoffs, charges and latency per route. The primary metric is a retrieval decision, not a completed patch or actual time saved.
- Validate the clean reference, three independent Go faults and grader mutations. Calibrate on two separate histories with model calls only after freezing a small calibration plan. Keep the same model settings and pin in every arm. The prompts contain only public-project test output from temporary copies, with no local run paths, credentials, hidden grading data or private task instructions.

## [Calibration](trials/calibration/result.json)

Both routes passed one of two stock cases without a rerun. DeepSeek requested a rerun on turn 31 and returned the right answer on turn 32 on the missing-prefix case. Keeping the earlier evidence reduced this to four turns with either variant. Mistral answered the inline version immediately. The [calibration plan](trials/calibration/plan.json) allows these routes to proceed independently. No calibration task appears in the scored comparison.

One Mistral stored-only response returned a native tool call outside this JSON protocol. The runner stopped on the unexpected finish reason. We marked that attempt invalid, retained its three billed turns and resumed the remaining three assignments. No request was retried. The invalid attempt's earlier action types were unavailable, so its rerun field is unknown. The checked-in runner handles this response as invalid directly.

## [Scored comparison](trials/triage/result.json)

**Advance both routes to a repair experiment.** Each model found all ten targets once the evidence was searchable. Spending some of the same preview budget on one source line reduced the work further. DeepSeek used 46% fewer total turns and Mistral used 27% fewer than with storage alone. Neither gained another correct answer.

| Route | Evidence | P/F/I/C | Eventually correct | Requested rerun | Turns | Provider seconds | USD | USD per P |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| DeepSeek | Stock | 2/8/0/0 | 10 | 8 | 187 | 304.31 | .012410 | .006205 |
| DeepSeek | Stored | 10/0/0/0 | 10 | 0 | 26 | 34.37 | .001470 | .000147 |
| DeepSeek | Inline | 10/0/0/0 | 10 | 0 | 14 | 21.38 | .001023 | .000102 |
| Mistral | Stock | 2/4/4/0 | 6 | 4 | 50 | 29.25 | .004118 | .002059 |
| Mistral | Stored | 10/0/0/0 | 10 | 0 | 22 | 12.56 | .001526 | .000153 |
| Mistral | Inline | 10/0/0/0 | 10 | 0 | 16 | 9.87 | .001205 | .000120 |

These are totals over ten distinct modified builds reused across arms and routes, one assignment per cell. Provider seconds sum request durations, including concurrent calls. The 315 scored calls cost $0.021753. The 60 calibration calls cost $0.004742 separately.

- The [plan](trials/triage/plan.json) awards P for an accurate test and diagnostic location shown together before a rerun. F includes requesting a rerun. I denotes invalid and C denotes cutoff. Eventual correctness allows reruns and guesses. Every correct scored answer had support in the visible text. In task order, `seen` records this support for the submitted answer and `rerun` records any replay request. Tokens are input then generated. Actions count requested types, including unknown responses as invalid.
- Stock retained a qualifying location on only `maximum` and `exact`. Both models answered those immediately in every arm. The stored preview also exposed `shorthand` and `insensitive`, with the other six searchable. Inline exposed all ten. The earlier offline study required evidence for **every** qualifying failure. Here **one** suffices. Eight stock cases necessarily required replay for a supported answer.
- DeepSeek made 119 stock searches and 48 reads. Restoring access cut those to 15 and one. Inline needed four searches and no reads. Compared with stored, inline was faster in turns on six cases and tied on four. Mistral improved on five, tied on four and took one extra turn on `sorting`. Its four invalid stock responses were native tool calls in a JSON-only conversation. Only four stock failures qualify as paired gains for Mistral, eight for DeepSeek.
- The renderer and scorer recognize the same Go location syntax. A separate check cross-references emitted locations with the pinned source. An early log can still be unrelated to the assertion. A diagnostic is evidence about a symptom. The next trial should require a working patch, preserve tests, use native tools and measure actual reruns. No runtime change follows from this screen.

## Reproduction

From the repository root, run `node research/interventions/go-report-retrieval/analyze.mjs` to validate both aggregate results and reproduce decisions. To rebuild the availability and mutation checks, set `DEV_GO` to a local public development checkout containing revision `7e347144575b042e329f09a3d14110197f6d293a` and run `node research/interventions/go-report-retrieval/check.mjs`. This uses git archive, tar and an offline Go module cache. The study used Node 24.9 and Go 1.26.1. Timestamps and line lengths can vary across builds.

The paid runner is separate. It takes a plan ID and a new private JSONL path outside the checkout, with an OpenRouter key in the environment. Check current route permissions and prices before any new run. The analyzer accepts the same arguments to aggregate private events. Only aggregate results belong in the registry.
