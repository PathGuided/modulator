# Elixir Stack Pack (`pathguided-stack-elixir`)

Conservative starter stack pack for Elixir projects using Mix and ExUnit (`packs/stack/elixir/pack.json`).

## Rules

1. **`elixir-mix-exunit-guidance`** (`start`, `role: "build"`, frontier models excluded)
   - Recommends targeted `mix test <file_test.exs>` runs during development. Leave `_build/` and `deps/` untouched and verify the final changes with a Mix compile or the relevant ExUnit tests.

2. **`elixir-compile-and-test-before-finish`** (`tool_result`, `role: "build"`)
   - **Trigger:** any tool result, including `bash`, that changes `.ex` or `.exs` files (including `mix.exs`), detected by `elixir_source_edited`. Pi detects shell changes by comparing input digests; other adapters detect `edit` and `write` only.
   - **Expectation:** `elixir_compile_or_test_passed_for_head` within 10 turns — requires a passing Mix compile or ExUnit test run verified against the current revision.
   - **Escalation:** Refuses build finish if Elixir files changed after the last passing Mix compile or ExUnit check.
