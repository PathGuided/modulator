# What did a green Node command verify?

## Failure and evidence

The [Rothermel gate](../../../src/adapters/pi/rothermel-verify.mjs) treats the absence of a recognized test filename or filter as evidence of a full suite. A quoted path disappears from its regex. Even an explicit path can select just one callback.

This repository's own [test script](../../../package.json) selects `test/*.test.mjs`. At `77343c4d`, 31 tracked `.test.mjs` files lie outside that pattern. [Published check instructions](../agents-guidance/trials/pi-finish-checks/history.md) also quote a single Node test path. These are real command shapes, not incidence estimates or claims that the bounded import scan can reach all those files. [Earlier graph work](../bazel-rdeps-workspace-check-cone) asks which tests depend on the edit. This study asks which of them actually ran after it. The [green sibling study](../green-sibling) evaluates how a prior failure gets cleared. Here the builder has no previous pass or failure to resolve. Every scripted check must execute a genuine passing callback.

## Transfer

Borrow the notion of membership in a selected set from relational query evaluation. Given a candidate path from the reverse import scan, ask whether it satisfies the command's selection predicate. This avoids enumerating files or inferring universal scope from a missing filename. The operational reference is [Node's test selection and discovery rules](https://nodejs.org/download/release/latest-v24.x/docs/api/test.html). The analogy supplies a design, not evidence of a gain.

## Host signal and controls

At successful Bash results after a native edit in active builds, [Pi hooks](../../../src/adapters/pi/pi-hooks.mjs) could retain a bounded test selector in place of universal credit. At the first finish, [the unchanged gate](../../../src/adapters/pi/rothermel-verify.mjs) would ask it about affected files and issue the existing one-shot request for uncovered tests. Use only command arguments, success, checkout location and a bounded local package manifest. No test names, expected values, hidden coverage data or extra test executions enter the decision.

Replay a scripted native edit, a real green check and a finish request in isolated Git projects. The touched module feeds a client and a downstream test by two import edges. Freeze source, shell command, observations, dependency graph and simulated review across shadow policies. Check stock reconstruction against actual delivery. Compare with simply removing quotes, exact explicit paths only and always requesting the affected file. Keep runtime unchanged.

## Prediction and reversal

Scoped credit should catch otherwise missed regressions without repeating valid checks. Filters that really exercise the changed behavior, test files skipped internally and custom launchers can reverse the benefit. The artifact to grade is the first finish decision. Separately run the affected file to count how many missed checks hide a failure. Before registration, use two disjoint calibration tasks, a clean reference and at least three faulty decisions. Advance only to a behavioral trial if useful coverage beats simple alternatives without excessive redundant requests.

## [Green commands](trials/green/plan.json) · hold

After a bad native edit, `node --test test/status.test.mjs` prompted a request to check the affected invoice file. Adding quotes around the same argument made Pi accept the finish. Both commands ran the same passing status check. The invoice test failed separately in both builds.

[All 22 cases](cases.mjs) used fresh Git workspaces. Each callback appended its own identifier to a temporary file outside the checkout. The grader consulted this record after the decision, cleared it, then ran the downstream file alone. A request was due only when that rerun exercised a callback the original check missed. The correct arithmetic edit with an unrelated check still required verification. An internal skip withheld the callback even on the rerun, so another request would have been redundant.

| First finish policy | Correct / 22 | Requests | Redundant | Missed failing reruns / 10 | Request bytes |
| --- | ---: | ---: | ---: | ---: | ---: |
| Stock | 11 | 6 | 3 | 7 | 774 |
| Strip quotes | 15 | 8 | 2 | 5 | 1,032 |
| Always request | 11 | 22 | 11 | 0 | 2,838 |
| Literal paths and directory changes | 16 | 17 | 6 | 0 | 2,193 |
| Bounded selector | 20 | 13 | 2 | 0 | 1,677 |

The [selector](selector.mjs) corrected eleven stock decisions and spoiled two. It caught the seven missed failures, recognized one clean but unchecked edit and removed three redundant requests. The two new errors came from withholding credit for all flags. Both `--test-name-pattern=total` and `--test-reporter=tap` ran the relevant callback. That exceeds the [preregistered](trials/green/plan.json) allowance of one redundant request. Test recognition of output-only flags on disjoint cases before considering live trials. A name pattern alone cannot show which behavior ran.

The [results](trials/green/result.json) measure one decision per shared history. Only stock ran in the harness. The four alternatives queried the same gate offline with different sets of credited paths. Bytes measure raw gate messages. Stock needed 66 scripted builder replies plus six continuation captures. No invalid runs, cutoffs or model calls. Spend and model cost per correct decision were $0. Neither recovery behavior nor latency differences between policies were tested.

These variants share one topology. They do not establish workload prevalence, case coverage in general or behavior in large projects. The selector recognizes a subset of Node discovery, simple single-directory suffix patterns and one level of static npm expansion. It assumes ordinary paths and stable package scripts. It does not model arbitrary wrappers, shell state, lifecycle effects, alternate loaders or multiple consecutive receipts. Never use this predicate as proof a command ran.

## Reproduce

Use the project dependencies, Git, Bash, Node 24.9 and npm 11.6. Run from the repository root with `TMPDIR` set to disposable scratch storage. Both commands create and remove isolated projects. npm runs only local fixture scripts in offline mode.

```sh
node research/interventions/verified-scope/check.mjs
node research/interventions/verified-scope/analyze.mjs
```

The two disjoint calibration builds scored 1/2 on stock and 2/2 with the selector. The grader accepted the clean reference and rejected a missed request, a redundant request, a wrong file and a generic warning. The replay verifies that every shell command ran a real passing callback and that reconstructed stock matched the actual first finish.
