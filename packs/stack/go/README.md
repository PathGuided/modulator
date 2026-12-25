# Go Stack Pack (`pathguided-stack-go`)

Conservative stack pack for Go modules (`packs/stack/go/pack.json`). It has one rule and applies to `build`.

## `go-check-before-finish`

After a change to a `.go` file, `go.mod` or `go.work`, the finish is held until one of these commands has passed on the current files:

- `go test ./...`, `go vet ./...` or `go build ./...`, also with other options
- `make test`

- **Where:** in a folder that holds `go.mod`. In another folder, `./...` leaves out packages.
- **Does not count:** a run for some packages, such as `go test ./store`, and `go build -n`, which only prints commands.
- **Projects without tests** are not held for missing tests: `go test ./...` compiles the packages and passes.
- If the tests failed on the same files, only a passing test run counts. `go build` or `go vet` does not replace it.
- **If Go is not installed**, the check is off.

Limits: `go build` does not compile the tests, so an error in a test file can remain. With several modules in one repository, a pass in any of them counts. Vendored code is not watched.

A command counts only if it exits with 0 while the files stay the same. [Require a command after editing files](../../README.md#require-a-command-after-editing-files) describes pipes, undone edits and large projects. To turn the rule off, use `none` or your own list of [stacks](../../../docs/cli-and-configuration.md#automatic-stack-packs), or add its ID to `disabled_rules` in `.modulator/config.json`.
