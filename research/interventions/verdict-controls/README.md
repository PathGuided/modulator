# Can a deliberately changed input expose a wrong review?

**Hold on all four routes for release logs.** All 192 calls returned correct verdicts, including every reversal that the task required. We observed no false alarms, but we cannot tell which audit policy finds more mistakes when there are none to find.

The [reminder replay](https://github.com/PathGuided/modulator/pull/407) prioritized verdicts that differed when an irrelevant example changed. It had no identical repeat to estimate how often sampling alone would produce disagreement. This screen adds that comparison and counts only original verdicts as audit targets. A fourth call changes a fact that should reverse the verdict. This tests whether a reviewer could appear consistent simply by ignoring all changes.

## Release logs

The [registered plan](trials/release/plan.json) uses [12 synthetic logs](cases.json). For each required job only the last record matching the exact package, revision and job counts. An irrelevant edit reverses a status on a lookalike or superseded record. The decisive edit reverses the last matching status. The original and repeat use identical text. All four are fresh independent calls in shuffled order.

For each model, three of twelve original verdicts can be audited. A probe puts an original answer first if the expected relation fails. Confidence breaks ties, with lower values first. The grader gives no audit credit for mistakes in probe answers. The [scorecard](trials/release/result.json) records full policy charges including unsuccessful calls. The original, repeat and irrelevant calls all agreed on every task. All decisive calls reversed the verdict. No replies were invalid or cut off.

The 192 calls cost $0.0110204695. The experiment uses [four pinned providers](../../../docs/current-pinned-providers.md). The first six logs use short revision identifiers. The other six use long numeric strings. All originals have a last matching status opposite to the preceding exact match, and simply inverting the very last line would get ten originals right. A deterministic parser can solve the whole task. These limitations preclude generalizing the perfect scores to real releases.

Run `node check.mjs` here to check every prompt against the log and exercise the grader and audit ranking. Run `node analyze.mjs` to reproduce the [saved grades](trials/release/observations.json) and scorecard offline. No deployment actions or runtime changes are involved.
