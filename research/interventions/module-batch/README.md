# Can the Pi finish gate check module syntax in one process?

## Transfer gate

1. **Failure.** [The previous confirmation screen](https://github.com/PathGuided/modulator/pull/713) exposed false alarms on valid module syntax and missed failures in the shipped wrapper. Two independent Node checks were exact on that panel but took 127 ms per finish on average. A third unchecked module would still get the wrapper. The question is whether amortizing process startup across files preserves diagnostic coverage within a 100 ms mean budget.
2. **Integration.** At the syntax loop of [evaluateRothermelVerifyGate](../../../src/adapters/pi/rothermel-verify.mjs), use the existing ordered, unchecked semantic edits and bounded file snapshots. Pass only eligible `.mjs` source strings to one child running the current Node executable with an empty environment and a fixed parser. Construct `vm.SourceTextModule` once per source without linking, resolving imports or evaluating. Never send paths or sources as command arguments. Fall back to the stock helper for other extensions or the entire batch on uncertainty. Preserve downstream test and import logic.
3. **Controls.** Compare stock, the first two file checks from the prior study, one check per eligible file without that limit and one process for all eligible snapshots. Exercise fresh service layouts after a simulated prior check with real multi-file edits. Keep command and repository observations fixed. Include valid modules, errors hidden by the wrapper, errors detected by stock, broken imports, affected tests and mixed extensions. Test the failure path separately.
4. **Benefit and harm.** Require the exact visible syntax paths, import edges and test paths. Verify the reference with independent Node file-mode syntax checks and reject at least three corrupt diagnoses before registering the panel. Include two disjoint calibration histories. Count processes and time the entire gate. A faster parser is insufficient if it loses a genuine diagnostic or displaces other evidence. The result can nominate a behavioral pilot only. No inference runs or project code execution.

## Separate display-cap challenge

The finish message has room for four static issues. A new syntax diagnosis can hide a different error even if the upstream import check still runs. Outside the timed panel, compare four hidden syntax defects plus an independent broken import and an affected test. Also try a fifth syntax defect alongside the existing four. Check visible paths against all known issues, keeping these failures out of the timing denominator. If the batch loses a real stock path here, hold deployment even if the registered panel clears its pilot criteria.

## Results

**Advance to a builder pilot only.** The batch met the [registered criteria](trials/parse/plan.json) on 16 distinct histories in the [panel](fixture.mjs). It recovered 12 stock failures and ten failures after checking the first two modules. No exact pass was lost. All four methods showed identical import and test requests in the panel. In particular, checking two files still missed duplicate bindings, top-level returns and unresolved exports on later paths. The four-item display challenge prevents a deployment recommendation.

| Method | Exact histories | Extra syntax paths | Missed syntax paths | Child starts | Mean ms | p95 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Stock | 4/16 | 9 | 9 | 0 | 1.44 | 3.11 |
| Check first two files | 6/16 | 7 | 7 | 96 | 101.21 | 140.32 |
| Check every file separately | 16/16 | 0 | 0 | 228 | 229.80 | 428.86 |
| One child per batch | 16/16 | 0 | 0 | 48 | 50.27 | 62.51 |

Diagnostic counts use the 16 unique histories. Process counts and times cover three shuffled timing blocks, 48 gate evaluations per method. Each repeat gave the same paths and number of launches. [Observed times](trials/parse/observations.json) include the directory scan, parsing, import graph, test selection and message formatting. They exclude fixture setup and grading. This Mac was busy, with one-minute load averages of 30.28 and 28.38 around the run on 11 logical cores. The block means for the batch were 55, 51 and 45 ms, rounded. These measurements do not establish a latency guarantee or bound on unrelated repositories.

## How the limit changes the decision

In the [separate challenge](challenge.mjs), four newly detected errors displaced the only import warning in one history and the only stock syntax warning in the other. Both kept the test request. An untimed follow-up tried retaining the order of surviving stock issues and appending new syntax errors after them when more than four issues compete. This kept every prior path in both examples, still using one parser process. It left the fourth new defect undisplayed in each case. This ordering change was devised after the challenge and was outside the timed comparison.

## Scope and safety

[The evaluator](host.mjs) runs the syntax loop on a pinned copy of the gate at `7d227f19`. The fixtures exercise a CLI, queue workers, a chained pipeline and a package layout with two to eight final edits. The check history is simulated. No model, build session or project code ran. The [score](trials/parse/result.json) concerns the presence of diagnostics by path. It does not assess the wording, likelihood of these edits or subsequent repair behavior. All arms cost $0.

[The worker](parser.mjs) uses Node 24.9.0's experimental VM modules API. Standard input carries a JSON array of sources. Only one flag per module comes back. The transport has a 1 MiB encoded input limit. It uses the existing wrapper for the whole batch if oversized, unavailable or interrupted, including unexpected output or count mismatches. No child starts for empty batches. Other extensions retain the wrapper. There is no production timeout or sandbox claim. A synchronous process blocks the caller and an unusually costly parse remains a risk. The independent file checks use the same Node grammar. A different deployment target could disagree.

## Reproduce

Use Node 24.9.0, Git history including `7d227f19` and project dependencies. Set `TMPDIR` to writable scratch outside the checkout. From the repository root run the calibration and file cross-checks, replay one of each distinct diagnosis while keeping the original timing sample, and run the overflow challenge.

```sh
d=research/interventions/module-batch
node "$d/check.mjs"
node "$d/analyze.mjs" --replay
node "$d/challenge.mjs"
```

The separate calibration histories scored 1/2 on stock and 2/2 on every alternative. The check also rejects missing, invented and misattributed issues and exercises parser and transport failures. Use `node "$d/analyze.mjs"` to score saved observations only. For new timings `node "$d/collect.mjs"` prints a scratch directory and writes the checkpoint and completed observations there.
