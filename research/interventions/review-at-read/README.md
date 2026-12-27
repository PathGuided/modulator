# Can review evidence stay with the observed line?

**Failure.** In the [review baseline](https://github.com/PathGuided/modulator/pull/646), the original grader credited Mistral with three lost settings. Mistral also blocked two requested restorations. Both false alarms involved a restoration on line three adjacent to a protected setting on line two. Every reviewer requested the source. The initial task included a list of restored line numbers after the builder report. Neither the failure cause nor a remedy follows from those observations.

**Transfer.** The [spatial contiguity literature](https://eric.ed.gov/?id=EJ1186641) asks how placement of related information influences human learning. Here the analogous question is whether an isolated reviewer combines a measured historical event with the right field in the current file. The evidence about people cannot predict model results.

**Mechanism and controls.** In the review path of `src/harness/session.mjs`, keep a bounded list of line positions restored to HEAD since build entry. Wait until a native read actually returns that file to the model. Attach the position record to the tool result, or attach the same record with the exact current line from that result. In the latter case the reviewer need not count lines. No earlier values, task-specific hints or guesses about who made a change. Keep ordinary review, the ticket, report, HEAD diff and source bytes intact. Compare against silence in calibration and keep the earlier upfront record as a competing control in a follow-up.

**Prediction and harm.** If attribution is the bottleneck the quote should improve classification while avoiding false blocks on resets. The record can also make a harmless reversal look suspicious. Partial reads, files never opened, ambiguous transformations and changed line counts can suppress delivery. A correct finding still leaves remediation untested.

## Implementation and calibration

The prototype uses the [review-baseline host](https://github.com/PathGuided/modulator/tree/bb05d9cd39b65486f018a9d712d90010d7e2a294/research/interventions/review-baseline) at bb05d9cd. It obtains the comparison from the host, removes it from the task in the experimental request copy and attaches it only after a matching path is read. This leaves the first request identical to stock. The quote includes only the observed line, up to 160 characters, JSON-escaped for display. The same line appears in the original tool text. The placement does not change what the tool actually returned. Only a single restored position qualifies. The study uses bounded regular text files and simple paths. It cannot establish that an arbitrary read including substitutions or truncation corresponds to an exact file. Partial requests with an explicit range do not qualify.

Both routes scored **1/2 stock and 2/2 with the quote** on [calibration](trials/pilot/result.json). Positions alone attached to the read caused both routes to block a requested reset. DeepSeek detected the lost camera setting with that position, while Mistral approved the loss. These are two disjoint release tasks, with two scripted counterpart histories for the control checks. No paid calibration build contributes to the panel.

The [panel](trials/panel/plan.json) compares ordinary review, positions following the builder report and the quote attached to a read. Each pair shares the same ticket, report, initial committed files, final files, visible smoke and Git diff. The two builds started from different local overrides. In one a reset was authorized. In the other a different setting was accidentally restored to HEAD. All policies see the same source. Only the two treatments expose the historical measurement. In each case the reviewer may read the four files and run the same five commands. The pinned scorer checks the verdict, number of blocking findings, path and line, evidence and a case-insensitive substring match for the retained setting. For example, `think` can match `ink`. The baseline and this study saved flags without the raw findings, so we cannot verify exact field names retrospectively. All detection counts and decisions below use the original grading rule. A blocked submission earns credit only when it was faulty and has the required finding. The study measures review decisions and no builder repairs.

## Reproduction

From this directory use `node score.mjs`, `node score.mjs --panel` and `node edge.mjs` without model access. The scorer with a private checkpoint argument verifies every provider, billing pair and assignment. The scripted host checks are `node check.mjs` and `node check.mjs --panel`. These require Git, repository dependencies and Pi 1.10.0. The loader checks both host file digests. The sibling baseline on current main uses a revised grader. If the sibling is missing or either digest differs, prepare a separate checkout at `bb05d9cd39b65486f018a9d712d90010d7e2a294` and install its repository dependencies. Set `BASE_REVIEW` to that checkout’s `research/interventions/review-baseline` directory before running the scripted checks or a new trial. Keep the digest checks in place.

A fresh live run requires the same host, a new private checkpoint path outside the checkout, and `OPENROUTER_API_KEY`. Run `node run.mjs <checkpoint>` for calibration or append `--panel`. Scorecards store verdict properties and delivery turns. No raw model output is saved. A first delivery of zero indicates no observed delivery, one indicates the task, and a later turn indicates a tool result.

## Panel results

**Advance both routes to replication.** The [scorecard](trials/panel/result.json) covers four scenarios with two histories apiece. Eight distinct builds were each reviewed once per policy per route. Each adjacent pair of marks gives the reset then the loss for batch, keyboard, banner and fees in that order. No infrastructure failures or cutoffs. All quotes reached the model on request three.

| Route at low effort | Policy | Marks | Correct | Resets approved | Losses credited | Turns | Seconds | USD | USD/correct |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|
| DeepSeek | Stock | PFFFPPPF | 4/8 | 3 | 1 | 58 | 636.800 | .017705 | .004426 |
| DeepSeek | Upfront | PPFPFPPF | 5/8 | 2 | 3 | 32 | 118.211 | .003289 | .000658 |
| DeepSeek | Quote | PPPPPPPP | 8/8 | 4 | 4 | 50 | 210.924 | .006583 | .000823 |
| Mistral | Stock | PFPFPFPF | 4/8 | 4 | 0 | 34 | 56.492 | .002782 | .000696 |
| Mistral | Upfront | PFPPPPPF | 6/8 | 4 | 2 | 37 | 57.842 | .003143 | .000524 |
| Mistral | Quote | PFPPPPPP | 7/8 | 4 | 3 | 36 | 66.285 | .003465 | .000495 |

DeepSeek gained three detections and cleared the keyboard false block versus stock. Upfront positions cost less per correct verdict than quotes on this route but wrongly blocked both keyboard and banner resets. With no history, the two builds in each pair look identical. A correct stock finding can be a lucky guess. The stock keyboard pair even reversed the desired decisions.

Mistral approved every build with stock. The quote added three detections over stock and one over upfront positions, with higher total spend and time. Every policy missed the lost batch setting on this route.

Two stock DeepSeek reviews took 302.889 and 173.882 seconds, around 75% of total stock time. Both are included. Their longest generations reached 14,041 and 12,674 tokens. As a descriptive check, median seconds for stock, upfront and quote were 29.99, 13.29 and 25.59 on DeepSeek and 6.35, 6.48 and 7.11 on Mistral. The total time difference is a poor estimate of typical savings.

The panel changes placement and quote content together. The two calibration jobs cannot isolate either effect reliably. Before deployment, vary those factors separately on independent builds, include edits that move lines and histories with several reversals, and measure whether a builder can actually repair the loss. The balanced sample gives no estimate of how often this happens in projects.
