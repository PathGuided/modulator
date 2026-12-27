# Can a reviewer pass the wrong copy?

## Evidence and transfer gate

**Failure.** The [existing isolation test](../../../test/pi-adapter.test.mjs)
exercises mutations in a disposable review and verifies the builder stays
intact. [Passing verdicts](../../../src/adapters/pi/isolated-review.mjs)
check the builder's revision. What if the reviewer tested a different
version inside its own workspace? In [earlier Ruff trials](../ruff-write-mode/README.md),
an inspection using `--no-fix` could edit a source and hide a violation.
The [review prompt](../../../src/harness/review.mjs) forbids fixes, but
the [warning](../../../packs/stack/ruff/pack.json) applies to builds.
We have no estimate of how often reviewers choose this command.

**Mechanism.** Borrow the working copy integrity check from
[NIST SP 800-86, section 4](https://nvlpubs.nist.gov/nistpubs/legacy/sp/nistspecialpublication800-86.pdf#page=47).
Checking the original alone cannot certify the bytes a verifier saw.
After creating the private Git workspace in
[`runIsolatedReview`](../../../src/adapters/pi/isolated-review.mjs),
enumerate regular files in the submitted diff against its HEAD.
New files are already marked intent-to-add. Capture their initial bytes.
After each [review shell result](../../../src/harness/session.mjs), compare
those paths again. At a passing verdict flag any observed drift for separate
verification. This study only scores the flag. No automatic command, gate
or extra request is introduced.

**Trigger and controls.** Only the review role, private Git diff, ordinary
file bytes, command boundaries and proposed verdict enter that detector.
Use the real isolation runner, active headless review sessions, a scripted
caller and one trusted Ruff version. Replay the same observations for
unchanged production behavior, Git status, final patch and checks across
commands. A task requires a clean Ruff result across a Python package.
A broken import policy in one module can be obscured while checking the
package. Distinguish source from caches, new lock files and metadata.
This is separate from [detecting the first builder edit](../worktree-mutation/README.md)
and predicting write mode before a linter runs.

**Prediction and harm.** The user benefit is avoiding acceptance of an
incorrect clean report. A transient edit could disappear before the final
diff. A harmless edit could waste a review. Diagnostics suppressed without
an edit could defeat every byte comparison. Compare with an independent
nonwriting check on the original package. Before registration require two
separate calibration reviews, a passing reference and rejection of at least
three faulty reports. Count actual false passes and false alarms separately.

## Calibration

On `tax`, Ruff 0.17.8 removed the unused import in the disposable copy.
The next read returned the modified source. The original still failed
F401 while the real isolation runner delivered a scripted pass. Git status
did not change. On `mileage` the clean package remained clean. Stock thus
classified 1/2 correctly and the per-command comparison 2/2. Both sessions
finished without cutoffs. A separate check on `kilometers` verified an
F821 diagnostic reaches a needs-fix verdict. The grader accepted the
reference and rejected four faulty decisions, including ignoring either
diagnostic class. During setup the default rule set also emitted I001.
All comparisons explicitly select F401 and F821.
