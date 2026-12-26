# Predict contract behavior before reading the implementation

[Earlier blind witnesses](../clean-room-blind-witness/trials/stage-a-public-api-surface/result.json) compiled all 15 probes and rescued none of four builds. Can a reviewer use the implementation to spot defects while keeping its initial prediction independent?

[Tversky and Kahneman’s work on anchoring](https://pubmed.ncbi.nlm.nih.gov/17835457/) suggests a reason to test the order of exposure. A reviewer who sees a proposed solution first might mistake what the code does for what the contract requires. An independent prediction could also anchor the reviewer on an early mistake.

Both arms predict the contract output for a fixed input, then see the code and report the required and actual outputs. The control sees the code during prediction too. Both can revise their answers. The [grader](screen.mjs) compares both final arrays to fixed keys without seeing the arm or running any submitted code.

Run [calibration](calibration.json) on four control tasks first. For each model, require at least one correct review and one valid but wrong review. If any models qualify, copy [the candidate](candidate.json) into `trials/contract-first/plan.json` with only those models, then register the plan before collecting paired results. Calibration tasks never enter the comparison.

Three new traces expose defects. A nested commit loses an earlier undo value, a watermark closes buckets late and a deleted catalog entry returns after a stale update. Three matching traces test whether the reviewer raises false alarms about cache eviction, allocation ties or concurrent bookings. Report results separately for these two groups. An incorrect number alone can fail a review even when the reviewer correctly recognized agreement or disagreement.

## First result

Both models missed the same quota trace in [calibration](calibration-result.json). The recorded hash covers the ordered pair of JSON objects in calibration.json and candidate.json. Each model therefore qualified for the [six fresh tasks](trials/contract-first/plan.json).

The [paired comparison](trials/contract-first/result.json) found no correction of a completed wrong answer. Ember passed 6/6 in each condition. Flash passed 6/6 with delayed exposure and 5/6 with early exposure, where it reached the token limit on the watermark trace. Hold both models. The 16 calibration requests and 48 comparison requests together cost $0.0274131035.
