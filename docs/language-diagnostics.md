# Recovering from a failed language check

These [diagnostic reminders](stack-diagnostics.md) use a failed command and its recorded output. Each rule can speak once in a build when the corresponding stack pack is active. It runs no commands and creates no finish requirement. The reminder does not authorize a dependency fetch, lockfile edit or API change.

## Rust

`rust-lock-drift` matches `cargo check`, `test`, `build` or `clippy` when Cargo says it cannot update an existing `Cargo.lock` under `--locked`. The option must belong to Cargo. An argument after the `--` separator belongs to the invoked tool. A missing lockfile, a parse error or a failure under `--frozen` alone stays outside this rule.

[Cargo’s locked check](https://doc.rust-lang.org/cargo/commands/cargo-check.html#manifest-options) can expose a disagreement between the committed dependencies and the current build. Compare the active workspace and toolchain with CI, then inspect the relevant manifest changes. An accidental edit may need correction in the manifest. For an intentional change, follow the repository’s lockfile workflow or hand off to its owner. Review the diff and repeat the original locked check. A [blanket update](https://doc.rust-lang.org/cargo/commands/cargo-update.html) can pull in unrelated changes.

## Elixir

`elixir-lock-mismatch` matches a Mix dependency report from `mix test` or `mix compile` that explicitly identifies an out-of-date local dependency under a lock mismatch. It skips unavailable dependencies and messages about outdated lock options. Confirm the Mix environment and which project owns the lock. When allowed, use the project’s [dependency fetch](https://hexdocs.pm/mix/Mix.Tasks.Deps.Get.html) and verify that the lock stays intact. An [update](https://hexdocs.pm/mix/Mix.Tasks.Deps.Update.html) can also unlock the dependency’s children. If fetching belongs to CI, report the affected dependency and environment instead.

`elixir-test-path` requires one literal test file and the same unmatched path in the Mix error. Find the intended file before broadening the test run. For example, [Mix supports](https://hexdocs.pm/mix/Mix.Tasks.Test.html) `mix test apps/shop/test/export_test.exs` at the umbrella root and `mix test test/export_test.exs` inside the shop app. A failing assertion or empty tag selection needs different investigation. Multiple paths, glob patterns and commands with additional options stay quiet.

## Python

`ruff-package-export` pairs an F401 unused import with its own `__init__.py` location in a full or concise `ruff check` diagnostic. It requires exit code 1 and skips explicit fix, diff, statistics and watch modes. A finding in another file cannot borrow the initializer location from the next diagnostic. [Ruff’s F401 guidance](https://docs.astral.sh/ruff/rules/unused-import/) explains why deleting a package import can break a public API. For example, removing an import of `Client` can break `from store import Client` even when the initializer never calls it. Check consumers and document deliberate re-exports following the package’s conventions. Remove a genuinely unused import only if the change is in scope.

The Ruff pack loads from a dedicated configuration file or a literal `[tool.ruff]` section or subsection in `pyproject.toml`. A lint-only project can receive this F401 reminder. The separate [write-mode reminder](build-tool-signals.md#ruff) still requires explicit automatic fixes. The command result alone cannot prove that the effective configuration disabled writes.

## Verification

Run `node --test test/language-diagnostics.test.mjs test/stack-diagnostic.test.mjs` from this checkout. The tests replay synthetic events through the detector and bundled rules. They check trigger selection and delivery. They cannot show whether the advice improves a model’s repairs.
