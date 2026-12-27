# Which declarations can a builder reuse after a file changes?

A builder changes a module after reading it and then crosses the context
limit. [The previous replay](https://github.com/PathGuided/modulator/pull/528)
showed why a whole-file check can throw away a useful guard after a comment
edit. Comparing displayed lines alone has a different risk. The shipped
[compactor](../../../src/harness/compaction.mjs) omits some operations and
clips lines to 120 characters. Two implementations can display the same
guard and behave differently.

## Transfer gate

Borrow the dependency check from incremental compilation. For a complete
JavaScript read, identify a single enclosing function or class and check
whether its source and the local declarations it refers to survived. This
could avoid rereads after independent changes. A name match can overstate
dependencies when a parameter shadows a variable. Imported state, side
effects and changes outside the file can also escape this check.

- **Trigger.** A read contributed a symbol list that would survive
  compaction. The same file now differs. No task labels or test results
  enter selection.
- **Runtime location.** Capture trusted read provenance and full-read status
  in [the session](../../../src/harness/session.mjs). Keep it through
  repeated calls to `compact`. Validate just before rendering the symbol
  blocks. Keep ordinary steps, user text and failed attempts intact.
- **Feasibility.** A host could provide a trusted syntax parser. This
  experiment uses TypeScript 5.9.3, already used in
  [constraint-loss](../constraint-loss/guard.mjs). Modulator does not ship
  it. The selection function receives source text, never loads project
  code and queries symbols without checking a project. Use file identity on
  unsupported input. Never resolve a parser or a file from rendered text.
- **Control.** Apply each policy to the same final lists from the shipped
  compactor on multi-turn histories with real temporary modules. Vary
  file changes, rereads and the number of compactions. Hold the unchanged
  sibling, output pressure and user request constant.
- **Oracle.** Independently probe the public behavior of the generated
  modules before and after the changes. Require the exact set of viable
  read excerpts, including the sibling. Test the reference, three faulty
  selections and separate calibration files before freezing the plan.

Compare exact owner text, following identifier spellings and following
resolved declarations. The last check uses an in-memory compiler binding
pass and a comment-free printer. This costs more host work and may avoid
dropping useful context after comment edits and parameter shadowing.

The decision is whether to run broader fixture replays. No runtime change
or model inference is part of this study.

## Results

The resolved dependency check recovered six useful excerpts that whole-file
validation dropped. **A subsequent shorthand property probe broke the
check.** Advance only to a broader replay. Deployment remains blocked.

| Filter | Correct out of 18 | Gains vs whole file | Losses vs whole file |
| --- | ---: | ---: | ---: |
| Shipped symbol list | 7 | 6 | 11 |
| Whole file | 12 | — | — |
| Displayed text | 10 | 6 | 8 |
| Exact declaration | 15 | 5 | 2 |
| Declaration and dependency spellings | 16 | 4 | 0 |
| Resolved dependencies with comments removed | 18 | 6 | 0 |

The [frozen plan](trials/owner-source/plan.json) also required zero losses
against stock. The spelling check lost a comment edit within the function
and an unrelated edit to a variable whose name matched a parameter. Only
the final arm passed that gate. Its two changes, resolving bindings and
ignoring comments, were evaluated together.

Three histories illustrate why displayed text alone failed. Moving a
guard between methods, scaling the input before the guard and changing a
threshold beyond the line clipping point all changed behavior while
leaving identical displays. Exact declaration matching caught those
changes but missed two edits to variables outside the function.

## Counterexample after scoring

Replacing `x > cap` with `x > ({ cap }).cap` in the direct dependency
fixture kept the same behavior. Now changing the cap from 20 to 25 left
the old excerpt in place. The compiler returned the shorthand property
symbol at that use site. Our check missed the underlying local variable.

[The post-screen probe](falsify.mjs) reproduces the failure. A more
conservative variant treats the spelling as a dependency unless the
compiler identifies a shadowing parameter. It cleared this probe and the
original regression checks. These checks reuse the evidence that motivated
the fix. Test the variant independently on destructuring, computed access,
multiple declarations and real update histories before a builder trial.

## What the replay measures

- Each history uses two real temporary modules, scripted tool calls and
  simulated test output for pressure. The shipped compactor produces the
  records. The replay checks correspondence with each read and applies
  the filters to the final blocks. The sibling always survives.
- The behavior probe executes only the synthetic charge fixture, before
  and after the change, on integers 0 through 40. It compares return
  values and limit errors. Wider inputs, other exports and external
  effects are outside the oracle. The parser fallback supports a single
  named owner with simple local literal or alias initializers.
- The first run aborted before scoring when a fixture concatenated padding
  with the marker for a move. Correcting the fixture preserved the planned
  move. All 18 histories then scored with zero invalids or cutoffs.
  [Saved identities](trials/owner-source/result.json) include the exact
  prior, sibling and current read selections in display order.
- These are targeted stress cases. No model ran, so the study cannot
  estimate acceptance, turn counts or actual time saved. A local timing
  probe measured about 90 ms for the initial policy and compiler import
  and a median 0.45 ms per warm comparison across 100 small pairs. This
  excludes filesystem access, rendering, compaction and behavior probes.

## Reproduce

Use Node 24 and a trusted TypeScript 5.9.3 installation. If it is outside
Node's resolution path, set `STUDY_TYPESCRIPT` to its entry point. From
the repository root run the following commands.

```sh
study=research/interventions/compaction-declarations
node "$study/check.mjs"
node "$study/analyze.mjs"
node "$study/falsify.mjs"
node "$study/timing.mjs"
```
