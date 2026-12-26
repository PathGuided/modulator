# Predict contract behavior before reading the implementation

[Earlier blind witnesses](../clean-room-blind-witness/trials/stage-a-public-api-surface/result.json) compiled all 15 probes and rescued none of four builds. Can a reviewer use the implementation to spot defects while keeping its initial prediction independent?

[Tversky and Kahneman’s work on anchoring](https://pubmed.ncbi.nlm.nih.gov/17835457/) suggests a reason to test the order of exposure. A reviewer who sees a proposed solution first might mistake what the code does for what the contract requires. An independent prediction could also anchor the reviewer on an early mistake.

Both arms predict the contract output for a fixed input, then see the code and report the required and actual outputs. The control sees the code during prediction too. Both can revise their answers. The [grader](screen.mjs) compares both final arrays to fixed keys without seeing the arm or running any submitted code.

For a new study, adapt [the original candidate](candidate.json) under a new trial ID and pin the corrected grader before [calibration](calibration.json). Require at least one correct review and one valid but wrong review per model on the four control tasks. Register the paired plan in a new trial directory with only qualifying models. Calibration tasks never enter the comparison.

Three new traces expose defects. A nested commit loses an earlier undo value, a watermark closes buckets late and a deleted catalog entry returns after a stale update. Three matching traces test whether the reviewer raises false alarms about cache eviction, allocation ties or concurrent bookings. Report results separately for these two groups. An incorrect number alone can fail a review even when the reviewer correctly recognized agreement or disagreement.

## Calibration correction

The [original grader](https://github.com/PathGuided/modulator/blob/123f676edaa1d05afa6fe50938a8130f1ab38b8c/research/interventions/independent-prediction/screen.mjs#L18-L33) expected the quota implementation to leave two units at time 7 and one at time 9. It leaves one and zero. The [corrected grader](screen.mjs) changes only that answer key. The candidate and paired plan retain the original grader hash. The [calibration record](calibration-result.json) preserves the original marks and decision. Its plan hash covers the ordered pair of parsed calibration and candidate documents.

Quota was the only failure recorded for each model. The marks alone cannot establish whether either model gave a wrong answer. Eligibility remains unverified unless the original replies can be graded again.

## Exploratory results

The [six paired tasks](trials/contract-first/result.json) used different traces, so their scores stand. Both models passed all three matching traces in both arms. On the three defective traces Ember passed all three in both arms. Flash passed all three with delayed exposure and two with early exposure, where it reached the token limit on the watermark trace. No completed wrong answer was corrected. Both models remain on hold. The 16 calibration requests and 48 comparison requests together cost $0.0274131035.
