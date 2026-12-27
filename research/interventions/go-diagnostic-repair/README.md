# Does earlier failure evidence improve the first submitted repair?

## Observed failure and proposed transfer

In [the retrieval screen](https://github.com/PathGuided/modulator/pull/543), ordinary captures lost eight of ten diagnostic locations. DeepSeek made 119 searches on ten stock reports. Mistral returned four unsupported actions. Making the evidence searchable fixed retrieval in both families and previewing one line reduced turns again. The screen asked for the location itself. A builder might go straight to source, rerun a test or follow an irrelevant log. No patch was graded.

The [event recorder](../go-failure-history/README.md) borrows the idea of keeping a short history preceding a fault. Here the aim is to reduce time spent investigating a regression before proposing a change. The analogy motivates a test. Only independent repair acceptance can support the transfer.

## Transfer gate and controls

- At the failed shell command boundary in `src/harness/bash.mjs`, use the omitted count and structured Go test events to retain bounded earlier records for explicit failures. At `src/transforms/store-and-reference.mjs` spend part of the existing preview allowance on one observed source line. Require positive reporter identification and separate supplementary records from the observer before deployment.
- Compare current capture and preview with supplemented storage plus a visible diagnostic. Keep storage alone as a control in the scored phase. The agent sees only the current report and a public development source snapshot. The transform sees no task labels, grader or reference. Keep tools, edits, routes and checking opportunities identical across arms.
- Use native tool calls over multiple files with literal source search, reads, report access, an optional rerun and submission of a patch. Freeze the first submission. Run independent unchanged tests in a restricted offline WebAssembly environment. Only trusted baseline code runs natively. Fail closed if the reference or containment probes fail.
- Expect fewer investigations and fewer reruns per accepted patch. A first diagnostic can point to an unrelated log, a downstream symptom or only one of multiple faults. Measure final acceptance, paired losses, cost, elapsed time, turns and requested reruns separately. Two disjoint calibration tasks decide whether to proceed on each pinned route. No changes to runtime defaults.

A large multi-file package can emit hundreds of passing events after the first failure. A bounded artifact can lose the triggering output even while preserving its summary. A source location helps only if the builder follows it from the test to the implementation. Check all 183 selected tests against the clean reference and reject at least three distinct production mutations before freezing a plan. Require proof that all selected tests ran.

## Study boundaries

Each assignment starts at the first failed CI report. The host runs the original 183 top-level tests from two files against a trusted, faulted development snapshot. The same captured report is reused within each task across models and arms. Calls use native function tools in a research workspace runner. The model can inspect six source files, search the artifact, request a fresh check and submit line replacements in two production files. The rerun uses the full CI record to select all failing top-level tests, including any missing from the stored report. This grants every arm a strong recovery path. The runner measures through first submission and offers no post-edit feedback.

The coordinator applies edits to a fresh copy and checks it independently. It never runs a candidate natively. It rejects changes to tests, manifests, imports and unexpected root files, cross-compiles offline, and runs the suite with the wazero interpreter. The guest receives no host filesystem, environment, network sockets or stdin. It has 64 MiB of linear memory, a shared 256 KiB output limit and 10 seconds of guest execution. Builder sessions have no turn or time cap. All 183 original test names must start and pass. This checks the selected suite on WASI. It cannot establish general correctness or measure a full Pi session.

## Offline checks

From the repository root, use Node 24 and Go 1.26 with git, tar and local module caches for the development snapshot and the [interpreter](offline/go.mod). Set `DEV_GO` to the local public development checkout containing commit `7e347144575b042e329f09a3d14110197f6d293a`. The scripts use git archives and clean their temporary directories.

```sh
study=research/interventions/go-diagnostic-repair
node "$study/boundary.mjs"
node "$study/negative.mjs"
node "$study/fault-check.mjs"
node "$study/check.mjs"
node "$study/analyze.mjs"
```

The boundary probes exercise the reference, three independent faults, denied edits and resource controls. The negative controls cover each study regression and each component of compound faults. The native report check requires disjoint failing tests for each compound fault. The tool check tests forbidden edits and scripted repairs. The analyzer validates the saved aggregates against their plans.

The separate paid runner accepts a registered phase and a new private JSONL path outside the checkout. Recheck route permissions, charges and local resources before supplying an OpenRouter key through the environment. Only aggregate results belong in the repository.

## [Calibration result](trials/calibration/result.json)

**Hold both routes.** DeepSeek exceeded the [registered](trials/calibration/plan.json) baseline range. Mistral fell below it. Neither qualified for a scored phase. The six other development histories were checked offline only.

| Route | Report | P/F/I/C | Turns | Reruns | Builder seconds | USD | USD/pass |
| --- | --- | --- | --- | --- | --- | --- | --- |
| DeepSeek | Stock | 2/0/0/0 | 31 | 1 | 90.46 | .005994 | .002997 |
| DeepSeek | Inline | 1/0/1/0 | 15 | 0 | 27.00 | .003238 | .003238 |
| Mistral | Stock | 0/0/2/0 | 8 | 1 | 8.75 | .002106 | undefined |
| Mistral | Inline | 1/0/1/0 | 3 | 0 | 2.43 | .000452 | .000452 |

These are totals over two distinct builds per arm, each used once per route. The 57 provider calls cost $0.011790. Each provider turn may contain several tool requests. The scorecard records dispatched requests by category and token totals as input then output. Timings include native reruns and exclude independent grading.

All four submitted patches passed. The other four sessions stopped on the third invalid tool request. Two Mistral sessions stopped on their first turn with three invalid actions each. Those requests came from one batch, before the model received feedback. The original telemetry counts invalid requests without their arguments or rejection category. It cannot establish which argument failed. A shorter session that stops on invalid requests provides no evidence of a faster repair.

On the compound case both DeepSeek patches passed. Stock took 23 turns including a rerun, inline took 11 without one. On the single fault the inline run stopped without submitting, losing a stock pass. This is insufficient evidence to attribute a benefit to the excerpt. Preserve those outcomes and measure the effect of handling failed requests by feedback opportunity in a separate study.

An early candidate that changed a missing-flag threshold survived the original tests. We replaced it before registration with a failure to include inherited flags. All eight final histories and the six individual components of compound faults failed under both native and isolated execution. The recovered report had a diagnostic and terminal failure for all 14 failing test names on the six unscored histories, compared with six on stock. Those counts measure availability only.

### Interface mismatch found after calibration

Rebuilding both calibration reports showed that the stock and inline indexes advertise `read(path, offset, limit)` and a generated file path. This study exposed `read(path, start, count)` and the alias `report` instead. A builder following the index literally could receive an invalid result. Pi accepts the advertised parameters. This is a research runner defect. With only aggregate invalid counts we cannot attribute any individual rejection to it. Do not interpret the invalid rates as native Pi behavior or compare patch quality from these assignments. Keep this runner frozen for the record and use the real read contract in a separate calibration.

## Native read calibration

The [first calibration](trials/calibration/result.json) illustrates an interface confound. A batch can exhaust the invalid-call allowance before the model can correct any request. Recalibrate the same failure-recorder intervention with the installed Pi read declaration, normalization and execution from `src/harness/pi-model.mjs`. Register the exact path advertised in the preview as well as the existing report alias. Restrict inputs to that artifact and the same six sources in a disposable copy. Keep line numbers in returned text for the unchanged patch tool. The test suite, mutation probes, rerun access, first-submission grader and budget controls are unchanged.

Give feedback for an entire batch. End after three consecutive turns with only invalid inspection requests. Never execute a rejected request. Track categorized failures, ignored range fields and batches with at least three rejections under this contract. Use counts only. The first screen did not retain the arguments, so these new observations cannot explain a specific past rejection. Keeping builders working longer may cost more and can magnify repeated errors.

The stock and inline arms within this calibration differ only by the recorded evidence and preview. The two original calibration histories remain disjoint from the six prospective repair histories. Do not pool the runs or estimate a causal effect of changing multiple interface details at once. Recheck both routes against the original baseline range.

The reader uses Pi 1.10.0 locally. The OpenRouter client sends function schemas directly, without Pi's optional constrained sampling preference. Paths are relative and restricted to the exact report or its alias and the six declared files. Positive integer ranges are required. The runner adds line numbers to the text Pi returns, including any continuation footer. Search, rerun and patch submission remain research tools. One grade covers the first complete submission. A turn may request multiple inspections.

In the scorecard, `rejected` counts failed inspections by category. The path category includes out-of-scope and missing paths. `ignored` counts successful reads that included start or count, which Pi ignores. `invalidBatches` counts fully rejected inspection turns and `triple` counts turns with at least three rejected inspections. `threeRejected` flags an assignment with at least three rejections in total under the revised contract. These counters cannot reconstruct the prior sessions.

Run `node research/interventions/go-diagnostic-repair/native-check.mjs` with the same development checkout and installed Pi to verify both advertised paths and the report alias, range reads, path confinement and batch recovery. The probe also reproduces the old rejection on an advertised read.

### [Native read result](trials/native-read/result.json)

**Hold both routes.** Neither met the [eligibility rule](trials/native-read/plan.json). These eight assignments reuse the same two calibration builds. The 62 calls cost $0.042468.

| Route | Report | P/F/I/C | Turns | Reruns | Builder seconds | USD | USD/pass |
| --- | --- | --- | --- | --- | --- | --- | --- |
| DeepSeek | Stock | 1/0/0/1 | 26 | 2 | 192.83 | .016097 | .016097 |
| DeepSeek | Inline | 0/0/1/1 | 18 | 0 | 103.55 | .009157 | undefined |
| Mistral | Stock | 2/0/0/0 | 10 | 2 | 42.76 | .011077 | .005538 |
| Mistral | Inline | 2/0/0/0 | 8 | 1 | 16.63 | .006137 | .003069 |

- Both DeepSeek compound runs reached the 8,192-token per-response limit. On the other build stock recovered from seven rejected path requests. Inline lost this pass after 26 path rejections and three consecutive wholly rejected batches at the end. The stock session also exceeded three individual rejections before passing.
- Mistral exceeded the stock ceiling. Its inline run cost less on each task, 45% less in total. Turns fell from six to two on the first but rose from four to six on the second. Mistral also recovered from five path rejections on the first stock build. The cost result is descriptive on these two builds.
- All 39 invalid inspection requests were path rejections. Neither successful reads with ignored range keys nor schema rejections occurred. The new path category combines several causes including requests outside the six accessible sources. It cannot establish a defect in Pi. The first calibration lacks this breakdown entirely.
- The runner materializes the artifact in a disposable workspace with a relative path. A normal hosted session uses an absolute external path, which takes more preview space and involves separate authorization. No default change or expansion to the six fresh histories follows from these results.
