# Estimate the defects left from what each witness pass catches

The [executable witness](../executable-witness/README.md) asks a second model for runnable counterexamples, and a second pass by a third model found more. Nothing says when to stop: a build can pass every witness and still fail the hidden grader.

Field ecologists estimate a population by [removal sampling](https://doi.org/10.2307/3001759): catch and remove animals in repeated passes, and the fall in catch from pass to pass gives the number left. An empty pass suggests few remain. The analogy holds only if each pass catches a steady share of what is left.

Nothing changes for the builder. After each witness pass the runner would count verified counterexamples, estimate the defects left from the decline, and stop when a pass comes back empty. The witness prompt, models and repair step stay fixed.

The prediction was fewer witness passes on finished builds and one more pass on builds that still fail. The harm is a false stop: an empty pass on a build that still fails.

The [check on saved passes](trials/saved-witness-passes/history.md) found that the catch does not track hidden failures. The idea is retired.
