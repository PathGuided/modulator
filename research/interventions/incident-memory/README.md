# Can a past failure become a reusable detector?

The [review parser](../../../test/dsh-review.test.mjs) once lost findings when a model escaped a character that JSON does not recognize. In [patch updates](../../../test/dsh-adapter.test.mjs), an unchanged line can look like a new file header. A literal regression check protects the exact reported input. What if the next bug affects a slightly different spelling or position?

[Immunological memory](https://www.ncbi.nlm.nih.gov/books/NBK27158/) suggests remembering a specific failure and recognizing related cases on later exposure. The software hypothesis is that a manually abstracted detector can find more regressions before an agent accepts a patch. Spending too many checks on familiar failures could hide unrelated regressions.

The [plan](trials/variants/plan.json) gives each arm six checks per candidate. All retain the original incident. The [runner](evaluate.mjs) changes the remaining mix of ordinary contract checks and nearby variations of the incident. Use Node.js from this directory to run `node evaluate.mjs`. This offline study measures fault detection. Agent behavior and the cost of authoring detectors remain open questions.
