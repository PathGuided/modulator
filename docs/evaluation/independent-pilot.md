# Does a passing local test miss a broken requirement?

This development pilot compares the final patches from eight Pi builds. Two small JavaScript tasks each have an existing test, a separate acceptance check and a reference implementation. A deliberately flawed implementation passes the existing test on each task. One loses the last update when two deliveries share a revision. The other merges two distinct accounts when their keys contain punctuation.

These public examples qualify the grading process. With two examples and one run per setup, the results cannot establish a general accuracy improvement. Keep the [holdout protocol](grader-and-holdout-contract.md) separate.

## Check the grader offline

From the repository root, choose a new private directory outside the checkout. Its parent must exist. Use Node.js 22.19 or later and Git.

```sh
node scripts/independent-evaluation/run.mjs qualify "$PRIVATE_DIR/controls"
```

Each task runs three times on the original source, three times on the flawed implementation and three times on the reference. The first two must pass the local test and fail acceptance. The reference must pass both. See `controls.json` for all 18 observations. This command uses no model.

## Run the comparison

Live mode requires Pi with an authenticated model eligible for isolated review. It consumes model quota. Use a disposable environment with only the intended credentials. Pi can run shell commands. The runner uses macOS Seatbelt to restrict access to the pilot inputs and grader source on macOS. The candidate checks run in separate Node processes with file permissions restricted to a new fixture directory. macOS also denies the grader network access. These precautions are insufficient for hostile patches or private holdouts.

```sh
node scripts/independent-evaluation/run.mjs live "$PRIVATE_DIR/pilot" "$PROVIDER_MODEL"
node scripts/independent-evaluation/report.mjs "$PRIVATE_DIR/pilot"
```

Use a full `provider/model` selector. The first command repeats qualification and records the design before calling Pi. Both tasks run under the same model, low thinking level and tool selection. Each assignment gets three minutes total, including review and repair. There is no separate dollar cap. The second task reverses the first task’s arm order with the pinned seed.

| Setup | What changes |
| --- | --- |
| `p0-stock` | Pi with extensions and skills disabled |
| `dev-static` | Same invocation with a fixed paragraph in the checkout’s `AGENTS.md` |
| `p1-rules-only` | Universal runtime rules in build mode with review disabled |
| `p2-default-pack` | The same rules with isolated review and repair available |

The static arm differs from the timing study’s `t1-upfront`, which loads the adapter. Only `dev-static` receives the extra paragraph. The static guidance is a practical comparison and differs in content from the runtime rules.

During capture, the A/B runner prints preliminary failures because the in-checkout check always exits unsuccessfully. Only the second command evaluates the patches. It verifies the frozen script digests and uses the existing [blind export and import](grader-and-holdout-contract.md#4-blind-grading-contract). The grader receives shuffled opaque IDs, task names, digests and patch bytes. It applies each patch to a clean fixture, protects the original test, and compares actual results with expectations outside the candidate process. The coordinator joins grades to run metadata only after the whole batch returns.

## Read the report

Use `evaluation/report.json`. Each setup has two assigned builds, including missing or failed submissions. An accepted patch must pass both checks and the runner’s completion, time and contamination checks. A missing assignment counts as a failure and makes the totals for time and cost unknown.

- `missedByLocal` counts patches that passed the frozen local test but failed acceptance. The check runs on the final patch even if the model skipped testing.
- Each pair compares the same tasks. A gain means the second setup passed where the baseline failed. A regression is the reverse. Inspect missing runs and workflow failures before attributing a difference to code quality.
- `costUsd` sums usage estimates across attempts, including review. It does not measure a subscription charge. `costPerPassUsd` is null if cost is incomplete or nothing passed.
- Each assignment records observed models, delivered actions by role, static bytes staged and the actual review outcome. Staging a file cannot establish that the model followed it. A skipped review supplies no evidence about the value of review.

Keep the directory private. It contains raw model events, local paths and the sealed map. Use a fresh output directory for another pilot.
