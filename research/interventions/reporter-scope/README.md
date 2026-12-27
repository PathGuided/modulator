# Which Node options can preserve credit for an affected file?

## Failure and evidence

The [first scope study](https://github.com/PathGuided/modulator/pull/709) caught seven missing checks at first finish, but requested two needless reruns. One command had only a TAP reporter. The other used a name pattern that actually selected the relevant callback. A reporter controls presentation. A name filter can hide a failure even though the file was loaded.

## Transfer

Apply the distinction between presentation and selection in query processing. Consume each option together with its value before identifying inputs. Preserve credit only for a small set of known output options. Node documents [test reporters, their destinations and name filtering](https://nodejs.org/download/release/latest-v24.x/docs/api/test.html). These rules motivate the comparison. A path or successful process alone cannot establish callback coverage.

## Host signal and controls

In active builds, after a native edit and a successful direct Node test command, [Pi hooks](../../../src/adapters/pi/pi-hooks.mjs) could pass a bounded set of file arguments to [the shipped Rothermel gate](../../../src/adapters/pi/rothermel-verify.mjs). The agent would see the existing request at first finish for any outstanding downstream tests. Use only the observed command and success. No callback logs, expected results, runner execution or repository-specific labels inform the selector.

Hold edits, results, graph, reviewer and prompt fixed. Compare stock with abstention on flagged commands from the [earlier selector](https://github.com/PathGuided/modulator/blob/049889799a52d9334c4c6ae0c3da83a27c6ef3c0/research/interventions/verified-scope/selector.mjs), the literal TAP/spec exception from [file identity](../test-file-identity/identity.mjs), and keeping all file-looking tokens indiscriminately. Limit the comparison to direct Node commands with explicit literal paths. The earlier identity study concerned repair history and [file-pass](../file-pass) checked vacuous reports. These commands must exercise real callbacks.

## Prediction and harm

A strict parser should avoid treating split values as file operands and keep useful credit for reporters with quoted, repeated or separate arguments. A productive filter may still force a needless rerun. In a package with two clients of an edited helper, a broad rerun can ask for an already exercised file alongside a real miss. Measure both exact requests and unnecessary paths.

Run active scripted builds in isolated Git workspaces with real native edits, real Node tests and two downstream test files. Observe callbacks externally and rerun affected files separately for grading. Compare the actual first decision with reconstructed stock before scoring shadows. Calibrate on two disjoint builds and a clean reference, reject at least three faulty decisions before registration. The decision is whether to try a behavioral pilot. Runtime remains unchanged.

## [Reporter and filter options](trials/flags/plan.json) · advance to a behavioral pilot

Parsing reporter options corrected ten decisions relative to abstention and spoiled none. It removed six unnecessary prompts and shortened four others. A builder receiving the existing one-shot request would see 16 fewer unnecessary file paths. No policy was allowed to change the edit or choose the next move.

| Policy | Exact decisions / 24 | Prompts | Prompts with extra files | Extra paths | Missed failing reruns / 11 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Shipped gate | 12 | 4 | 1 | 1 | 10 |
| Abstain on flags | 8 | 23 | 16 | 25 | 0 |
| Also admit attached TAP/spec | 9 | 23 | 15 | 24 | 0 |
| Keep file-looking arguments | 15 | 5 | 0 | 0 | 8 |
| Parse reporter options | 18 | 17 | 6 | 9 | 0 |

The [24 builds](cases.mjs) share a new project shape. A native edit rewrites a quota cap used by mobile and print clients. The mobile test can pass at ten while print fails at nine. Each file also tests unrelated metadata. The [earlier graph comparison](../unrun-affected-test-cone-finish-gate) accepted supplied test sets. Here the builder gives Pi only a shell command. The grader records which quota callbacks actually ran, then runs each full file independently. It requires the exact set of missed files, including omissions that would pass. If every quota callback ran, only silence passes.

- A split value can be a trap. In `path-value`, the print path is a test name pattern. Only a mobile metadata callback ran. Keeping every path-shaped argument credited both clients. The parser asked for both missing tests.
- The parser correctly handled all ten reporter-only commands, including repeated reporters and streams. It accepts only built-in spec, tap, dot and junit with optional matching stdout or stderr destinations. Unsupported syntax forfeits credit.
- Three partial runs (`selected-one`, `skipped-one`, `shard`) needed only the print file. The parser asked for both. The two productive filters and a concurrency flag exercised both clients yet each prompted a redundant request. Against the shipped gate, the parser made nine gains and three losses on exact decisions and issued 13 more prompts.

The [saved results](trials/flags/result.json) encode path sets in plan order. Zero means neither file, one means mobile, two means print and three means both. The four alternatives ran offline on the same commands and gate as stock. Stock matched the active harness on every first finish. It required 72 scripted replies and four continuation captures. No invalid outcomes, cutoffs or provider calls. Spend and provider cost per pass were $0. No model latency was measured.

The [threshold](trials/flags/plan.json) compares with the earlier conservative policy. This sample deliberately stresses reporter syntax. It cannot estimate how often productive filters occur or whether builders would act on the request. Test voluntary checks and actual repairs in fresh projects before considering any runtime change. Keep the earlier study separate.

## Reproduce

From the checkout root, with project dependencies, Git, Bash, Node 24.9 and a disposable scratch directory in `TMPDIR`, run the following focused checks. Each script removes its own temporary projects.

```sh
node research/interventions/reporter-scope/check.mjs
node research/interventions/reporter-scope/analyze.mjs
```

The two separate calibration projects scored 1/2 for stock and abstention and 2/2 for the parser. The grader accepted a clean reference and rejected five faulty decisions. Four additional parser checks cover untrusted reporter names, destinations and selection options without executing them.
