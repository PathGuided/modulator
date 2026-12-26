# Can a reviewer derive an inventory before seeing the proposed work?

**Mistral 5 Nano spent 32.8% less across 22 requests and passed every batch with either method.** It was cheaper on every request and the only model to clear the 25% savings threshold in all three studies. The last comparison was close. This warrants testing on unfamiliar work. No profile changes follow from this screen.

The [earlier pilot](../obligation-check/README.md) assumed a trusted checklist. The [paired inspection simulation](../double-inspection/README.md) shows why two reviewers can agree on an incomplete release if they overlook the same obligation. Here the model derives the checklist from the request itself. We can measure errors in that step separately from errors in the final decisions.

## One request, several possible releases

For example, signing a package requires a digest. An unsigned package may still include a digest. A reviewer has to catch the missing digest without rejecting the unsigned package.

- **Direct** reads the request, catalog and all proposals in one call. It returns one verdict for each proposal.
- **Blind** sees the request and catalog alone. It classifies each item. A local checker applies these roles to every proposal.
- **Visible** classifies the same items with the proposals in view. The checker is unchanged. This comparison tests exposure to proposals, which also increases input length.

Each arm gets one fresh call per request on each [pinned route](../../../docs/current-pinned-providers.md). A batch passes only with every verdict correct. The table reports the reduction in model charges per passing batch relative to direct review. A negative number means higher cost. All charges count, including cutoffs.

| Model | Six items, blind | Exactly one choice, blind | Prerequisite, blind | Visible in the same order |
| --- | ---: | ---: | ---: | --- |
| Ember 1.1 | 20.7% | 23.8% | 13.9% | −3.8%, 1.5%, 10.1% |
| HY4.1 Flash | 18.0% | **31.4%** | **27.7%** | −19.5%, −32.7%, −94.6% |
| DeepSeek V4.1 Flash 1214 | **46.9%** | 23.0% | **31.4%** | **36.3%**, 10.0%, −236.1% |
| Mistral 5 Nano | **33.4%** | **38.4%** | **25.5%** | 14.1%, 20.5%, −135.0% |

Bold entries meet the corresponding plan's advancement rule. All direct and blind batches passed, so only the savings criterion distinguished these arms. The three studies used 264 calls costing $0.0210979809 in total. For Nano, blind review used 3,146 input and 3,271 output tokens versus 4,342 and 4,991 for direct review.

## What each screen checked

1. [Manifest plan](trials/manifest/plan.json) and [scores](trials/manifest/result.json). Eight requests in four pairs, with six proposals per request. Each item is required, optional or forbidden. All arms handled all 12 changed verdicts correctly on both sides of the pairs.
2. [Choices plan](trials/choices/plan.json) and [scores](trials/choices/result.json). Eight new requests add an exactly-one group, such as the choice of browser for integration tests. All arms got all 15 changed verdicts right on both sides, across eight proposals per request.
3. [Prerequisite plan](trials/prerequisites/plan.json) and [scores](trials/prerequisites/result.json). Six independent requests with seven proposals each. No completed answer approved a dependent item without its prerequisite. Showing the proposals during extraction led to four cutoffs at 2,048 tokens, one on HY, two on DeepSeek and one on Nano. Each counts as a failed batch.

Every completed inventory matched the role key. This matters because four to sixteen different inventories per manifest request could have produced the same six verdicts. In the choices study the parser also accepts a singleton choice group. The separate role comparison detects such misclassifications.

## How far does the evidence go?

An exploratory check removes each pair of related requests together, or one request at a time for prerequisites. Nano's savings range from 28.8–37.8%, 33.3–41.8% and 22.9–27.7% respectively. HY's choices result ranges from 11.4–45.3%. These ranges show sensitivity to the mix of requests. They are not confidence intervals.

The rules were synthetic and guaranteed to fit a known vocabulary. Each model saw one draw per arm and direct review already passed all 154 proposals. This leaves no room to measure an accuracy gain. The checker was free for scoring. A single proposal, an unknown catalog, the cost of building a checker or a requirement outside its vocabulary could change the economics.

Run `node check.mjs` here to check answer keys, role application and every possible direct verdict vector. Run `node analyze.mjs` to reproduce the three scorecards from the anonymized observations and `node sensitivity.mjs` for the omission analysis. These commands run offline.
