# Build several times and keep the build the others' tests agree with

A cheap model's builds of the same specification differ. On two development tasks the hidden grader accepted seven of fourteen and three of thirteen saved builds of one model. A user who built three times would often hold an accepted build without knowing which one it is. Every builder also leaves its own test suite, written from its own reading of the specification.

[CodeT](https://doi.org/10.48550/arXiv.2207.10397) selects among generated solutions to a programming problem by running generated tests against all of them and keeping a solution from the largest group that agrees. That result is for single functions with tests generated for the purpose. [Side-by-side comparison of two builds](../n-version-differential-crossover/README.md) with probes written by a model was tried in this catalog and did not select the better build. Here no model compares anything: each build's own tests run against every other build of the same model, and the build on which the others' tests pass most is kept.

Nothing changes inside a build. The cost is the extra builds; the selection itself uses no model call.

The prediction was that an accepted build passes more of the other builds' tests than a rejected one, because a rejected build breaks a rule that some other builder tested. It fails if builders share a misreading or do not test the rule at all, and a test that depends on one build's internals fails on every other build for no good reason.

## Result

The [cross-test on saved builds](trials/saved-builds-cross-test/history.md) shows a weak signal and does not justify a paid trial. On one task the other builders' tests pass almost completely on every build, accepted or not: the rule that rejected builds break is one that no builder tested. On the other task agreement picks an accepted build about twice as often as chance, from three accepted builds only, which is about what a second review session reaches at lower cost.
