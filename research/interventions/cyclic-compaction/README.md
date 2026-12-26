# Does cycling a shortened conversation expose more damage?

[Past compaction fixes](../../../test/harness-compaction.test.mjs) address loss of operator decisions and review instructions during long sessions. A review of an agent harness can pass one shortening and still miss lost information after the shortened conversation becomes input again.

[Materials fatigue](https://www.engineering.iastate.edu/~gkstarns/me325/fatigue_1.pdf) motivates repeating a small load to expose damage that accumulates over cycles. Here the load is appending one turn and calling the real [compactor](../../../src/harness/compaction.mjs). A software defect can also depend on a fresh session or a single large input. Cycling could miss those cases.

The [registered study](trials/restarts/plan.json) compares verification schedules at the same number of calls. It changes how much prior output becomes input while keeping the incoming events fixed. Run `node evaluate.mjs` from this directory to reproduce the [experiment](evaluate.mjs). This intervention targets automated verification of agent infrastructure. It makes no model requests.

## Findings

**Hold cycling as a replacement.** It caught four additional faults but lost two, violating the no-loss criterion in the [plan](trials/restarts/plan.json). The [scores](trials/restarts/result.json) count each correct rejection and each correct acceptance as a pass.

| Twelve compaction calls per candidate | Detected out of ten | False alarms | Estimated input tokens on current implementation |
| --- | ---: | ---: | ---: |
| Fresh raw prefix each time | 5 | 0/2 | 34,734 |
| Cycle shortened output | 7 | 0/2 | 20,600 |
| Each turn in isolation | 4 | 0/2 | 5,457 |
| Reset every fourth cycle | 6 | 0/2 | 15,958 |

Cycles caught both losing and flattening the earlier record on step two. Collapsing entries by prefix failed on step four. Trimming prior records to 16 blocks first failed on step seven, so resetting every four steps missed that fault. Raw prefixes alone caught two defects involving long or reordered raw histories. Starting each turn fresh uniquely exposed a failure to handle a block array at session start.

The current implementation and a JSON serialization round trip preserved the task and ordered operator and second-look decisions. The other candidates inject errors in the input adapter. The grader knows the original decisions and checks them after every compaction. Every arm executes all twelve calls. The input estimate measures how much content the compactor sees. It excludes real conversation generation, operator interruptions, model costs and the runtime trigger for shortening.

## Can one schedule cover all three failure modes?

The [follow-up](trials/mixed/plan.json) combines eight cycles, two raw prefixes at lengths nine and ten, and two isolated starts. Four new mutations stress record retention and long raw histories. The incoming stream begins at each of the twelve possible offsets. These rotations are sensitivity checks on the same fourteen defects. A consistent detection means that the arm rejected the defect at every offset.

| Schedule | Consistent detections on original ten | Consistent detections on four additions | Mean estimated input tokens on current implementation |
| --- | ---: | ---: | ---: |
| Raw prefixes | 5 | 1 | 34,791 |
| Cycles | 7 | 3 | 20,617 |
| Mixed | 10 | 2 | 22,819 |

The mixed schedule caught 12 of 14 faults consistently, compared with 6 for raw prefixes and 10 for cycles. It reduced estimated input by 34.4% compared with prefixes. Both simpler schedules also caught the first-array defect on six of twelve rotations. Every arm accepted both clean candidates on every rotation.

**Hold as a substitute.** The mixed schedule missed clipping after 40 raw messages on all twelve rotations. Its longest raw input stopped exactly at that limit. Eight cycles also missed clipping after 24 stored steps, which continuous cycling exposed. Retain the longest raw case and the longest uninterrupted cycle when checking a change to conversation retention. The added cost of checking both remains unmeasured.

The [scorecard](trials/mixed/result.json) stores decisions in rotation then candidate order. Run `node evaluate.mjs --mixed` for per-fault counts and input estimates. The initial results informed this follow-up and both studies share the same author and compactor. They support keeping different stress cases in a verification suite. They cannot show how often these defects occur or how a model would respond.

## Post hoc sensitivity check

After seeing these results, I tried one isolated start, ten uninterrupted cycles beginning at the next turn and one final compaction of all twelve raw turns. Run `node evaluate.mjs --sensitivity` to add this schedule to the diagnostics. The registered scorecard stays unchanged.

At the same twelve calls, this schedule caught 13 of 14 defects on every rotation, kept every raw-prefix detection and produced no false alarms. It restored coverage of long raw histories while using a mean of 22,787 estimated tokens, 34.5% below raw prefixes. Ten cycles still missed clipping after 24 stored steps. Continuous cycling caught that defect.

The two adjacent starts always include one array because the fixture alternates formats. That advantage could disappear on a different sequence. This schedule was chosen after inspecting the failures. Keep the original decisions and evaluate it on independent histories with irregular message formats and new defects before adopting it.

## Independent schedules on irregular histories

**Advance the mixed schedule to further testing.** We froze the exploratory schedule above in a [new plan](trials/irregular/plan.json) before testing it on 32 new histories. Each varied message representation, review labels, Unicode content and output length. At twelve invocations per candidate, the mixed schedule caught seven of ten synthetic faults on every history. Fresh prefixes caught three consistently. No detection made by a fresh prefix was lost on the same history. Both accepted the two clean adapters on all 32 histories.

| Fault class | Fresh prefixes | Mixed |
| --- | ---: | ---: |
| Forget, repeat, strip or merge a prior record | 0/128 | 128/128 |
| Remove a stored instruction containing ∑ | 0/32 | 31/32 |
| Reverse or truncate raw history | 64/64 | 64/64 |
| Lose an array at session start | 15/32 | 20/32 |
| Drop array or plain instructions | 63/64 | 63/64 |

Mean estimated input on the current adapter fell from 45,797 to 26,768 tokens per history (41.5%). This measures text processed locally. No tokens were billed. See the [scorecard](trials/irregular/result.json) and run `node irregular.mjs` here for per-fault results.

Five injected faults required a previous record. Fresh prefixes could never trigger those faults. The schedule preserves the long raw check but it can still miss faults requiring more than ten cycles, as the earlier clipping example shows. The irregular histories reuse one template. These counts support testing a mixture of histories, with no estimate of the frequency of real faults or any model-specific effect.
