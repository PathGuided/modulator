---
name: modulator-rule
description: Author, review, validate, trust-approve, silently trial, screen, and evaluate private repository rules in .modulator/pack.json without editing Pi Modulator source. Invoke via /skill:modulator-rule.
disable-model-invocation: true
license: Apache-2.0
---

# Modulator Rule

Guide a team through the complete private-rule lifecycle—discovering trusted vocabulary, mining or scaffolding `.modulator/pack.json`, reviewing against anti-contamination guardrails, validating and approving repository trust, and measuring impact before enforcing—without editing Pi Modulator's source code.

> **CLI invocation:** Run `pi-modulator` directly when linked on `PATH`, or substitute `node src/cli/modulator.mjs` from a Pi Modulator checkout.

## Arguments

Accept an optional goal, recurring failure description, transcript path(s), or target repository path (default: current repository root).

## Step 1: Discover Trusted Vocabulary

Before drafting or editing any rule, inspect the built-in registry so every detector, transformation, and `{fact}` placeholder is real and supported:

```sh
pi-modulator detectors [--json]
pi-modulator transforms [--json]
pi-modulator facts [--json]
```

Follow Guarantees 1 and 2 strictly:

- **Packs contain data only (Guarantee 1):** Every intervention carries a rule ID and pack version. Rules contain declarative JSON only—no executable code, shell scripts, or custom regexes. Detectors and transformations come exclusively from the trusted built-in registry. **Never invent unregistered detector, transform, or fact names.** Treat any interpolated `{fact}` tool output as bounded, untrusted data.
- **Validate fail-closed before activation (Guarantee 2):** Pi Modulator rejects unknown keys, missing or malformed facts, unregistered detectors or transforms, incompatible event/action pairings, and unsupported adapter capabilities, naming the failing rule. It never silently turns a refusal into advice.
- **Compatible event and action pairings:**
  - `start` -> `tell`
  - `tool_call` -> `tell`, `change`, or `refuse`
  - `tool_result` -> `tell` or `change`
  - `finish` -> `refuse` or `review` (`review` is valid only when `when.role` is `"build"`)

## Step 2: Mine Recurring Failures or Scaffold `.modulator/pack.json`

Choose the starting path that fits your evidence:

### Path A: Distill from local transcripts or v2 records

1. Cluster recurring failures with bounded evidence turns from local Pi JSONL transcripts, v2 events, or v2 records:

```sh
pi-modulator distill mine <transcripts...> [--min-occurrences 2] [--out clusters.json] [--json]
```

2. Draft a schema-valid `.modulator/` team rule pack (with canonical SHA-256 `digest`) and a plain-English review dossier using a pluggable local model-runner ESM module or the deterministic fallback:

```sh
pi-modulator distill draft <transcripts...> \
  [--cluster <index|key>] \
  [--pack-id <pack-id>] \
  [--repo .] \
  [--pack-out .modulator/pack.json] \
  [--dossier-out .modulator/review-dossier.md] \
  [--model-runner ./my-model-runner.mjs] \
  [--min-occurrences 2] \
  [--json]
```

### Path B: Scaffold a private team pack directly

Initialize `.modulator/pack.json` (and `.modulator/config.json` if absent). This command refuses to overwrite existing files unless `--force` is passed:

```sh
pi-modulator rule init [--repo .] [--id <pack-id>] [--force] [--json]
```

### Anatomy of a valid `.modulator/pack.json`

```json
{
  "schema_version": "pathguided-modulator-rule-pack/v2",
  "pack_id": "my-team-rules",
  "layer": "team",
  "version": "0.1.0",
  "owner": "my-team",
  "description": "Repository-local engineering standards for this team.",
  "rules": [
    {
      "id": "migration-needs-rollback",
      "pack": "team",
      "description": "Require a verified rollback check in a disposable test database after editing database migrations.",
      "when": {
        "event": "tool_result",
        "role": "build",
        "tool": ["edit", "write"],
        "path": "db/migrations/**",
        "detector": "edit_applied"
      },
      "do": {
        "tell": "Verify rollback for this migration in a disposable test database before finishing."
      },
      "expect": {
        "detector": "rollback_verified",
        "within_turns": 10
      },
      "if_ignored": {
        "refuse": "Provide a passing rollback check for the current migration or report what blocked verification."
      },
      "limit": {
        "per_session": 1
      },
      "tags": ["team", "database", "migration"]
    }
  ]
}
```

### Layering and precedence

- **Precedence:** `team > stack > universal`. A higher-layer rule with the same `id` replaces the entire lower-layer rule (whole-rule override).
- **No same-layer collisions:** Two packs in the same layer cannot declare the same rule `id`, even if a higher layer masks it.
- **Explicit disablement:** Use top-level `"disabled_rules": ["<rule-id>"]` in `.modulator/pack.json` or `.modulator/config.json` to disable a lower-layer rule cleanly without inventing placeholder actions.
- **Native vs. shell coverage:** A trigger matching `tool: ["edit", "write"]` covers native edits only; cover shell edits separately if you need repository-wide enforcement.

## Step 3: Team Review & Anti-Contamination Checklist

Review every candidate rule with the team before stamping its digest or enabling it:

1. **Observable `expect` detector and realistic `within_turns` window:**
   - Choose a registered `expect.detector` whenever the expected follow-up is observable.
   - Match `within_turns` to the task: `3–5` turns for local recovery (such as `edit_succeeded` or `path_found`), `10` turns for broader verification (such as `rollback_verified` or `ts_typecheck_passed_for_head`). Open obligations are always rechecked at finish.
   - Never rely on a naive shell command prefix to certify verification—a command prefix can match a failed run or a different file. Rely on trusted adapter-captured test/revision observations, and never count a cancelled run, missing observation, or unavailable check as a pass.
2. **Zero benchmark, scenario, or holdout contamination:**
   - Do not include benchmark names, evaluation scenario checklists, or holdout repository names.
   - Do not leak machine-specific absolute paths, ticket/issue/PR IDs, session IDs, commit SHAs, UUIDs, secrets/credentials, or raw stack traces.
   - Use portable globs (for example `db/migrations/**` or `**/*.ts`) instead of literal single-file paths, and narrow `tool_call`/`tool_result` triggers by `tool`, `path`, or `command` rather than an unconditional `always`.
3. **No permission, spend, or safety expansion:**
   - Packs cannot expand tool permissions, authorize spending, relax retry/spend ceilings, or bypass safety/approval checks (keys such as `permissions`, `allowed_tools`, `grant_tools`, `bypass_approval`, `authorize_spending`, `max_spend_usd`, and `override_ceilings` are rejected).
   - Adapter safety checks and user spend/retry ceilings stay outside overridable pack IDs, and transformed tool inputs still require the same approval checks as direct calls.
4. **Concise, single-responsibility guidance:**
   - Keep `do.tell`, `do.refuse`, and `if_ignored.refuse` focused on one clear standard—aim under 500 characters (hard lint limit: 1,200 characters) to preserve the shared mid-session turn budget.
   - Keep `chat` lightweight: never add start prompt bloat, heavy finish gates, `if_ignored` finish refusals, or `review` sessions to `chat`. Gate verification obligations on `build` or `review`.
5. **Explicit model scoping when habit-specific:**
   - Provider and router prefixes (such as `openrouter/`) are normalized automatically before matching.
   - If a rule corrects an affordable-model habit rather than enforcing a universal repository requirement, set `when.model.include` or `when.model.exclude` so stronger or high-cost models are not burdened by default.

## Step 4: Digest, Validate, Trust-Approve & Inspect Precedence

Run these exact checks before activating the pack:

1. **Stamp the canonical SHA-256 digest** into `.modulator/pack.json`:

```sh
pi-modulator rule digest .modulator/pack.json --write
```

2. **Validate fail-closed** against `schema/rule-pack.schema.json`, the trusted registry, privilege-expansion guards, anti-contamination lint, and canonical digest match:

```sh
pi-modulator rule validate .modulator/pack.json --repo . [--json]
```

Fix every reported rule-level error and re-stamp the digest if you edit the file.

3. **Approve repository trust** (bound strictly to canonical repository path + pack ID + exact SHA-256 digest):

```sh
pi-modulator trust check --repo .
pi-modulator trust approve <pack-id> --repo .
```

- You can also run `/modulator trust approve <pack-id>` inside Pi.
- Unapproved or modified packs fail closed: Pi Modulator skips the repository pack and records a warning. Any later edit to `.modulator/pack.json` requires re-running `rule digest --write` and `trust approve`.
- Inspect `.modulator/config.json` separately—Pi reads config (stacks, `disabled_rules`, mode, budget tightening) independently of team pack approval.
- To roll back or retire a pack later: `pi-modulator trust revoke <pack-id> --repo .`.

4. **Inspect effective precedence and capability support:**

```sh
pi-modulator explain --repo . [--model <provider/model>] [--stack <names>] [--json]
```

Confirm your rule is listed as active (or cleanly overrides the intended lower-layer rule) and that zero rules are rejected for unsupported adapter capabilities.

## Step 5: Measure Before Enforcing

Promote a rule only on evidence from the matching stage—never treat a weaker check as proof of end-to-end task quality or cost savings.

### Stage 1: Zero-interference silent trial

Test the candidate rule offline against recorded v2 events or Pi JSONL transcripts using isolated silent observation (strictly `0` injected bytes, byte-identical active decisions, no blocked calls or finish refusals):

```sh
pi-modulator distill trial \
  --rule .modulator/pack.json \
  [--rule-id <rule-id>] \
  --events <events-or-transcript.jsonl> \
  [--repo .] \
  [--out silent-trial.json] \
  [--json]
```

Inspect opportunity frequency, response statuses (`within_window`, `late_pass`, `miss`, `unknown`, `unmeasured`), the false-positive audit sample, and baseline headroom.

To observe rules silently during live local Pi sessions without injecting messages or blocking completion, launch Pi with `--modulator-mode silent` (or run `/modulator silent` in-session / set `PI_MODULATOR_MODE=silent`), then review local records with `pi-modulator scorecard`. Note that `--modulator-mode silent` silences the whole active pack, whereas `distill trial` (or `scripts/ab.mjs --arms rule-silent --silent-rule <rule-id>`) isolates one candidate rule under the rest of the active pack.

*What Stage 1 cannot prove:* causal effect of delivering the rule or end-to-end cost change.

### Stage 2: Cheap 1-turn checkpoint screening

Before paying for full tasks, verify that delivering the rule actually moves next-turn behavior on saved pre-trigger baseline misses without introducing new tool errors.

1. Validate checkpoints and prefix digests at `$0`:

```sh
node scripts/screen-checkpoints.mjs \
  --rule-id <rule-id> \
  --events <events.jsonl> \
  --records <records.jsonl> \
  --dry-run
```

*(Or pass `--checkpoints <checkpoints.json> --dry-run` if checkpoints are already extracted.)*

2. Run paired 1-turn continuations (rule enabled vs. disabled) with bounded concurrency and an explicit spend cap:

```sh
node scripts/screen-checkpoints.mjs \
  --rule-id <rule-id> \
  --events <events.jsonl> \
  --records <records.jsonl> \
  --rule-file .modulator/pack.json \
  --runner pi \
  --model <provider/model> \
  --concurrency 4 \
  --max-spend-usd 2.00 \
  --randomize-order \
  --out-json screen.json
```

*(You may also use `--runner openai-compat --base-url <url>` with `--input-price-per-1m` and `--output-price-per-1m`, `--runner-module <runner.mjs>`, or `--runner-cmd "<cmd>"`.)*

*What Stage 2 cannot prove:* downstream task pass rate, later-turn side effects, or total workflow cost.

### Stage 3: Paired A/B full runs on fresh tasks

For rules that pass Stage 1 and Stage 2, run randomized, interleaved paired comparisons on **fresh tasks** (never reuse the transcripts used to mine or draft the rule), holding all other rules, tools, and budgets fixed:

```sh
node scripts/ab.mjs run \
  --tasks <tasks.json> \
  --model <provider/model> \
  --arms rule-disabled,rule-enabled \
  --disable-rule <rule-id> \
  --interleave \
  --seed 42 \
  --out ./ab-rule-eval
```

Analyze task-clustered pass-rate differences, budget substitution, and cost per passing task (including failed attempts):

```sh
node scripts/ab.mjs analyze ./ab-rule-eval \
  --candidate-rule <rule-id> \
  --format json \
  --out paired.json
```

*(For formal held-out evaluations, grade blind via `scripts/ab.mjs blind-export` and `scripts/ab.mjs blind-import` before analyzing.)*

### Decision: Keep, revise, drop, or `not_enough_runs`

Combine stage artifacts into a structured lifecycle decision:

```sh
pi-modulator distill decide \
  --silent silent-trial.json \
  [--screen screen.json] \
  [--paired paired.json] \
  [--json]
```

Act honestly on the returned recommendation:

- **`keep`:** Paired full runs established a positive pass-rate gain within the cost-per-pass ceiling after passing silent trial and screening. Keep `.modulator/pack.json` approved and active.
- **`revise`:** Fixable issue (validation/lint failure, false positives, observability gaps, low screening lift without harm, or pass gain with excessive cost-per-pass). Tighten triggers, cooldowns, or message text, re-run `rule digest --write` and `trust approve`, and re-test.
- **`drop`:** Evidence of harm, new tool errors, insufficient headroom (high baseline compliance), or a narrow confidence interval ruling out practical benefit. Remove the rule from `.modulator/pack.json` and run `pi-modulator trust revoke <pack-id> --repo .` (or re-stamp and re-approve the updated pack).
- **`not_enough_runs`:** Data cannot yet distinguish useful benefit from harm, or later measurement stages still need to run. Report this explicitly and follow `next_actions` rather than treating an inconclusive trial as a win.

## Handoff

After authoring, updating, or evaluating a team rule, report concisely:
1. The `.modulator/pack.json` path, rule ID(s), and canonical SHA-256 digest,
2. Validation, trust-approval, and `explain` status (including any overrides or disabled rules),
3. The current measurement stage verdict (`keep`, `revise`, `drop`, or `not_enough_runs`) and the exact next command to run.
