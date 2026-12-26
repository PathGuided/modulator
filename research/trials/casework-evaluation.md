# Which agent tools should we test next?

**Follow-up.** The [file build results](casework-builds.md) now supersede the recommendations below. Both routes remain on hold.

**Initial recommendation.** Try a read-only batch preview in Casework first. Both models saved nearly half or more of their cost per correct answer in the selector replication. The next question is whether those savings survive discovery, preview, execution and repair on real tasks. Test copy by reference separately on copy-heavy tasks. Keep model selection, trial plans and patch grading in Modulator.

These are research recommendations. No tool was installed, no model profile changed and the offline probes made no provider requests.

## Six candidate operations

The percentages below measure **lower provider cost per correct result** on twelve fresh development tasks per comparison. A negative number means higher cost. See the [five paired comparisons](tool-comparisons.md) and the [reference editing study](../interventions/reference-edits/README.md) for the pilot criteria, grades and limitations. The model routes were Muse Ember 1.1 and HY4.1 Flash through OpenRouter.

| Candidate | Ember | Flash | Next decision |
| --- | ---: | ---: | --- |
| [Select rows by rule](../interventions/batch-edits/README.md) | 56.8% | 48.4% | Test first on both. Both interfaces scored 12/12 per model. Include overlapping clauses, exceptions and zero matches. |
| [Copy a visible value by reference](../interventions/reference-edits/README.md) | 49.2% | 47.5% | Test for long exact copies on both. Neither model cleared the separate mixed-edit trial. Preserve literal edits. |
| [Group identical failures](../interventions/failure-groups/README.md) | 63.4% | 70.6% | Test on Ember, which went from 10 to 12 correct. Flash lost a pilot pass. Preserve counts, every grouping key and access to raw evidence. |
| [Expand a product catalog](../interventions/product-catalog/README.md) | 33.5% | 41.4% | Revisit on Ember after separating requested products from scheduled work. Flash lost a pilot pass to a cutoff. |
| [Expand dependencies with graph visible](../interventions/build-closure/README.md) | −38.3% | −70.0% | Retire this presentation. Every plan passed either way. The catalog used different graphs, so the two trials cannot isolate the cost of showing edges. |
| [Normalize measurements](../interventions/unit-normalization/README.md) | 15.9% | 19.1% | Hold. Neither model replicated the 25% savings threshold. Retain the conversion checks for future use. |

A pilot regression matters even when the replication is cheaper. These results do not establish an accuracy gain, a difference between models or an end-to-end benefit.

## What the offline checks established

[Casework](https://github.com/PathGuided/casework/tree/992a9cfbae8867974016f9d199a7b8da37efb45a) can exercise a prototype through a JSON Lines adapter. The [probes](casework-probes.mjs) call the same functions as the trials. The probes supply requests directly. They leave the model’s ability to generate the right request unmeasured.

| Operation | Declared grid | Result |
| --- | --- | --- |
| Batch | Toggle a local exclusion, two independent ways to reselect rows, clause order and duplication | 32/32 exact inventories matched, including all unrelated fields on 72 rows per case. |
| Reference | Swap two values, varying order, duplicate destination and unknown source | 8/8 matched. Invalid edits rejected the entire patch. Inputs stayed unchanged. |
| Groups | Reverse records, repeat a row, change only the lane | 8/8 preserved counts, lane identity and first appearance order. |
| Units | Vary time and memory units and direction of a 25% change | 8/8 matched exact values, units and signs. Rounding near thresholds remains untested here. |

### What the scheduling grader cannot see

Both schedulers passed the original and reversed product lists for all 40 fixtures. Then the probe removed one requested product at a time from each correct list and graded the resulting schedule. A missing request can leave all scheduled work intact when that product is already cached or another product requires it.

| Study | Tasks with at least one invisible omission | Omissions accepted | Of those, cached |
| --- | ---: | ---: | ---: |
| Graph pilot | 3/8 | 3/23 | 2 |
| Graph replication | 3/12 | 3/28 | 3 |
| Catalog pilot | 3/8 | 5/30 | 4 |
| Catalog replication | 5/12 | 7/40 | 7 |
| Total | 14/40 | 18/121 | 16 |

These are deliberately injected omissions. They tell us nothing about how often a model made one. The original scores answer the scheduled-work question. For future studies that require evidence of intent, have both arms return requested products separately from executable actions. Grade each against a frozen expected set, including cached products. Include a case where one request is also a dependency. Preserve historical scores.

## How to use Casework in the next study

The companion Casework experiment used a tiny preview command with four seeded defects. The five methods have different roles.

1. **Vary interacting requirements.** Control plus single changes detected 2/4 defects. Allowing the whole eight-combination grid detected 4/4. Budget for combinations and report how many ran.
2. **Reduce the witness.** Integer bisection found 37 even when an isolated failure existed at 7. Save the actual witness without promising the smallest possible failure.
3. **Test invariants.** Inserting an invalid row should preserve the valid count. This caught 3/4 defects and missed a consistent cap of 99. Include an independent expected value. For selectors, compare the final inventory as well as testing order and duplication.
4. **Replay and recheck.** Replay passed 2/8 combinations while a second defect remained. Run the original check again and handle inconclusive results separately.
5. **Measure sensitivity.** Run the grader against deliberate errors and clean controls before paid trials. Use the scheduling omissions above as one example. These tiny constructed sets cannot estimate real failure rates.

### Agent interface and experiment

Follow the [AXI principles](https://github.com/kunchenguid/axi/blob/15742d1e10b0e04949ea830eeea0d9204d5762c9/principles.yaml) when prototyping in Casework. Make the allowed operation and next action discoverable from the CLI. A preview should return a snapshot handle, matched count, would-change count and a bounded sample of affected rows. State zero matches explicitly. Let the agent inspect the full set on demand. Reject stale handles and unknown fields before any write. Separate preview from apply and keep the test harness responsible for disposable workspaces.

For a [paired build trial](README.md), freeze fresh tickets, including sparse updates where a direct edit should win. Give both arms the same ordinary editing and scripting access. Add the candidate only in the treatment. Include its discovery instructions, failed calls, retries and verification in total spend. Grade final files blind, flag any unrelated write and report cost per passing patch, lost passes, false success reports and tool use separately by model. Set thresholds and a budget before the first call.

A separate trial can test whether agents specify a valid invariant more reliably than they enumerate failing examples. Match the budget and task, give one arm ordinary tests and the other access to Casework, and use unseen faulty and correct implementations to grade both. Track invalid rules and false alarms alongside defects detected. The offline experiment supplied the rule itself.

## Reproduce from the Modulator root

Set `CW` to the Casework executable. The tested and older local builds both reported 0.1.0, so check the command directly. The scheduling probe uses Node alone.

```sh
CW=${CW:-casework}
"$CW" check combinations --help
probe=research/trials/casework-probes.mjs
"$CW" check combinations --vary exclude=0,1 --vary video=0,1 --vary photo=0,1 --vary reverse=0,1 --vary duplicate=0,1 -- node "$probe" batch
"$CW" check combinations --vary reverse=0,1 --vary duplicate=0,1 --vary unknown=0,1 -- node "$probe" reference
"$CW" check combinations --vary reverse=0,1 --vary repeat=0,1 --vary split=0,1 -- node "$probe" groups
"$CW" check combinations --vary seconds=0,1 --vary bytes=0,1 --vary decrease=0,1 -- node "$probe" units
node "$probe" schedules
```
