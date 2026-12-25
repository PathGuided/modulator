# Compare the next decision with one stack rule off and on

Run from the repository root with Node 22.19 or later.

```sh
node scripts/coverage-screen.mjs --seed 42 --repeats 1
node --test test/coverage-screen.test.mjs test/behavior-suite.test.mjs
```

The script prints JSON. It always chooses A offline, makes no model requests and never runs menu commands. One repeat covers nine synthetic cases in 18 decisions. Expect eight delivered reminders and silence on the current TypeScript check. The script exits nonzero for a missed or unexpected trigger.

## What the screen measures

The [scenarios](../src/eval/coverage-scenarios.mjs) cover TypeScript, Go, Rust, Elixir, pytest, mypy, Next.js and Expo. The runner loads a bundled pack and replays synthetic tool observations twice with the v2 engine and a stub adapter. All rules are disabled in the off arm. Only the named rule can act in the on arm. Its delivered Tell includes the runtime's substitutions, such as a framework version. Both arms receive the same history and menu. A seed shuffles the cases, the menu within each pair and which arm goes first.

Each run measures one model's choice among four actions. It assumes the supplied observations are correct. It cannot establish whether discovery selected the right project, a command succeeded, a gate enforced completion or a patch met its requirements. Use the [behavior suite](behavior-evaluation.md) for separate refusal and recovery probes.

## Connect a chooser

Use one [runCoverageScreen](../src/eval/coverage-screen.mjs) call per model. For a calibration, select the stale and current cases. Replace the fixture chooser below only after confirming the provider, exact model route and spend limits.

```js
import { coverageScenarios, runCoverageScreen } from './src/eval/index.mjs';

const model = 'demo';
const report = await runCoverageScreen({
  scenarios: coverageScenarios.filter(s => s.topic === 'typescript-check'),
  model, provider: 'local', modelVersion: '1', settings: { temperature: 0 },
  seed: 42, repeats: 1, maxCalls: 4, maxUsd: 0.04, maxUsdPerCall: 0.01,
  choose: async ({ prompt, signal }) => ({ model, choice: 'B', costUsd: 0 }),
});
console.log(report.summary);
```

For each request, start a fresh conversation with identical settings, tools disabled and no ambient instructions. The chooser receives only `prompt` and the caller's optional abort signal. Return the requested model ID, a letter A through D and the actual cost in USD. Include `inputTokens`, `outputTokens`, `totalTokens`, actual `provider` and `modelVersion` where available. Keep settings and route labels public. The report retains them and discards raw replies and error text.

The runner reserves two calls at the per-call ceiling before starting a pair. Budget accounting rounds each reservation and charge up to the next billionth of a dollar. **The chooser must enforce the per-call limit** through provider controls, bounded input and output, disabled retries and a timeout. The runner cannot reverse a charge. It stops on a thrown error, an unknown or excessive charge, a mismatched model or a cancellation. Check `stopReason` and `knownCostUsd`. Total cost becomes null when an attempt has unknown spend.

## Read a result

- `items` records the rendered message, expected trigger, actual trigger, scoring key, pack digest and item hash. The hash binds the fixture including observations, answer and rendered message. Compare the same item hashes across models.
- `pairs` preserves the menu, arm order, prompt hashes, costs and decisions. Missing or invalid choices yield an incomplete pair. A changed provider or revision within a pair is reported separately.
- `summary` counts gains (wrong off, right on), losses (right off, wrong on), unchanged results, incomplete pairs and unstarted pairs for each item. Review triggers separately. For silent or missed triggers the two prompts are identical, so differences measure variation in the chooser. Never credit these to guidance.

To add a case, follow `next-route` in the scenario module. Supply a unique ID, topic, stack, rule ID, public history, four distinct choices, one required choice, `expectTell` and synthetic v2 tool events. The runner adds the session and start event. Place the decision immediately after the last tool event. Earlier guidance fails validation. Add a close negative using a different owning package or a current check and give each policy variant its own scoring key.
