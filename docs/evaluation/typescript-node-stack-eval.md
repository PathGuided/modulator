# TypeScript-on-Node Stack Pack Evaluation Plan

Per Settled Decision #3 of the framework plan, Pi Modulator ships the **TypeScript on Node** stack pack first (followed by Elixir), with its independent evaluation repository and initial candidate rules selected upfront before rule tuning begins.

## 1. Independent Evaluation Repository Selection

### Selection Criteria

An evaluation repository for the TypeScript-on-Node stack pack must satisfy all seven criteria:

| Criterion | Requirement | Why It Matters |
| --- | --- | --- |
| **True TypeScript source** | Application logic written in `.ts` under strict `tsconfig.json` (not JavaScript with hand-maintained `.d.ts` files). | Exercises real TypeScript compiler checks (`tsc --noEmit`), strict null/type contracts, and declaration emit. |
| **Node.js target** | Targets Node.js `>= 22.19` natively (Node built-ins, streams, timers, filesystem/HTTP, ESM/CJS `package.json` `exports`). | Avoids browser/DOM/React specifics that belong to a separate frontend pack. |
| **Offline deterministic tests** | Full build + typecheck + test suite runs offline with zero external databases, Docker daemons, or internet requests. | Required for fast, flake-free, network-isolated blind grading. |
| **Realistic multi-file scale** | Medium library/service (~5k–80k LOC TS across dozens of modules), not a 1-file toy and not a 20-minute monorepo build. | Creates realistic cross-module type seams while keeping grading under 3 minutes. |
| **Permissive license** | MIT or Apache-2.0. | Clean patching, reproducible offline mirrors, and future retired proof bundles. |
| **Fast clean rebuild** | Clean `tsc` + test run completes in `< 60 s` locally. | Keeps repeated runs ($M \times R$) affordable and grader timeouts rare. |
| **Clean dev/holdout split** | Strictly separated from any repository used during rule authoring or silent-trial debugging. | Prevents overfitting rules to one repository's scripts or idioms. |

### Evaluated Open-Source Candidates

| Repository | License | TypeScript & Module Setup | Test & Build Toolchain | Role Recommendation |
| --- | --- | --- | --- | --- |
| **[`sindresorhus/got`](https://github.com/sindresorhus/got)** | MIT | Native ESM (`"type": "module"`), `engines.node >= 22`, strict `@sindresorhus/tsconfig`, `tsconfig.build.json` compiling `source/` to `dist/source/` with `package.json` `exports` (`types` + `default`). | `tsc --noEmit`, `tsc --project tsconfig.build.json`, Node native test runner (`node --test` via `tsx/esm`) against local in-process HTTP servers, `xo`. | **Primary held-out evaluation repository.** Pure Node.js TypeScript; exercises `tsx` type-erasure vs. `tsc --noEmit`, strict ESM `.js` import specifiers, Node streams/hooks/retries, and `dist/` emit. |
| **[`honojs/hono`](https://github.com/honojs/hono)** | MIT | Native ESM (`"type": "module"`), zero runtime dependencies, TypeScript project references (`tsconfig.build.json`, `tsconfig.spec.json`, `runtime-tests/node/tsconfig.json`), multi-entry `exports` map. | `vitest` (including isolated Node runtime project config) + `tsc` project references. | **Secondary held-out repository** (for multi-repo Step 5 evaluation, scoped strictly to core + Node runtime tests, excluding Cloudflare/Deno/Bun suites). |
| **[`ajv-validator/ajv`](https://github.com/ajv-validator/ajv)** | MIT | Strict TypeScript (`strictNullChecks`, advanced generic type helpers such as `JSONSchemaType<T>`), compiled `dist/` outputs for Node CJS/ESM. | `tsc` build + offline Mocha/Node test suites (zero external services). | **Development / tuning repository (`dev` tier).** Used by pack authors to draft rules, calibrate detectors, and run silent trials without ever touching `got` or `hono`. |

### Strict Dev vs. Holdout Assignment

- **Development & tuning (`dev`)**: `ajv-validator/ajv` (compiled strict TypeScript CJS/ESM) paired with a separate native-ESM (`"type": "module"`, `NodeNext`) `dev` repository or local multi-file fixture suite (for example, `colinhacks/zod` or dedicated internal ESM Node fixtures). Including both module styles in `dev` ensures `ts-typecheck-before-finish` and `ts-node-esm-import-extension` both receive realistic Stage 1–2 silent-trial coverage. Pack authors have full visibility on `dev`.
- **Held-out evaluation (`holdout`)**: `sindresorhus/got` (primary) and `honojs/hono` (secondary, when expanding to $\ge 2$ held-out repos for Step 5). Pin exact commit SHAs, vendor/cache `node_modules` for offline `npm ci`, and place all task specs and hidden graders behind the [blind grader and holdout contract](grader-and-holdout-contract.md) before authoring any TypeScript-on-Node pack rule.

---

## 2. Candidate TypeScript-on-Node Stack Rules

The initial `stack/typescript-node` pack starts with **two concrete, observable rules** targeting frequent, verifiable TypeScript-on-Node failure modes. Both use pure fixed-text `tell` messages (making them eligible for the Claim 1 timing study without live-excerpt confounding) and trusted adapter-backed `expect` detectors.

### Candidate Rule 1: `ts-typecheck-before-finish`

**Observed failure mode**: Modern Node TypeScript test runners (`tsx`, `vitest`, `node --experimental-strip-types`) strip type annotations without running the TypeScript typechecker. Affordable models routinely edit `.ts` files, see unit tests pass, and declare completion while `tsc --noEmit` still fails on broken interfaces, strict-null mismatches, or invalid exported `.d.ts` types.

```json
{
  "id": "ts-typecheck-before-finish",
  "pack": "stack",
  "when": {
    "event": "tool_result",
    "role": "build",
    "tool": ["edit", "write"],
    "path": "**/*.{ts,mts,cts}",
    "detector": "ts_source_edited"
  },
  "do": {
    "tell": "TypeScript files changed. Run the repository's TypeScript typecheck (such as tsc --noEmit or npm run typecheck) before finishing; test runners like tsx and vitest strip types without checking them."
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

**Observable detector contract**:
- **`ts_source_edited`** (plus a repository-wide finish-attempt check `ts_files_dirty_since_typecheck` that inspects adapter-captured Git status so shell edits to `.ts`/`.mts`/`.cts`/`tsconfig*.json` cannot bypass the obligation): records the adapter-computed content hash of all tracked and untracked `.ts`, `.mts`, `.cts`, and `tsconfig*.json` files at edit time.
- **`ts_typecheck_passed_for_head`**: returns `true` **only** when the adapter observes a completed command with `exitCode === 0` that invoked `tsc` (without `--version`/`--help`) or a `package.json` script whose body executes `tsc` (excluding `--transpileOnly` or type-stripping runners), **and** the `.ts`/`tsconfig*.json` content hash at that passing command matches the current content hash.
- **Why not a command-prefix regex**: Matching `tsc` in a shell string would falsely credit a failed `tsc` run or an earlier passing `tsc` run that was invalidated by a later `.ts` edit.
- **Obligation lifecycle**: Per plan Guarantee #5, hitting `limit.per_session: 1` suppresses repeated `tell` messages, **never** the obligation reset. Any newer `.ts` edit invalidates prior typecheck evidence and re-arms the finish check. A late pass before finish clears the refusal gate while the record still logs a missed 10-turn window if it arrived after turn 10.

### Candidate Rule 2: `ts-node-esm-import-extension`

**Observed failure mode**: In Node native ESM TypeScript projects (`"type": "module"` with `NodeNext` / `Node16` resolution), models frequently write extensionless relative imports (`'./utils'`) or `.ts` imports (`'./utils.ts'`), hit `ERR_MODULE_NOT_FOUND` or `TS2834`/`TS2835`, and then waste turns mutating `tsconfig.json` or `package.json` (`"moduleResolution": "bundler"`, removing `"type": "module"`) instead of fixing the relative specifier to `'./utils.js'`.

```json
{
  "id": "ts-node-esm-import-extension",
  "pack": "stack",
  "when": {
    "event": "tool_result",
    "role": "build",
    "tool": "bash",
    "detector": "node_esm_ts_import_error"
  },
  "do": {
    "tell": "This repository uses Node ESM TypeScript resolution. Fix relative import specifiers in .ts files to use the emitted .js extension (or package subpath export) instead of changing tsconfig.json or package.json."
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

**Observable detector contract**:
- **`node_esm_ts_import_error`**: fires only when (a) adapter-captured repo facts confirm `"type": "module"` in `package.json` (or `NodeNext`/`Node16` in `tsconfig*.json`), (b) the bash command exited non-zero, and (c) adapter-captured stderr/stdout contains either `TS2834`/`TS2835` ("Relative import paths need explicit file extensions") or `ERR_MODULE_NOT_FOUND` referencing a relative path inside the repository checkout (explicitly excluding missing third-party packages under `node_modules`).
- **`esm_import_fixed_cleanly`**: returns `true` within 4 turns only when (a) an edit applied to at least one `.ts`/`.mts` source file, (b) neither `tsconfig*.json` nor `package.json` was modified to relax module/typecheck settings, and (c) a subsequent run of the build/typecheck/test command exits without `ERR_MODULE_NOT_FOUND`, `TS2834`, or `TS2835`.
- **Short window rationale**: Unlike `ts-typecheck-before-finish` (which can legitimately wait until edits settle), recovering from a broken import error is a local 1–4 turn fix.

---

## 3. Silent-Trial and Staged Screening Plan (Step 4)

Do not jump directly from drafting a rule to paid held-out Step 5 runs. Screen each candidate rule in three gated stages, running Stages 1 and 2 **only** on the `dev` tier (`ajv-validator/ajv` and dev fixtures).

### Stage 1: Silent Trial (`MODULATOR_SHADOW=1`) on `dev` Tasks

Run the stock affordable model (plus the frozen universal pack) with the candidate stack rules in silent mode across 10–15 `dev` tasks.

1. **Zero-mutation invariant**: Verify byte-identical prompts, zero injected bytes, identical tool permissions, and zero refused finishes compared to running without the candidate rules.
2. **Audit detector quality**:
   - Manually inspect 100% of triggered opportunities (up to 30 per rule) on `dev` traces.
   - **False-positive gate**: `< 5%` false triggers (e.g., `node_esm_ts_import_error` firing on a missing npm dependency).
   - **Observability gate**: `< 10%` of opportunities classified as `unknown` or `unmeasured`. If higher, fix adapter fact capture before continuing.
3. **Opportunity & headroom gate**:
   - Rule must trigger on $\ge 15\%$ of `dev` tasks **and** have a baseline miss rate $\ge 25\%$ at those opportunities (i.e., the model fails to self-recover within the window at least a quarter of the time under the rest of the active pack).
   - If the model already complies $\ge 90\%$ of the time without the rule, retire the rule immediately — there is no headroom to justify prompt/complexity cost.

### Stage 2: Pre-Trigger 1-Turn Continuation Screening (`dev` Checkpoints)

Before paying for full paired runs, screen behavioral sensitivity cheaply:

1. Extract saved pre-trigger session checkpoints from Stage 1 where the baseline missed the expected behavior.
2. Replay **one continuation turn** from each identical checkpoint with the rule **enabled** vs. **disabled** (holding temperature/seed and context identical).
3. **Advance gate**: The enabled continuation moves toward the expected behavior (e.g., invokes `tsc` or edits the `.ts` import path without touching `tsconfig.json`) on $\ge 20\%$ more checkpoints than the disabled continuation, with zero new tool-error regressions. Rules that do not move next-turn behavior are revised or dropped here.

### Stage 3: Paired Single-Rule A/B and Held-Out Promotion

1. **Paired A/B (Step 4)**: For each rule passing Stage 2, run randomized paired full runs (universal + candidate rule vs. universal only) on fresh `dev` tasks. Record:
   - Rule opportunities, suppressions, within-window compliance, late passes, misses, and **budget substitution** (which other rules consume message-budget slots freed when the candidate rule is off).
   - Task passes gained/lost, task-clustered 95% CI, and cost per passing task.
2. **Freeze & Promote**: Freeze passing rules into `stack/typescript-node` v1 with a SHA-256 digest.
3. **Held-out Step 5 run**: Only after the pack and detectors are frozen, execute the pre-registered evaluation on the held-out `sindresorhus/got` (and `honojs/hono`) suites under [`timing-and-frontier-protocol.md`](timing-and-frontier-protocol.md).

---

## 4. Holdout & Anti-Contamination Checklist

Complete and sign off every item before running `stack/typescript-node` against held-out repositories:

- [ ] **Whole-repo separation**: `sindresorhus/got` and `honojs/hono` were never used during rule authoring, detector tuning, or Stage 1–2 silent trials.
- [ ] **Pinned commits & offline cache**: Exact `base_sha` recorded for each held-out repo; `node_modules` cached offline so build, `tsc --noEmit`, and tests pass with outbound network disabled.
- [ ] **Clean `git archive` export**: Verified that the agent working directory contains a single synthetic `task start` commit with zero upstream commit history, remotes, or tags.
- [ ] **Network confinement verified**: Tested that `curl https://github.com` fails inside the agent sandbox while the configured model API endpoint remains reachable.
- [ ] **No training-set leakage**: Held-out tasks are either freshly authored feature specifications against `base_sha` or strictly post-cutoff upstream issues/PRs; verified no reference patch or issue URL exists in the working tree or prompt.
- [ ] **Private grader separation**: `tasks.json`, `spec.md`, and hidden test files live outside `PathGuided/pi-modulator` and outside the candidate working copy; pack authors have not viewed them.
- [ ] **Grader pre-flight green**: Every held-out task passed base-fail, oracle-pass, 3×/3× determinism, and offline checks (per [`grader-and-holdout-contract.md`](grader-and-holdout-contract.md#pre-flight-grader-verification-required-before-paid-runs)).
- [ ] **Frozen pre-registration**: Pack SHA-256, model IDs, budgets, sample size $(M, R)$, randomization seed, and decision thresholds hashed and logged before Run 1 starts.
