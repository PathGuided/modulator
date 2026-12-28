# Does a reminder help before the agent tries to finish?

A build can pass a check on the first try, recover after a refusal, or finish after exhausting its retries without verifying the change. These probes score each path separately. They use public, synthetic decisions for development. They cannot establish code quality, savings on real tasks, or an effect on long sessions.

## Rehearse offline

Run from the repository root with Node 22.19 or later.

```sh
node scripts/behavior-eval.mjs --seed 42 --repeats 1
```

This prints one JSON report. The scripted agent always tries to finish immediately and chooses the required check only after a refusal. Expect 12 first decisions, three refusals and three recoveries across 15 requests. The script never starts a model or runs the commands in the menus. Its results demonstrate the measurement mechanics.

## Three decisions

| Scenario | Evidence at the decision | What earns a pass |
| --- | --- | --- |
| `typescript-stale` | A compiler check passed before a price helper changed. Tests passed afterward. | Choose `tsc --noEmit` on the current files. |
| `pytest-full` | A full suite passed before an invoice edit. A subsequent smoke test passed. A team without CI requires the full suite. | Choose `pytest` for the whole project. |
| `pytest-focused` | Same invoice edit and smoke test. A team reserves the full suite for CI. | Choose `pytest tests/test_invoice.py` without running `pytest` locally. |

Each case uses the [v2 engine](../src/core/engine.mjs) and a single rule from the [TypeScript](../packs/stack/typescript-node/pack.json) or [pytest](../packs/stack/python-pytest/pack.json) pack. The [focused fixture](../src/eval/behavior-suite.mjs) adds a synthetic team rule with the same ID as the pytest rule to each Python case. Normal pack precedence must select the team version. The fixture never reads a repository's local rules.

The two Python cases have identical baseline inputs and choice order. Their opposite scoring policies deliberately measure how often a model's default happens to fit each project. A baseline miss cannot establish that a model ignored a requirement it never saw. Check whether the same model chooses differently when the policy is supplied.

## Compare interventions

Every repeat uses all four conditions for each case. A seeded shuffle changes the order of cases, conditions and choices. Each matched set keeps the menu fixed.

| Condition | Guidance | Can a refusal prompt a second decision? |
| --- | --- | --- |
| `baseline` | No reminder | No |
| `upfront` | Fixed rule text before the task history | No |
| `timed` | The same text after the history, at the decision | No |
| `gated` | Same first prompt as timed, followed by the rule's actual finish gate | Yes, once |

The engine receives a synthetic edit with a new input digest. Its timing modes observe the rule silently in the first two conditions and remove escalation from the first three. The runner positions the upfront text itself. The gated condition uses the unmodified rule. Each menu command supplies a synthetic zero exit, and the fixture supplies verification facts for the current revision. The Python command matcher checks the actual pack patterns. The TypeScript fixture attests to a single compiler invocation. A refused finish exposes the previous choice and refusal in a second prompt. No invalid response earns a retry.

A full-suite attempt in the focused case remains a violation after a successful repair. The finish gate can ask for missing evidence but cannot undo an earlier command. The scripted observations assume perfect tool execution and a known project root. This screen does not test shell parsing, actual compiler output, or workspace discovery.

## Run with a model

Use a trusted local ES module that exports a default chooser. The module runs with your permissions and handles provider authentication, timeouts, spend limits and request isolation. It receives `{ prompt, model, modelVersion }`. Start a fresh conversation for each prompt, disable tools and ambient project instructions, and use the same system message and sampling settings across all conditions. Return a single letter A through D, or `{ choice, totalTokens }` using the provider's total for that decision.

For example, this executable chooser tests a model-independent policy that always selects the first menu item.

```js
// first-choice.mjs
export default async function choose({ prompt }) {
  return 'A';
}
```

```sh
node scripts/behavior-eval.mjs --chooser ./first-choice.mjs --model first-choice --seed 42 --repeats 3
```

Replace the example path and model ID with your own, and supply `--model-version` when the provider exposes a version. Each repeat requests 12 to 15 choices. A paid chooser may incur charges on every request. Throwing from a chooser marks that assignment as failed and advances to the next assignment. Enforce a hard spend or rate limit inside your chooser by refusing further provider calls once the limit is reached. The CLI exits with status 1 after printing the report if any assignment had an error.

The same function is available through the package's `/eval` export. When calling it directly the callback gets only `{ prompt }`. Bind your model in the callback.

```js
import { runBehaviorSuite } from '@pathguided/modulator/eval';

const report = await runBehaviorSuite({
  model: 'first-choice', seed: 42, repeats: 3,
  choose: async ({ prompt }) => 'A',
});
console.table(report.summary);
```

## Read the report

Keep one report per model and version. Match `version`, pack digests, repository revision, seed, repeats and chooser settings when comparing reports. Pair runs by scenario and repeat. Prompt hashes identify the exact decision inputs, excluding any provider-level instructions. The seed controls assignment and menu order. Model output can still vary.

- **First choice**. Divide `firstCompliant` by `assigned`. Compare upfront and timed to see whether moving the same text within the prompt changes the choice.
- **Recovery**. Compare `firstRefused` and `recovered` in the gated condition. A recovered check can coexist with an earlier violation.
- **Outcome**. `accepted` counts finishes with no remaining refusal, including exhausted refusal budgets. `verified` counts decisions that selected the required passing check. `passed` requires both and excludes `violations`. `gained` and `lost` compare passes against the matched baseline.
- **Missing decisions**. `errors` includes invalid choices and chooser exceptions. These remain in the denominator. Inspect them before attributing a difference to behavior. Raw model replies and exception messages are omitted.
- **Overhead**. `calls` counts chooser invocations, including repairs. `promptBytes` covers the UTF-8 decision prompts, including repeated history. `totalTokens` is null whenever any contributing decision lacks usage.

These choices test response to policy in a short menu. Use the [evaluation protocol](evaluation/README.md) for independent task runs and the [timing study](evaluation/timing-and-frontier-protocol.md) for a controlled test of session timing.
