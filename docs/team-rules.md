# Team Rules, Repository Trust, and Local Measurement

Keep project architecture, domain terminology, and local commands in `AGENTS.md`. Use `.modulator/pack.json` when you want Modulator to react to live tool output or hold a build open until a project check passes.

**Contents**
- [Three-layer precedence and repository trust](#three-layer-precedence-and-repository-trust)
- [Authoring and approving a team pack](#authoring-and-approving-a-team-pack)
- [Bundled workflow skills in Pi](#bundled-workflow-skills-in-pi)
- [Distilling and measuring candidate rules](#distilling-and-measuring-candidate-rules)

---

## Three-layer precedence and repository trust

Adapters collect evidence such as file excerpts, Git state, and test or compiler runs, then evaluate declarative rules through built-in [detectors](../src/detectors/) and [transforms](../src/transforms/) in `team > stack > universal` order:

1. **Team (`.modulator/pack.json` or `.modulator/rules.json`)** — repository-local rules bound to your canonical repository path and exact SHA-256 digest via `modulator trust approve`. Unapproved team packs are skipped with a warning.
2. **Stack (`packs/stack/<name>/pack.json`)** — [30 language, framework, and tooling packs](../packs/README.md#bundled-packs) driven by local project evidence. For example, a Prisma schema edit can prompt a client refresh check, a failed migration can prompt recovery guidance, and a Go module edit can require a current passing check. See [what loads automatically](cli-and-configuration.md#automatic-stack-packs) and [explain one file operation](stack-explain.md).
3. **Universal ([`packs/universal/README.md`](../packs/universal/README.md))** — 23 cross-language rules for `chat`, `build`, and `review` (`inspect-diff` and `verify-after-edit` are [off by default](../packs/universal/README.md#rules-that-are-off-by-default)), authored under a strict [zero-hint policy](../packs/README.md#zero-hint-policy).

### Trust and fail-closed rules

- A matching rule ID in a higher layer replaces the entire lower-layer rule; duplicate IDs in the same layer fail validation.
- Team packs contain declarative JSON only—no shell scripts, executable code, or custom regexes—and can never grant tool permissions or raise spend limits.
- Inspect `.modulator/config.json` separately: adapters read stack lists, `mode`, and `disabled_rules` from it without pack approval. Repository config cannot set billed review or witness models.
- Every rule you explicitly request fails closed: if an approved team rule or named stack needs a capability the host coding agent lacks, activation stops before any model call rather than turning a refusal or review into text advice. See [how activation fails closed](adapters/README.md#how-activation-fails-closed).

---

## Authoring and approving a team pack

Use the `modulator` CLI (`pi-modulator` alias) to scaffold, stamp, validate, and approve a team pack without editing Modulator source:

```sh
modulator detectors --json                          # list built-in detectors, transforms, and {facts}
modulator rule init --repo . --id my-team           # scaffold .modulator/pack.json + config.json
modulator rule digest .modulator/pack.json --write  # stamp canonical SHA-256 digest
modulator rule validate .modulator/pack.json --repo . --adapter pi
modulator trust approve --pack-id my-team --repo .
```

Pass `--adapter <pi|dsh|opencode|opencode2|hermes|claude-code|codex|agy|kilo|omp|cursor|cline|strix>` to check compatibility with each coding agent your team uses. For a complete rule holding completion until a test command passes on edited files, see [Require a Command After Editing Files](../packs/README.md#require-a-command-after-editing-files).

---

## Bundled workflow skills in Pi

In Pi, invoke the four bundled skills explicitly (`disable-model-invocation: true`):

- **[`/skill:modulator-spec`](../pi-skills/modulator-spec/SKILL.md)** inspects the codebase in parallel batches and writes a self-contained `spec.md` (`Overview & Scope`, `Shared Contracts`, `Requirements`, `Acceptance & Verification`).
- **[`/skill:modulator-build`](../pi-skills/modulator-build/SKILL.md)** switches to `build`, attaches `spec.md`, asks for a Requirements-to-Test Matrix before the first production edit on complex or multi-file specs (rejecting malformed matrices without blocking builds that omit one), and completes via `modulator_complete_build`.
- **[`/skill:modulator-review`](../pi-skills/modulator-review/SKILL.md)** audits full changed files and caller seams outside the diff, runs live verification probes, and submits structured findings via `modulator_complete_review`.
- **[`/skill:modulator-rule`](../pi-skills/modulator-rule/SKILL.md)** guides drafting, validating, silent-trial auditing, checkpoint screening, paired evaluation, and SHA-256 trust approval for `.modulator/pack.json` rules.

---

## Distilling and measuring candidate rules

Before adopting a new team rule, check [where runtime rules add value beyond `AGENTS.md`](../research/trials/agents.md#where-would-modulator-add-value) and measure whether the rule improves decisions enough to earn its tokens:

1. **Observe in `silent` mode (`0` injected bytes):** Run sessions with `/modulator silent` or `MODULATOR_MODE=silent` to log opportunities and natural self-recovery outside your checkout without changing model prompts.
2. **Distill recurring failures from transcripts (`modulator distill`):** Cluster repeated failures (`mine`), generate a candidate pack and plain-English review dossier (`draft`), run a zero-interference silent trial (`trial`), and evaluate screened outcomes (`decide`).
3. **Screen and run paired comparisons:** Test immediate next-turn lift from saved pre-trigger checkpoints with `scripts/screen-checkpoints.mjs`, then compare counterbalanced task runs via `npm run ab`, keeping `AGENTS.md`, task, model, and other rules fixed. Count passing checks **before the agent's first attempt to finish** separately from fixes after a refusal.

See [CLI, Configuration & Local Storage Reference](cli-and-configuration.md#distilling-and-evaluating-candidate-rules-locally) for command options and privacy controls.
