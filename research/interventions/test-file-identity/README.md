# Does a file path identify the test that regressed?

## Observed failure

In the [Pi repair replay](https://github.com/PathGuided/modulator/pull/521), two packages printed the same test label. The repair ledger called the second failure a regression or repeat even though a different test had run. Matching full commands removed four false alerts but lost four genuine alerts when the invocation changed. Both methods scored 6/10.

## Mechanism

Borrow the distinction between a resource and its reference from [relative reference resolution](https://www.rfc-editor.org/rfc/rfc3986#section-5). A runner may execute the same file when the caller switches directories or changes concurrency. A normalized filename could preserve history across these changes. A test can also read configuration relative to the process's working directory. Then the same file can exercise a different package. This study includes both interpretations.

## Transfer gate

- In `src/adapters/pi/pi-hooks.mjs`, key prior passes and repeated failure signatures when the host receives named test outcomes. Keep the existing edit requirement, attempt count and delivery timing. For one explicit Node test target, try the resolved file and label. Keep environment settings and unknown options distinct. Fall back to [testCheckKey](../../../src/shell-command.mjs) for unsupported commands.
- The host can observe the workspace, shell command, runner, output labels and exit status on successive checks. Only ordinary relative paths in a single checkout and known Node flags are considered. No runner instrumentation or model calls.
- Two checks straddle an edit in a disposable multi-package project. Real Node runs feed Pi's observation parser. Shadow policies score whether a prior result belongs to the current failing case. This isolates one decision in the ledger. The earlier study exercised delivery through the hook.
- Before registration, run a correct implementation and three broken variants in separate calibration projects. Keep expected identity outside the policies. Include a same-file, different-configuration reversal and a different-file, same-label reversal.

## Prediction and harm

File identity should prevent sibling collisions while retaining genuine alerts after harmless invocation changes. Falsely joining checks could direct repairs at the wrong package. Losing a real warning could conceal a regression. A conservative alternative keeps the working directory in the key. Use the paired outcomes to decide which, if either, merits a wider Pi replay.

## Findings

[Plan](trials/configuration-switch/plan.json) · [Paired outcomes](trials/configuration-switch/result.json)

The same Node test ran twice, once from the workspace root and once from its package. When it took a fixed input, the two commands checked the same behavior. When it loaded a local capacity file, the input changed from 8 to 2. The edited code still passed with the old configuration. Both command pairs and printed test labels looked identical to the policies.

| Key paired with the label | Correct decisions | False matches | Missed matches |
| --- | ---: | ---: | ---: |
| Label alone | 8/14 | 6 | 0 |
| Command | 8/14 | 0 | 6 |
| Resolved file | 12/14 | 2 | 0 |
| Resolved file and working directory | 12/14 | 0 | 2 |

**Advance the directory-aware comparison to Pi replay.** It recovered four genuine matches over command identity on these fixtures, two after a concurrency change and two after spelling a path with `./`. It missed the two genuine matches across working directories. File alone made the opposite error, joining the two histories across different configurations.

These are seven command pairs, each tested with a previous pass and a previous failure. The two histories for a pair share code. The score measures the match decision only. It does not estimate the frequency of either error, whether Pi would deliver a reminder, or how a model would respond.

The study uses a fixed shell origin, simple POSIX paths and one explicitly named file per command. It does not establish how to handle symlinks, test discovery, duplicate labels in a single file or configuration changes behind an unchanged command. Concurrency is incidental here and could affect other test suites.

## Reproduction

Run from the repository root on Node 24 with the trial dependencies installed. The checker creates disposable multi-file projects under the system temporary directory. It executes the Node runner directly, records equivalent command text and passes the output to [Pi's parser](../../../src/adapters/pi/observations.mjs). All four policies share two observations per scenario. For each configuration switch, a separate audit runs the edited code under the original configuration. Its result stays outside the comparison.

```sh
node research/interventions/test-file-identity/check.mjs
node research/interventions/test-file-identity/analyze.mjs
```
