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
