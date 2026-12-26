# N-version side-by-side differential witness and genetic crossover

Compares two independent stock builds from different model families side-by-side against the specification, synthesizes executable differential probes, selects the candidate with fewer confirmed failures, and attempts targeted repair ("crossover") of remaining failing probes.

## Failure observed

Single-build verifiers can anchor to the single implementation they inspect, missing bugs that look internally consistent in the code. Meanwhile, across our six multi-stack development tasks, two cheap workhorse families running vanilla builds (`hy4.1-flash` `3/6`, `muse-ember-1.1` `3/6`) exhibit complementary strengths with a `5/6 (83.3%)` oracle union.

## Concept

Borrows from aerospace N-version programming (Avizienis, 1985) and evolutionary crossover: running two independent implementations in parallel turns behavioral divergence between families into an explicit test target, and cross-pollinating verified separating probes could theoretically exceed the union of either model alone. This is an analogy tested empirically here, not a guarantee that model-authored probes distinguish specification violations from permissible design choices.

## What changes for the agent

Instead of verifying a single build against the specification, two frozen stock implementations (`Impl_A` from `hy4.1-flash`, `Impl_B` from `muse-ember-1.1`) are placed side-by-side:
1. Both families inspect `./impl_a` and `./impl_b` against the specification and emit up to 4 public-API executable probes runnable identically in both repositories.
2. A deterministic offline cross-assay matrix runs every probe against fresh copies of both builds, retaining probes that fail at least one build behaviorally (prioritizing asymmetric separating probes).
3. `nversion-select` picks the build with fewer asymmetric/total failures; `nversion-crossover` runs a bounded repair pass on the winner's remaining failing probes with a deterministic non-regression revert guard over previously passing probes.

## Predicted improvement and failure modes

Predicted to capture the `>= 5/6` oracle union of dual-family stock builds (and surpass it via crossover repair) with zero regressions on mutual passes. Risk: asking a judge to contrast two implementations encourages probes that punish permissible design differences (internal error wording, optional edge formatting, non-mandated defaults), causing false-positive failures on passing builds and mis-selecting the weaker candidate.
