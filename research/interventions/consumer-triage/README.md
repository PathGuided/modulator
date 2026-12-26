# Can a compiler choose how to review an API change?

**Hold on all four routes.** A failing local type check gives concrete evidence of a problem. A passing check leaves two possibilities. A declaration could already be correct, or the local callers might never exercise the mistake. Skipping every passing project missed all six defects that only affected external callers.

## What changed

[Diagnostic filtering](../evidence-routing/README.md) ran out of room for improvement on simple menus. Here the model has to write the complete public declaration. Following the [earlier type repair study](../typecheck-repairs/README.md), the compiler can see the project files. Only a separate audit includes additional consumers.

The [plan](trials/repair/plan.json) pairs two isolated calls on each project. Direct review shows the request, worker, client, old API and current draft. The other arm adapts to the compiler like a second reader seeking an independent judgment. If compilation fails, the model sees the same material and the diagnostics. If compilation succeeds, it sees the request, worker, client and old API, then reconstructs the declaration without seeing the draft.

The 28 projects include twelve with visible errors, six [compiling drafts that admit forbidden calls](silent.mjs) and ten correct drafts. Six of the correct drafts are [new controls](healthy.mjs). All pass a focused worker test before editing. Only the model’s declaration is substituted. The host never executes it. TypeScript 5.9.3 checks a closed file map with strict options and exact optional properties. A pass requires a type-only declaration without explicit any or suppressed diagnostics that passes both project and external checks.

## Results

| Route | Direct / 28 | Routed / 28 | Visible errors / 12 | Silent defects / 6 | Correct originals / 10 | Skip locally clean / 28 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Ember 1.1 | 28 | 27 | 12 → 12 | 6 → 6 | 10 → 9 | 22 |
| HY4.1 Flash | 2 | 0 | 1 → 0 | 1 → 0 | 0 → 0 | 10 |
| DeepSeek V4.1 Flash 1214 | 21 | 24 | 9 → 9 | 6 → 6 | 6 → 9 | 19 |
| Mistral 5 Nano | 28 | 27 | 12 → 12 | 6 → 6 | 10 → 9 | 22 |

The [scorecard](trials/repair/result.json) includes every call, with failures charged. Skipping is a replay that uses the routed outputs only on the twelve visible errors and leaves the other sixteen drafts untouched. The 224 live calls cost $0.03443.

DeepSeek used 31% fewer dollars per pass and gained three passes overall. It gained none on the silent defects, a requirement of the plan. Both arms already repaired all six. HY exhausted the 1,536-token allowance in 54 of 56 calls, so these scores say little about completed repairs.

**A concrete regression.** On the flight-seat project, both Ember and Nano reconstructed the waitlist variant without its explicit prohibition on a seat. A variable containing a waitlist status and an assigned seat then became assignable. Both declarations compiled locally. The external audit rejected them. This motivates [retaining the draft or making a narrow edit](../incremental-types/README.md).

The tasks are synthetic. One submission per condition leaves sampling uncertainty. The six silent defects were authored separately from the older visible errors, so differences between those groups can reflect the tasks themselves. The intervention also changes evidence and prompt length together. No runtime behavior changes.

## Reproduce

From this directory, run `node replay.mjs` for charges, assignments, grades and decisions. Logs retain submission digests and compiler flags. Raw replies are private, so the replay cannot recompile them. With TypeScript 5.9.3 available to the [checker](../typecheck-repairs/compiler.mjs), run `node qualify.mjs` to rerun the fixture smoke tests, visible diagnostics and external audits of all initial and reference files. This study uses the current fixtures directly. The older pilot’s standalone preflight checks a reminder-pack digest that has since changed, and fails before running its fixtures.

### Additional consumer audit

After registration, [four extra tests](sensitivity.mjs) exposed gaps in the original checks. For example, an inline tuple could be contextually typed as mutable. A separately declared read-only tuple caught that incompatibility. The extra consumers also check explicitly undefined cursors and an unprefixed metric key. All four deliberately weakened examples passed the first grader and failed the additional checks. The strengthened checks changed none of [25 actual submissions](trials/repair/sensitivity.json) across these four tasks. Seven calls had no module to recheck. The original scores stand.
