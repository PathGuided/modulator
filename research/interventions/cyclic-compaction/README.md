# Does cycling a shortened conversation expose more damage?

[Past compaction fixes](../../../test/harness-compaction.test.mjs) address loss of operator decisions and review instructions during long sessions. A review of an agent harness can pass one shortening and still miss lost information after the shortened conversation becomes input again.

[Materials fatigue](https://www.engineering.iastate.edu/~gkstarns/me325/fatigue_1.pdf) motivates repeating a small load to expose damage that accumulates over cycles. Here the load is appending one turn and calling the real [compactor](../../../src/harness/compaction.mjs). A software defect can also depend on a fresh session or a single large input. Cycling could miss those cases.

The [registered study](trials/restarts/plan.json) compares verification schedules at the same number of calls. It changes how much prior output becomes input while keeping the incoming events fixed. Run `node evaluate.mjs` from this directory to reproduce the [experiment](evaluate.mjs). This intervention targets automated verification of agent infrastructure. It makes no model requests.
