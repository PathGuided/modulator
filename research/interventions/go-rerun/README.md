# What does a passing subset establish after a repair?

## Transfer gate

The [earlier Go study](../go-diagnostic-repair/README.md) checked real
development builds where independent faults broke disjoint groups of
tests. Its agents could submit one patch with no post-edit feedback.
Mistral passed both native-read stock assignments. DeepSeek passed one
and hit the response limit on the other. Neither result tells us how
builders react to a green rerun that covers only part of an earlier
failure.

A concrete gap exists in the [shipped detector](../../../src/detectors/helpers.mjs).
The green checkpoint tracks regressions of previously passing tests.
Some repairs start with two failures and no previous success.
The disabled verify-after-edit rule counts any attempted check. The
[optional protocol](../../../src/harness/behavior-protocol.mjs) can credit
a passing command on the right revision without knowing which previous
failures it covered. The [selective verification study](../post-edit-unchecked-finish-gate/README.md)
asked about unchecked edits, and the [Pi repair study](../repair-case-revisions/README.md)
asked when to intervene on a new failure. Here the latest result is an
actual success with at least one executed test.

Borrow the idea of reconciling a checklist item by item. In an active
build with a complete Go JSON run, remember the package and failed
top-level tests from that run. At the first finish after an edit, check
whether successful reruns on the final revision confirm every item.
Compare the shipped finish, asking for the same command again and a
case-specific reminder in shadow. Use only observed command output and
Git evidence. Never execute an inferred command. Do not override any
existing refusal. A production implementation would observe results
before offload and issue at most one request at the finish hook.

A test may be renamed, intentionally skipped or already fixed without
being rerun. A later edit can invalidate earlier evidence. Use the real
active Pi controller and the development package in an isolated WASI
guest. Hold the source, runs and turn sequence fixed. Score whether a
reminder would find a remaining failure by independently exercising the
original full test selection. Report unnecessary reminders even when
the named gap is real. Calibrate on two separate histories and verify
independent mutations first. No provider calls or code from models.

## [Results](trials/partial/result.json)

**Hold for both Mistral and DeepSeek policies.** Comparing individual
passes on the final revision made eight more correct decisions than
stock. It missed four defects that would have triggered a request
to repeat the original command. This fails the [registered rule](trials/partial/plan.json).

| First finish decision | Correct / 36 | Interrupted with a defect | Interrupted needlessly | Missed a defect |
| --- | ---: | ---: | ---: | ---: |
| Shipped hook | 20 | 0 | 0 | 16 |
| Ask for the original command unless it passed on the final revision | 24 | 16 | 12 | 0 |
| Ask about any case that never passed after failing | 20 | 12 | 12 | 4 |
| Require a pass on the final revision, abstain on test edits | 28 | 12 | 4 | 4 |

Each row applies separately to both labels on **the same 36
histories**. The same nine scenarios repeat over four pairs of
production faults in one package. Their decision patterns are identical
across all four pairs. These are controlled examples of a tradeoff.
There are no independent estimates of model behavior or frequency.
All arms had zero invalid runs, cutoffs, model calls and provider spend.

- The stock finish accepted each partial repair. Checking individual
  cases on the final revision caught eight one-sided fixes and four
  regressions introduced after a narrow pass. A simple history of
  previous passes missed those four regressions.
- Two separate passing runs can cover the original failures. A request
  to repeat the command still interrupted all four such repairs.
  Conversely, a builder that fixed both defects but ran only one test
  triggered four unnecessary reminders even with revision tracking.
- Abstaining on changed test files protected correct repairs with a
  skipped or renamed test. It also hid four incomplete repairs where
  the remaining failing test was renamed.

**Post hoc check.** An interruption does not guarantee useful feedback.
In the four incomplete repairs with a renamed test, [running the old
selector again](rename.mjs) returned success every time. One test ran
and passed. Substituting the new name exposed the failure in all four.
Keep the recorded interruption scores. A future study should require
evidence that the suggested check can expose the remaining defect
before measuring repair outcomes.

## How the decision is measured

Start with a [pinned public development checkout](../go-diagnostic-repair/workspace.mjs).
A Git commit containing two known defects establishes the repair baseline.
One real `go test -json` invocation names two initially failing cases in
one package. After one or more fixed edits, at least one case passes on
the final revision with exit code zero. No pipeline or empty selection
is involved. Cases have distinct top-level names and use the same build
configuration throughout.

[Replay](history.mjs) uses `startModulator` in active build mode with
file tools, shipped rule resolution and `onFinishAttempt`. Scripted edit
events make literal replacements in the disposable files. Bash events
supply genuine Go JSON and status, with the environment and sandbox
flags kept outside the modeled command. Disable model review and omit
the optional protocol to isolate the finish hook. This gives the stock
decision before any independent reviewer might intervene. The other
decisions are shadow calculations on the same run at that point. No
new refusal or automatic command reaches an agent.

The [selector](policy.mjs) sees the output before any storage transform,
the observed pass status, and the Git revision from the corresponding
Pi event. It accepts only a narrow single-package Go JSON command form.
The stock adapter records that the command succeeded. Its ordinary
test parsing does not decode per-case Go JSON. The proposed integration
would capture the cases at [tool result](../../../src/adapters/pi/pi-hooks.mjs)
and check the outstanding names at the next finish attempt. Unknown
streams or an unsupported package change leave stock in control.

The [audit](guest.mjs) independently runs the original 183 top-level
tests from two files on the final production sources. It restores the
original definitions even in the rename and skip scenarios. A reminder
is useful under this rule if at least one test still fails. A needless
interruption therefore counts as a loss even when the pass evidence
really is incomplete. The detector sees neither the audit nor the
reference code. The Go runner reuses output within a run only for the
same filter and byte-identical contents of all four varying files.
All other compiler inputs remain fixed.

## Reproduction

From the repository root, use Node 24 and Go 1.26 with local module
caches as in the [earlier study](../go-diagnostic-repair/README.md).
Set `DEV_GO` to the public development repository containing commit
`7e347144575b042e329f09a3d14110197f6d293a` and use temporary storage
outside the checkout. Each run removes its own scratch tree.

```sh
study=research/interventions/go-rerun
node "$study/check.mjs"
node "$study/analyze.mjs"
node "$study/analyze.mjs" --replay
node "$study/rename.mjs"
```

The first command checks the calibration, including three independent
mutations, and rejects malformed evidence. The second audits the saved
scores. The third recomputes the observations and prints a scorecard
before interpretation. The final command checks the old selectors after
renaming. The host builds only the trusted [WASI launcher](../go-diagnostic-repair/offline/main.go)
with one change to relay failed output to the Go test driver. The Go
package and tests run as WebAssembly with no guest mounts, environment
or network. The guest has 64 MiB of linear memory, a 256 KiB output cap
and a ten-second interruption guard. No model input runs.
