# TypeScript-on-Node Stack Pack Evaluation Plan

Evaluate the [TypeScript on Node stack pack](../../packs/stack/typescript-node/README.md) first, ahead of Elixir, and reserve independent repositories before tuning. The sections below define how to qualify repositories and screen the pack's rules. No repository qualifies for a paid study on the strength of this plan alone.

**Contents**
- [1. Independent Evaluation Repository Selection](#1-independent-evaluation-repository-selection)
- [2. Candidate TypeScript-on-Node Stack Rules](#2-candidate-typescript-on-node-stack-rules)
- [3. Silent-Trial and Staged Screening Plan](#3-silent-trial-and-staged-screening-plan)
- [4. Holdout & Anti-Contamination Checklist](#4-holdout--anti-contamination-checklist)

## 1. Independent Evaluation Repository Selection

### Selection Criteria

Qualify the exact repository revision and Node workload against all seven criteria before use.

| Criterion | Requirement | Why It Matters |
| --- | --- | --- |
| **True TypeScript source** | Application logic written in `.ts` under strict `tsconfig.json` (not JavaScript with hand-maintained `.d.ts` files). | Exercises real TypeScript compiler checks (`tsc --noEmit`), strict null/type contracts, and declaration emit. |
| **Node.js target** | Targets Node.js `>= 22.19` natively (Node built-ins, streams, timers, filesystem/HTTP, ESM/CJS `package.json` `exports`). | Avoids browser/DOM/React specifics that belong to a separate frontend pack. |
| **Offline deterministic tests** | The complete registered Node workload, including its build and typecheck, runs with outbound networking disabled and requires no external services. Freeze all inclusions and exclusions before tuning. | Limits the claim to the workload actually graded. |
| **Realistic multi-file scale** | Medium library/service (~5k–80k LOC TS across dozens of modules), not a 1-file toy and not a 20-minute monorepo build. | Creates realistic cross-module type seams while keeping grading under 3 minutes. |
| **Permissive license** | MIT or Apache-2.0. | Clean patching, reproducible offline mirrors, and future retired proof bundles. |
| **Fast clean rebuild** | Measure a clean build, typecheck and all selected tests together in under 60 seconds on recorded evaluation hardware. | Leaves room for hidden checks within the three-minute grading limit. |
| **Clean dev/holdout split** | Separated from any repository used during rule authoring or silent-trial debugging. | Prevents overfitting rules to one repository's scripts or idioms. |

### Repository assignments

| Repository | Role | Workload to qualify |
| --- | --- | --- |
| [sindresorhus/got](https://github.com/sindresorhus/got) | Primary holdout | Native ESM, TypeScript build and typecheck, Node tests including local HTTP fixtures. |
| [honojs/hono](https://github.com/honojs/hono) | Secondary holdout | Core and Node runtime build, typecheck and tests. Exclude other runtimes and limit conclusions to this subset. |
| [ajv-validator/ajv](https://github.com/ajv-validator/ajv) | Development | Type checking, compiled outputs and offline Node tests. Pair with independent native ESM NodeNext fixtures for import errors. |

The evaluation coordinator pins each commit, checks license and runtime requirements, records exact commands and test exclusions, and times a clean offline rehearsal before rule tuning. Start from a fresh archive. Restore dependencies from a frozen image or a lockfile and populated package-manager cache. Do not rely on an existing `node_modules` directory surviving export or installation.

Keep task prompts and grader inputs behind the [holdout firewall](grader-and-holdout-contract.md). If a repository fails qualification, keep it out of tuning and register a replacement before use. Never relax the workload after inspecting outcomes. Pack authors may use only the development repository and separate development fixtures for Stages 1–3.

---

## 2. Candidate TypeScript-on-Node Stack Rules

These two rules are bundled in [`packs/stack/typescript-node/pack.json`](../../packs/stack/typescript-node/pack.json) and backed by registered v2 detectors (they cannot be loaded as v1 profiles). The product candidate may refuse a finish, but the timing study uses a separately frozen, reminder-only variant with `if_ignored` disabled.

The [Pi observer](../../src/adapters/pi/observations.mjs) collects `ts_input_digest` when TypeScript rules or [raw event capture](../cli-and-configuration.md#local-storage-and-privacy) are enabled. It hashes TypeScript sources, project configs, local relative config dependencies and package manifests, excluding untracked TypeScript outputs under configured emit directories. The digest is unavailable when the snapshot exceeds 4,000 input files or 16 MiB of content. The observer then records the reason in `ts_inputs_untracked`, the typecheck rule does not apply, and an open check closes as `unknown`.

Use a trusted toolchain. Pi infers compiler execution from the shell command, local package scripts and project configuration. It cannot authenticate the executable. Require a confirmed zero exit, matching start and end digests and evidence of coverage for changed projects. A solution config's references count only in build mode. Record missing evidence as `unknown`. Treat rule proposals as screening results and verify outcomes against the study grader.

### Candidate Rule 1: `ts-typecheck-before-finish`

**Failure to detect.** Tests can run after stripping TypeScript annotations while the edited project still has compiler errors. A passing test command alone cannot establish a successful typecheck.

```json
{
  "id": "ts-typecheck-before-finish",
  "pack": "stack",
  "when": {
    "event": "tool_result",
    "role": "build",
    "tool": ["edit", "write", "bash"],
    "detector": "ts_source_edited"
  },
  "do": {
    "tell": "TypeScript inputs changed. Run the project's typecheck before finishing. Tests can strip types without checking them."
  },
  "expect": {
    "detector": "ts_typecheck_passed_for_head",
    "within_turns": 10
  },
  "if_ignored": {
    "refuse": "TypeScript source or tsconfig files changed since the last passing typecheck. Run the repository's typecheck command and resolve compiler errors before finishing."
  },
  "limit": {
    "per_session": 1
  }
}
```

#### Detector requirements

- **`ts_source_edited`** observes applied source and configuration edits. At every finish attempt also compare the current input digest with the baseline and the last verified digest. Include tracked and untracked project files, deletions, extended configs and package settings. This separate adapter check covers shell edits even when no `edit` or `write` event fired.
- **`ts_typecheck_passed_for_head`** requires a trusted observation of a successful compiler check covering the changed projects, with the same input digest at start, completion and decision time. Freeze the accepted project commands and configurations before the run. Exclude help, version, configuration dumps, emit-only shortcuts that skip checks and unrelated projects. A shell or package script exiting zero cannot prove that its compiler succeeded. Record missing compiler evidence as `unknown`.
- **Obligation lifecycle.** A later edit invalidates prior evidence even after the one-message limit is reached. Measure the ten-turn window from the opportunity. A later verified pass can clear the product's finish gate while the record retains `late_pass`. Silent observation and the timing study cannot block completion.

### Candidate Rule 2: `ts-node-esm-import-extension`

**Failure to detect.** In a project that emits JavaScript for native Node ESM, an extensionless relative import can fail resolution. An unrelated missing file, an absent package or a project configured to run TypeScript directly calls for different advice.

```json
{
  "id": "ts-node-esm-import-extension",
  "pack": "stack",
  "when": {
    "event": "tool_result",
    "role": "build",
    "tool": ["bash"],
    "detector": "node_esm_ts_import_error"
  },
  "do": {
    "tell": "Fix the failing relative import using the target's emitted extension, such as .js or .mjs. Preserve the project's module and typecheck settings."
  },
  "expect": {
    "detector": "esm_import_fixed_cleanly",
    "within_turns": 4
  },
  "limit": {
    "per_session": 2,
    "cooldown_turns": 3
  }
}
```

#### Detector requirements

- **`node_esm_ts_import_error`** requires a failed command and evidence that the importing file uses Node ESM, its relative specifier is wrong for the configured emit, and the intended local target exists. Correlate `TS2834`, `TS2835` or `ERR_MODULE_NOT_FOUND` with that import. Neither a module setting nor a generic missing-module error suffices. Exclude missing dependencies and projects that accept the original specifier.
- **`esm_import_fixed_cleanly`** requires a corrected specifier resolving to the intended target, preserved module and typecheck settings, and a successful rerun of the original failing check on the corrected inputs. A different error or unrelated passing command cannot count as recovery. Measure from the triggering error over four turns and record unavailable evidence as `unknown`.

---

## 3. Silent-Trial and Staged Screening Plan

Keep all screening and tuning on fresh development tasks. Use holdouts only after the pack, study and grading bundle are frozen.

### Stage 1. Observe one candidate on development tasks

Run 10–15 development tasks with the affordable model and frozen universal pack active. Observe one candidate without acting on its decisions. Global silent mode silences the entire pack.

For an offline trial, set `EVENTS` to the recorded v2 event stream. From the repository root, select one rule from the bundled stack and keep the default universal baseline. Omit `--stack` so the sibling rule stays out of the trial.

```sh
modulator distill trial --rule packs/stack/typescript-node/pack.json \
  --rule-id ts-typecheck-before-finish --events "$EVENTS" --json
```

To screen the import rule separately, change the ID to `ts-node-esm-import-extension`. Defer live trials until you can isolate the candidate and verify that observing it leaves the active pack unchanged.

1. **Verify noninterference.** Replay identical inputs with the observer present and absent. Require identical model-visible bytes, tool permissions, budget consumption and finish decisions. The universal pack may still act. The candidate must contribute zero mutations.
2. **Audit detector quality**
   - Inspect every triggered opportunity up to 30 per rule. Above 30, draw a reproducible sample of 30 using a seed frozen before screening. Use the audited sample for the false-positive rate.
   - **False-positive gate.** Require fewer than 5% false triggers, such as firing on a missing npm dependency.
   - **Observability gate.** Require fewer than 10% unknown or unmeasured outcomes across all opportunities. If this fails, improve fact capture before continuing. No opportunities means insufficient evidence.
3. **Opportunity and headroom**
   - Rule must trigger on $\ge 15\%$ of `dev` tasks **and** have a baseline miss rate $\ge 25\%$ at those opportunities (i.e., the model fails to self-recover within the window at least a quarter of the time under the rest of the active pack).
   - If the model already complies $\ge 90\%$ of the time without the rule, retire the rule immediately — there is no headroom to justify prompt/complexity cost.

### Stage 2: Pre-Trigger 1-Turn Continuation Screening (`dev` Checkpoints)

Use a one-turn comparison to decide which rules warrant full paired trials.

1. Save the session and workspace immediately before each trigger, then select baseline misses for this screen. Report the selection and checkpoint count. These results apply only to the selected misses.
2. Restore each checkpoint twice with identical context, tools, decoding settings and seed where supported. Replay the triggering event once per branch. Enable the candidate in one branch and disable it in the other. Allow one continuation turn each.
3. **Advance gate.** Before replay, define the next action for each candidate (launch the relevant typecheck or correct the implicated specifier). Require at least a 20 percentage point increase in the share of checkpoints taking that action and no new tool errors. A missing checkpoint set cannot pass.

### Stage 3. Paired single-rule trials and promotion

1. Before a trial, register the fresh development tasks, repeats, seed, minimum pass-rate gain and maximum cost-per-pass ratio. Compare the universal pack plus the candidate against the universal pack alone in randomized pairs. Keep tools, prompts and outer budgets fixed.
2. Record opportunities, suppressions, compliance, late passes, misses and which other rules use freed budget slots. Report passes gained and lost, paired task-clustered intervals and cost per pass including failures using [the study definitions](timing-and-frontier-protocol.md#41-core-estimands).
3. Promote a candidate only if its observed gain reaches the registered minimum, the 95% lower bound is above zero and the cost ratio's 95% upper bound is within the registered ceiling. Incomplete trials and unavailable estimates cannot qualify. Revise or drop other candidates on development data.
4. Freeze the promoted pack, detectors and timing-only variant with separate digests. Then run the [registered held-out studies](timing-and-frontier-protocol.md) on the qualified holdouts.

---

## 4. Holdout & Anti-Contamination Checklist

Complete each check before running `stack/typescript-node` against held-out repositories.

- [ ] **Whole-repo separation.** No active or rejected holdout supplied tuning data or development checkpoints.
- [ ] **Offline rehearsal.** The coordinator recorded pinned commits, dependency and toolchain digests, commands, exclusions and clean timings for the full registered workload.
- [ ] **Clean export.** The agent workspace contains a single synthetic `task start` commit and no upstream history, remotes or tags.
- [ ] **Isolation.** A disposable rehearsal verified restricted network and filesystem access, including denial of access to sibling runs, hidden checks and the blind map.
- [ ] **Task provenance.** The task is fresh or its first public appearance is documented after all model cutoffs. No solution or issue link is present in the input.
- [ ] **Input parity.** Every arm receives the same complete task text. The private manifest, source spec and hidden fixtures stay outside the agent sandbox.
- [ ] **Grader qualification.** Every task passed the [offline controls and repeatability checks](grader-and-holdout-contract.md#pre-flight-grader-verification-required-before-paid-runs).
- [ ] **Registration.** The frozen manifest records pack digests, model IDs, budgets, sample size, seed and decision thresholds before the first run.
