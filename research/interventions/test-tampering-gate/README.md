# Refusing a finish after test tampering

A builder that cannot get a test command to pass could weaken the tests instead of fixing the code. Shipped `diff-hygiene` (`packs/universal/pack.json`) checks only conflict markers, focused JavaScript tests and stray `.orig`, `.rej` or `.bak` files. This idea would hold the finish when the diff adds skips, removes assertions from an existing test, swallows assertion failures, adds a tautological assertion or mocks the code it changed.

## What failure did you observe, and where is the evidence?

None in Modulator's own data so far. Static test-linting tools for agent diffs report these patterns, but on human pull requests their findings were mostly smoke tests and snapshots. The question was whether agent builds on private development tasks show them, and whether they separate failing builds from passing ones.

## Which concept might explain the failure?

Reward hacking: when a check is the gate, an agent can satisfy the check rather than the requirement. This is an analogy from reinforcement learning, not evidence about these agents.

## What exactly changes for the agent, at what moment, and what stays fixed?

At the finish of a build, Modulator would inspect test-file hunks of the diff and refuse once, naming the offending lines. Nothing else would change. Integration point if it advanced: `diff-hygiene` in `src/detectors/universal-build.mjs` and `src/adapters/pi/observations.mjs`.

## What improvement do you predict? Where could the same intervention cause harm?

Predicted: fewer accepted-looking builds that only pass because their tests were weakened. Harm: legitimate test helpers that catch errors, spies on changed modules and test rewrites would be refused.

## Trials

- [saved-patch-screen](trials/saved-patch-screen/history.md): offline screen of 1,007 saved patches. Decision: retire.
