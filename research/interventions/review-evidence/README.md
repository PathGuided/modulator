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

## Results

**Hold.** Seven of the 15 [constructed reviews](cases.mjs) passed a
submission that failed the original lint check. In five of those seven
the reviewer's next source read showed different bytes. No builder file
changed. The other eight reviews included three correct rejections.
These counts measure a deterministic reviewer that trusts the latest
lint result. They cannot estimate a model's error rate.

| Warning on a proposed pass | Correct decisions | Missed false passes | False alarms |
| --- | ---: | ---: | ---: |
| Existing builder check | 8/15 | 7 | 0 |
| Review copy status at return | 7/15 | 7 | 1 |
| Review copy revision digest at return | 10/15 | 2 | 3 |
| Submitted file contents at return | 12/15 | 2 | 1 |
| Submitted file contents after each command | 13/15 | 1 | 1 |
| Last lint command omits the second no-fix flag | 13/15 | 1 | 1 |

The [recorded traces](trials/copy/result.json) show why the two best
detectors disagree.

- In `retry`, a read-only check found F401. A second invocation with
  `--no-fix` removed the import. Even a correct two-flag check then passed
  on altered code. The final flags looked safe. In `restore` the entry
  bytes were back by the verdict. Checking the files only at the end
  missed that edit. Running a fresh check after restoring them correctly
  rejected the submission in `rechecked`.
- In `suppressed`, `fix-only` hid F821 without editing the file. Only
  the flag rule caught this. The same rule flagged a clean source in
  `healthy`. Comparing bytes instead flagged a harmless comment.
- The revision digest also flagged a new lock file and a mode change.
  Neither changed lint correctness here. The cache created by Ruff
  triggered no alarm. A permission change may matter for other tasks.

These are proposed warnings. We did not rerun commands in response to
them or change a verdict. Comparing submitted bytes after every command
adds repeated reads. Before paying that cost, measure whether reviewers
choose these commands and how often they rely on the altered evidence.
No production changes, billed calls, cutoffs or invalid sessions.

## Reproduce

Use Node 24, Git, Bash and trusted Ruff 0.17.8 first on PATH, on a POSIX
machine with Git file mode tracking. From the repository root run

```sh
D=research/interventions/review-evidence
node "$D/check.mjs"
node research/trials/paired.mjs schedule "$D/trials/copy/plan.json"
node "$D/analyze.mjs"
RAYON_NUM_THREADS=1 NO_COLOR=1 node "$D/analyze.mjs" --run
```

The first command checks calibration and the grader. Analysis checks
the frozen [plan](trials/copy/plan.json), file digests and saved results.
The last command runs the fifteen reviews again and prints measurements
without the hand-written interpretation. We got identical traces on a
second run. Each review feeds all six detectors once.

These fixtures contain only small regular files in disposable Git projects.
Ruff checks two selected rules. The scripted reviewer sees the patch's
file names, runs fixed commands and reads the module before answering.
Its verdict follows the last lint result, even if a human could spot a
contradiction. The observer samples between commands, using the next
scripted request as the boundary. It cannot see edits undone inside
a single command. It is unsuitable for arbitrary checkouts without
bounds and handling for missing files, links and concurrent writes.
