# Do models name the sentences whose two readings reject a build, and do they agree on the reading?

Retrospective offline check · two specifications (`dev-js-2`, a durable outbox, and `dev-js-4`) · four pinned models · 42 model calls, $0.21

**Problem.** On each of the two tasks, builds by `openrouter-pareto/deepseek/deepseek-v4.1-flash-1214` were rejected for one sentence that permits two readings: on `dev-js-2` a field that the text does not place in an object, on `dev-js-4` "exactly one" action without saying per what. Before paying for builds, the question was whether cheap calls find such a sentence without knowing the hidden check, and whether they pick the reading the author meant.

**Intervention.** None was run on a builder. The four models were the deepseek route above, `openrouter-meta/meta/muse-ember-1.1`, `openrouter-tencent/tencent/hy4.1-flash` and `openrouter-mistral-contributor/mistralai/mistral-5-nano`. Three checks, each prompt used once and not revised:

1. Questions. One model wrote 40 multiple-choice questions about concrete situations for each specification, and all four models answered them.
2. Lists. Each model listed at most twelve sentences that two careful developers would implement differently, with a concrete situation, the result under either reading and its own choice.
3. Votes. The lists of the four models were pooled, 44 items for `dev-js-4` and 47 for `dev-js-2`, shuffled, with the two readings in random order and without the name or choice of the model that listed them. Each model picked a reading for every item. A separate session ran each situation against the reference solution; 35 and 46 items could be decided that way.

**Evidence.** The questions found nothing: on all 80 the four models gave the same answer, and neither known sentence was asked about.

The lists found both sentences. The one of `dev-js-4` is in all four lists, at ranks 1, 1, 4 and 4. The one of `dev-js-2` is in two of four, including the list of the model whose builds fail on it, at rank 2. That model's own choice there is the reading its rejected builds implement; the other model that listed the sentence chose the reading of the reference solution.

| Votes that agree with the reference solution | `dev-js-4`, 35 items | `dev-js-2`, 46 items |
|---|---|---|
| Muse Ember 1.1 | 31 | 36 |
| DeepSeek V4.1 Flash | 28 | 32 |
| HY4.1 Flash | 28 | 25 |
| Mistral 5 Nano | 23 | 31 |
| All four vote the same: right, wrong, no agreement | 19, 0, 16 | 19, 5, 22 |

On the known sentence of `dev-js-2` the three other models vote for the reference's reading in both versions of the item and the builder's model votes against it in both. On the known sentence of `dev-js-4` three of the four versions get four votes for the reference's reading and the fourth splits two to two.

Where the builder's model votes against the three others and those three agree, there are six items in five sentences on `dev-js-2`: the three are right on two (both versions of the known sentence), the builder's model is right on three, and the reference does neither on one. On `dev-js-4` there are three such items and the known sentence is not among them.

Lists were also made for four more specifications and not scored. For `dev-js-1`, whose known defect is two explicit rules combined wrongly, none of the four lists names either rule. That defect is not a matter of reading.

**Limits.** Two specifications, chosen because the sentence was known. One session decided what the reference solution does, by running the situations; it marked six items of each specification as uncertain. Agreement with the reference solution is not agreement with the author where no hidden check looks. The lists differ from call to call and were made once.

**Decision.** Run a build trial on `dev-js-2` with the builder's own list. Do not hand a builder every unanimous vote: on `dev-js-2` five of 24 go against the reference solution.
