# Does a drafted reminder still address the observed failure?

A successful test run with an unread diff can produce a draft asking for
more tests. The detector and expected response have both changed.
[The miner](../../../src/distill/failure-miner.mjs) already recommends
`diff_read` for this case. The generic fallback in
[`draftRule`](../../../src/distill/rule-drafter.mjs) instead accepts
`tests_green`. A rerun can satisfy that reminder without reading a single
changed file.

Check the detector pair before accepting a deterministic fallback for a
known mined signal. Compare with requiring a fact placeholder in every
draft. The former uses only the mined detector, its recommended response
and the proposed rule. The latter may also discard precise tool instructions
like a typecheck after a TypeScript edit. Keep existing rules, user-authored
preferences, team callbacks and session behavior fixed. Test the draft
output on multi-turn verification, lookup and review signals. Check the
grader on a reference and three mutants before registration. The outcome
is draft fidelity, not downstream model behavior.

## Inventory at 9f0d7ba7

| Source | Rules or templates | Evidence and decision |
| --- | --- | --- |
| Universal | environment-facts, review-brief, edit-mismatch, missing-path, recover-truncated-write, green-checkpoint, diff-hygiene | Render host context or a specific observed problem. Keep. |
| Universal | use-edit-tools, inspect-diff, review-live-probe | Check for a shell rewrite, a passing run with an unread diff or absent execution. Each has a measurable next action. Keep inspect-diff disabled and preserve the other scopes. |
| Universal | batch-calls | Streak and measured response. [Ember gained three accepted builds](../readback-reminders/trials/repeated-ember/result.json) across 12 attempts. [Hy did not clear the cost bar](../readback-reminders/trials/repeated-hy41/result.json). Preserve the cap and Hy exclusion. |
| Universal | trace-callers | Only a call count triggers the advice. Reading outside the diff is observable, caller relevance is unknown. No paired evidence here for removing a review reminder or substituting a build-time caller search. |
| Opinion | prefer-functional-js, prefer-functional-ui, prefer-class-typescript | Explicit team preferences on successful access by language. Keep opt-in. |
| Opinion | prefer-test-first, prefer-minimal-changes, prefer-defensive-boundaries | Start-of-build preferences with no host fact. Preserve explicit selection, exclude from automatic policy. |
| Drafter | migration rollback, TypeScript check, relative ESM import, Elixir check | Concrete action and observable outcome. Keep. |
| Drafter | edit mismatch, missing path, regression, dirty diff, incomplete file | Include observed facts. Keep. |
| Drafter | shell rewrite, single-call streak | Concrete tool behaviors. A draft is a team proposal and does not inherit universal model exclusions. Review its intended scope separately. |
| Drafter | generic fallback | Check for substitution of an unrelated test expectation before accepting a draft. |

The inventory covers all 12 universal and six opinion `do.tell` entries,
plus the 12 deterministic tell templates. Trigger specificity alone does
not establish a causal benefit. A build-time topology summary and a review
after two calls target different decisions.

## Result

[The replay](trials/draft-lint/result.json) kept all five specific drafts
and rejected three unrelated test reminders for a lookup streak, an unread
diff and a review with no execution. Requiring placeholders instead lost
two useful drafts for batching and native edits. Apply the response check
only to deterministic drafts from detector failures with a recommended
expectation. Leave unknown clusters and team callbacks alone.

Run `node trials/draft-lint/analyze.mjs` from this directory. It checks
the raw template before lint, using a registered expectation on the
intended action and on an unrelated read. The initial grader omitted
the originating path, making a successful edit indeterminate. Passing the
origin also exposed that a sibling read can satisfy path recovery. The
corrected negative control reads a different directory and basename.
Neither adjustment changed the gains or losses between arms.
