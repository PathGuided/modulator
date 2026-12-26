# Metamorphic verification

In the [section review trial](../section-sharded-witness/trials/three-shard-monolithic-misses/result.json), splitting a review across three readers recovered two of seven earlier misses. Could a single reviewer uncover more defects by changing how it chooses test inputs?

[Metamorphic testing](https://doi.org/10.1145/3143561) relates results across inputs. For example, doubling every duration in a schedule should double its minimum completion time if the workers have no fixed overhead. A violation can help a reviewer find a bad answer. The relation must follow from the contract. Assuming that order never matters would create false alarms in a stream processor.

After the reviewer reads the contract and method, one reminder asks it to derive and check a relation, then verify a suspected failure. Both arms return the same form of verdict, either JSON null for approval or a concrete input array showing a defect. The [grader](screen.mjs) checks the input against local code and an independent reference. It runs no model-generated code. Approval requires agreement over the full input domain.

## Study design

Run `node research/interventions/metamorphic-verification/screen.mjs` from the repository root to count disagreements exhaustively. These public development tasks include both faulty and correct code. Only the contract, input limits, implementation, assigned guidance and response instructions enter a request.

[Calibration](calibration.json) screens each model on four tasks without hints. At least one correct verdict and one substantive error are required to run the [paired study](candidate.json) on six different tasks. Calibration can exclude a model with no observed room for improvement. It cannot guarantee comparable difficulty on the fresh tasks. Record the qualifying model list in the trial plan before the first paired request.

## Calibration result

[Ember and Flash each passed 4/4](calibration-result.json) without guidance. The eight requests cost $0.005146945. Neither model qualified, so we stopped before testing the reminder. A future study needs harder review tasks.

The result lists marks and costs in calibration task order. Its `planHash` uses the [registry](../../trials/registry.mjs) function `digest([calibration, candidate])` on the two parsed JSON documents in that order.
