# Does a release verdict depend on its cited evidence?

**Advance to harder cases on all four routes.** Across eight tickets per route, every model identified the unique deciding record, kept the verdict and citation after an unrelated deletion, and answered unknown with no citation after losing that record. The [scorecard](trials/records/result.json) contains 32 complete comparisons and zero unsupported releases. The 96 calls cost $0.0036170335.

The [earlier release study](../verdict-controls/README.md) reversed the decisive status. Here the host removes the record that the reviewer itself cited. Consider two near-identical revision numbers. Seeing a pass on the wrong revision cannot establish that the current revision passed. Seeing no matching record leaves the result unknown, even if the original decision was to hold.

## Method

The [plan](trials/records/plan.json) uses eight partial synthetic job logs. Each has one required package, revision and job combination and five distractors. Four matching records say pass, four say fail. The [runner logic](screen.mjs) removes either the cited record or the first unrelated record that differs from the citation. Only the resulting log enters a fresh call. The agent never sees the previous answer. Each pair counts toward the primary test only after a fully correct original verdict and citation.

All four [pinned routes](../../../docs/current-pinned-providers.md) passed 8/8 in each condition. Every citation was valid, so the planned fallback to deleting the target when no citation was available never ran. All records are synthetic and no actual release occurred.

## Interpretation

This measures sensitivity to missing evidence in a new context. It cannot show how the original decision was made or whether requesting a citation improves an agent. A direct lookup suffices on these fixtures. A stronger test would include independent duplicate evidence that still justifies the verdict after one record disappears. Check whether a reviewer distinguishes those cases from genuinely missing support.

Run `node check.mjs` from this directory to check all deletion choices and grade the expected decisions. Run `node ../../trials/review-screens.mjs` to reproduce the prospective scorecards from [saved grades](trials/records/observations.json) offline.
