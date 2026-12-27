# Confirming a syntax warning before asking for repairs

Of 208 tracked .mjs files under src at c6fb1bae, the Pi finish gate's syntax helper flags 23 when called directly. Two examples that pass Node's file check are [the Pi review launcher](../../../src/adapters/pi/spawn-review.mjs) and [the harness CLI](../../../src/cli/harness.mjs). One uses module metadata and the other starts with a hashbang. The helper strips imports and exports and wraps the result inside an async function. That also makes module-level returns and some missing exports invisible. These are potential diagnoses. The helper only sees a subset of these files in a real build.

## Transfer gate

1. Borrow [reflex testing](https://pmc.ncbi.nlm.nih.gov/articles/PMC6559616/) from laboratory medicine. Use the first test result to decide if a second method is worth its cost. This motivates a comparison. It says nothing about JavaScript accuracy.
2. In [evaluateRothermelVerifyGate](../../../src/adapters/pi/rothermel-verify.mjs), confirm an existing syntax warning on an unchecked .mjs edit using the same bounded source snapshot, the current Node binary, module grammar and standard input. Never load the project, import its modules or run the edited text. Limit to two checks per finish, keep stock behavior on uncertainty and leave all other extensions alone. At [Pi build completion](../../../src/adapters/pi/pi-hooks.mjs) keep independent missing imports and affected test requests intact. No new user commands or model messages.
3. A selective confirmation could prevent unnecessary repairs. A broader check could find errors that disappear in the wrapper. Compare both with stock and with muting the syntax channel. Replay a checked service followed by a last round of edits across files, including clean changes, real syntax failures, broken imports and unrun tests. This differs from [per-write ABI checks](../abi-export-and-syntax-write-guard/README.md) and tests the shipped [finish gate](../post-edit-unchecked-finish-gate/README.md).
4. Require the exact set of affected paths by kind. A remaining test request cannot excuse a false accusation. Compare missed defects, lost clean passes, false warnings, extra processes and elapsed gate time. Subprocesses block the event loop, and the host grammar can differ from a project's target. Keep a separate boundary for cold starts and excess files. A screen can qualify a live pilot only.

## Confirm warnings before a behavioral pilot

All 23 flagged source modules passed Node's module check on the same snapshot. Two separate calibration variants gave stock one correct decision out of two, with the valid metadata variant flagged. Each candidate got both right. The preflight cross-check used the Node file parser for the authored syntax keys. It also checked missing, extra and wrongly attributed diagnoses, parser failure, other extensions and the two-file budget.

| Method | Exact P/F/I/C | Extra syntax paths | Missed syntax paths | Gained / lost builds | Child starts | Mean ms |
|---|---|---:|---:|---:|---:|---:|
| Stock | 8/10/0/0 | 7 | 5 | — | 0 | 0.93 |
| Confirm | 14/4/0/0 | 0 | 5 | 6 / 0 | 11 | 40.13 |
| Mute | 10/8/0/0 | 0 | 9 | 6 / 4 | 0 | 2.02 |
| Check both | 18/0/0/0 | 0 | 0 | 10 / 0 | 36 | 127.16 |

One exporter service, 18 paired edit histories, one block on macOS, Node 24.9. All arms produced identical named import and test requests. Confirm removed seven spurious syntax paths across six cases. On consumer and coverage the independent reason to stop survived. Muting lost four true alarms. Confirmation still missed a stale export, a top-level return, a duplicate binding and two missing exports in the same build. Checking both files exceeded the prospective 100 ms mean limit. Try one isolated parse for multiple files and measure actual repairs before a runtime change.

These are deterministic finish observations after a simulated prior check, with no paid calls, agent turns or user code execution. Path-level agreement does not establish diagnostic quality. The file and stdin checks use the same version of Node. The sample deliberately stresses grammar differences. The inventory counts direct helper output, with no estimate of which files a real session edits or scans.

## Reproduce from the repository root

Use a checkout with commit c6fb1bae in history. The runner pins the evaluator source by digest and uses the checkout's helper imports.

```sh
D=research/interventions/module-diagnosis
(cd "$D" && shasum -a 256 -c freeze.sha256)
node "$D/check.mjs" --inventory
node "$D/analyze.mjs"
node "$D/analyze.mjs" --replay
```

Replay checks every observation except timing and uses the saved elapsed values for the published decision. To measure again pass `--measure` and a new external log path to analyze.mjs. The observed array follows the frozen schedule in order.
