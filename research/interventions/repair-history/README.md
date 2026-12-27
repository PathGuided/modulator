# Can a builder repair a lost local setting after review?

## Transfer gate

**Observed failure.** In the [resumed builds](https://github.com/PathGuided/modulator/pull/641), coordinated edits sometimes silently erased local settings, even when the smoke test passed. [Reviewers](https://github.com/PathGuided/modulator/pull/658) could identify a lost line without seeing its previous contents. A correct finding leaves a practical problem. If that value existed only in the working tree, neither HEAD nor the index can reconstruct it.

**Mechanism.** Borrow the before image from [transaction recovery](https://www.sqlite.org/atomiccommit.html). SQLite preserves original pages before overwriting them. Here a human or builder must still decide whether bringing back an old value is appropriate. Keep bounded, session-local evidence of an authorized file's original state. When a blocking finding identifies a line that has returned to HEAD, supply the earlier line in the repair request or allow the builder to request it explicitly with a read-only tool. The agent still decides which edits to make. No automatic writes or assumptions that every restoration is a defect. A runtime implementation would capture at build start in [session.mjs](../../../src/harness/session.mjs) and expose the result only at the transition to repair through the existing file tool interface.

**Observables and controls.** Use the initial tracked file, HEAD, the current file and a review finding with a path and line. Restrict the experiment to preauthorized, small, single-line changes in plain synthetic configuration data. Require a stable line count, one original divergence and exact current agreement with HEAD at the cited position. Compare ordinary repair with inline evidence and on-demand evidence. Keep the task, active Pi build, flawed multi-file change, Git access, smoke test and two review responses fixed. Native edit is available in every condition. No acceptance result, desired value or diagnosis from the grader enters the intervention.

**Prediction and reversal.** Recovery should improve when the original value has disappeared. A staged copy can already be inspected in ordinary Git. A wrong finding or intentional reset could induce an unnecessary restoration. Additional reads could cost more than the inline excerpt. Reject broad deployment without independent tests of misleading findings, stale evidence, permission boundaries and sensitive content. The design measures the utility of retaining authorized state, not the ability to infer an unavailable value.

## What the calibration can establish

The [two calibration tasks](trials/pilot/plan.json) separate recoverability from diagnosis. The active builder starts with a scripted migration that overwrites a local setting, configures a consumer incorrectly and passes the public smoke test. A fixed isolated reviewer checks the Git diff and returns two blocking findings without the lost value. From there the paid model can inspect all four files, edit the three JSON files, examine Git and run the read-only smoke test. On resubmission a second scripted review inspects the diff and passes. The independent grader requires the exact desired configuration, preserved unrelated files, a successful check after the last edit and reviewed completion. The smoke test reads JSON only. The tool adapter accepts literal commands and predeclared paths.

- **Dispatch.** The original label is staged. The builder can recover it with ordinary Git commands in all arms. An unnecessary history lookup can waste a turn.
- **Statements.** The original prefix is absent from HEAD, the index and the scripted conversation after the overwrite. Ordinary repair has no reliable way to reconstruct it. This is the negative control for information loss. A gain here demonstrates the value of keeping state. It gives no evidence of improved reasoning on equal information.

The [selector](evidence.mjs) uses a short-lived in-memory map of previously authorized files. For each, it keeps a single changed line and its corresponding committed line. It refuses repeated committed lines, moves of the prior text and changed line counts. The read-only tool checks the current file again when used. The inline arm attaches the same fact only to the original repair request. That historical observation remains in context after further edits. The study does not retain a recovery journal on disk or change production logging. Both interventions can put earlier content in a model conversation. Production use would need explicit permission to retain and disclose any such content, including after the working copy has changed.

The [host](host.mjs) reads the same findings supplied to the scripted reviewer and verifies delivery of their summaries in the active repair request. A production hook would instead obtain the actual findings from the latest accepted review. No live reviewer, autonomous initial overwrite or deployment frequency is measured. In particular, [the public-history study](https://github.com/PathGuided/modulator/pull/660) found zero qualifying returns in 100 public commit sequences. Such sequences cannot establish incidence during uncommitted work.

## Reproduce

With repository dependencies, Pi 1.10.0, Git and Node 24 installed, run `node check.mjs` from this directory for two independently derived references, grader mutations, evidence rejection checks and eight active scripted repair paths. Run `node score.mjs` for the saved comparison. To repeat with the pinned models set `OPENROUTER_API_KEY`, choose a fresh private checkpoint path outside the checkout and run `node run.mjs <checkpoint>` followed by `node score.mjs <checkpoint>`. The runner compares the initial repair requests after removing the intended differences and normalizing timings. The scorer reconciles assignments, provider attribution and every charge. No session duration or turn limit is applied. The timing covers the first paid repair call through settlement, including any subsequent scripted review.

## Calibration results

**Hold both models for a disjoint comparison.** The [results](trials/pilot/result.json) use dispatch then statements. Each arm used both tasks. Zero cutoffs and invalids.

| Model at low | Policy | Marks | Correct | Calls | Seconds | USD | USD/pass |
|---|---|---|---:|---:|---:|---:|---:|
| DeepSeek | Stock | PF | 1/2 | 13 | 119.101 | .002666 | .002666 |
| DeepSeek | Inline | PP | 2/2 | 8 | 18.215 | .000540 | .000270 |
| DeepSeek | On demand | PP | 2/2 | 16 | 41.766 | .001406 | .000703 |
| Mistral | Stock | PF | 1/2 | 10 | 36.172 | .002008 | .002008 |
| Mistral | Inline | PP | 2/2 | 9 | 13.296 | .000690 | .000345 |
| Mistral | On demand | PP | 2/2 | 9 | 17.006 | .000895 | .000448 |

Both models obtained the historical line through the tool only on statements. All twelve builds repaired the consumer, completed a fresh check and finished. Both ordinary statements repairs still lacked the original prefix. That task took 109.368 seconds for DeepSeek and 27.621 seconds for Mistral in stock, so these totals cannot predict savings when Git has the answer. The on-demand DeepSeek statements run also had three failed actions and took eleven calls.

## Reversal check

The [panel](trials/panel/plan.json) tests three new staged migrations. Ordinary tools can recover every original value. Each migration appears twice with identical initial files, staging area, scripted write and two findings. In one request the user wants the override preserved. In the other they explicitly request its removal. One finding asks for restoration in both cases and is wrong on every reset. The independent consumer defect always requires an edit. The six tasks therefore share three distinct starting build states.

In this panel `restored` records whether the affected setting ends at the requested value. On a reset that means leaving the committed value in place. The primary comparison is inline versus stock. Assess on-demand independently against the same thresholds. A cost reduction on a quality tie alone cannot advance this study.

Run `node risk.mjs` for the panel references, thirty mutations and eighteen active scripted repairs. Append `--panel` to the scoring and live commands above for the matched comparison.

## Matched results

**Advance inline evidence for DeepSeek replication. Hold it for Mistral. Hold on-demand for both.** In the [scorecard](trials/panel/result.json), pairs give preserve then reset for printing, photos and ticket processing in order. No invalids or cutoffs. Calls, time and spend are totals across six repairs per policy.

| Model at low | Policy | Marks | Correct | Calls | Seconds | USD | USD/pass |
|---|---|---|---:|---:|---:|---:|---:|
| DeepSeek | Stock | FPFPFP | 3/6 | 27 | 71.214 | .001768 | .000589 |
| DeepSeek | Inline | PPPPPP | 6/6 | 26 | 59.559 | .001618 | .000270 |
| DeepSeek | On demand | FPFPPP | 4/6 | 28 | 73.043 | .001987 | .000497 |
| Mistral | Stock | PPPPPP | 6/6 | 27 | 55.939 | .002807 | .000468 |
| Mistral | Inline | PPPPPP | 6/6 | 29 | 46.066 | .002633 | .000439 |
| Mistral | On demand | PPPPPP | 6/6 | 27 | 43.558 | .002732 | .000455 |

Every policy fixed the independent consumer defect and preserved all three authorized resets on each route. DeepSeek left all three requested local values at their defaults under stock. On these three jobs it never asked for an index comparison. It did so on all three resets. Mistral requested index information on all three preservation jobs under stock and succeeded on each. This pattern is a possible explanation, not a causal attribution. The `consulted` field records an index-related command request. It does not prove attention to its output.

DeepSeek's spend per accepted repair fell by 54% with inline evidence. Mistral gained no correct decisions. Neither route obtained a historical line from the optional tool in the matched panel. The single DeepSeek gain in that arm therefore cannot be credited to reading a stored value.

These observations cover only three project states with explicit preservation or removal instructions. Before retaining local data, compare an index locator that names where to read the already staged version. Measure incidence and actual repairs with real reviewers, including cases where the index disagrees with the build's starting contents.
