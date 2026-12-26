# What does Pi send after a file read?

**26 December 2026** · Pi 1.10.0 included the reminder in the same tool message as the file contents for **20 of 20** bundled stack rules that explicitly list `read` on a tool result. These rules span 17 packs. In each pair, disabling the target rule removed its text. The [snapshot](delivery.json) identifies each pack, rule and file.

## What this checks

In the [live uv comparison](../../../uv-environment/host/README.md), some answers attributed the reminder to the project manifest. This offline check asks whether the same delivery pattern appears in other packs. It uses the real Pi extension, stack detection and message converter with scripted replies. The two route names select the same labels used in the live comparison. There were **no model calls**. This cannot establish how often a model misreads the source or whether the advice helps it finish.

The [fixtures](../../read-delivery/projects.mjs) each contain a single project with enough evidence to activate the rule. Pi uses a custom tool to read one file. It receives the file text in the first block and each reminder in another block. The converter joins these blocks with a newline and adds no source label. For example, the Go example reads a generated file. The generator advice follows the last line of Go in the same message.

The [runner](../../read-delivery/run.mjs) checks the original file, the message sent to the converter and the converted text. It requires one matching reminder with the rule enabled and none when disabled. The [paired check](../../read-delivery/summary.mjs) requires the same file digest, pack digest and other reminders across both conditions and both labels. On the Next.js server page the general API reminder persisted when the boundary rule was disabled. The other 19 pairs per label had no additional reminders.

We repeated all 80 scripted sessions at revision `ad2de540` after the Go pack changed. Only the Go pack digest changed in the snapshot. This covers one positive example per explicit read trigger. The other 66 rules can use different events. This check does not measure false positives, coverage on arbitrary projects, the effects of other hosts or differences between models. Test a separately labeled reminder against the same unmarked text before deciding whether to change delivery.

## Reproduce offline

Use Node 24.9 and the root of an installed `@earendil-works/pi-coding-agent` 1.10.0 package. Set `PI_SDK_DIR` and `RUN_SCRATCH` to absolute paths. Use an existing disposable directory outside the checkout for scratch. From the repository root run

```sh
check=research/interventions/agents-guidance/read-delivery
snapshot=research/interventions/agents-guidance/trials/pi-read-delivery/delivery.json
node "$check/run.mjs" "$PI_SDK_DIR" "$RUN_SCRATCH" meta/muse-ember-1.1 > "$RUN_SCRATCH/ember.jsonl"
node "$check/run.mjs" "$PI_SDK_DIR" "$RUN_SCRATCH" tencent/hy4.1-flash > "$RUN_SCRATCH/flash.jsonl"
node "$check/summary.mjs" "$RUN_SCRATCH/ember.jsonl" "$RUN_SCRATCH/flash.jsonl" > "$RUN_SCRATCH/paired.json"
node -e 'const read = p => JSON.parse(require("node:fs").readFileSync(p))
  require("node:assert/strict").deepEqual(...process.argv.slice(1).map(read))' "$snapshot" "$RUN_SCRATCH/paired.json"
node --test "$check/summary.test.mjs"
```

Each of the 80 sessions gets a fresh child process, project and home directory. The script removes temporary projects on exit. The three redirected files contain only synthetic evidence and can be deleted after comparison. The check will flag changed packs, new explicit read triggers or a change in how the converter delivers text. Review differences before updating this snapshot.
