# Elixir Stack Pack (`pathguided-stack-elixir`)

Conservative starter stack pack for Elixir projects using Mix and ExUnit (`packs/stack/elixir/pack.json`).

## Rules

1. **`elixir-mix-exunit-guidance`** (`start`, `role: "build"`, frontier models excluded)
   - Supplies a brief Mix and ExUnit workflow note at session start: iterate with targeted `mix test <file_test.exs>` runs, leave `_build/` and `deps/` untouched, and verify compilation warnings and ExUnit tests before finishing.

2. **`elixir-compile-and-test-before-finish`** (`tool_result`, `role: "build"`)
   - **Trigger:** `edit` or `write` matching `**/*.ex`, `**/*.exs`, or `**/mix.exs` verified by `elixir_source_edited`.
   - **Expectation:** `elixir_compile_or_test_passed_for_head` within 10 turns — requires a passing Mix compile or ExUnit test run verified against the current revision.
   - **Escalation:** Refuses build finish if Elixir files changed after the last passing Mix compile or ExUnit check.
