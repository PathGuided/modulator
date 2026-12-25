# Which project did a passing check cover?

Suppose a checkout contains `api/go.mod` and `worker/go.mod`. After an edit to `api/main.go`, a successful `cd worker && go test ./...` leaves the API check open. Run the check where the edited code lives.

```sh
cd api && go test ./...
```

If both modules changed, run the check in each module from the checkout root in separate tool calls. A later edit to the watched inputs invalidates earlier passes for that rule. A failed test in one module needs a passing test run there. A build in that module or tests in the other module cannot clear the failure.

## How the bundled packs locate a change

[Stack discovery](cli-and-configuration.md#automatic-stack-packs) selects possible packs. During a build, the checks below use the input scan to locate projects. This adds no directory walk or invocation of a project tool. Team rules keep their own [file and command selectors](../packs/README.md#require-a-command-after-editing-files).

| Stack | Project boundary | What to check |
| --- | --- | --- |
| [Go](../packs/stack/go/README.md) | Nearest `go.mod` | Check every edited module. A `go.work` change conservatively involves all detected modules. |
| [Rust](../packs/stack/rust/README.md) | Nearest `Cargo.toml`. A nested crate without its own visible lock file is grouped under an enclosing `[workspace]`. | Run Cargo where the workspace lock lives. Prefer `cargo test --workspace` to cover every member. |
| [pytest](../packs/stack/python-pytest/README.md) and [mypy](../packs/stack/python-mypy/README.md) | Nearest Python manifest or tool configuration. A nested project with its own manifest creates a separate boundary. | Check each project that configures the tool. A dependency declaration also qualifies for pytest. For mypy, look for a configuration such as `[tool.mypy]`. Explicit selection still works when no project qualifies. |
| [Elixir](../packs/stack/elixir/README.md) | Nearest `mix.exs`. Applications immediately under an umbrella's declared `apps_path: "apps"` share its root. | Run Mix in the project folder. A literal `cd services/api && mix test` is recognized in a shell. |
| [TypeScript](../packs/stack/typescript-node/README.md) | The compiler's project arguments, configuration, references and explicit source files | Keep all changed targets in the same compiler command or script. TypeScript keeps its separate coverage logic, including checkout-wide package metadata. |

For `pyproject.toml`, Modulator reads tool tables and dependency declarations. It recognizes project dependencies, optional groups, `dependency-groups` and common Poetry, uv, PDM and Hatch development lists. A comment, a multiline example or a Ruff import list mentioning pytest leaves the pytest check off. An entry for mypy in a dependency list can appear in the startup checks, while the mypy gate looks for `[tool.mypy]`. These are static checks of literal values. They skip unusual layouts and stop on an unfinished string or mismatched brackets.

## Interpreting missing evidence

The runtime records changed folders in the rule's `*_changed_projects` observation when they fit the event limits. It can combine separate successful commands only while the rule's watched files stay the same. After a partial pass, a resumed session checks the affected projects again. If the saved session cannot identify the affected projects, the check can require every project.

Pi also remembers failed tests across a resume. For example, if `go test ./...` failed in `api`, a successful build there still leaves the tests open on those inputs. A full passing test run in `api` clears the failure. Returning to earlier file contents also brings back any unresolved failures on that revision. Older session logs without test outcomes cannot distinguish an unrun check from a failed test.

A renamed module needs a check at the new path. If the only edited project disappeared, the check becomes unavailable. It earns no pass and cannot hold the finish. Other edited projects still need their checks. An unavailable test suite in one project cannot satisfy a runnable check in another.

The scan considers up to 200 project markers per rule and reads up to 64 KiB per configuration. An oversized project set leaves that check untracked. These are static approximations. Generated or ignored manifests, Cargo exclusions and default members, nonstandard Mix layouts, inherited Python settings and custom script targets can change what a command actually covers. Use a team rule with an explicit directory when the repository requires a different mapping.

## Verify a mixed workspace

A single Pi build can have several outstanding checks. The [combined example](../test/file-checks.test.mjs) uses TypeScript, Elixir, Go, Rust, pytest and mypy. It also selects the optional strict Flutter check. The six automatic finish checks and the Flutter check share one refusal. A pytest cache listing earns no credit. A successful Go build leaves failed Go tests open.

Each full pass removes its own outstanding check. Editing the Python source again reopens both Python checks while preserving the passes for the other projects. The final review runs after both pass. This demonstrates how the first finish attempt and recovery work with scripted tool results. The session's refusal limits still apply.

```sh
node --test --test-name-pattern='all seven stack checks' test/file-checks.test.mjs
```

## Reproduce the checks

From a Modulator checkout, run the focused scenarios below. They use real pack loading and disposable Git repositories with scripted tool results. They require no compiler, language runtime beyond Node or provider access.

```sh
node --test --test-name-pattern='sibling|multi-root|resume keeps failed' test/file-checks.test.mjs
```
