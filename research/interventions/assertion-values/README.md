# Which values survived a failed test?

## What did the builder lose?

The [multi-file triage study](../failing-test-hunk-attribution/README.md) found that stack frames could point at a shared defect. It also had a separate failing assertion. In an exploratory replay of those ten workspaces with Node 24's TAP reporter, all eleven failed names survived the shipped shell preview on each run. The independent assertion's expected and actual fields disappeared in every preview. The inputs here are fresh so the screen can test the same risk at different output positions.

## What could explain it?

[Node's strict equality assertion](https://nodejs.org/docs/latest-v24.x/api/assert.html#assertstrictequalactual-expected-message) contrasts an actual value with an expected one. Treat these as a pair belonging to one test. The name alone can locate a check without saying how the code failed it. Preserving a short, complete comparison could save a builder from rerunning that check to recover the values.

## Transfer gate

- In [compactOutput](../../../src/transforms/compact-output.mjs), handle a failed Node TAP run after the normal [shell trigger](../../../packs/universal/pack.json) and before rendering the preview. Use only the exit status, text and preview limits. Pi extracts observations from the original output. The candidate would change only the text shown to the model.
- Run real Node tests through multiple modules in temporary projects. Check that the original command produced named failures through [Pi's parser](../../../src/adapters/pi/observations.mjs). Compare the identical result under stock compaction, dropping internal stack frames and reserving space for complete numeric comparisons. Keep the shipped limits across arms. Exclude oversized results handled by external storage.
- Before freezing the plan, require a correct implementation to pass and three distinct faulty variants to fail. Calibrate on separate projects. Verify the evidence grader rejects mixed values, missing names and reversed operands.

## What would count against it?

Predict more complete evidence with no lost failure names. A comparison can crowd out another failure or pair numbers from separate cases. Multiline values and duplicated titles make attribution harder. Measure evidence availability only. A future trial must check whether builders actually use the values in later edits.

## Results

Under the [preregistered plan](trials/node-tap/plan.json), a preview passes if it retains every failed test name and shows every numeric mismatch under the right name. Each of eight temporary projects produced one failing command result shared by all three arms. The [results](trials/node-tap/result.json) cost $0 in model calls.

| Preview | Complete outputs | Failed names shown | Numeric pairs shown | Outputs with a wrong pair | Frame locations lost vs stock |
| --- | ---: | ---: | ---: | ---: | ---: |
| Stock | 3/8 | 71/71 | 5/14 | 0 | 0 |
| Drop internal frames | 3/8 | 71/71 | 6/14 | 0 | 0 |
| Reserve space for comparisons | 8/8 | 71/71 | 14/14 | 0 | 0 |

The excerpt recovered the five incomplete outputs. All three previews had the same ceiling of 120 lines and 8,192 bytes. Actual lengths can differ. For each project we counted distinct application and test file locations visible in stock. This check can miss lost stack context, repeated frames and other displaced lines.

**Post hoc check.** The excerpt added 72–178 bytes over stock per preview. To check whether extra text alone explained the gain, we let the stock compactor expand both its head and tail windows up to the exact line and byte limits used by each excerpt preview. It still passed 3/8. This comparison used the same outputs and did not affect the decision.

**Advance to a Pi feasibility check.** Sample real sessions for how often this loss occurs and what a replacement preview would displace. These are related layouts of one synthetic test suite. The targeted parser accepts only uncolored, top-level integer strict-equality diagnostics. A matching pair of fields and a matching inequality can still be forged. Repeated names in the excerpt make it unsuitable for parsing as a fresh test run. We have no evidence yet about model repairs, reruns or cost savings. Production behavior is unchanged.

## Reproduce

From the repository root with dependencies installed and Node 24.9.0, run the calibration and grader checks, then recompute the scores. Node versions and temporary path lengths can change reporter output and compaction boundaries.

```sh
node research/interventions/assertion-values/check.mjs
node research/interventions/assertion-values/analyze.mjs
```
