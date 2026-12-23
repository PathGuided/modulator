# Blind Grader and Holdout Contract

This contract specifies how independent held-out repositories and tasks are selected, frozen, isolated from rule tuning, verified before paid runs, and graded blind to experimental condition. All interfaces are compatible with [`scripts/ab.mjs`](../../scripts/ab.mjs) while keeping private held-out task prompts, hidden tests, and reference answers completely outside this public repository.

## 1. Held-Out Repository & Task Selection

### Whole-Repository Holdout Rule

Hold out **entire repositories** from rule development and tuning. Splitting tasks inside one repository into "tuning" and "held-out" subsets leaks repo-specific build scripts, naming conventions, error formats, and directory layouts into rule design.

| Tier | Purpose | Visibility to Pack Authors | Reusable for Step 5 Claims? |
| --- | --- | --- | --- |
| `dev` (Tuning) | Rule drafting, detector debugging, silent trials, 1-turn continuation screening. | Full access (prompts, tests, failure logs). | **No** — never cite `dev` scores as generalization evidence. |
| `holdout` (Active) | Frozen Step 4 final rule checks and Step 5 Timing / Frontier studies. | **Zero access** to prompts, hidden tests, or run transcripts. Aggregate scorecards only. | **Yes**, until formally retired. |
| `retired` (Public archive) | Reproducible walkthroughs and open proof bundles (e.g., PG17 v0.1 archive). | Full public access after retirement. | **No** — once opened, permanently moved out of `holdout`. |

### Task Eligibility Checklist

Every held-out task must satisfy all six criteria before freezing:

1. **Deterministic & offline**: Build, typecheck, and grading tests run with zero external network calls, zero external databases/SaaS dependencies, and zero wall-clock/locale flakes.
2. **Real multi-file scope**: Requires coordinating changes across multiple source files, types, or modules (typically 3–20 files) rather than a single-line typo fix.
3. **Self-contained specification**: Includes a written `spec.md` (or self-contained prompt) whose acceptance criteria are unambiguous and fully testable by the hidden grader.
4. **No leaked target commits**: Either (a) newly authored feature/bugfix tasks written independently against a pinned `base_sha`, or (b) issues/PRs merged strictly after the evaluated models' public training cutoff, exported cleanly at `base_sha` via `git archive` with no descendant commits in history.
5. **Permissive license (preferred for publishable suites)**: MIT, Apache-2.0, BSD, or PostgreSQL-style license so anonymized diffs and retired benchmarks can be released cleanly.
6. **Bounded grading runtime**: Full clean-build + hidden test execution finishes in `< 3 minutes` per run on standard evaluation hardware (never approaching the 10-minute `scripts/ab.mjs` check timeout).

## 2. Freezing & Immutable Bundle Digest

Before any paid run begins, the evaluation maintainer freezes the private holdout bundle outside `PathGuided/pi-modulator` (for example, in a separate private repository or encrypted object store) and records a single digest:

- `suite_id` and `suite_version` (e.g., `ts-node-holdout-v1`).
- Exact `base_sha` and upstream URL (or archive digest) for each repository.
- Frozen dependency cache / lockfile SHA-256 so `npm ci --offline` (or equivalent) reproduces bit-for-bit across runs.
- SHA-256 digests of every task's `spec.md`, prompt, and hidden grader script/fixtures.
- Combined `bundle_sha256` (SHA-256 of the sorted manifest of all above digests).

Publish **only** `suite_id`, `suite_version`, `bundle_sha256`, repository names/licenses/base SHAs (if public), task count $M$, and the pre-registration manifest in public reports. Never commit active `spec.md` prompts, hidden test files, or reference patches into `PathGuided/pi-modulator`.

## 3. Anti-Contamination & Execution Isolation

### Agent Subprocess Isolation

`scripts/ab.mjs` already enforces baseline working-copy isolation; official Step 5 runs must verify every layer:

1. **Clean working-tree export**: Each run copies the repo via `git archive --format=tar HEAD` (from the pinned `base_sha`) into a fresh ephemeral directory under `tmpdir()` outside `--out`, then initializes a single `task start` commit. Zero upstream Git history, branches, stashes, remotes, or sibling arm directories are reachable.
2. **Environment scrubbing**: Strip `GH_TOKEN`, `GITHUB_TOKEN`, and all grader/key paths from the agent subprocess environment (`GIT_TERMINAL_PROMPT=0`).
3. **Network confinement**: Run the agent subprocess inside a network namespace, sandbox, or proxy allowlist that permits **only** the configured model inference API endpoint. Block general outbound HTTP/HTTPS/DNS so models cannot fetch upstream PRs, issues, or packages with `curl` or `npm`.
4. **Grader placement**: Keep all hidden tests, grader scripts, and `tasks.json` in a private directory outside the working copy. Never place hidden tests inside the target repo before or during the agent session.
5. **No cross-run leakage**: When `--keep` is off (the default for evaluation), delete the isolated working directory immediately after `candidate.patch` capture and grading.

### Author Firewall

- Pack authors must not inspect failed held-out `candidate.patch`, `check.log`, `events.jsonl`, or task prompts while `holdout_tier === "holdout"`.
- If a pack author needs diagnostic examples to improve a rule, reproduce the failure class on a `dev` repository instead.

## 4. Blind Grading Contract

### Why Blinding Applies Even to Automated Graders

Automated test suites are still vulnerable to subtle leakage if a grader reads `AB_RESULT_FILE`, parses `.modulator/` metadata left in the working tree, or branches on `arm`. Secondary human audits (if any are run to inspect false positives or defect severity) are directly vulnerable to arm-label bias.

### Mandatory Blind Grader Rules

1. **Input-only contract**: A build grader inspects **only** the candidate working copy (or `candidate.patch` applied onto a fresh clean checkout of `base_sha`) and its private frozen test fixtures. It **must never read** `arm`, `model`, `profile`, `events.jsonl`, `acted`, `wouldHaveFired`, or `AB_RESULT_FILE`.
2. **Detached blind grading pass (required for official Step 5 runs)**:
   - After all runs in a repeat block finish and `candidate.patch` is captured for every run, a blinding script generates a random opaque `submission_id` (e.g., `sub_8f3a1c29`) for each run and writes the mapping to a sealed `blind-map.json` kept outside the grader directory.
   - The grader receives only `{ submission_id, task_name, base_sha, candidate_patch_path }` (no arm name, no model ID, no pack ID, no trace logs).
   - For each submission, the grader exports a fresh checkout of `base_sha`, applies `candidate.patch` with `git apply`, rejects any patch that fails to apply cleanly (`pass = false`), overlays its immutable hidden tests, runs build + checks, and writes `<submission_id>/check-report.json` and `<submission_id>/check.log`.
   - Unblinding joins `<submission_id>/check-report.json` back to `result.json` via `blind-map.json` **only after** every submission in the block is graded.
3. **Tamper resistance**:
   - Never trust tests modified or added by the candidate alone.
   - Verify baseline test files against `base_sha` (or restore baseline tests before running the regression suite) so an agent cannot pass by deleting assertions.
   - Fail closed on empty patches, missing `check-report.json`, `total === 0`, non-zero exit codes, or partial passes.
4. **Review-role blind grading**:
   - For `role: "review"` tasks, pass only the structured `verdict` (`pass` / `needs-fix`) and anonymized `findings[]` payload (stripped of arm/model/profile headers and modulator telemetry) to the review grader or blind adjudicator.

### Pre-Flight Grader Verification (Required Before Paid Runs)

Before launching paid agent runs on any task, run the grader pre-flight harness and archive its receipt:

| Check | Expected Result | Failure Action |
| --- | --- | --- |
| **Base-fail** | Grader runs on unmodified `base_sha` and exits non-zero (`pass === false`, `passed < total`). | Fix grader or task; a grader that passes on `base_sha` is invalid. |
| **Oracle-pass** | Grader runs on `base_sha` + privately held reference patch and exits `0` (`pass === true`, `passed === total > 0`). | Fix grader or reference patch; do not run agents against an unsolvable grader. |
| **Determinism (3×/3×)** | 3 consecutive base runs and 3 consecutive oracle runs produce identical `passed`, `total`, and per-check `ok` arrays. | Eliminate flake before freezing the suite. |
| **Offline check** | Both base-fail and oracle-pass succeed with outbound network disabled. | Vendor/cache dependencies or disqualify the task. |

## 5. `scripts/ab.mjs`-Compatible Interfaces

### 5.1 Task Manifest (`tasks.json`)

The private holdout `tasks.json` uses the exact fields validated by `scripts/ab.mjs` (`validateTask`), plus optional top-level and per-task provenance fields (ignored by older runners, recorded by Step 5 audit tooling):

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
      "repo": "/private/holdouts/repos/example-repo",
      "base_sha": "<40-hex-commit-sha>",
      "spec": "/private/holdouts/specs/task-01-spec.md",
      "spec_sha256": "<64-hex-sha256>",
      "prompt": "Implement the specification in the attached spec.md. Run the project's tests and typechecks before finishing.",
      "check": "node /private/holdouts/graders/task-01/check.mjs",
      "grader_sha256": "<64-hex-sha256>",
      "timeout_min": 30,
      "budget_usd": 3.0
    }
  ]
}
```

Field contract with `scripts/ab.mjs`:
- **Required by `scripts/ab.mjs`**: `name`, `repo`, `prompt`, plus `check` (for `role: "build"`) or `check` / `expected_verdict` (for `role: "review"`).
- **Optional `scripts/ab.mjs` fields**: `role` (`"build"` default or `"review"`), `spec`, `patch` (review tasks only).
- **Additive Step 5 provenance fields**: `suite_id`, `suite_version`, `holdout_tier` (`"dev" | "holdout" | "retired"`), `bundle_sha256`, `base_sha`, `spec_sha256`, `grader_sha256`, `timeout_min`, `budget_usd`.
- **Public repo hygiene**: Never commit a real `holdout` `tasks.json` to `PathGuided/pi-modulator`. Keep it in the private holdout store and pass its path at runtime (`node scripts/ab.mjs run --tasks /private/.../tasks.json`).

### 5.2 Grader Execution Environment & `check-report.json`

When invoked directly by `scripts/ab.mjs`, `task.check` runs via `sh -c <cmd>` with `cwd = workDir` and these environment variables:

| Variable | Meaning | Blind Grader Rule |
| --- | --- | --- |
| `AB_TASK_DIR` | Directory containing `tasks.json` | Allowed (locate private sibling grader fixtures). |
| `AB_CHECK_REPORT` | Destination path for structured JSON check report | **Required output target.** |
| `AB_RUN_DIR` | Per-run output directory | **Do not read** inside build graders (contains arm-named paths). |
| `AB_RESULT_FILE` | Preliminary `result.json` | **Do not read** inside build graders (contains `arm`, `model`, `profile`). |

In the detached blind grading pass (Section 4), the grader receives only `AB_CHECK_REPORT`, `BLIND_SUBMISSION_ID`, and its private fixture directory — `AB_RUN_DIR` and `AB_RESULT_FILE` are unset.

#### Required `check-report.json` Schema

Matches `readCheckReport()` and `gradeRun()` in `scripts/ab.mjs`:

```json
{
  "passed": 12,
  "total": 12,
  "checks": [
    {
      "id": "build-typecheck",
      "name": "Clean TypeScript compile and tsc --noEmit",
      "ok": true,
      "duration_ms": 1840,
      "detail": ""
    },
    {
      "id": "req-1-boundary-refusal",
      "name": "Rejects invalid input with documented error class",
      "ok": true,
      "duration_ms": 95,
      "detail": ""
    }
  ]
}
```

#### Fail-Closed Pass Formula

A Step 5 blind-graded run passes if and only if **all** of the following hold:

```text
pass =
  !infraError
  && exitCode === 0
  && checkReport !== null
  && checkReport.total > 0
  && checkReport.passed === checkReport.total
  && Array.isArray(checkReport.checks)
  && checkReport.checks.length === checkReport.total
  && checkReport.checks.every(c => c.ok === true)
```

Note on `scripts/ab.mjs` compatibility: `scripts/ab.mjs` currently falls back to `exitCode === 0` when a legacy check script does not write `AB_CHECK_REPORT`. Under this Step 5 contract, every held-out grader **must** emit `AB_CHECK_REPORT` with `total > 0` and an explicit `checks` entry per requirement; the blind grading driver treats a missing, empty, or malformed `check-report.json` as `pass = false` even if the shell process exited `0`.

### 5.3 Sealed Blind Map & Public Proof Bundles

For detached blind grading, maintain a sealed `blind-map.json` outside the public repo:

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

**Public release boundary for `scripts/ab.mjs bundle`**:
- While a holdout suite is **active**, publish only aggregate tables, task-clustered CIs, cost-per-pass breakdowns, and pre-registration hashes — do **not** publish `check.log`, `candidate.patch`, or `events.jsonl` that reveal held-out prompts or hidden test assertions.
- Once a suite is formally **retired**, `scripts/ab.mjs bundle` may package `summary.json`, `report.html`, `result.json`, `check-report.json`, `check.log`, `candidate.patch`, and `events.jsonl` into a public `proof-bundle.zip` (which excludes `work/` trees and environment secrets).
