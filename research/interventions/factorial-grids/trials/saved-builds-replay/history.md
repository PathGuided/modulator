# Do factorial grids derived from a specification separate accepted builds from rejected ones?

Retrospective offline check · 51 saved builds of one development task (`dev-js-1`, a package validator) from four models · 5 model calls, $0.02

**Problem.** The hidden grader rejected 45 of the 51 builds, 43 of them on the check for a package that changes during validation. In the builds inspected, the failing assertion is where the limit of 100 problems meets the rows that are dropped for changed paths. The specification states both rules, 47 lines apart.

**Intervention.** None was run on a builder. Muse Ember 1.1 read the numbered specification and listed 25 pairs of lines where one changes how the other must be implemented; the pair above was third. For comparison it then wrote two boundary cases for each pair (50 cases). For the first six pairs it wrote a factorial grid instead: two quantities per pair, two or three levels each, and the result for every combination (42 cells). Neither prompt names a task, section or rule. A stronger model turned the cases and cells into runnable checks, with the grader's reference solution at hand for the call signatures; the expected results are the ones Ember wrote.

**Evidence.** Against the reference solution, 48 of the 50 single cases and 36 of the 42 grid cells agree. The two wrong cases name the wrong problem code. The six wrong cells put the package in a folder whose name cannot validate; with a valid name all six agree. Checks that fail on the reference solution are left out of the counts below.

| Hidden grader verdict | Builds | Flagged by a single case | Builds | Flagged by a grid cell |
|---|---|---|---|---|
| Accepted | 6 | 1 | 6 | 1 |
| Rejected on the changing-package check | 31 | 11 | 43 | 42 |
| Rejected on other checks only | 2 | 1 | 2 | 1 |

The single cases ran on 39 of the 47 builds saved at the time; the script stopped on the other eight because a call returned nothing. The grid script ran on all 51. Every flag in the grid column comes from one grid, the limit crossed with the number of changed paths. Its three cells where dropped rows and kept rows together reach the limit fail on those builds; its three cells below the limit pass. The single cases for the same pair flag one build. The accepted build that is flagged fails the same three cells: its dropped rows come from a kind of entry the hidden check does not use.

**Decision.** Advance to paid screens of the open question: whether a builder that has the tables in its specification, or a second session told to turn the rows into tests, produces accepted builds. Limits: one task; the author knew where builds fail before writing the pair-listing step; one grid carries the result; HY4.1 Flash's grid for the same pair chose other quantities and has no cell of that kind; the step that turns cells into checks was done by a stronger model with the reference solution available.
