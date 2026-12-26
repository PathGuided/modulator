# Which edits need a second model call?

The [preview studies](../../trials/casework-builds.md) found very few corrections. They left open how a review policy would behave when the inventory actually changed between turns. Here the editor simulates the result on a fresh copy. It never writes to a real service.

The first policy borrows a prediction error signal from [predictive coding](https://www.nature.com/articles/nn0199_79). Compare the identities affected by a proposed edit with those affected by the same positions after refresh. A match can hide altered eligibility. A separate combined policy also checks for changed flags.

The second policy borrows from [information value theory](https://doi.org/10.1109/TSSC.1966.300074). Estimate how often reviewing a proposal improves the decision, subtracting spoiled correct answers, and divide by mean second-turn cost. Allocate a limited number of calls to the highest estimates. A rare signal may be overvalued or absent from the training examples.
