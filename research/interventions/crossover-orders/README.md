# Which six orders should an agent test?

A reminder can lose its place when the message cap binds. The [stack advice tests](../../../test/stack-priority.test.mjs) cover the contract repaired in [#270](https://github.com/PathGuided/modulator/pull/270). After an adapter change an agent checking only one candidate order could miss a dropped reminder. The [resolver](../../../src/core/conflicts.mjs) should select the same rule IDs regardless of arrival order.

[Williams's crossover design](https://doi.org/10.1071/CH9490149) balances which treatment immediately precedes another. Borrow the schedule to test six incoming candidates. The six rows put each candidate in each position once and cover all 30 directed neighboring pairs. Simple rotations also balance positions but repeat neighboring pairs. A defect involving more distant candidates might favor a random schedule.

## Outcome after replication

**Hold both schedules for general use.** The revised schedule met its target on tool calls. An [independent replication on pack reports](explain.md) found a smaller gain and two regressions at batch boundaries. The [enumeration of possible designs](explain.md#can-another-balanced-design-fix-both-problems) explains why complete neighbor coverage leaves a blind spot at the page break.

A [follow-up on trial receipts](batches.md) found that testing all 15 unordered batch pairs helped when the adapter processed two rows at a time. Spread performed better when the same faults ran across every consecutive pair.

## Initial decision

Hold the Williams schedule. It found more of the eight injected faults on average but fell short of the registered gain of one extra fault in both studies.

| Resolver | Random | Rotations | Williams | Worst change vs random |
| --- | ---: | ---: | ---: | ---: |
| Session start | 6.657 | 4.400 | 7.000 | −44.6 percentage points |
| Edit result | 6.956 | 5.600 | 7.833 | −4.9 percentage points |

The first study uses synthetic start messages. The second uses five bundled rules and one team rule with a different resolver and fault set. It tests selection directly, skipping detector eligibility. Both plans and fixtures were committed together before scoring. Each of the seven faults triggered by immediate neighbors surfaced in every Williams suite. The untouched and reversed controls always matched the expected ordered IDs.

A delayed fault explains the largest loss. In the start fixture two selected messages have the same byte count. A simulated adapter accidentally drops the later one when they arrive two positions apart. Among 720 permutations, 192 reveal it. Six random orders detect it with probability 84.6%. In the Williams row `0 1 5 2 4 3`, labels two positions apart differ only by +1 or −1 modulo six. Shifting every label by the same amount preserves those differences. Only two of five possible nonzero offsets expose the fault, giving 40% detection. This violates the 15 percentage point loss limit.

## Follow-up on tool call refusals

**Advance the revised schedule to independent replication.** Searching all six-label templates for maximum coverage at distances one, two and three gives `0 2 1 4 5 3` as the first solution. Add 0 through 5 modulo six to every label to generate the six rows. The new rows cover 30, 24 and 18 distinct directed pairs at those distances. Williams covers 30, 12 and 18.

After seeing the earlier results, we registered a fresh tool call fixture before scoring it. A team refusal should beat a stack refusal, two input changes and two messages. The eight new adapter faults deliberately emphasize boundaries and short delays. The same author designed all three studies.

| Faults | Count | Random | Williams | Revised |
| --- | ---: | ---: | ---: | ---: |
| Lose first or last refusal, adjacent action conflicts | 4 | 66.7% | 100% | 100% |
| Stale refusal or change two places back | 2 | 57.8% | 40% | 80% |
| Stale advice three places back | 1 | 73.9% | 90% | 90% |
| Change then message then refusal | 1 | 57.8% | 60% | 70% |
| **Expected faults found** | **8** | **5.138** | **6.300** | **7.200** |

Each fault gained at least 12.2 percentage points over random. Both controls passed throughout. This gain motivated the independent replication above.

Two exploratory checks put the result in context.

- Random selection needed 14 orders to reach the revised schedule’s six-order mean on this fixture (7.122 at 13 and 7.257 at 14). Equal means can hide different misses. For instance, the revised schedule missed the three-action sequence 30% of the time.
- Replaying the revised schedule on the original tasks yields 7.4 for start and 7.9 for edit. Both gains over random remain below one fault. Detection of the original two-buffer failure rises to 80%, still below random.

## Reproduce

From the repository root, run

```sh
node research/interventions/crossover-orders/evaluate.mjs --check --explore
node research/trials/registry.mjs --json
```

The evaluator runs the production resolver in fresh sessions for all 720 arrival orders for each adapter. Each policy gets six distinct orders per adapter. For structured policies, average over every labeling of the six candidates. For random selection, a fault visible in k orders escapes with probability C(720 − k, 6) / C(720, 6). Sum detection probabilities to get the exact means above. The registry records a separate 32-repeat seeded replay including both controls.

These are conditional results for chosen faults. Repeated labelings can yield the same suite, and repeats do not add independent faults. The oracle checks only which rule IDs win and in what order. This measures fault detection at equal call counts. It supplies no model grades, evidence of a production bug or estimate of real fault frequencies.
