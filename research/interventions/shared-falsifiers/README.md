# Can two reviewers agree on better tests before seeing code?

Adversarial collaboration asks people who disagree to decide in advance what evidence would settle the question. Here two reviewer roles see a specification and six candidate predictions. They select tests before seeing any implementation. A useful selection must accept the correct function and expose a specific faulty version. A test rejecting both functions is a false alarm.

For example, one [contract](cases.mjs) caps a fare at 25 credits **after** subtracting a membership discount. A faulty implementation applies the cap first. A two-zone member trip costs 11 either way. A five-zone trip costs 25 under the contract and 22 under the faulty implementation. The reviewer has to choose a valid prediction that makes the difference visible.

## Matched policies

Each policy starts with reviewer A nominating one test. Fresh sessions on the same model play both roles. They communicate only through selected test numbers and a final yes or no.

- **Independent.** B nominates one test without seeing A's choice. Run the union of the two nominations, counting a duplicate once.
- **Joint.** B sees A's choice and can replace it when proposing two different tests. A sees both choices and can commit to the pair or veto it. A veto fails the task. Only a ratified pair can pass.

The [first plan](trials/contracts/plan.json) uses six contracts, each with one seeded fault. All functions and candidate predictions are fixed in advance. The [grader](screen.mjs) never executes model output. Each policy pays for the first call and its own remaining calls. The total study bill counts the shared first call once. A cutoff or invalid answer can leave a selection missing. A reviewer who sees no prior nomination can still propose a pair. A missing pair cannot pass.

## Does the output allowance change the result?

At 1,024 tokens, 46 of 96 calls hit the limit. All 24 HY calls did so. We preserved the [initial results](trials/contracts/result.json) and registered a [second comparison](trials/allowance/plan.json) with 2,560 tokens on every route. The assignments, prompts and scoring stayed fixed. The second comparison uses fresh calls on the same cases. Differences can reflect sampling as well as the new limit.

**Hold joint selection on every route at both limits.** Each cell counts successful test sets out of six. The last column counts physical calls that hit the limit across all four roles per task.

| Route | Independent, 1024 | Joint, 1024 | Independent, 2560 | Joint, 2560 | Cutoffs out of 24, first → second |
| --- | ---: | ---: | ---: | ---: | ---: |
| Ember 1.1 | 5 | 4 | 6 | 3 | 0 → 0 |
| HY4.1 Flash | 0 | 0 | 0 | 0 | 24 → 20 |
| DeepSeek V4.1 Flash 1214 | 4 | 1 | 4 | 2 | 12 → 4 |
| Mistral 5 Nano | 2 | 1 | 4 | 2 | 10 → 4 |

With the [larger allowance](trials/allowance/result.json), joint selection recovered one missed task each on DeepSeek and Nano but lost three previously passing tasks on each. Ember lost three with no gain, even with zero cutoffs. Its joint path had two vetoes and one missing test set. HY still had too few completed answers for a useful comparison.

The first run cost $0.0147357167 and the second $0.0227602263. The [first](trials/contracts/observations.json) and [second](trials/allowance/observations.json) logs retain structured choices and charges. Each run has 96 calls. Independent and joint outcomes share the first call, so adding both policy bills would count that call twice. No final test set falsely rejected the reference, but an incomplete or vetoed set never reached execution.

The extra round can introduce another point of failure. This comparison tests a specific menu and communication protocol. It does not establish how two different models would collaborate on writing open-ended tests. One alternative worth testing is to let each reviewer propose a test independently and use a trusted reference to reject invalid predictions when one exists.

Run `node check.mjs` here to check the candidate answers, expected faults and vetoes. Run `node ../../trials/review-screens.mjs` to verify both saved comparisons offline.
