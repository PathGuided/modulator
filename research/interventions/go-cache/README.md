# Can a cached Go pass contradict a fresh failure?

## Transfer gate

The public development package's [completion test](https://github.com/spf13/cobra/blob/7e347144575b042e329f09a3d14110197f6d293a/bash_completions_test.go#L220-L228)
runs ShellCheck if available. In a disposable archive, a private stand-in
for that external helper read a policy file in the checkout. Changing
the file left a cached pass. Forcing the test to run with `-count=1`
exposed the failing helper. Repeating the ordinary command immediately
reported a cached pass. This demonstrates a dependency the test driver
did not track. No actual ShellCheck defect was observed.

A five-pair exploratory check on a healthy selection had medians of 96.5
ms cached and 494.5 ms forced. An unconditional rerun can waste work.
The [header study](../build-freshness/README.md) considered stale objects
after a failing suite. Here the reported result is green. The
[summary parser](../../../src/shell-command.mjs) accepts cached results.
Changing only the count flag creates a distinct check identity.

Borrow cache validation by comparing observations of the same query.
In a build using the [optional protocol](../../../src/harness/behavior-protocol.mjs),
look at a finish that cites a cached success. Compare a blanket challenge
and a previous failure with a narrower signal. Only interrupt once if
the same package and selector actually failed uncached on the current
revision, with no later fresh pass. Compare observed commands and
package output. Never execute a command taken from a result or supplied
by a model. Preserve existing refusals.

The builder may never have tried the uncached check. An external change
can also fix the problem without changing the diff. A transient failure
can look identical to a persistent defect. Use the same observed runs
for each policy. Check the decision against a separate forced rerun
at finish, including its real cost on healthy cases. Exercise disjoint
calibration packages before registration. No model calls or runtime
changes.
