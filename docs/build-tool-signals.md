# Choosing a Gradle launcher and a Ruff write mode

The [Gradle](../packs/stack/gradle/pack.json) and [Ruff](../packs/stack/ruff/pack.json) packs offer advice after a successful native file operation in a build. The project decides how checks run and the task determines whether edits are authorized. Each rule can speak once per session. No rule starts a tool, verifies a download, authorizes writes or blocks completion.

## Gradle

**`gradle-wrapper`** responds to reading or editing a Gradle settings or build script in a wrapper-equipped project. A managed build environment may require its own runner. For local verification, check the approved launcher, distribution and module task before running anything.

The adapter looks for a nonempty settings or build file, a recognizable `gradlew` or `gradlew.bat`, a nonempty regular wrapper JAR and an HTTPS distribution URL with a versioned Gradle archive name in `gradle/wrapper/gradle-wrapper.properties`. A local mirror can qualify. These signals cannot establish that the launcher is executable or trusted. The adapter reads bounded text and checks JAR metadata only.

A direct child build qualifies when the owning settings file names its module in a single-line literal list such as `include(":cart", ":orders")`. Standalone line comments and leading license blocks are ignored. Nested, unfinished or inline block comments leave the child build undetected. A closer settings file or launcher stops inheritance. If the settings file has a composite build, a remapped project, a multiline list or a dynamic declaration, child builds can stay undetected. The root build script still qualifies when the root has a complete wrapper.

**`gradle-wrapper-checksum`** responds to a separate decision. When an exact edit changes the archive name and drops or reuses an existing SHA-256 field, check the new archive against an approved independent source. Changing only the mirror leaves the rule silent. An updated checksum silences the reminder even if its value is wrong. This check compares fields and cannot establish integrity.

## Ruff

**`ruff-write-mode`** responds to reading a Python file or dedicated Ruff config under a local automatic-fix setting. Check effective flags before choosing a lint command. For inspection, keep the original files intact. For authorized repairs, scope fixes and review the resulting diff.

Ruff’s [`fix-only` setting](https://docs.astral.sh/ruff/settings/#fix-only) implies fixes and hides remaining violations, even alongside `fix = false`. In the [Ruff 0.14.10 fixtures](../research/interventions/ruff-write-mode/README.md), `ruff check --no-fix` still changed files in that mode. For a read-only lint report, use `ruff check --no-fix --no-fix-only` on the intended paths.

The nearest package must explicitly enable `fix` or `fix-only`. The adapter checks `.ruff.toml`, `ruff.toml` and then the `[tool.ruff]` section in `pyproject.toml`. A closer Python manifest stops inheritance. Reading a shared `pyproject.toml` alone stays quiet. An installed dependency, formatting settings or `unsafe-fixes` alone cannot trigger this reminder. The check skips inherited settings via `extend`, ambiguous booleans and unusual TOML forms. It cannot determine the actual CLI overrides or files selected by a later command.

## Test the decisions

Run `node --test test/build-tool-signals.test.mjs` from the repository root. The tests build a temporary mixed checkout, compare file evidence with the [synthetic scenarios](../src/eval/build-tool-scenarios.mjs), then exercise the real pack messages offline. To reuse the cases, pass `buildToolScenarios` as the `scenarios` option to `runCoverageScreen`.

The pairs hold the project and options fixed while changing the approved Gradle runner or Ruff write permissions. The upgrade case checks archive verification. The offline tests establish delivery. The same cases can screen a proposed next action without running it. For a follow-up on unseen projects, score launcher and task selection, capture whether inspection changed any file, and compare authorized repairs with the expected file set.
