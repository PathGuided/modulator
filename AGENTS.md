# Continuous integration

CI is manual in this repository. Frequent PR updates and merges would otherwise run the full test suite repeatedly on three platforms.

- Run focused local checks for the change. Report what you verified and any known failures. A PR can proceed without a CI run.
- Only start or rerun CI when the user explicitly requests it. Permission to open, update, review or merge a PR does not include permission to run CI.
- Keep the CI workflow on `workflow_dispatch`. Get explicit user approval before adding workflows, scheduled jobs, automatic triggers or required checks.

For a requested run, use `gh workflow run ci.yml --ref main -f platforms=linux` for Ubuntu. Replace `main` with the requested branch if it contains the manual workflow. Use `platforms=all` when the user requests Ubuntu, macOS and Windows.
