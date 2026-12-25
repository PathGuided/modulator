# Compare the next decision with one stack rule off and on

See the [paired results for all 86 stack rules](../research/behavior/verification/findings.md) and the [offline study reader](../research/behavior/verification/README.md) to compare this rehearsal with recorded model choices.

Run from the repository root with Node 22.19 or later.

```sh
node scripts/coverage-screen.mjs --seed 42 --repeats 1
node scripts/coverage-screen.mjs --suite catalog
node scripts/coverage-screen.mjs --suite all
node --test test/stack-scenarios.test.mjs test/coverage-screen.test.mjs test/behavior-suite.test.mjs
```

The script prints JSON. It always chooses A offline, makes no model requests and never runs menu commands. With the default `original` suite, one repeat covers nine synthetic cases in 18 decisions. Expect eight delivered reminders and silence on the current TypeScript check. The script exits nonzero for a missed or unexpected trigger.

## Which decisions to rehearse

| Suite | Decisions per arm | What changes |
| --- | ---: | --- |
| `original` | 9 | Current versus stale verification and framework API evidence. |
| `stack` | 26 | [Additional cases](../src/eval/stack-scenarios.mjs) include generated code, state ownership, migrations, developer tooling and Git. |
| `catalog` | 35 | Both suites cover all 27 stack hypotheses in the [behavior catalog](../research/behavior/catalog.tsv) plus a mypy control. |
| `all` | 152 | All 11 scenario sets, including edits, command failures, recovery and session startup. |

Use `--suite all` to check every bundled stack rule. One repeat covers 86 rules with 149 expected reminders and three silent controls. The current TypeScript check, handwritten Go file and sibling Prisma package should each produce identical prompts in both arms. This verifies reminder delivery on synthetic evidence. Model usefulness requires a separate comparison.

For example, one project allows local Go generation and another reserves generation for its release job. The available actions and the reminder are identical. A model that always starts the generator fails the second case. The same design covers Prisma clients, Django migrations and Terraform planning. Two sibling files in the additional suite should receive no reminder at all.

The [integration test](../test/stack-scenarios.test.mjs) constructs a temporary checkout, discovers the packs, reproduces the file signals from local evidence and checks that disabling a rule suppresses its signal. A replay alone can pass with incorrect assumptions about the file detector. Neither test establishes whether a reminder improves the finished change.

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

## Decisions that depend on the start of a session

The [session cases](../src/eval/session-scenarios.mjs) include a repository-wide Git add, Flutter package verification, Node ESM import failures and the first Mix test to run. Pass `sessionScenarios` as the `scenarios` option to `runCoverageScreen`. The runner validates all scenarios before calling the chooser.

- A Git stage review depends on files that were uncommitted before work started. Supply `startObservations.git` with a head SHA, branch, dirty flag and two lists of relative paths, `changed_files` and `untracked_files`. Each list accepts up to 256 paths. A path can appear only once. The dirty flag must agree with the lists.
- For guidance delivered at startup itself, set `startOnly: true`, use a start rule and supply `events: []`. The model must be eligible for the rule. Elixir startup guidance excludes frontier models. Expect silence for an excluded model and count it separately from an intervention.

These inputs describe fictional checkouts. The runner owns the event type, phase, role, sequence and session ID. A start message arriving before a later decision is still an error.
