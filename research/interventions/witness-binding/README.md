# Does a witness point to the service that ran?

## Failure and evidence

The [Pi witness formatter](../../../src/adapters/pi/witness.mjs) removes leading parent segments from a probe import before looking in the checkout. For a frozen probe copied to `packages/shop/test/check.mjs`, `../src/index.mjs` denotes a package module. A matching root module can take its place in the displayed target list. In a resolved function, a call written as `cart.price()` also matches an imported identifier named `price`.

The [anchor study](https://github.com/PathGuided/modulator/pull/716) compared whole failure messages. The [shipped fixture](../../../test/witness-anchor.test.mjs) has one direct import and no competing module. Neither tests whether a same-name alternative invalidates a specific location. The [Pi hook](../../../src/adapters/pi/pi-hooks.mjs) supplies the checkout directory for initial and replay messages. At this revision the headless harness, DSH and Claude adapters omit it and receive no target list.

## Transfer

Use the compiler's distinction between a spelling and its binding. [Node resolves relative imports against the importing file](https://nodejs.org/download/release/latest-v24.x/docs/api/esm.html). Resolve the entry relative to the declared execution destination. For callees, test whether a conservative check for one standalone direct call avoids citing an unrelated definition. The latter is a heuristic. Multiple true calls and local names in other scopes may cost recall.

## Trigger and controls

The trigger is a real failed frozen probe with a destination inside a project, a relative named import and a checkout available during formatting. Use only the destination and the source already available to the resolver. Keep the bounded checkout scan, two-hop walk, probe, message, stack output and failure windows fixed. Vary only which checkout locations would be shown. Compare stock, changing the path alone, dropping callees and retaining only unambiguous direct calls. No runtime change.

## Prediction and harm

A package-local destination should protect against a duplicate root service. Extra checks should remove wrong imported helpers while preserving ordinary aliases across barrels. Overcautious suppression may lose genuine calls. Test with real disposable Git workspaces, a frozen failing Node assertion and trusted fixture modules. Compare both stock message forms. Use [V8 function coverage](https://nodejs.org/download/release/latest-v24.x/docs/api/cli.html#node_v8_coveragedir) only in the grader and measure exact location sets, wrong paths and omissions. No code comes from models or existing projects. Use two disjoint calibration runs and reject at least three faulty location sets before registration. A positive result warrants a separate test of builder navigation.

## [Frozen replay](trials/replay/plan.json) · hold

A package probe and a root probe can both import `../src/index.mjs` and call `quote(25)`. On the package probe, stock Pi pointed to `src/index.mjs:1`. Node had entered the package service and pricing helper instead. Resolving the entry from the actual execution destination recovered every reached location in this panel.

| Policy | Exact sets / 20 | Reached / 34 | Extra locations | Target bytes |
| --- | ---: | ---: | ---: | ---: |
| Stock | 6 | 18 | 14 | 1,336 |
| Destination-relative | 12 | 34 | 8 | 1,953 |
| Destination-relative, entry only | 8 | 20 | 0 | 1,111 |
| Also exclude immediate member calls from the full list | 14 | 34 | 6 | 1,876 |
| Require one standalone direct call | 17 | 31 | 0 | 1,582 |

The [marks](trials/replay/result.json) give destination-relative lookup six gains and no exact-set losses. It still failed the stricter condition against newly wrong locations. In `package-member` and `package-local` it replaced the incorrect root pointer with the correct entry plus a new wrong helper. The entry called an object method or a local function with the same name as an import. Correcting the base alone cannot establish which binding ran.

- Renaming the exported entry, forwarding a renamed helper through another barrel, a star export and two imported functions with the same original name all worked once the base was right.
- Disallowing an immediate dot suppressed two wrong helpers. A nested method declaration still looked like a call. Parameters, callback scopes, comments and literal text also fooled the search.
- Requiring one unambiguous mention removed all extra locations but lost real calls in `double`, `object-key` and `interpolation`. A legitimate second call, a repeated property name or a template expression can defeat this check. Hold this filter too.

These [cases](cases.mjs) intentionally overrepresent collisions. No estimate of incidence follows. The target list is a static navigation aid. A valid static candidate can be absent at runtime, although the particular extra helpers here were unrelated bindings. A future study could compare a scope-aware syntax parser with showing just the package entry when a destination redirects lookup.

## Reproduce

From the checkout root with Git, Bash, Node 24.9, project dependencies and a disposable `TMPDIR`, run these offline checks.

```sh
node research/interventions/witness-binding/check.mjs
node research/interventions/witness-binding/analyze.mjs
```

The two disjoint calibrations scored 1/2 with stock and 2/2 with the corrected destination. The clean reference passed. Five faulty location sets and four unsupported path forms were rejected. The [runner](replay.mjs) removes each Git project, frozen probe and coverage directory after its run.

Each of 20 real assertion failures produced both Pi messages with identical target lines. The [comparison](cone.mjs) uses the shipped formatter and a second in-memory instance with targeted changes to entry and edge selection. All policies share each failure. Byte counts include one target line per replay. The oracle records executed named exports in these simple modules using coverage start offsets. It does not infer execution from the proposed target lines. No invalid runs or cutoffs. No model turns, inference latency or charges. Spend and cost per correct decision were $0.
