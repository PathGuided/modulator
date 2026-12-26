# Adapter Capabilities, Rule Activation & Adding Harnesses

Every Modulator adapter declares seven boolean flags in its [capability manifest](../../schema/adapter-capabilities.schema.json). **Activation fails closed:** if a rule you asked for requires a capability the adapter lacks, the entire activation fails before any model call rather than silently downgrading a refusal, transform, or isolated review into a text reminder. Bundled rules that load without a request are [left out and named](#bundled-rules-the-host-cannot-run) instead.

**Contents**
- [Supported harnesses](#supported-harnesses)
- [How activation fails closed](#how-activation-fails-closed)
- [Bundled rules the host cannot run](#bundled-rules-the-host-cannot-run)
- [Choosing a compatible subset](#choosing-a-compatible-subset)
- [Adding a new harness adapter](#adding-a-new-harness-adapter)
- [Repository layout](#repository-layout)

---

## Supported harnesses

- **Pi (`src/adapters/pi/`, [`extensions/modulator.ts`](../../extensions/modulator.ts)):** Targets all 7/7 contract capabilities in the [Pi adapter](../../src/adapters/pi/index.mjs) and [capability fixture](../../test/fixtures/adapter-capabilities.valid.json), wiring `before_agent_start` for stable prompt sections, `tool_call` for call refusals and input transforms, `tool_result` for turn-tail notes and output compaction/offloading, and `agent_before_settle` for finish gates, isolated review and the optional [witness check](../cli-and-configuration.md#witness-check-in-pi).
- **DeepSeek Harness (`dsh`, `src/adapters/dsh/`, [`dsh-adapter.md`](./dsh-adapter.md)):** Ships as a zero-dependency Cordis plugin ([`src/adapters/dsh/plugin.mjs`](../../src/adapters/dsh/plugin.mjs)) verified against `@deepseek-ai/dsh@0.3.0-rc.4` in `dsh --profile headless` using a local `$0` mock server ([probe results](./dsh-probe-results.md), [historical spike](./dsh-spike.md)). Headless native tools support `tell`, `change_output`, `refuse_call`, `refuse_finish` and [`isolated_review`](./dsh-adapter.md#self-review-of-a-build). The plugin also has the optional [witness check](./dsh-adapter.md#witness-check). `change_input` and standalone `cancel_observation` remain `false`, and TUI/Web/SDK/PTC surfaces remain unverified.
- **[Hermes Agent](./hermes-adapter.md)** loads a local Python plugin and uses the shared Node engine. Hermes limits finish checks to turns with recorded edits. A build review runs as a subagent.
- **OpenCode (`src/adapters/opencode/`, [`opencode-adapter.md`](./opencode-adapter.md)):** Ships as a zero-dependency plugin ([`src/adapters/opencode/plugin.mjs`](../../src/adapters/opencode/plugin.mjs)) verified against OpenCode `1.18.31` in headless `opencode run` ([probe results](./opencode-probe-results.md), [historical spike](./opencode-spike.md)). Headless runs support `tell` (via experimental transform hooks) and `refuse_call`; the remaining five flags remain `false`, and the TUI remains unverified. The same folder also loads in OpenCode 2.x, verified on `2.6.7`, where it adds `change_output` and `refuse_finish` ([details](./opencode-adapter.md#opencode-2x)).
- **Kilo Code (`src/adapters/kilo/`, [`kilo-adapter.md`](./kilo-adapter.md)):** Runs the code of the OpenCode plugin in the Kilo Code CLI, which is built on OpenCode 1.x. Its flags are those of the OpenCode 1.18.31 column below. Verified on `7.11.3` in `kilo run`.
- **Claude Code (`src/adapters/claude-code/`, [`claude-code-adapter.md`](./claude-code-adapter.md)):** Runs through Claude Code's lifecycle hooks and supports `tell`, `refuse_call` and `refuse_finish`. `isolated_review` is `true` only when you configure a reviewer. The optional [witness check](./claude-code-adapter.md#witness-check) works without one. The other three flags are `false`. The guide shows [how to set up the hooks](./claude-code-adapter.md#setup) and lists [what was checked](./claude-code-adapter.md#what-is-verified).
- **Codex (`src/adapters/codex/`, [`codex-adapter.md`](./codex-adapter.md)):** Runs through Codex's lifecycle hooks with the hook code of the Claude Code adapter, and supports `tell`, `refuse_call` and `refuse_finish`. `isolated_review` is `true` only when you choose a reviewer. The other three flags are `false`. The guide shows [the setup](./codex-adapter.md#setup) and lists [what was checked](./codex-adapter.md#what-is-verified).
- **Antigravity CLI (`agy`, `src/adapters/agy/`, [`agy-adapter.md`](./agy-adapter.md)):** Runs through a plugin with lifecycle hooks and the hook code of the Claude Code adapter, and supports `tell`, `refuse_call` and `refuse_finish`. The other four flags are `false`. The guide shows [the setup](./agy-adapter.md#setup) and lists [what was checked](./agy-adapter.md#what-is-verified).
- **omp (`src/adapters/omp/`, [`omp-adapter.md`](./omp-adapter.md)):** Runs through an omp extension and the hook code of the Claude Code adapter, and supports `tell`, `refuse_call` and `refuse_finish`. The other four flags are `false`, as in the `agy` column below. Verified on `19.8.14` in `omp -p`.
- **Cursor (`src/adapters/cursor/`, [`cursor-adapter.md`](./cursor-adapter.md)):** Runs through Cursor's hooks and the hook code of the Claude Code adapter, and supports `tell`, `refuse_call` and `refuse_finish`. The other four flags are `false`, as in the `agy` column below. Checked with the hook runner of the Cursor CLI `2026.12.23`, not yet in a session with a model.
- **Cline (`src/adapters/cline/`, [`cline-adapter.md`](./cline-adapter.md)):** Runs through a plugin of the Cline CLI and the hook code of the Claude Code adapter, and supports `tell`, `refuse_call` and `refuse_finish`. The other four flags are `false`, as in the `agy` column below. Verified on `3.0.77`, in the terminal UI and with a prompt on the command line.
- **Strix (`src/adapters/strix/`, [`strix-adapter.md`](./strix-adapter.md)):** A Python launcher adds the hook code of the Claude Code adapter to scans of a local folder, and supports `tell`, `refuse_call` and `refuse_finish`. The other four flags are `false`, as in the `agy` column below. Verified on `1.8.1`, in headless mode.

| Flag | When a rule needs it | Required adapter behavior | Pi (`>= 1.9`) | `dsh` 0.3.0-rc.4 headless | Claude Code 2.1.358 hooks | OpenCode 1.18.31 headless | OpenCode 2.6.7 | Hermes Agent 1.1.1 | Codex 0.180.0 hooks | `agy` 1.6.4 plugin |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `tell` | `do.tell` on `start`, `tool_call`, or `tool_result` | Keep the start prefix byte-stable and deliver later reminders at the turn tail, including after tool errors | `true` | `true` (native headless; producer-owned `source.kind`) | `true` (`additionalContext`) | `true` (experimental transform hooks) | `true` | `true` | `true` (`additionalContext`) | `true` (`injectSteps` before the next request) |
| `change_input` | `do.change` on `tool_call` | Subject transformed tool arguments to the exact same policy/approval checks as direct calls | `true` | `false` (args frozen before `tools/pre-execute`) | `false` | `false` | `false` | `false` | `false` | `false` |
| `change_output` | `do.change` on `tool_result` | Preserve error status and write offloaded logs strictly outside the checkout | `true` | `true` (native headless; 64 KiB `bash` buffer caveat) | `false` | `false` | `true` | `true` | `false` | `false` |
| `refuse_call` | `do.refuse` on `tool_call` | Abort tool execution before side effects and return the refusal reason | `true` | `true` (parent + `subagent` sessions) | `true` (`PreToolUse` denial) | `true` (parent + `task` sessions) | `true` (parent + subagent sessions, script calls) | `true` | `true` (`PreToolUse` denial) | `true` (`PreToolUse` denial) |
| `refuse_finish` | `do.refuse` on `finish` or any `if_ignored.refuse` | Hold turn settlement open synchronously and steer continuation with unresolved obligations | `true` | `true` (`agent/turn-stopping` + `steer()`) | `true` (`Stop` block) | `false` (no synchronous stop veto) | `true` (experimental `experimental.idle` hook) | `true` (bounded `pre_verify` after edits) | `true` (`Stop` block), `false` with `--ephemeral` | `true` (`Stop` continuation) |
| `isolated_review` | `do.review` on `finish` | Review a frozen copy without mutating the builder checkout | `true` | `true` (separate `dsh` process) | `true` only with a configured reviewer | `false` | `false` | `true` (subagent) | `true` only with a configured reviewer | `false` |
| `cancel_observation` | Session tracing (independent of rule actions) | Distinguish user cancellation (`SIGINT`) from external timeout (`SIGTERM`) and accepted finish | `true` | `false` for standalone plugin | `false` | `false` for standalone plugin | `false` | `false` | `false` | `false` |

The witness check has no flag of its own, because no rule asks for it: you turn it on by naming a model. Hermes, OpenCode, Kilo Code, Codex, the Antigravity CLI, omp, Cursor, Cline and Strix do not have it. `modulator init --witness auto --write-user-config` chooses and saves a model for Pi, `dsh` and Claude Code. In all four harnesses with the check, including `modulator-harness`, the name `self` stands for the build's own model:

| Harness | Setting | What `self` runs |
| --- | --- | --- |
| Pi | `--modulator-witness self` | The session's current model, in Pi |
| `dsh` | `DSH_MODULATOR_WITNESS=self` | The session's current model, in `dsh`, or in Pi with `DSH_MODULATOR_WITNESS_HOST=pi` |
| Claude Code | `CLAUDE_MODULATOR_WITNESS=self` | The model that Claude Code reported for the session, with `claude`. If it reported none, the check is skipped with a notice |
| `modulator-harness` | `--witness self` | The `--model` of the build, in Pi |

The [limited test fixture](../../test/fixtures/adapter-capabilities.limited.json) intentionally exercises a different capability combination from the `dsh` and OpenCode manifests; use `modulator explain --adapter <pi|dsh|opencode|opencode2|hermes|claude-code|codex|agy|kilo|omp|cursor|cline|strix>` (or the candidate manifests in [`dsh-spike.md`](./dsh-spike.md#candidate-manifest) and [`opencode-spike.md`](./opencode-spike.md#candidate-manifest)) to inspect exact per-host resolution. In local mock-server probes of both `dsh` and OpenCode, `silent` mode produced HTTP methods, URLs, and normalized request bodies byte-for-byte identical to the unmodulated host.

---

## How activation fails closed

The [contract validators](../../src/contracts/validators.mjs) separate per-rule capability checks from multi-pack resolution:

1. **Per-rule capability check (`requiredCapabilitiesForRule` + `checkRuleCapabilities`):** Combines a rule's primary action with any escalation. For example, a rule with `do.tell` and `if_ignored.refuse` requires both `tell` and `refuse_finish`. Every required flag must be `true` in the adapter's manifest; missing flags emit `UNSUPPORTED_CAPABILITY`.
2. **Combined pack activation (`validateRulePacksForActivation`):** Verifies `.modulator/` team pack approvals, checks detector/transform references against the trusted registry, rejects same-layer ID collisions, resolves overrides and `disabled_rules` in `team > stack > universal` order, and then checks adapter capabilities across all remaining enabled rules. When `ok` is `false`, `activeRules` is empty even if individual rows in `explain` show `active` before capability rejection.

---

## Bundled rules the host cannot run

The universal pack that ships with Modulator and [automatically detected stack packs](../cli-and-configuration.md#automatic-stack-packs) load without a request. `resolvePacks` leaves out their rules that need a missing capability and returns the IDs in `unsupportedRules`. A rule that is left out does nothing: it is not turned into advice.

- The `dsh`, Hermes, OpenCode and Kilo Code plugins name these rules once when they start. For example, OpenCode lists `fresh-self-review` because it lacks `isolated_review`. The line goes to stderr, so JSON on stdout stays valid. In OpenCode's terminal UI, your first message shows it. `opencode run` on OpenCode 2.x does not show it. A rule you disabled yourself is not named.
- `modulator explain --adapter <dsh|opencode|opencode2|hermes|claude-code|codex|agy|kilo|omp|cursor|cline|strix>` lists each one as disabled `by adapter`, with the missing capability.

Everything else is a request, and activation still stops if the host cannot meet it: a rule in an approved team pack, including one that replaces a bundled rule under the same ID; a stack pack you name; a pack passed with `--pack`; and a universal pack in your own packs folder. To ask for a bundled rule and be sure that it runs, copy it into `.modulator/pack.json`.

---

## Choosing a compatible subset

When a pack you asked for has a rule the adapter cannot run:

- **Disable the rule** in `.modulator/config.json` (`"disabled_rules": [...]`) or via `MODULATOR_DISABLE_RULES` (or `DSH_MODULATOR_DISABLE_RULES` / `OPENCODE_MODULATOR_DISABLE_RULES` / `CLAUDE_MODULATOR_DISABLE_RULES` / `CODEX_MODULATOR_DISABLE_RULES` / `AGY_MODULATOR_DISABLE_RULES` / `KILO_MODULATOR_DISABLE_RULES` / `OMP_MODULATOR_DISABLE_RULES` / `CURSOR_MODULATOR_DISABLE_RULES` / `CLINE_MODULATOR_DISABLE_RULES` / `STRIX_MODULATOR_DISABLE_RULES`). Disabling a rule removes its enforcement. Lists written when the bundled pack still needed them keep working.
- **`limit-root-search-time`, `limit-test-time` and `limit-command-time` need no entry in the list.** They require `change_input`, but `dsh` and OpenCode already stop commands after 120 seconds by default, so both plugins turn them off themselves. `modulator explain` lists them as disabled `by adapter`; the startup line does not name them.
- **Replace a finish-refusal rule with a reminder** by defining a rule with the same `id` in an approved `.modulator/pack.json` that runs on `tool_result` with `do.tell` only (no `if_ignored.refuse`). Note that `finish`-only rules such as `fresh-self-review` cannot be replaced with `do.tell` on `finish`, because the [event/action contract](../../src/contracts/constants.mjs) allows only `refuse` or `review` on `finish`.

See [`opencode-adapter.md`](./opencode-adapter.md#compatible-subset-configuration) for the finish checks of each stack pack.

---

## Adding a new harness adapter

Modulator's core engine (`src/core/`), detectors (`src/detectors/`), transforms (`src/transforms/`), and pack/trust resolvers (`src/packs/`) have zero harness imports. To connect another coding-agent harness (such as Codex or a custom agent loop):

1. **Probe runtime hooks against a `$0` local mock server first.** Before setting any flag in [`schema/adapter-capabilities.schema.json`](../../schema/adapter-capabilities.schema.json) to `true`, verify with an actual harness subprocess against a `127.0.0.1` mock model server (following [`scripts/dsh-probes.mjs`](../../scripts/dsh-probes.mjs) and [`scripts/opencode-probes.mjs`](../../scripts/opencode-probes.mjs)) that:
   - `start` guidance keeps the system prefix byte-identical across turns (preserving provider KV caches) and mid-session `tell` messages land at the turn tail on *both* successful and errored tool calls.
   - `refuse_call` prevents filesystem/shell side effects across parent and subagent/task child sessions.
   - `silent` mode produces request bodies byte-for-byte identical to the unmodulated host.
   - Any unverified flag stays strictly `false`.
2. **Implement the adapter interface (`src/adapters/<harness>/`).** Validate your adapter instance with `assertImplementsAdapter` ([`src/contracts/interfaces.mjs`](../../src/contracts/interfaces.mjs)). Normalize host tool names onto Modulator's canonical vocabulary (`read`, `edit`, `write`, `bash`, `find`, `grep`, `ls`) and capture structured observations (`file_excerpts`, `directory_listings`, `git_state`, `test_runs`) on [`ModulatorEvent`](../../schema/event.schema.json) objects so existing detectors work unchanged.
3. **Enforce fail-closed activation and out-of-repo storage.** Load packs with `discoverPacks` and `resolvePacks` ([`src/packs/index.mjs`](../../src/packs/index.mjs)) using `defaultStateDir()` (`$XDG_STATE_HOME/modulator` or `~/.local/state/modulator`). Reject any state or scratch directory inside the target checkout (`assertOutsideRepo`). If the host catches exceptions thrown during plugin load, register pre-step and pre-tool barrier hooks so failed activation aborts before the first model call. Report `resolution.unsupportedRules` with `formatUnsupportedRules`, and pass `resolution.builtInRules` to the engine as disabled rules.
4. **Support shared `MODULATOR_*` configuration and CLI inspection.** Read `MODULATOR_ROLE`, `MODULATOR_MODE`, `MODULATOR_STACK`, `MODULATOR_DISABLE_RULES`, and `MODULATOR_STATE_DIR` (allowing `<HARNESS>_MODULATOR_*` to override when set), export the adapter and plugin subpaths in [`package.json`](../../package.json), and register the capability builder in `ADAPTER_CAPABILITY_BUILDERS` inside [`src/cli/modulator.mjs`](../../src/cli/modulator.mjs) so `modulator explain --adapter <harness>` and `modulator rule validate --adapter <harness>` work offline.

---

## Repository layout

All shipped adapters—[Pi](../../src/adapters/pi/index.mjs) (`src/adapters/pi/`), [DeepSeek Harness (`dsh`)](../../src/adapters/dsh/index.mjs) (`src/adapters/dsh/`), [Hermes](../../src/adapters/hermes/index.mjs), [OpenCode](../../src/adapters/opencode/index.mjs) (`src/adapters/opencode/`), [Kilo Code](../../src/adapters/kilo/index.mjs) (`src/adapters/kilo/`), [Claude Code](../../src/adapters/claude-code/index.mjs) (`src/adapters/claude-code/`), [Codex](../../src/adapters/codex/index.mjs) (`src/adapters/codex/`), [Antigravity CLI](../../src/adapters/agy/index.mjs) (`src/adapters/agy/`), [omp](../../src/adapters/omp/index.mjs) (`src/adapters/omp/`), [Cursor](../../src/adapters/cursor/index.mjs) (`src/adapters/cursor/`), [Cline](../../src/adapters/cline/index.mjs) (`src/adapters/cline/`), and [Strix](../../src/adapters/strix/index.mjs) (`src/adapters/strix/`)—live in the flat root package using only Node.js built-ins and zero runtime npm dependencies. Claude Code loads [its hooks](./claude-code-adapter.md#setup) by path. Keeping the repository flat preserves direct `pi install` compatibility, shared `.modulator/` discovery, and single-package subpath imports (`@pathguided/modulator/adapters/<harness>`). Introduce npm workspaces only if a future adapter requires external runtime npm dependencies of its own.
