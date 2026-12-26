# Can a past failure become a reusable detector?

The [review parser](../../../test/dsh-review.test.mjs) once lost findings when a model escaped a character that JSON does not recognize. In [patch updates](../../../test/dsh-adapter.test.mjs), an unchanged line can look like a new file header. A literal regression check protects the exact reported input. What if the next bug affects a slightly different spelling or position?

[Immunological memory](https://www.ncbi.nlm.nih.gov/books/NBK27158/) suggests remembering a specific failure and recognizing related cases on later exposure. The software hypothesis is that a manually abstracted detector can find more regressions before an agent accepts a patch. Spending too many checks on familiar failures could hide unrelated regressions.

The [plan](trials/variants/plan.json) gives each arm six checks per candidate. All retain the original incident. The [runner](evaluate.mjs) changes the remaining mix of ordinary contract checks and nearby variations of the incident. Use Node.js from this directory to run `node evaluate.mjs`. This offline study measures fault detection. Agent behavior and the cost of authoring detectors remain open questions.

## Findings

**Hold the replacement.** Mixed checks caught four defects that escaped the baseline and lost three detections. They failed the [registered rule](trials/variants/plan.json) requiring two net gains and zero losses. The [scorecard](trials/variants/result.json) counts a clean acceptance or a correct rejection as a pass.

| Six probes per candidate | Verdict faults detected | Patch faults detected | Gains vs baseline | Losses | False alarms |
| --- | ---: | ---: | ---: | ---: | ---: |
| Incident plus ordinary tests | 5/8 | 5/8 | 0 | 0 | 0/4 |
| Replace two with incident variants | 6/8 | 5/8 | 4 | 3 | 0/4 |
| Incident and five variants | 7/8 | 4/8 | 6 | 5 | 0/4 |

The mixed suite caught handlers that repair only one escape or only the original `\d`. It also caught patch readers that treat indented add or delete headers as real changes. It lost a valid Unicode escape, a filename with a space and the ordering of two files. The focused suite even missed a parser accepting malformed JSON.

The result depends on which probes are displaced. Across all 252 ways to add five probes to each seed, verdict detection ranged from 4 to 8 (mean 6.17) and patch detection from 2 to 7 (mean 4.78). Eleven total detections is close to the sum of those means. This is a sensitivity calculation over the same probes and faults.

The studies use the actual parsers at `58ed15a` and synthetic regressions around them. Explicit expected values grade each input. The union of the probes exposes every injected defect and checks the real parsers and two equivalent input variants. The detector author also constructed the faults. Results describe this particular allocation of checks, with no estimate of production defect frequency, false alarm rates in other repositories or benefit to either model.
