# Continuous integration

CI is manual in this repository. Frequent PR updates and merges would otherwise run the full test suite repeatedly on three platforms.

- Run focused local checks for the change. Report what you verified and any known failures. A PR can proceed without a CI run.
- Only start or rerun CI when the user explicitly requests it. Permission to open, update, review or merge a PR does not include permission to run CI.
- Keep the CI workflow on `workflow_dispatch`. Get explicit user approval before adding workflows, scheduled jobs, automatic triggers or required checks.

For a requested run, use `gh workflow run ci.yml --ref main -f platforms=linux` for Ubuntu. Replace `main` with the requested branch if it contains the manual workflow. Use `platforms=all` when the user requests Ubuntu, macOS and Windows.

# Research index

When a PR changes files under `research/`, check [the research index](research/STATUS.md) against the latest target branch with the PR changes applied. From the repository root, run `node research/trials/registry.mjs --status --write` and include any changes to `research/STATUS.md` in the PR.

If the target branch advances, repeat the check before merging. Resolve index conflicts by combining the research files first, then regenerating the index. Check that the intervention entries and trial totals reflect both branches, even when Git merges the index cleanly.
