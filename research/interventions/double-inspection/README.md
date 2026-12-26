# When do two reviewers miss the same obligation?

**Advance to measuring how real reviewers derive requirements.** Two independent inventories reduced wrong approvals from 6.25% to 1.01% of incomplete releases when reviewers deferred on disagreement. That figure rose to 4.43% when both omitted the same requirement and to 6.25% with a copied inventory. The simulation leaves disputed cases unresolved.

The [first pilot](../obligation-check/README.md) showed how a mistaken inventory defeats a correct permission check. Consider a migration release requiring a schema and rollback instructions. A diagram, example and seed data are optional. Customer data is forbidden. One reviewer mistakes a diagram for the rollback requirement. Another makes the same omission but requires an example instead. Both approve a release containing the schema, diagram and example. Agreement on the verdict hides the missing rollback instructions.

## Matched comparison

The [plan](trials/shared-errors/plan.json) fixes one trusted permission check for every arm. We tested every subset of six items for an installer, a migration and platform packages. The independent grading keys list 16 valid selections, 64 permitted but incomplete ones and 112 containing forbidden items. All methods rejected every forbidden set before comparing inventories.

Each simulated reviewer has an accurate inventory half the time. Otherwise they swap one uniformly chosen required item with one uniformly chosen optional item. This deliberately high error rate is a stress condition. We change only how the two draws relate.

- **Independent** reviewers draw both the error event and swap separately.
- **Shared event** reviewers are both right or both wrong. Wrong reviewers choose swaps independently.
- **Shared omission** adds the same missing requirement. Reviewers still choose substitutes separately.
- **Copied** reviewers use the same inventory throughout.

The [enumeration](inspect.mjs) assigns 576 units of probability weight to each selection in each scenario so every joint probability is an exact integer count. These are weights, not repeated observations. The [scorecard](trials/shared-errors/result.json) records all four policies under each scenario. A passing policy halves wrong approvals relative to one reviewer, never increases false rejections, rejects every forbidden set and defers at most 20% of permitted sets.

## Where the errors go

Wrong approvals use all 36,864 incomplete units as denominator. False rejections use all 9,216 valid units. Deferred decisions remain in these denominators. The last column combines deferrals across the 46,080 permitted units.

| Policy and dependence | Wrong approvals | False rejections | Valid deferred | Incomplete deferred | Total deferred |
| --- | ---: | ---: | ---: | ---: | ---: |
| One reviewer, any scenario | 2,304 (6.25%) | 2,304 (25.00%) | 0 | 0 | 0% |
| Reject on either veto, independent | 372 (1.01%) | 3,792 (41.15%) | 0 | 0 | 0% |
| Defer on different inventories, independent | 216 (0.59%) | 216 (2.34%) | 6,480 | 25,968 | 70.42% |
| Defer on different verdicts, independent | 372 (1.01%) | 816 (8.85%) | 2,976 | 3,864 | 14.84% |
| Same policy, shared event | 744 (2.02%) | 1,632 (17.71%) | 1,344 | 3,120 | 9.69% |
| Same policy, shared omission | 1,632 (4.43%) | 1,632 (17.71%) | 1,344 | 1,344 | 5.83% |
| Any policy, copied | 2,304 (6.25%) | 2,304 (25.00%) | 0 | 0 | 0% |

The verdict rule met the registered threshold under independence and shared events. Sharing an omission still beat one reviewer but missed the halving target. **Fewer disputes can accompany more wrong decisions.** Even with independent draws, verdict agreement deferred 32.3% of valid releases. Only measuring the pooled deferral rate would obscure that burden.

### Why squaring the overall error rate fails

For a permitted selection missing exactly one of r requirements and containing h of o optional items, one reviewer approves with probability p = h / (2 × r × o). A swap cannot rescue a selection missing two requirements. Given the first mistaken approval, the second approval has probability p, 2p, h/o or 1 in the four scenarios respectively. Under independence, average the squared probabilities for each selection. Squaring the pooled 6.25% would predict only 0.39%, because it ignores how much easier some omissions are to overlook.

### What happens after abstention?

Settling split verdicts by fair coin recovers the single-reviewer error rates in expectation. Each reviewer is equally likely to be the mistaken one on a disagreement in either class. For example, under independence, wrong approvals become 372 + 3,864/2 = 2,304 and false rejections become 816 + 2,976/2 = 2,304. Improving both final rates requires an adjudicator better than chance on each class of dispute under these assumptions.

This result justifies measuring paired extraction errors and actual dispute resolution against separately graded release requests. It establishes no real reviewer independence, authority accuracy, production reliability, cost saving or model effect. All three tickets model item presence only.

From this directory run `node inspect.mjs --check` to reproduce the scorecard. The check also verifies identical marginal inventories across scenarios and equivalence of all policies when inventories are copied. Run `node cross-check.mjs` to verify the probability calculation and fair-coin identities against the saved counts.
