# Which six orders should an agent test?

A reminder can lose its place when the message cap binds. The [stack advice tests](../../../test/stack-priority.test.mjs) cover the contract repaired in [#270](https://github.com/PathGuided/modulator/pull/270). After an adapter change an agent checking only one candidate order could miss a dropped reminder. The [resolver](../../../src/core/conflicts.mjs) should select the same rule IDs regardless of arrival order.

[Williams's crossover design](https://doi.org/10.1071/CH9490149) balances which treatment immediately precedes another. Borrow the schedule to test six incoming candidates. The six rows put each candidate in each position once and cover all 30 directed neighboring pairs. Simple rotations also balance positions but repeat neighboring pairs. A defect involving more distant candidates might favor a random schedule.
