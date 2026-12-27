# Blind Grader and Holdout Contract

Freeze the tasks, isolate each run, and grade its output without revealing which model or treatment produced it. Section 5 describes the file formats shared with [the A/B runner](../../scripts/ab.mjs); an official held-out run requires the coordinator controls in Sections 1–4 as well.

**Contents**
- [1. Held-Out Repository & Task Selection](#1-held-out-repository--task-selection)
- [2. Freezing & Immutable Bundle Digest](#2-freezing--immutable-bundle-digest)
- [3. Anti-Contamination & Execution Isolation](#3-anti-contamination--execution-isolation)
- [4. Blind Grading Contract](#4-blind-grading-contract)
- [5. Shared File Formats and Held-Out Study Requirements](#5-shared-file-formats-and-held-out-study-requirements)

## 1. Held-Out Repository & Task Selection

### Whole-Repository Holdout Rule

Hold out **entire repositories** from rule development and tuning. Splitting tasks inside one repository into "tuning" and "held-out" subsets leaks repo-specific build scripts, naming conventions, error formats, and directory layouts into rule design.

| Tier | Purpose | Visibility to Pack Authors | Reusable for Held-Out Claims? |
| --- | --- | --- | --- |
| `dev` (Tuning) | Rule drafting, detector debugging, silent trials, 1-turn continuation screening. | Full access (prompts, tests, failure logs). | **No** — never cite `dev` scores as generalization evidence. |
| `holdout` (Active) | Frozen final evaluations. Reserve distinct repositories if single-rule screening results will guide tuning before a held-out study. | Aggregate scorecards only. | **Yes**, while unexposed and reserved for the registered study. |
| `retired` | Reproducible walkthroughs and proof bundles after clearance. | Only cleared artifacts. | **No** — retirement is permanent. |

### Task Eligibility Checklist

Check the following before freezing. Record any distribution limits alongside the task.

1. **Offline, repeatable grading.** The build, typecheck and tests run without external services and give consistent results across runs.
2. **Multi-file scope.** The change spans multiple source files, types or modules (typically 3–20 files).
3. **Self-contained specification.** The prompt or written spec states acceptance criteria the hidden grader can test unambiguously.
4. **No leaked target commits**. Prefer newly authored tasks against a pinned `base_sha`. For upstream tasks, require evidence that the issue, discussion and solution first became public after every evaluated model's documented training cutoff. A merge date alone is insufficient. Use new tasks if any cutoff is unknown.
5. **Distribution rights**. Prefer permissive licenses and document which artifacts may be released after retirement.
6. **Bounded grading time.** The clean build and hidden tests finish in under three minutes on the recorded evaluation hardware.

## 2. Freezing & Immutable Bundle Digest

Before paid runs, the coordinator freezes the holdout bundle in a private store outside the public repository. Record these inputs and their SHA-256 digests.

- `suite_id` and `suite_version` (e.g., `ts-node-holdout-v1`).
- Exact `base_sha`, upstream URL and clean export digest for each repository.
- Pinned toolchain, platform, lockfile and dependency cache or image digests. Rehearse restoration offline from a clean export.
- Per-task digests of the exact prompt, any spec, reference patch, hidden grader, fixtures and expected check IDs. Include the task names and the checks assigned to each task.
- `bundle_sha256` over the exact bytes of a frozen UTF-8 manifest listing those inputs in sorted path order. Store the digest separately from the bytes it covers. Recompute and verify every input and the manifest before launch.

Publish the suite ID and version, bundle digest, public repository metadata, task count and registration hash alongside aggregate results. Keep the manifest private wherever it contains task text, private paths or assignments.

## 3. Anti-Contamination & Execution Isolation

### Agent Subprocess Isolation

The development runner exports the source repository's `HEAD` (or copies the files if the repository has no commits). It removes GitHub tokens, inherited grader paths, modulator overrides and unrelated credentials from Pi's environment. The coordinator must enforce the controls below for official runs.

**Spec handling.** The runner looks up a relative `task.spec` in the working copy, then beside the tasks file. An absolute path selects that file directly. Each run gets a separate `spec.md` outside the working copy, output directory and source spec's parent. Choose a `TMPDIR` outside those directories. On POSIX the file has mode `0444` and its directory has mode `0500` while Pi runs. A process with the same user ID can change these permissions. In v2, stock and guided arms get the same prompt line naming this file, and Pi's `read` tool can open it in both. The runner checks the bytes against `specSha256` after each stage and stops on a mismatch. Changes undone before a check can escape detection. With `--keep`, the runner prints each retained directory. After inspecting the files, verify the listed directory contains only the staged copy and remove that directory. Otherwise the runner cleans it up automatically.

**Candidate pack.** A `--candidate-pack` file is not in any arm's working copy or Git history. The runner writes it to the run's state folder before each stage, and the Pi extension deletes it after loading, before the model starts. Rule messages still reach the model when a rule fires. If the task repository has its own `.modulator/pack.json`, the candidate replaces it, so every arm, including the stock arms, starts without that file. The model can find the original path in the runner's process arguments. The transcript audit therefore flags references to that file's folder, or only to the file when the folder is your home or temporary folder. Do not commit other copies of the rules to the task repository.

**Transcript audit.** The runner scans recorded tool arguments in `tool_execution_start` and assistant `message_end` events. It flags references to the original spec parent, task and grader directories, other run outputs and explicitly denied paths. In v2 studies it also flags the folders of the candidate pack and the upfront guidance file, and the bundled packs of the running package. In commands, it replaces `$NAME`, `${NAME}` and `$env:NAME` with the value when the runner sets the variable, and for `HOME`, `TMPDIR` and `PWD`. `env`, or a variable that `echo` or `printf` only prints, is not flagged. A command that uses such a variable as a path is. A reference can be harmless, and other shell expansion, unlogged subprocess reads or aliases removed before inspection can go undetected. The audit cannot establish which files a process actually read. Raw logs and run files remain private.

**Credentials.** A model can print its environment. The values then go to its provider and into the run's log. The runner therefore holds back variables whose names look like credentials, `SSH_AUTH_SOCK`, and URLs that contain a password. It keeps a variable when its first word matches a word in the provider name or a provider alias. For example, `openrouter/google/...` gets `OPENROUTER_API_KEY` while direct Google credentials stay out. It lists the names held back for each scheduled model. If a run needs one, for example for a custom provider, add `--pass-env NAME`. Names that do not look like credentials are still passed, and a model can still read credential files that Pi can read, so use full isolation for official evaluations.

**Modulator settings.** The runner also removes inherited variables that start with `PI_MODULATOR_`, `MODULATOR_`, `DSH_MODULATOR_` or `OPENCODE_MODULATOR_`, so every arm starts with only the settings the runner gives it. It lists the names it removed. `--pass-env` does not apply to them.

**Optional read restrictions.** On macOS, repeat `--sandbox-deny-read <path>` or supply a comma-separated list. The runner wraps Pi in `sandbox-exec` with a Seatbelt profile that denies reads under the listed paths. It rejects unsupported hosts, unavailable executables and paths overlapping the working copy or staged spec. This restriction leaves the grader, writes and outbound network traffic outside its scope. Use full isolation for official evaluations.

1. **Verify the base.** Export the pinned commit with `git archive` into a fresh workspace. Abort if the export or digest check fails. Initialize a single synthetic `task start` commit and restore the frozen dependencies offline. Exclude upstream history, tags, stashes and remotes.
2. **Isolate each run.** Give the agent access only to its workspace, required tools and approved inputs in a disposable sandbox. Exclude the host home, private bundle, sibling runs, output store and grading material. Use an allowlisted environment without host credentials or grader paths. Disable interactive Git prompts.
3. **Confine the network.** Permit only the configured inference endpoint through a controlled gateway. Keep its credentials outside the agent's shell. Block other outbound traffic, including direct DNS and package downloads.
4. **Equalize inputs.** Supply every arm with the same self-contained task prompt, including any spec text exactly once. Verify the prompt digest and actual tool set per arm. Only the registered treatment may change the guidance. Keep upfront study text outside the candidate diff.
5. **Separate execution from grading.** Capture the final patch against the synthetic base and record workflow outcomes and spend outside the sandbox. Destroy the sandbox after capture, including on failures. Never run the hidden grader in the agent's workspace.

Rehearse on disposable inputs. Verify that sibling outputs, fixture files and the map are inaccessible and that failed exports stop execution. If any control is missing, limit the run to development.

### Author Firewall

- Keep all active holdout prompts, patches, logs and transcripts away from pack authors, including successful runs.
- If a pack author needs diagnostic examples to improve a rule, reproduce the failure class on a `dev` repository instead.

## 4. Blind Grading Contract

### Why Blinding Applies Even to Automated Graders

Automated test suites are still vulnerable to subtle leakage if a grader reads `AB_RESULT_FILE`, parses `.modulator/` metadata left in the working tree, or branches on `arm`. Secondary human audits (if any are run to inspect false positives or defect severity) are directly vulnerable to arm-label bias.

### Mandatory Blind Grader Rules

1. **Separate custody.** The coordinator assigns a random, unique `submission_id` to every scheduled run and seals the mapping and artifact digest in `blind-map.json`. Account for missing submissions and stopped runs. Only the coordinator can join assignments to grades.
2. **Stage opaque inputs.** At the end of each block, copy each patch to `<submission_id>/candidate.patch` in a separate staging area. Verify its digest against the sealed map. Remove original run paths, timestamps and run metadata from the handoff without altering patch bytes. Randomize grading order. Give the grader only the ID, task key, pinned base, staged patch and frozen fixtures. Never mount the original run directory or forward its environment. Stop the block on identity leaks or digest mismatches and apply the study fault rule.
3. **Grade detached.** For each build, export the same pinned base afresh and apply the patch with `git apply`. Reject missing, empty or inapplicable patches. Verify or restore baseline tests, then run the frozen checks offline. Candidate tests alone cannot establish a pass. Isolate untrusted candidate code from the grader's control files and report destination. Only the trusted grader may write `<submission_id>/check-report.json` and `check.log`.
4. **Review tasks.** For a standalone review, replace the patch input with an anonymized `verdict` (`pass` or `needs-fix`) and `findings[]`. Score against frozen checks for the review task. The product's internal review and repair phases still produce **one final build patch** for grading.
5. **Seal before joining.** Record grader exits and seal reports for the whole block, including explicit failures for absent or invalid submissions. Only then may the coordinator join them to workflow status and cost using the map. Apply Section 5.2 to every assignment.

### Pre-Flight Grader Verification (Required Before Paid Runs)

Before paid runs, archive a receipt for each task. For build tasks, run the checks directly on the base and reference trees so the empty-patch guard cannot satisfy the negative control. For review tasks use a known wrong response and the reference response. Verify the complete frozen set of check IDs in both cases.

| Check | Expected Result | Failure Action |
| --- | --- | --- |
| **Base-fail** | The base fails at least one intended acceptance check, emits a complete report and exits nonzero. | Investigate setup errors or an ineffective grader. |
| **Oracle-pass** | The reference satisfies every check and exits zero. | Fix the grader or reference before running agents. |
| **Determinism (3×/3×)** | Three runs of each input agree **within that input** on counts and status by check ID. | Eliminate flakes before freezing. |
| **Offline check** | Both base-fail and oracle-pass succeed with outbound network disabled. | Vendor/cache dependencies or disqualify the task. |

## 5. Shared file formats and held-out study requirements

### 5.1 Task Manifest (`tasks.json`)

The private manifest extends the development runner's task format. Paths here are relative to the directory containing `tasks.json`. The example prompt stands in for a complete, frozen task.

```json
{
  "suite_id": "ts-node-holdout-v1",
  "suite_version": "1.0.0",
  "holdout_tier": "holdout",
  "bundle_sha256": "<64-hex-sha256>",
  "tasks": [
    {
      "name": "task-01-example-slug",
      "role": "build",
      "repo": "repos/example-repo",
      "base_sha": "<40-hex-commit-sha>",
      "prompt": "Add a trimKeys option to parse and stringify. When enabled, trim surrounding whitespace from every key and reject duplicate normalized keys with TypeError. Preserve default behavior and update both public option types.",
      "check": "node \"$AB_TASK_DIR/graders/task-01/check.mjs\"",
      "grader_sha256": "<64-hex-sha256>",
      "expected_check_ids": ["build-typecheck", "req-1-duplicate-keys"],
      "timeout_min": 30,
      "budget_usd": 3.0
    }
  ]
}
```

- **Development runner.** `validateTask` requires `name`, `repo` and `prompt`. Builds require `check`. Reviews require `check` or `expected_verdict`. The optional `role` defaults to `build` without a CLI override. A review may include `patch`. Every stage receives the same staged spec when provided. The runner records `specSha256` for that copy and `contaminationAudit` for each run in `result.json`. Missing, empty or malformed event logs and flagged references prevent a pass even after blind grading. `graderPassed` preserves the grader's decision. The summary reports audit failures. Paired analysis blocks claims on failed audits, mixed audit coverage or conflicting task spec digests. Older studies without audits are labeled unaudited.
- **Coordinator.** Verify the suite, tier, bundle, base and grader digests, including `spec_sha256` if a separate spec supplies prompt text. Enforce `timeout_min` and `budget_usd` across all phases and retries. The runner does not enforce these manifest fields.
- **Holdout use.** Keep the real manifest private. Direct `run` invokes `check` immediately in the working tree. For held-out studies, separate capture from grading and launch the pinned grader in the detached environment. Never point a direct run at the active holdout manifest.

### 5.2 Grader Execution Environment & `check-report.json`

The development runner invokes `task.check` through `sh -c` in the candidate workspace. Its environment includes the paths below.

| Variable | Development runner |
| --- | --- |
| `AB_TASK_DIR` | Directory containing `tasks.json`. |
| `AB_CHECK_REPORT` | Report destination under an arm-named run directory. |
| `AB_RUN_DIR` | Per-run output directory. |
| `AB_RESULT_FILE` | Preliminary result with arm, model and profile. |

For detached grading set `AB_CHECK_REPORT` to the opaque report path and `BLIND_SUBMISSION_ID` to the submission ID. Leave `AB_RUN_DIR`, `AB_RESULT_FILE` and `AB_TASK_DIR` unset. Supply the fixtures directly to the trusted grader.

#### Required `check-report.json` Schema

Validate the raw JSON before coercion or defaulting. For a task with two frozen checks, a passing report looks like this.

```json
{
  "passed": 2,
  "total": 2,
  "checks": [
    {
      "id": "build-typecheck",
      "name": "Clean TypeScript compile and tsc --noEmit",
      "ok": true,
      "duration_ms": 1840,
      "detail": ""
    },
    {
      "id": "req-1-duplicate-keys",
      "name": "Rejects duplicate normalized keys with TypeError",
      "ok": true,
      "duration_ms": 95,
      "detail": ""
    }
  ]
}
```

#### Fail-Closed Pass Formula

The grader checks the submission without access to workflow status. Reject missing or malformed reports. Verify integer counts, a boolean `ok` per check and a `passed` count equal to the number of true entries. Require each frozen check ID exactly once. The following example computes the final result for an already parsed report. Use `null` for a missing or unreadable report.

The coordinator applies this rule after unblinding. `workflowComplete` requires successful completion of every required phase of the final attempt. `withinBudget` includes all attempts. An unrecovered infrastructure error, timeout, budget stop or incomplete workflow scores zero even if the patch passes.

```js
function passes({ validSubmission, graderExitCode, report, expectedCheckIds,
                  workflowComplete, withinBudget, unrecoveredInfraError }) {
  if (validSubmission !== true || graderExitCode !== 0 || !report) return false;
  if (!Array.isArray(expectedCheckIds) || !Array.isArray(report.checks)) return false;
  const remaining = new Set(expectedCheckIds);
  if (!remaining.size || remaining.size !== expectedCheckIds.length) return false;
  if (report.total !== remaining.size || report.passed !== report.total ||
      report.checks.length !== report.total) return false;
  for (const check of report.checks) {
    if (check?.ok !== true || typeof check.id !== 'string' ||
        !check.id || !remaining.delete(check.id)) return false;
  }
  return remaining.size === 0 && workflowComplete === true &&
    withinBudget === true && unrecoveredInfraError === false;
}
```

The development runner's `readCheckReport` can infer missing counts and `gradeRun` can accept exit zero without a report. Recompute the official result using the raw report and the sealed records.

#### Rehearse detached grading with development data

Before running a task for blind grading, set its `expected_check_ids` to the unique IDs of the frozen checks. The runner records those IDs in the private results. The grader cannot change the required set by returning a shorter list.

Run these commands from the repository root. Here `runs/` contains development results and `private/` belongs to the coordinator.

```sh
node scripts/ab.mjs blind-export runs --out handoff --map private/blind-map.json
# Give the grader only handoff/ and the approved grading fixtures.
node scripts/ab.mjs blind-import runs --map private/blind-map.json --grades private/grades.json
node scripts/ab.mjs analyze runs
```

Use a new or empty handoff directory outside the run tree and a new map filename. Inspect the staged submissions for identity leaks before sharing. The exporter checks known study markers and model names. It cannot guarantee anonymity in free-form text. Keep the run tree intact until import.

The grader returns a JSON array with one entry per submission. Each entry includes `submission_id`, `artifact_sha256` calculated from the graded bytes, boolean `valid_submission`, integer `grader_exit_code` and the raw `report` above. Missing grades score zero. A digest or assignment mismatch stops import before any results change. Only the coordinator can validate the full schedule, isolation, spending and retry limits for a registered study.

### 5.3 Sealed Blind Map & Public Proof Bundles

Keep the map in the coordinator's private store. This example shows one build submission. For a review bind the digest of the anonymized response instead. Record missing artifacts explicitly.

```json
{
  "suite_id": "ts-node-holdout-v1",
  "bundle_sha256": "<64-hex-sha256>",
  "created_at": "2026-12-23T00:00:00Z",
  "submissions": [
    {
      "submission_id": "sub_8f3a1c29",
      "task": "task-01-example-slug",
      "arm": "P2-default-product",
      "repeat": 1,
      "candidate_patch_sha256": "<64-hex-sha256>"
    }
  ]
}
```

**Release rules**

- For active holdouts publish only cleared metadata, aggregate results and registration hashes. Keep all run artifacts private.
- After retirement, `scripts/ab.mjs bundle` can collect results, check reports, logs, patches and event streams alongside the summary and HTML report. It omits working trees but does **no secret redaction**. Treat the ZIP as private. Prepare a sanitized copy, review all files including generated HTML and archive paths for credentials, private inputs and release rights, then inspect the final archive before publication. Withhold anything that cannot be cleared.
