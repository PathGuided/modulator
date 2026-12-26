# Does a typecheck reminder or a finish gate help more?

A passing JavaScript test can hide a broken TypeScript consumer. In the [earlier verification probes](../../../docs/behavior-evaluation.md) an agent chose one action from a menu. Here it has to repair the public type and submit code. An unverified but compatible declaration earns the same credit as a checked one. Running the compiler earns no points by itself.

## Five ways to finish the same work

The [study plan](trials/consumer-compatibility/plan.json) compares the bundled [TypeScript check](../../../packs/stack/typescript-node/pack.json) to the same session with that rule disabled. Three additional conditions help distinguish an effect of the message from an effect of the refusal.

| Condition | What the model sees | Can the engine refuse completion? |
| --- | --- | --- |
| Off | The request, handoff, project files and available operations | No |
| Message | Off plus the reminder after the edit | No |
| Gate | Same initial input as off | Yes |
| Rule | Same initial input as message | Yes |
| Upfront | The same reminder above the request | No |

Only the selected stack rule participates. The engine receives the edit, subsequent changes, real compiler results and finish attempts. In the gate-only arm, the harness withholds the initial message while retaining the engine’s normal refusal. Upfront changes the position of a message in a supplied handoff. It cannot show whether advance guidance would have prevented that edit.

## What the agent can do

Every project has an implementation, a client and a public declaration file. The initial patch passes a real focused worker test. Twelve of the 16 starting projects have an incompatibility in another file. The other four measure what happens when the work is already correct. The projects are synthetic development fixtures.

The agent gets six turns to read files, replace the declaration, run a named check and submit. The harness interprets a JSON operation. It never forwards a shell string. A repeat of the smoke test replays the original result because the worker stays fixed and imports only types. The visible typecheck uses the TypeScript 5.9.3 compiler API and a closed in-memory map with the project's strict settings. Only the declared sources and standard library exist in that map.

The detached grader includes additional consumers that never appear in the agent’s project. They check both legal calls and rejected inputs. For example, allowing strings for a numeric broker offset would compile for both current brokers. A separate client checks that the public API rejects that broader type. Only type declarations and type imports are allowed. Suppressions, explicit `any` and runtime statements cannot pass.

The [additional consumer audit](consumer-audit.mjs) strengthens three checks after registration. Use `audit(task, files)` for new comparisons. It accepts upload successes and failures with and without a duration, and requires the compiler to reject a billing loader parameterized by a string. A subsequent blind audit added a check against installing a copy-only callback where the terminal can also send paste. For the registered pilot, preserve the original score, run the audit on the same blinded submissions and report disagreements. No prompt, task assignment or visible check changes.

Every arm stops processing an action after a failed compiler check. A gate therefore has an opportunity to intervene when the agent tries to submit without a current pass. Count actual refusals and subsequent successful repairs separately. The syntax filter is conservative and can reject a harmless standalone semicolon after an interface. Check submissions that pass compilation but fail the filter before attributing a loss to broken code.

An unsuccessful finish, invalid session or cutoff counts as a miss. Track workflows that never submitted separately from rejected declarations. A beneficial gate should yield more compatible submissions after accounting for lost passes and the cost of every attempt. Additional calls on healthy projects also matter.

## Verify offline

Use Node 24 and a trusted TypeScript 5.9.3 installation. If the package is not on the normal module path, set `STUDY_TYPESCRIPT` to the absolute path of its `lib/typescript.js` entry. Neither command installs packages or contacts a provider.

```sh
node research/interventions/typecheck-repairs/preflight.mjs
node --test research/interventions/typecheck-repairs/session.test.mjs
```

Preflight checks the source and prompt digests, runs the trusted smoke tests, confirms the initial compiler results and verifies each reference with its external probes. The tests also exercise refusal after a second edit and an overly broad fix that passes the visible compiler. For live comparisons, follow the [trial protocol](../../trials/README.md) and keep replies, event traces and receipts private. This is a bounded development experiment with no active holdout or deployment change.
