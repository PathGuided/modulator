# Universal Pack (`pathguided-universal`)

Clean, hint-free default rule pack for Pi Modulator v2 (`packs/universal/pack.json`).

## Rule Overview

### Chat-Safe Ergonomics & Safety
- `block-root-traversal` (`tool_call`, `chat`/`build`/`review`) — refuses `find` calls that traverse outside the repository root.
- `edit-mismatch` (`tool_result`, `chat`/`build`) — supplies a bounded current file excerpt (`{current}`) when an `edit` fails to match.
- `missing-path` (`tool_result`, `chat`/`build`/`review`) — supplies nearby directory entries (`{nearby}`) when a path is missing.
- `recover-truncated-write` (`tool_result`, `chat`/`build`) — flags syntactically incomplete or truncated `write` outputs (`{file}`, `{parse_error}`).
- `offload-large-output` (`tool_result`, `chat`/`build`/`review`) — offloads outputs exceeding 16 KB or 300 lines outside the checkout via `store_and_reference`, preserving errors.
- `shell-output-compact` (`tool_result`, `chat`/`build`/`review`) — compacts moderately long `bash` outputs via `compact_output` while preserving error lines and exit codes. (Because `offload-large-output` sorts before `shell-output-compact`, very large outputs offload cleanly under single-change-per-target conflict resolution.)

### Build & Review Context and Verification
- `environment-facts` (`start`, `build`/`review`) — injects adapter-captured `{facts}` into the static start prefix.
- `review-brief` (`start`, `review`) — injects `{review_brief}` into the static start prefix of isolated review sessions.
- `green-checkpoint` (`tool_result`, `build`) — guards against finishing with unresolved regressions (`{regressed}`) in checks that passed earlier.
- `diff-hygiene` (`tool_result`, `build`) — guards against finishing with unresolved working-tree hygiene issues (`{problems}`).
- `escalate-advisory` (`finish`, `review`, `pass`) — refuses a passing verdict when a substantive defect is marked advisory.

### Workhorse Habit Rules (Frontier Models Excluded by Default)
Excluded by default on `claude-opus-*`, `claude-sonnet-*`, `gpt-5*`, `o3*`, `gemini-2.5-pro*`, and `gemini-3*-pro*`:
- `use-edit-tools` (`tool_result`, `build`) — reminds to use native `edit`/`write` instead of shell rewrites.
- `batch-calls` (`tool_result`, `build`/`review`) — reminds to batch independent calls after a 4-turn single-call streak.
- `inspect-diff` (`tool_result`, `build`) — reminds to read diffs of 40+ lines after passing tests.
- `trace-callers` (`tool_result`, `review`) — prompts reviewers to inspect callers and producers outside the diff.
- `review-live-probe` (`tool_result`, `review`) — prompts reviewers to run a live command or boundary probe.
- `triage-findings` (`finish`, `review`, `needs-fix`) — asks reviewers to deduplicate large sets of blocking findings.
- `trace-test-flaw` (`finish`, `review`, `needs-fix`) — requires tracing production code when findings cite only test files.
- `fresh-self-review` (`finish`, `build`) — launches an isolated same-model `Review` pass when the current diff has not been reviewed.
