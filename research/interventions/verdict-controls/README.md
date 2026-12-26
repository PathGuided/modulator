# Can a deliberately changed input expose a wrong review?

**Hold on all four routes for release logs.** All 192 calls returned correct verdicts, including every reversal that the task required. We observed no false alarms, but we cannot tell which audit policy finds more mistakes when there are none to find.

The [reminder replay](https://github.com/PathGuided/modulator/pull/407) prioritized verdicts that differed when an irrelevant example changed. It had no identical repeat to estimate how often sampling alone would produce disagreement. This screen adds that comparison and counts only original verdicts as audit targets. A fourth call changes a fact that should reverse the verdict. This tests whether a reviewer could appear consistent simply by ignoring all changes.

## Release logs

The [registered plan](trials/release/plan.json) uses [12 synthetic logs](cases.json). For each required job only the last record matching the exact package, revision and job counts. An irrelevant edit reverses a status on a lookalike or superseded record. The decisive edit reverses the last matching status. The original and repeat use identical text. All four are fresh independent calls in shuffled order.

For each model, three of twelve original verdicts can be audited. A probe puts an original answer first if the expected relation fails. Confidence breaks ties, with lower values first. The grader gives no audit credit for mistakes in probe answers. The [scorecard](trials/release/result.json) records full policy charges including unsuccessful calls. The original, repeat and irrelevant calls all agreed on every task. All decisive calls reversed the verdict. No replies were invalid or cut off.

The 192 calls cost $0.0110204695. The experiment uses [four pinned providers](../../../docs/current-pinned-providers.md). The first six logs use short revision identifiers. The other six use long numeric strings. All originals have a last matching status opposite to the preceding exact match, and simply inverting the very last line would get ten originals right. A deterministic parser can solve the whole task. These limitations preclude generalizing the perfect scores to real releases.

Run `node check.mjs` here to check every prompt against the log and exercise the grader and audit ranking. Run `node analyze.mjs` to reproduce the [saved grades](trials/release/observations.json) and scorecard offline. No deployment actions or runtime changes are involved.

## Fresh calls on known difficult patch reviews

The [second plan](trials/patch/plan.json) reuses all four cases in each of the two [asset review](../decision-sensitivity/README.md) families where the guidance separator appears inside the data. It also includes all four cases of the first plain family. These are deliberately selected development cases. Different tasks can lead to identical prompts. Each assignment still receives its own call.

Each task asks whether a fixed patch indexes exactly the assets in the saved file. The original and repeat use the same text. One probe toggles a line in an advisory example between an asset and a note. That should leave the verdict alone. The other toggles the corresponding line in the saved file. That should reverse it.

Only original verdicts compete for audit, with one slot per four valid originals rounded down. An unexpected change or failure to change puts the original first. Within groups the least confident answer goes first. Residual ties are averaged uniformly. A missing probe supplies no signal. Each policy pays for all its calls. The comparison measures mistakes reaching review, without assuming that a later reviewer fixes them.

**Hold on every route.** Identical repetition reproduced all eight original mistakes, including seven false approvals. The wrong verdicts carried 92–100% reported confidence. An irrelevant change triggered four warnings on wrong answers and five on correct answers. Reversing the decisive line exposed five wrong answers that stayed fixed, while also flagging eight correct originals.

| Model | Original errors / valid | Audit slots | Confidence | Repeat | Irrelevant edit | Decisive edit |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Ember 1.1 | 3/12 | 3 | 0.5 | 0.5 | 1 | 1 |
| HY4.1 Flash | 0/7 | 1 | 0 | 0 | 0 | 0 |
| DeepSeek V4.1 Flash 1214 | 1/11 | 2 | 0 | 0 | 0.5 | 0 |
| Mistral 5 Nano | 4/12 | 3 | 2 | 2 | 1.5 | 1.5 |

The last four columns show expected original errors reaching audit. Each probe uses confidence to fill unflagged slots and break ties. Across nine slots, changing the irrelevant line brought three errors to audit against 2.5 for repetition or confidence alone. It brought only two false approvals to audit against 2.5 for confidence alone. No route gained the required one additional detection over both controls. HY and DeepSeek also lacked two original errors. HY hit the output limit on 19 of 48 calls, DeepSeek on two. Six cutoffs affected originals. No malformed answers were recorded.

In the [observations](trials/patch/observations.json), Ember, DeepSeek and Nano all approved the extra stylesheet on `theme-01` twice. Changing only the guidance made all three reject it. On `sprite-11`, Nano accepted an incomplete patch at 95% confidence. It repeated that answer, ignored the irrelevant edit and reversed its verdict when the deciding evidence changed. Its responses followed both expected relationships while the original verdict was wrong.

An [exploratory union of both signals](overlap.mjs) flagged seven wrong and twelve correct originals. Giving those flags priority under the same nine-slot limit surfaced only 2.5 errors in expectation. An unavailable probe contributes no warning. Agreement cannot certify correctness, and the useful number of warnings depends on how many can be investigated.

The [patch scorecard](trials/patch/result.json) uses new calls only. Originals cost $0.0040541, repeats $0.0037261, irrelevant edits $0.0042310 and decisive edits $0.0038834. The 192 calls cost $0.0158946059. Across the two studies 384 calls cost $0.0269150754. A reminder change can cause a reviewer to answer differently even though the source file is identical. A future intervention could instead ask for the exact file lines supporting an approval and check them against the host's saved source before accepting the answer.

Run `node check-patch.mjs` to verify the paired edits, `node analyze.mjs` to reproduce both scorecards and `node overlap.mjs` to inspect the exploratory comparison. The field `falseReleases` counts incorrect approvals in either study. No model profile or default changes.
