# OpenAPI client ownership

The [corpus screen](../research/behavior/expansion/README.md) found 27 eligible projects mentioning OpenAPI near a generation cue. Only one paired OpenAPI with a source-of-truth cue. These counts motivate checking local generation direction. They cannot tell us whether a team maintains a spec, exports it from a server or delegates regeneration to CI.

The [OpenAPI pack](../packs/stack/openapi/pack.json) offers two independent reminders, each at most once per build. Neither authorizes execution or blocks completion.

- **`openapi-binding-edit`** follows a direct edit of an existing generated TypeScript binding. Trace the desired change to the server declaration, contract, template or configuration that controls it. Preserve unrelated work. Regenerating from an unchanged input could overwrite the edit.
- **`openapi-input-edit`** follows a change to the parsed `paths`, `components` or `webhooks` of a JSON input. Verify who maintains the document. An export from a backend can also be an input to the client generator. If contributors own local generation, use the approved workflow and review the client diff and affected consumers. If CI owns generation, describe the pending refresh and checks.

## Evidence

[Automatic discovery](cli-and-configuration.md#automatic-stack-packs) looks for `openapitools.json` at the root or tracked up to three directories down. The same folder must declare [`@openapitools/openapi-generator-cli`](https://www.npmjs.com/package/@openapitools/openapi-generator-cli) in `dependencies` or `devDependencies` of `package.json`. A minimal mapping in `openapitools.json` looks like this.

```json
{
  "generator-cli": {
    "version": "7.14.0",
    "generators": {
      "billing": {
        "generatorName": "typescript-fetch",
        "inputSpec": "spec/invoices.json",
        "output": "client"
      }
    }
  }
}
```

The detector accepts one enabled `typescript-fetch` or `typescript-axios` mapping with a numeric release, a local literal input and a separate output directory. It skips globs, remote URLs, parent paths, custom template directories, secondary configs and dry runs. It checks ownership again at the operation. Another package or generator config between either artifact and the mapping interrupts ownership.

For the example, `client/.openapi-generator/FILES` must list a client such as `models/Invoice.ts`. The edited binding must be listed and carry the generator’s manual-edit warning in its leading comment before and after the edit. For input changes the detector checks the first eligible client in the inventory for that warning. The [generator templates](https://repo.maven.apache.org/maven2/org/openapitools/openapi-generator/7.14.0/) and the CLI configuration establish a plausible direction. Stale inventories, CLI overrides and edits outside the checkout can still make it inaccurate.

## Limits

- Only a successful native edit with reconstructable before and after text qualifies. Reads, whole-file writes and failed operations stay quiet. The edit limit is 16 replacements and 131,072 UTF-16 code units per version. The adapter records a rule ID and never sends source, configuration values or filenames in the reminder.
- The JSON check recognizes OpenAPI 3.0 and 3.1 with an info title, version and paths object. It ignores whitespace, object key ordering and top-level info edits. Documentation inside a changed path or component can still prompt review. A conventional YAML header with info and a path can corroborate a binding edit. YAML edits themselves stay quiet. So do edits to a file with `.spec` or `.test` before its extension, such as `openapi.spec.json`, although it can still support a reminder about a binding edit.
- Only `api.ts` and direct TypeScript files under `apis/` or `models/` qualify. Index barrels, links to another location, separate output packages, missing generator inventories, multiple active generators and other layouts can leave legitimate edits undetected. Configuration and inventory reads are limited to 128 KiB. The opposite artifact is limited to 1 MiB. The detector reads no external references, validates no complete specification and runs no project code.

Run `node --test test/openapi-signals.test.mjs` to recheck temporary projects and the four [paired development decisions](../src/eval/openapi-scenarios.mjs). The offline replay verifies delivery. It cannot establish an effect on model behavior.
