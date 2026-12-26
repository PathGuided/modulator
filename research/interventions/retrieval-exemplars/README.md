# Is one relevant entry enough to edit a manifest?

When a [field selector](https://github.com/PathGuided/modulator/pull/359) hid a necessary convention, a smaller prompt cost more per correct patch. This test uses [information foraging](https://doi.org/10.1037/0033-295X.106.4.643) to ask whether the name of a requested precedent can guide a much narrower retrieval. A ticket names an existing key whose value the new entry should follow. Showing one unrelated entry of equal character length controls for shortening the prompt.

## Advance both routes to replication

Showing only the named entry preserved every full-file pass. Cost per correct file fell **35.4% on Muse Ember 1.1 and 36.8% on HY4.1 Flash**. Ember repaired one additional ticket, `lint-hill`. The named entry cost less on eight of nine joint passes for Ember and eight of ten for Flash. All 60 OpenRouter calls together cost $0.018843.

| Route and context | Correct | Wrong files | Cutoffs | Input tokens | Output tokens | USD per pass |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Ember, full | 9/10 | 1 | 0 | 4,508 | 4,296 | 0.000202 |
| Ember, named | 10/10 | 0 | 0 | 1,031 | 3,527 | 0.000131 |
| Ember, unrelated | 0/10 | 10 | 0 | 1,031 | 18,241 | — |
| Flash, full | 10/10 | 0 | 0 | 5,272 | 16,780 | 0.000254 |
| Flash, named | 10/10 | 0 | 0 | 1,193 | 11,129 | 0.000161 |
| Flash, unrelated | 0/10 | 3 | 7 | 1,193 | 36,098 | — |

Both short inputs used the same total number of input tokens on each route. The largest within-ticket difference was one token. The unrelated arm had no passes, so its cost per pass is undefined. Every failure still counts toward spend.

The ten tickets form five pairs, with one call per ticket, arm and model. An exploratory sensitivity check dropped each pair in turn. Savings against the full file ranged from 25.4% to 40.4% on Ember and 33.1% to 40.0% on Flash. This reuses the same observations. Before considering a runtime change, test real manifests with references that can match several entries. Include the cost of lookup and allow full-file fallback when the reference is ambiguous.

## Design

The [plan](trials/manifest/plan.json) assigns ten new synthetic tickets to each arm and model. A request names a key and asks for a sibling entry using the same convention. For example, a request for `./core/branch` refers to `./core/leaf`. The short inputs show either that export or the similarly shaped `./edge/leaf`. The next ticket reverses the roles. The full file contains both plus other package metadata, scripts and exports. Two tickets also require overriding a flag copied from the precedent.

The [runner](exemplars.mjs) keeps the request and recursive sparse merge identical across arms. It applies the proposed patch to the complete input in a disposable directory and compares the entire saved file with a hand-written target, ignoring object key order. Only the harness names files. No proposed command executes.

The two excerpts match exactly in character length on every ticket. Short unrelated excerpts deliberately omit information and may leave the solution underdetermined. This is a test of providing a known reference. It does not test whether a search system can identify the reference when the user gives no key. The full-file comparison measures whether this idealized retrieval pays for itself in model charges.

## Reproduction

Run `node check.mjs` here to check every excerpt, derive expected edits independently from the instructions and test collateral changes. Run `node analyze.mjs` to verify the [scorecard](trials/manifest/result.json) against the [observations](trials/manifest/observations.json) and reconstruct gains, losses, token counts and model charges. Raw replies are discarded. Offline replay cannot regrade original model text.

For fresh cases follow the [paired protocol](../../trials/README.md). Use one disposable directory per worker. The provider callback for `collect(job,dir,reply)` takes a model and a prompt string and returns text, cutoff and a call record with verified provider, model, input and output token counts, milliseconds and USD. Enforce the plan's budget and pinned route before dispatch.
