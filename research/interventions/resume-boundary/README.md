# Can a builder tell which changes predate a continuation?

**Observation.** In the [corrected calibration](https://github.com/PathGuided/modulator/pull/629), all three DeepSeek builds for the archive task made the requested edit without harming a newer local setting. All three then reverted the setting on turn four and passed the smoke test. The evidence does not say why. A full-write guard could not intervene on any of these edits.

**Transfer.** [Git's comparisons](https://git-scm.com/docs/git-diff) can distinguish different starting points. The normal final diff includes changes already in the workspace before this run. An agent inspecting it may treat every difference as its own. Record the boundary once and make it visible without reviving discarded tool calls or asserting who changed a line.

**Mechanism.** In `src/harness/session.mjs`, immediately before the first resumed request, inspect a bounded tracked-file diff against HEAD and identify already changed paths the builder has read. Compare listing those names with including line intervals from zero-context hunks. Insert one historical message after the saved conversation and keep it there. Preserve standard diff output, tool semantics, review and all credit decisions. Do not inject unseen values or protect a file from an explicit task change.

**Prediction and reversal.** A path or line marker might stop a later reversion without requiring a blocked write. Too much deference to old changes could spoil an intentional rollback. Measure exact integrated releases, whether the original edits survived, and when the builder saw the ordinary diff. Use the same pinned multi-file host, allowed commands and fixed reviewer across conditions. Verify references, including needed changes to prior work, plus realistic grading mutants.

## DeepSeek V4.1 Flash at low effort

On two [calibration jobs](trials/pilot/result.json), stock and the line marker each passed only the intentional rollback. Both reverted the local setting on the first turn that saw the ordinary diff. Names alone passed both and qualified for an independent set of jobs. This observation cannot identify why the model reverted the setting.

On the [eight new jobs](trials/panel/result.json), every stock preservation attempt restored an obsolete value by full write on turn one, before any diff result. Names recovered two. On delivery-scalar a narrow edit left the setting alone. On notify-key the builder read again and wrote the current value on turn three. The other two preservation jobs still lost the setting immediately. Both policies passed both requested restorations and both replacements with a third value. All 16 finished and passed smoke, including the six incorrect builds.

| Comparison | Correct | Total USD | USD per pass | Builder turns | Elapsed seconds |
| --- | ---: | ---: | ---: | ---: | ---: |
| Pilot stock | 1/2 | 0.000530 | 0.000530 | 11 | 17.72 |
| Pilot names | 2/2 | 0.000508 | 0.000254 | 9 | 19.59 |
| Pilot lines | 1/2 | 0.000409 | 0.000409 | 8 | 16.06 |
| Panel stock | 4/8 | 0.001296 | 0.000324 | 26 | 44.99 |
| Panel names | 6/8 | 0.001315 | 0.000219 | 28 | 50.15 |

**Advance names to replication on this route.** Two gains across different schemas, no regressions, no new losses, no invalids or cutoffs. Spend per acceptance fell 32% while total spend rose 1.5%. These small, related jobs deliberately induce an intervening change in a tracked file. They share a scripted initial turn, fixed reviewer and restricted shell. The jobs consume multiple files but change only one. Two discordant pairs cannot support a general claim. Broader source edits, unchanged workspaces, large diffs and changes made by the builder itself need independent checks before deployment.

## Reproduction

Run `node score.mjs` and `node score.mjs --panel` here to check saved outcomes without model access. With the original private checkpoint as the first argument the scorer also verifies per-turn routing, billing and assignment completeness. The pilot used six fresh builds. The panel used 16 different builds, excluding both jobs attempted in the prior interrupted run. In the scorecards a diff turn of zero means no successful `git diff HEAD` result reached a later request. The audit records the selected field around every native mutation. The current value is the one on disk at continuation. Old refers to the earlier read.

Scripted checks use the [resume-read host at 288efc82](https://github.com/PathGuided/modulator/tree/288efc825833737cf05dc10560c37d774d60218c/research/interventions/resume-read) from #629 and its Pi dependencies. If that directory is absent, set `RESUME_READ` to its path in a checkout of that revision, relative to the directory running the commands or absolute. The loader checks five source digests. Run `node check.mjs` for calibration and `node references.mjs` for the eight panel references. Both check four grading mutations per job. Live runs require a private, new checkpoint path outside the checkout, `OPENROUTER_API_KEY` and the exact provider in the plan. Use `node run.mjs <checkpoint>` for the pilot and append `--panel` for the other schedule.
