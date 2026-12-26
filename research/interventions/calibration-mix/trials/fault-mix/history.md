# A check can catch injected faults and miss every observed error

**Retrospective analysis at `0d86f704`.** How often did two existing checks flag a wrong answer? The [replay](../../replay.mjs) compares recorded flags on model proposals with fresh mutations of the correct answers to the same tickets. We chose the mutation families after seeing the original studies. There is no one-to-one pairing between generated faults and model errors.

| Check | Mutations flagged on all tickets | Mutations flagged on tickets with model errors | Wrong proposals flagged | Correct proposals flagged |
| --- | ---: | ---: | ---: | ---: |
| Job inventory and service balance | 4,896/5,760 | 1,224/1,440 | 0/6 | 0/23 |
| Row permissions | 192/384 | 16/32 | 0/2 | 0/44 |

Each ticket contributes its mutations once, even when two models failed it. A cutoff supplies no proposal to verify. Both studies used Muse Ember 1.1 on Meta and HY4.1 Flash on Tencent via OpenRouter, one draw per condition and task. This replay cost $0. It validates the original scorecards against recorded grades and flags. Raw replies were discarded, so the exact wrong moves and row sets are unknown.

## Shard migrations

The [24-ticket trial](../../../conservation-checks/README.md) recorded an [initial attempt](../../../conservation-checks/trials/shards/observations.json) from each model and reviewed each completed proposal. The original 77 calls cost $0.040074 including reviews. We use only the initial proposals. Ember made six mistakes on `move-6` through `move-11`. Five share a rule template. Flash passed five tickets and hit the output limit on 19, leaving no wrong Flash file to assess.

For each correct assignment we deleted each job in turn, then separately swapped each possible pair of jobs on different shards. The [same alarm](../../../conservation-checks/shards.mjs) flagged every deletion and every swap between services. It missed every swap within a service. On the six affected tickets that means 144/144, 1,080/1,080 and 0/216 respectively. The recorded mistakes also preserved the job inventory and one job per service per shard. They could involve multiple moves.

The 85% rate weights every mutation equally. Merely weighting the three fault families equally instead yields 67%. Neither weighting comes from observed frequencies of mistakes.

## Row permissions

The [selection pilot](../../../selection-menu/README.md) compared a manual list with a menu plus a manual option on twelve tickets. The [48 calls](../../../selection-menu/trials/pilot/charges.json) cost $0.013554. Both models submitted an incorrect list on the same manual ticket, `delivery`. Flash also had two cutoffs. The recorded guard flag indicates whether the action would have been blocked.

We toggled each row once in the correct list for each ticket. The [same permission check](../../../selection-menu/screen.mjs) blocked every addition of a protected row. All omissions and extra writable rows passed. On `delivery` it flagged 16/16 protected additions, 0/6 omissions and 0/10 writable additions. Both actual mistakes respected permissions. This is consistent with the guard enforcing its stated contract.

**Hold on both models.** These are synthetic tasks, and the observed errors cluster on a few related inputs. There is too little variation to estimate a predictive relationship. Retain the checks for the properties they enforce. Before using them to reduce review, measure misses separately for property-preserving changes on fresh submissions.
