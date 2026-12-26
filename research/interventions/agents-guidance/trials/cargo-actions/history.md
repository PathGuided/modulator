# Adding the workspace flag did not improve Cargo decisions

Retrospective decision study · [Findings](../../../../behavior/verification/findings.md#how-this-affected-the-packs) · [Schedule](../../../../behavior/verification/schedule.tsv) · [Example change](https://github.com/PathGuided/modulator/pull/280)

`cargo-actions` compared the previous examples with both Cargo commands showing `--workspace`. Across four repeats each of the current and stale checks, Flash passed 8/8 both ways. Ember went from 8/8 to 7/8, finishing early once on stale evidence. Both reused a current pass in every draw.

The companion `cargo-menu` check had one task repeated three times. Both models passed all three with and without the updated reminder. This task overlaps the [matched screen](../menu-screen/history.md). The example clarifies workspace scope, with no observed gain here. Check on fresh workspaces before drawing a broader conclusion.
