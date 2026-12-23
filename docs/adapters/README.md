# Adapter Capability Matrix & Fail-Closed Compatibility

Pi Modulator v2 separates **decision logic** (pure engine, packs, detectors, transforms) from **agent integration** (adapters). Every adapter publishes a machine-validated `pathguided-modulator-adapter-capabilities/v2` manifest conforming to [`schema/adapter-capabilities.schema.json`](../../schema/adapter-capabilities.schema.json) declaring which of the seven runtime capabilities it genuinely implements.

> **Guarantee 2 (Fail-Closed Activation):** Never silently downgrade a refusal or unsupported action into advice. If an active rule requires a capability whose flag is `false` on the target adapter, `validateRulePacksForActivation()` and `checkRuleCapabilities()` in [`src/contracts/validators.mjs`](../../src/contracts/validators.mjs) reject the rule at load time with error code `UNSUPPORTED_CAPABILITY` and record it as `status: "rejected"` in `explain()`.

---

## 1. Capability Comparison: Pi v2 vs. OpenCode (Spike)

| Capability Flag | Schema Requirement | Rule Conditions Requiring It (`requiredCapabilitiesForRule`) | Pi v2 Adapter (`pi`) | OpenCode Spike (`opencode 1.18.31` / `@opencode-ai/plugin@1.4.4`) |
| --- | --- | --- | --- | --- |
| `tell` | Attach rule messages at session start (stable prefix) or on tool results (turn tail) | `do.tell` on `start`, `tool_call`, or `tool_result` | **Yes (`true`)** — `before_agent_start` (`systemPromptOptions.sections`) + `tool_result` appended text blocks | **Conditional (`true` only after live probe; `false` until verified on error paths)** — `experimental.chat.system.transform` + `tool.execute.after` (success-only; no `isError` / `tool.execute.error` hook) |
| `change_input` | Apply built-in transforms to proposed tool call inputs **while preserving approval checks** | `do.change` on `tool_call` | **Yes (`true`)** — `tool_call` hook rewrites args and re-runs approval/safety checks before execution | **No (`false`)** — `tool.execute.before` can mutate `output.args`, but native permission evaluation runs before/outside the hook with no built-in re-approval path |
| `change_output` | Apply built-in transforms to tool results while preserving errors and storing offloads outside checkout | `do.change` on `tool_result` | **Yes (`true`)** — `tool_result` hook transforms content, preserves `isError`, writes artifacts outside checkout | **No (`false`, unverified)** — `tool.execute.after` is success-only (no `isError` flag) and `output.output` mutation has known UI/content divergence (`anomalyco/opencode#13573`) |
| `refuse_call` | Block a proposed tool call before execution and return a reason to the agent | `do.refuse` on `tool_call` | **Yes (`true`)** — `tool_call` hook blocks execution before the tool runs | **Yes (`true`, candidate — verify headless `opencode run`)** — throwing in `tool.execute.before` blocks primary-agent calls; `permission.ask` can return `status: "deny"` (note subagent `task` caveat) |
| `refuse_finish` | Block a finish attempt synchronously before settlement and return a continuation reason | `do.refuse` on `finish`, **or** `if_ignored.refuse` on any rule | **Yes (`true`)** — `agent_before_settle` + completion tool gates | **No (`false` — hard gap)** — `@opencode-ai/plugin@1.4.4` has **no** synchronous pre-settlement / stop hook; `session.idle` fires only *after* completion |
| `isolated_review` | Run a same-model review against a frozen snapshot or isolated worktree without mutating the builder checkout | `do.review` on `finish` | **Yes (`true`)** — detached `git worktree` (or frozen snapshot) + fresh same-model subsession | **No (`false`)** — `@opencode-ai/sdk` exposes `client.worktree` and `client.session.create`, but lacks synchronous finish interception (`refuse_finish`) and dirty-working-tree snapshot mirroring |
| `cancel_observation` | Observe user cancellation and timeout events distinctly from accepted finishes | Session trace integrity (Guarantee 3; never count cancel/timeout as pass) | **Yes (`true`)** — distinct cancellation/timeout lifecycle observation | **Partial (`true` for user aborts; outer timeouts require wrapper)** — `session.error` / `AssistantMessage.error` expose typed `MessageAbortedError`; no native `session.timeout` event |

See [`opencode-spike.md`](./opencode-spike.md) for the complete evidence trail, exact TypeScript hook signatures from `@opencode-ai/plugin@1.4.4`, and Go/No-Go criteria for Wave 2D.

---

## 2. How Load-Time Fail-Closed Rejection Works

Before a session starts, the engine computes the exact capability set required by every enabled rule (`requiredCapabilitiesForRule` in [`src/contracts/validators.mjs`](../../src/contracts/validators.mjs)):

```text
do.tell                                -> ["tell"]
when.event === "tool_call" + do.change -> ["change_input"]
when.event === "tool_result" + do.change -> ["change_output"]
when.event === "tool_call" + do.refuse -> ["refuse_call"]
when.event === "finish" + do.refuse    -> ["refuse_finish"]
do.review                              -> ["isolated_review"]
if_ignored.refuse (on any rule)        -> ["refuse_finish"]
```

Then `checkRuleCapabilities(rule, adapterCapabilities)` verifies that every required capability is strictly `true`:

1. **No silent downgrade:** A rule with `do.tell` + `if_ignored.refuse` (such as `ts-typecheck-after-edit` or `migration-needs-rollback`) requires **both** `tell` and `refuse_finish`. On an adapter where `refuse_finish: false`, the rule is **rejected** rather than quietly downgraded into an advisory `tell`-only reminder.
2. **Explicit load-time diagnostics:** Every unsupported enabled rule fails activation with:
   - `code: "UNSUPPORTED_CAPABILITY"`
   - `rule_id`: the offending rule's ID
   - `explain` entry: `{ rule_id, status: "rejected", pack_id, pack_layer, pack_version, reason: 'rule "<id>": requires adapter capability "<cap>" which is unsupported (fail-closed; refusing to downgrade)' }`
3. **Explicit user opt-out:** A team running on a limited adapter may explicitly disable incompatible rules in a higher-precedence pack (`disabled_rules: ["migration-needs-rollback", "fresh-self-review"]`) or replace them with a `tell`-only team override if it intentionally wants advisory-only behavior. Capability checks skip rules that are explicitly disabled (`rule.enabled === false` or listed in `disabled_rules`).

For an executable contract example of a limited adapter manifest, see [`test/fixtures/adapter-capabilities.limited.json`](../../test/fixtures/adapter-capabilities.limited.json) (`opencode-minimal`) vs. [`test/fixtures/adapter-capabilities.valid.json`](../../test/fixtures/adapter-capabilities.valid.json) (`pi`).

---

## 3. Repository Layout & Workspace Split Rule

Per Plan Step 6:

- **Single permanent monorepo:** Engine, packs, evaluator, and adapters live together in `PathGuided/pi-modulator` using agent-neutral `.modulator/` paths inside target repositories.
- **Stay flat while Pi is the only shipping adapter:** Keep root `package.json` and `pi install` working with zero workspace indirection until a second real adapter ships.
- **When to split into npm workspaces:** Only introduce npm workspace packages inside this monorepo (e.g., `packages/core`, `packages/adapter-pi`, `packages/adapter-opencode`) when Wave 2D clears the Go criteria in [`opencode-spike.md`](./opencode-spike.md) and introduces a real OpenCode plugin dependency (`@opencode-ai/plugin`, `@opencode-ai/sdk`).
