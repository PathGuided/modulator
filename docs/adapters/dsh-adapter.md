# Modulator for DeepSeek Harness (`dsh`)

Modulator is for implementing a spec. You write down what should change, start the build with one command, and Modulator checks the work while `dsh` does it. For example, it holds a finish while the typecheck has not passed since the last edit.

**Contents**
- [Install](#install)
- [Work from a spec](#work-from-a-spec)
- [What you see](#what-you-see)
- [Cost](#cost)
- [Build without a spec](#build-without-a-spec)
- [Update](#update)
- [Turn off or remove](#turn-off-or-remove)
- [How the adapter works](#how-the-adapter-works)
- [Capability manifest and activation](#capability-manifest-and-activation)
- [Compatible subset and configuration](#compatible-subset-and-configuration)
- [Repository trust and local records](#repository-trust-and-local-records)
- [Tool mapping and observation caveats](#tool-mapping-and-observation-caveats)
- [Verification](#verification)
- [Known limits](#known-limits)

## Install

You need `dsh` `0.4.0-rc.1`, which runs on Node.js 24 from 24.22.3, or on 26.13.1 or later.

No plugin is published yet. Build it from a checkout of Modulator, into a new folder:

```sh
git clone https://github.com/PathGuided/modulator.git
node modulator/scripts/build-plugin.mjs ~/modulator-plugins
```

Then add it to the profiles that you use:

```sh
dsh plugin --profile web add ~/modulator-plugins/dsh
dsh plugin --profile headless add ~/modulator-plugins/dsh
```

**Keep `~/modulator-plugins`.** The profiles link to it, and `dsh plugin` stops with an error if it is gone. To delete the folder, [remove the plugin](#turn-off-or-remove) first.

The installer can say that the `skills` of the package wait for approval. The commands work without it.

Until you start a build, a session has only the safety and recovery rules, and long output is shortened.

The install and the commands were tried on Linux, not on Windows. [What Modulator reads, stores, blocks and sends](../../SECURITY.md#what-modulator-can-do-on-your-machine) is the same in every agent.

## Work from a spec

**1. Write the spec.** Name the goal. The agent reads your code and writes `spec.md`, and is told to change no other file.

```text
/modulator-spec Add rate-limit headers to /api/search
```

The spec goes to `.modulator/specs/<name>/spec.md`, or to the `.md` path that you name in the request.

**2. Read the spec and correct it.** The build follows this file, so a wrong requirement is cheaper to fix now than after the build. See [an example, and what to check](../spec-workflow.md).

**3. Build it.** This command turns the checks on for the session. The reviews of the build get the spec.

```text
/modulator-build .modulator/specs/add-rate-limit-headers/spec.md
```

Which checks run depends on your project. In a TypeScript project, for example, a typecheck has to pass after the last edit. Modulator [detects the stack](../cli-and-configuration.md#automatic-stack-packs) by itself. Edits from before the command do not open a check.

**4. Review it, if you want to.** The agent reviews the uncommitted changes against the spec. For changes that you already committed, add the Git range, such as `main..HEAD`.

```text
/modulator-review .modulator/specs/add-rate-limit-headers/spec.md
```

In the web profile, choose a command from the `/` menu. In headless mode, start the task with it:

```sh
dsh --profile headless "/modulator-build docs/spec.md"
```

If Git cannot separate your earlier edits from the build, there is no review, and a warning says so. `mode: silent` and `mode: off` win over the command.

## What you see

Modulator shows one short line each time it acts. There is nothing to confirm, and the model does not get the lines.

```text
Modulator · build checks are on for this session
Modulator · finish held: typecheck has not passed since the last edit
Modulator · checks passed, finish allowed
```

In the web profile, the last three lines are above the message box. Only the owner of the web host sees them, not a guest of a shared session. Without an open page, and in headless mode, the lines go to `stderr`.

`silent` mode shows no lines. To hide the lines, set `MODULATOR_NOTICES=off`, or run `modulator config set notices off` to save the choice. The checks stay on. Warnings always go to `stderr`.

## Cost

When a build with changes finishes, Modulator can start [one review](#self-review-of-a-build) in a second `dsh`. It uses your model, and your provider bills it. Set `DSH_MODULATOR_DISABLE_RULES=fresh-self-review` to skip it, or add the rule to `disabled_rules` in the [settings form](#settings-form). A held finish also makes the model continue, which your provider bills like any other turn.

## Build without a spec

`modulator config set role build` turns the checks on in every session, also without a build command. For one session, use `MODULATOR_ROLE=build dsh --profile headless "<task>"`.

## Update

Close the open sessions first, because they use the files that you replace.

```sh
git -C modulator pull
rm -rf ~/modulator-plugins
node modulator/scripts/build-plugin.mjs ~/modulator-plugins
```

There is no command to run in `dsh`, because the profiles link to this folder. Restart `dsh`.

## Turn off or remove

`MODULATOR_MODE=off` turns Modulator off for one session.

```sh
dsh plugin --profile web remove dsh-modulator
dsh plugin --profile headless remove dsh-modulator
```

Records of earlier sessions stay in the [state folder](../cli-and-configuration.md#local-storage-and-privacy) until you delete them.

## How the adapter works

The adapter in [`src/adapters/dsh/`](../../src/adapters/dsh/index.mjs) is a Cordis plugin ([`plugin.mjs`](../../src/adapters/dsh/plugin.mjs)) with no npm dependencies. It is verified on `@deepseek-ai/dsh@0.4.0-rc.1`, in the headless and web profiles.

## Capability manifest and activation

`buildDshAdapterCapabilities()` declares the four capabilities verified by the [headless runtime probes](./dsh-probe-results.md) and `isolated_review`, which the plugin adds. It keeps the two unsupported capabilities strictly `false`:

| Flag | Value | `dsh` 0.4.0-rc.1 mechanism |
| --- | --- | --- |
| `tell` | `true` | Stable start prefix via `ctx.systemPrompt.section({ interpolate: false })`; turn-tail `additionalContexts` with producer-owned `source.kind` (`modulator`) on allowed calls and tool results (including `isError: true`) |
| `change_input` | `false` | Excluded upstream: `dsh` logs and freezes tool arguments before `tools/pre-execute` |
| `change_output` | `true` | `tools/post-execute` applies `compact_output` or `store_and_reference`, preserving `isError` and writing offloaded artifacts strictly outside the repository checkout |
| `refuse_call` | `true` | `tools/pre-execute` (`{ kind: 'deny' }`) plus monotonic `ctx.tools.guard()` across parent and spawned `subagent` sessions |
| `refuse_finish` | `true` | Awaited serial `agent/turn-stopping` calls `agent.steer()` with combined unresolved finish refusals. In the `review` role, the last `assistant/message` session event, which the host commits before this hook, supplies the verdict |
| `isolated_review` | `true` | `agent/turn-stopping` waits for a second `dsh --profile headless` process that reviews a copy of the project outside the checkout. See [Self-review of a build](#self-review-of-a-build) |
| `cancel_observation` | `false` | Standalone plugin receives identical `aborted/disposed` events for `SIGINT` (`exit 130`) and `SIGTERM` (`exit 0`) |

Activation fails if a rule you asked for requires an unsupported capability:

- Any other pack containing a `change_input` rule (such as one using `widen_small_read`) fails activation. The exceptions are the bundled `limit-root-search-time`, `limit-test-time` and `limit-command-time`, including team overrides of them: the plugin turns them off, because `dsh` already limits foreground `bash` commands to 120 seconds by default.
- A problem in Modulator does not end your session. If it cannot start, for example because of this or a wrong setting, a warning names the reason and the session continues without its checks. If a hook fails later, a warning says so once and `dsh` continues without that step.

## Compatible subset and configuration

18 of the 23 bundled universal rules, and stack packs such as `typescript-node` and `elixir`, activate on `dsh` headless. `verify-after-edit` and `inspect-diff`, which makes the model read its diff before it finishes, are off by default. If you want that check, [turn it on](../../packs/universal/README.md#turn-on-inspect-diff).

### Patch overlay for `dsh --patch`

Instead of the package, a Cordis patch overlay can load the plugin from a checkout. The web profile then shows no lines, because `dsh` does not load the browser part of a plugin from `--patch`. Point the overlay at the plugin module (replace `/path/to/modulator` with the path to your checkout):

```yaml
- insert:
    - id: modulator
      name: "/path/to/modulator/src/adapters/dsh/plugin.mjs"
```

Run `dsh` in headless mode with the overlay and environment configuration (either shared `MODULATOR_*` variables or `DSH_MODULATOR_*` per-harness overrides):

```sh
MODULATOR_ROLE=build \
MODULATOR_MODE=active \
MODULATOR_STACK=typescript-node \
dsh --profile headless --patch ./modulator-patch.yml "Implement and verify the change"
```

### Settings form

The web profile has a form for the plugin package: open **Plugins**, then **Modulator**. It sets `mode`, `role`, `review_model`, `second_look` and `disabled_rules`. `dsh` saves them in `cordis.patch.yml` of the web profile. A change applies to new sessions and to a session without a message. A value in the form wins over the environment variable. An empty field makes no choice.

### Environment variables and YAML config

Options can be set under `config:` on the inserted Cordis plugin entry, through `DSH_MODULATOR_*` overrides, or through shared `MODULATOR_*` environment variables (`config:` > `DSH_MODULATOR_*` > `MODULATOR_*`):

| Environment variable (`DSH_` override / shared) | Plugin config key | Values / default | Behavior |
| --- | --- | --- | --- |
| `DSH_MODULATOR_ROLE` / `MODULATOR_ROLE` | `role` | `chat` (default), `build`, `review` | Controls role-gated rules. In `chat`, ordinary replies settle without running `build` or `review` finish gates unless an obligation is open. |
| `DSH_MODULATOR_MODE` / `MODULATOR_MODE` | `mode` | `active` (default), `silent`, `off` | `silent` records opportunities locally (`delivery.status = "proposed"`, `injected_bytes = 0`) without registering system prompt sections, modifying outputs, denying calls, or steering finishes. `off` registers no hooks. |
| `DSH_MODULATOR_STACK` / `MODULATOR_STACK` | `stacks` | Comma-separated stack names (e.g. `typescript-node,elixir`), or `none`. Default: [detected](../cli-and-configuration.md#automatic-stack-packs) | Loads bundled stack packs from `packs/stack/<name>/`. |
| `DSH_MODULATOR_DISABLE_RULES` / `MODULATOR_DISABLE_RULES` | `disabled_rules` | Comma-separated rule IDs (e.g. `batch-calls`) | Explicitly disables named rules. |
| `DSH_MODULATOR_STATE_DIR` / `MODULATOR_STATE_DIR` | `state_dir` | Default: `$XDG_STATE_HOME/modulator` or `$HOME/.local/state/modulator` *(reuses existing `pi-modulator`)* | Out-of-repo directory for `trust-store.json`, local JSONL `records/`, and offloaded `scratch/` artifacts. Activation fails closed if the scratch path resolves inside the repository checkout. |
| `DSH_MODULATOR_REVIEW_MODEL` / `MODULATOR_REVIEW_MODEL` | `review_model` | `provider/model`, or a model of the build's provider. Default: the model of the build | Model that [reviews a build](#self-review-of-a-build). If a model ID contains a slash, include the provider: `openrouter/vendor/model`. |
| `DSH_MODULATOR_SECOND_LOOK` / `MODULATOR_SECOND_LOOK` | `second_look` | `provider/model`. Default: off | Model that takes a [second look](#second-look), after the review or without one if a witness check replaces it. |
| `DSH_MODULATOR_WITNESS` / `MODULATOR_WITNESS` | `witness` | One or two `provider/model[:thinking]` names, separated by a comma. `self[:thinking]` is the build's own model. Default: `witness_models` in [your own configuration](../cli-and-configuration.md#your-own-config), otherwise off | Models that [test a finished build](#witness-check) with probes. An empty value turns the check off. |
| `DSH_MODULATOR_WITNESS_HOST` | `witness_host` | `dsh` (default), `pi` | Program that runs the witness models. `pi` uses the providers and sign-ins of Pi. |
| `DSH_MODULATOR_WITNESS_TIMEOUT_MS` / `MODULATOR_WITNESS_TIMEOUT_MS` | *(env only)* | `600000` | Time limit for each witness model, in milliseconds. |
| `DSH_MODULATOR_SPEC` / `MODULATOR_SPEC` | `spec` | Path, relative to the working directory. Default: none | Spec that the review, the second look and the witness check compare the change with. |
| `DSH_MODULATOR_BIN` | `bin` | The [running `dsh`](#which-dsh-the-checks-start) | Command that starts reviews and witness checks. |

Set `review_model`, `second_look`, `witness`, `witness_host`, `spec` and `bin` in the Cordis overlay or use their environment variables. The repository config (`.modulator/config.json`) accepts `mode`, `stacks` and `disabled_rules` among the options above. This config loads the TypeScript stack and disables one rule.

```json
{
  "schema_version": "pathguided-modulator-config/v2",
  "stacks": ["typescript-node"],
  "disabled_rules": ["batch-calls"]
}
```

An invalid explicit mode or role stops activation, not the session. In a Git subdirectory, the plugin uses the checkout root for pack discovery, approvals and storage boundaries. A blocked downstream result is never transformed or copied into observations. Only a completed `turn/end` confirms an accepted finish.

Programmatic callers can inspect events via `onEvent`. Setting `captureEvents: true` also keeps a debug copy until disposal. Tool inputs and outputs can contain private data, so capture is off by default.

The plugin does not ask the model to continue a reply that was cut off at the output limit, as Modulator does in Pi. `dsh` 0.4.0-rc.1 ends such a turn as `max-tokens` with exit code 1, even if a later reply completes the work.

### Self-review of a build

In the `build` role and `active` mode, `fresh-self-review` starts one review per session when the agent finishes with changes that were not reviewed. It does not run for [frontier models](../../packs/universal/README.md). It covers commits made during the build and uncommitted changes. The build model reviews by default. Set `DSH_MODULATOR_REVIEW_MODEL` to choose another. Each provider bills its requests and receives the changes, your messages and any attached spec.

1. The plugin copies the project to `<state_dir>/scratch/` and starts `dsh --profile headless` there.
2. If the review finds a blocking defect, the plugin sends the findings to the agent, which continues. The agent can leave its code as it is and explain why a finding is wrong.
3. The next finish with changed files is accepted. The repair is not reviewed again. If nothing changed, the plugin asks once more, then accepts the finish and lists the findings for you on `stderr`.

A review that fails, returns no verdict or takes more than 15 minutes does not stop the build. The plugin writes the reason to `stderr` and records the review as failed, not as passed.

What a review can and cannot do:

- It works in the copy, which is deleted afterwards, also after an error or a cancellation. The plugin writes nothing to your checkout.
- It runs with the `read-only` permission preset and never asks for approval. This preset limits writes, not what the process can read.
- It cannot start another review. Its role is always `review`, even if your overlay sets `role: build`.
- It runs in the headless profile. It gets the `--patch` overlays of the build and the providers that you added on the Models page of the web profile. It does not get a provider that another plugin of the web profile adds. For those, install that plugin in the headless profile too.
- Only the main agent is reviewed. The work of its subagents is part of that review.
- `dsh` reports no prices, so a spending limit does not count reviews.
- The review settings are ignored in a project's `.env` file. `dsh` itself refuses `DSH_*` names there.

The line of the build command says that your provider bills the review and how to skip it. If the role comes from a setting, a line says so once, when the first review starts. To turn reviews off, set `DSH_MODULATOR_DISABLE_RULES=fresh-self-review`, or add `fresh-self-review` to **Rules to turn off** in the [settings form](#settings-form).

### Which `dsh` the checks start

Reviews, the second look and the witness check start the same `dsh` that runs the build: its Node.js with the script of the `@deepseek-ai/dsh` package. `dsh` does not have to be on the `PATH`, so this also works after `npx @deepseek-ai/dsh`. `DSH_MODULATOR_BIN` names another program. If neither applies, for example because another program embeds `dsh`, the plugin starts `dsh` from the `PATH`. On Windows it cannot start `dsh.cmd`, so set `DSH_MODULATOR_BIN` to the JavaScript entry of `dsh` in that case.

### Second look

With `DSH_MODULATOR_SECOND_LOOK`, another model reads the task and the diff once per session, after the review passed or the agent repaired its findings. It names up to three sections of the spec that the change most likely still breaks. For a task without at least three section headings, it names requirements instead.

The agent gets these as places to check, not as findings, and is told: "Leave code that already follows the specification as it is." It can finish without a change. The second look runs in its own read-only copy, for at most three minutes. If it fails, the plugin writes the reason to `stderr` and the build finishes. Without a completed self-review there is no second look, unless the [witness check](#witness-check) replaces the review.

```sh
MODULATOR_ROLE=build \
DSH_MODULATOR_SECOND_LOOK=provider/other-model \
DSH_MODULATOR_SPEC=docs/spec.md \
dsh --profile headless --patch ./modulator-patch.yml "Implement docs/spec.md"
```

### Witness check

With `DSH_MODULATOR_WITNESS`, another model tries to break a finished build. It works in a disposable copy of the project and writes up to three small probes. The plugin then runs each probe again in a fresh copy and drops those that pass or do not load. If none is left, the build finishes without an interruption.

```sh
MODULATOR_ROLE=build \
DSH_MODULATOR_WITNESS=provider/model-a,other-provider/model-b \
DSH_MODULATOR_SPEC=docs/spec.md \
dsh --profile headless --patch ./modulator-patch.yml "Implement docs/spec.md"
```

The agent gets the failing probes with their output as observations, and is told to leave code that already follows the specification as it is. After a change, the plugin runs the same probes again. Those that still fail hold the build once more, and only once. When that check ends, a warning on `stderr` names any probes that still fail. A second model then checks the repaired change without seeing the first model's probes.

- **When it runs:** in the `build` role and `active` mode, for a change in a Git repository, unless finish checks are still open. Each model searches once per session. Subagents get no check of their own.
- **Self-review:** the witness check replaces the self-review by the build's own model. If you set `DSH_MODULATOR_REVIEW_MODEL`, that review runs first. A second look also runs before the witness check.
- **If it fails** or takes too long, the plugin writes the reason to `stderr` and the build finishes, without a self-review. Each probe run can take 90 seconds. A probe that does not end in time counts as a failure.
- **Access:** the model runs commands. With `dsh` as the host, the `workspace-write` preset limits its writes to the copy, the probe folder and the system's temporary folders. `dsh` removes variables that look like credentials from its commands. Pi has no such sandbox. The plugin runs the probes again without credentials, but also without a sandbox, so they can reach other files and the network. Use models that you would also let run as an agent.
- **Copies:** they include installed dependencies, such as `node_modules`, but no other files that Git ignores. All copies and probes are deleted when the turn ends.
- **Cost:** each provider bills a session with several requests. Running the probes again costs nothing.

The names in `witness_models` also apply to Pi. If `dsh` does not know those providers, set `DSH_MODULATOR_WITNESS_HOST=pi` or name other models in `DSH_MODULATOR_WITNESS`. The plugin ignores witness settings in a project's `.env` file and a configuration file inside the project.

### Structured reviews

In the `review` role, `escalate-advisory`, `trace-test-flaw` and `triage-findings` check the verdict and findings of the final answer. They run only if that answer is one JSON object, optionally in a single code fence, so ask for this format in your prompt:

```json
{
  "verdict": "pass",
  "findings": [{ "severity": "LOW", "file": "src/app.ts", "summary": "Data loss on retry" }],
  "summary": "Checked the retry path and its callers."
}
```

`verdict` is `pass` or `needs-fix`. Each finding needs a `severity` of `HIGH`, `MED` or `LOW`. When a check matches, as `escalate-advisory` does here, the plugin asks the model for a correction. Each check asks at most once per session. A `pass` with a finding that is `HIGH` or marked `"actionable": true` counts as `needs-fix`.

Any other answer supplies no verdict: prose, JSON with text around it, invalid JSON, or an answer cut off by the token limit. The three checks then do not run, even though `explain` lists them as active, and the turn ends without a request for the JSON format.

### Unresolved checks

[Refusals are limited](../../packs/README.md#unresolved-checks-and-self-review), so a turn can complete while a finish check is still open. The plugin then writes one "Incomplete verification" warning to `stderr`, with the open checks and the limit that stopped the refusals. In the web profile, it is also above the message box. The warning does not reach the model or start another step, and `--json` output on `stdout` is unchanged. The exit code is also unchanged: a completed turn exits with 0.

The plugin writes the warning when the host logs `turn/end` with the reason `completed`, because another plugin can still continue the turn before that. There is no warning in these cases:

- The turn was cancelled, failed or was cut off by the token limit. The host reports these itself.
- Every open check sets `"blocks_review": false`.
- The mode is `silent`.
- The session belongs to a subagent and its parent agent takes over the open checks.

When a turn of a subagent ends, also after a cancellation or an error, its open checks move to the agent that started it. If that agent has already ended, they move to the next one above. They then hold the finish of that agent under its own refusal limits, so more subagents do not add refusals beyond those limits. A parent that finishes while a subagent still works is not held for it. The result of the subagent starts another turn of the parent, and the checks count there.

An agent and its subagents in the same directory share the results of checks. A check that passes in one of them resolves it for all, as long as the files have not changed since. A subagent that only read files, or that passed its checks, therefore adds nothing to the finish of its parent.

There are limits:

- If a subagent works in another directory, such as a separate worktree, the parent cannot check those files. The plugin then writes the warning when the subagent completes its turn.
- If a subagent ends after its parent and the host does not start another turn of the parent, nobody is told about the open checks.
- Subagents that run in another process, such as Codex, are not visible to the plugin.

If a terminal UI has the terminal in raw mode, the plugin sends warnings to the host's logger instead, so that it does not write over the screen. The host does not print that log by itself.

## Repository trust and local records

Repository-local packs in `.modulator/pack.json` and `.modulator/rules.json` are verified against the SHA-256 trust store (`<state_dir>/trust-store.json`) bound to the canonical repository path and exact pack digest:

- Unapproved team packs are skipped fail-closed with a warning and an `unapproved_pack` audit record written to `<state_dir>/records/`.
- Tampered packs (declared digest mismatch) fail activation closed after recording the audit entry.
- Approve or revoke repository packs with `modulator trust approve` / `modulator trust revoke` and pass `--trust-store <state_dir>/trust-store.json` using the plugin's state directory. This selects the DSH store even when the shell sets a different trust store for Pi.

Intervention records are written as local JSONL files under `<state_dir>/records/` outside the repository checkout. Offloaded `store_and_reference` tool outputs are written with `0600` permissions under `<state_dir>/scratch/artifacts/`.

If a record cannot be saved, the plugin writes one warning to `stderr` and the rules keep running without saving more records. A large output that cannot be stored stays in the conversation unchanged. Activation still fails closed if a storage path is inside the checkout or if the plugin cannot check where the path leads.

## Tool mapping and observation caveats

- `dsh`'s file-finder tool `glob` is normalized to `find` on Modulator events so universal lookup and `block-root-traversal` rules apply without changing core detectors.
- A `dsh` patch (`apply_patch`) counts as one `edit` for each file it names, so edit rules, path rules and stack checks apply to every file in it.
- Structured `dsh` filesystem errors (`FS_EDIT_NOT_FOUND`, `FS_NOT_FOUND`) are annotated on the event-only `output_excerpt` so `edit-mismatch` and `missing-path` fire while leaving the tool output returned to the model unchanged.
- `dsh-tool-bash` enforces a 64 KiB stdout capture buffer before `tools/post-execute` runs and reports non-zero shell exit codes with `isError: false`. The adapter reads `result.value.exitCode` so failing verification commands never count as passing test runs.

## Verification

Run from the repository root with Node.js 22.19 or later:

```sh
# Offline unit and Cordis-mock tests (included in npm test)
node --test test/dsh-adapter.test.mjs test/dsh-review.test.mjs

# Live $0-API-cost end-to-end test using a disposable @deepseek-ai/dsh@0.4.0-rc.1 install
# and a local 127.0.0.1 mock OpenAI SSE server
DSH_LIVE_ADAPTER=1 node --test test/dsh-adapter.test.mjs

# Reuse an existing disposable dsh install directory outside the repository
DSH_LIVE_ADAPTER=1 DSH_LIVE_DIR="$DSH_PROBE_DIR" node --test test/dsh-adapter.test.mjs
```

## Known limits

- **Verified surface:** The headless and web profiles with native tools on `@deepseek-ai/dsh@0.4.0-rc.1`. Earlier versions are not tested. The desktop app, a terminal UI, SDK, and programmatic tool calling (`tool-registry-ptc`) remain unverified.
- **Unsupported capabilities:** `change_input` and `cancel_observation` remain `false`. External supervisors that enforce run deadlines must track their own timeout state and require a `final` JSON event with `reason.kind === "completed"` rather than relying on process exit code `0` after `SIGTERM`.
- **Developer preview:** `@deepseek-ai/dsh@0.4.0-rc.1` is a release candidate that declares `engines.node: "^24.22.3 || >=26.13.1"`. Keep the flat root package layout without adding `@deepseek-ai/dsh` to repository dependencies.
