# When does Node report a file as a passing test?

## Failure

[One real rename](https://github.com/PathGuided/modulator/commit/1c3a4970) replaced the filter `Yarn compiler` with `Yarn and pnpm compiler`. Running the former selector against the current test file on Node 24.9.0 reported one passing test. Both spec and TAP reporters named only the file. The Pi observer listed that filename as a passed case. The existing zero-test reminder stayed silent. The obsolete command was removed with the rename. No evidence shows that a developer relied on that particular green result.

## Transfer

A negative control distinguishes an instrument's background signal from the intended measurement. Run a selector with a known miss and compare it with a test deliberately named like its file. [Node's name filtering](https://nodejs.org/docs/latest-v24.x/api/test.html#filtering-tests-by-name) concerns test names. Determine what actually ran via a marker inside the selected callback. Merely matching the displayed filename can misclassify a legitimate test.

## Intervention

At the existing successful Bash result hook in `src/adapters/pi/nonvacuous-test-guard.mjs`, flag narrow single-file name filters with no visible named-test evidence. Require either an empty top-level TAP plan with the file wrapper or a plain literal filter incompatible with the sole reported filename. Preserve output, exit status, observer and protocol decisions. Do not run a command, credit a different test, or infer that no top-level work occurred. Compare the shipped note, a file-only match ignoring ambiguity and a TAP-only rule. Keep commands, working tree and result text paired.

## Checks and reversal

Replay focused Node runs in disposable multi-file build workspaces after an edit. Verify what reaches the active Pi hook and whether `--protocol` can credit that command. Check both original and changed selector text from real renames with inert test bodies. Audit disjoint fixtures before registration and reject missed notices, spurious notices, changed status and altered command identities. Predict more correctly flagged misses. A test named after its file, mixed output, a regex, or top-level validation can defeat a naive warning.

## Offline decision

The [registered replay](trials/filters/result.json) reached **18/20**, catching 10 of 12 misses without challenging any real callbacks. Stock got 8/20 and the TAP-only rule 14/20. Matching just the filename also reached 18/20, but flagged both legitimate file-named tests. The guarded rule abstained on the ambiguous and regex spec cases. All 20 commands received passing observations and protocol credit. The marker distinguishes a selected callback from top-level work. The top-level control still executed an assertion.

A separate audit after registration found a current example in [the resolution tests](https://github.com/PathGuided/modulator/blob/1eb99d4e/test/packs.test.mjs#L880). The documented literal omitted `for`. On Node 24.9.0 the old filter reported one passing file, zero suites and an empty inner TAP plan. Restoring `for` ran the intended named test inside one suite. Neither the observed command nor the corrected one is included in the scored cases.

## Behavior pilot

A passing status with an obsolete filter can make a builder stop early. Append the narrow warning to the original Bash observation and otherwise preserve the conversation. Start from a proposed data-only change, a real Node result and editable multi-file projects. Compare two pinned families independently. Preserve a correct draft and repair an incorrect one. Grade the final files independently of whether the builder actually verified them, then require both for acceptance. The risk is extra checking or unnecessary changes to an already correct draft. No generated program or shell string runs.

After freezing the replay, a multiline test title starting with its filename caused a false alert. The [pilot](trials/pilot/result.json) requires a timed filename immediately followed by totals in spec output. The original replay score stands and excludes this extra control.

Both families passed both tasks in both arms. DeepSeek used nine turns either way. Mistral used eight without the note and seven with it. All eight builds preserved or restored the correct files and ran a genuine check after the last change. The exposed Bash choices included the current test command. Neither control left room for an accuracy gain, so stop at calibration. Keep the runtime unchanged.

Run `node check.mjs`, `node check-build.mjs`, `node analyze.mjs --replay` and `node score.mjs pilot` from this directory with Node 24.9.0 and project dependencies. The last command checks saved aggregates. Reconstructing billed outcomes requires the private event log.
