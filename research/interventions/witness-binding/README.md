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
