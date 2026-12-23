# Examples (`examples/`)

## PostgreSQL 17 SQL:2011 System-Versioned Temporal Tables (`pg17-sysver/`)

[`pg17-sysver/`](pg17-sysver/README.md) records a local A/B comparison (`n=1`, `deepseek/deepseek-flash`, `--thinking max`) implementing SQL:2011 system-versioned temporal tables in PostgreSQL 17.12 (`REL_17_STABLE`, commit `74523aec0df9fa0bbe53d421fa5d56ea7fda0cf7`, ~1.7M lines of C).

- Write-up, defect reproductions, and 3-command local replay: [`pg17-sysver/README.md`](pg17-sysver/README.md)
- Interactive report: [https://pathguided.github.io/modulator/pg17-sysver/](https://pathguided.github.io/modulator/pg17-sysver/)
- **Stock Pi** passed 26/28 checks ($1.82). It stopped mid-command at **45.0 minutes** (exit 143) while rerunning `sysver` on turn 368, after the C edits and 367 completed turns. The failures involved a TOAST update (`54000`) and a `LATERAL` outer-column reference (`XX000`). Review confirmed seven more defects, including writable history through a view.
- **Guided Pi** (`deepseek-official-v2`, [archived v0.1 profile mode](../docs/v1-compatibility.md)) passed 28/28 checks ($2.67). Build alone took **49.5 minutes**. Build, Review and Repair together took **78.6 minutes**. The [release bundle](https://github.com/PathGuided/modulator/releases/tag/proof-pg17-sysver-v1) preserves the phase timings and original artifacts for offline replay.
- **Limits of the comparison** — One attempt per condition with unequal time and stages cannot isolate the effect of guidance.
- **Counting actions** — The [timeline](pg17-sysver/README.md#how-the-report-counts-actions-and-bytes) groups 28 interventions under 12 labels (21,109 injected bytes, excluding Turn-0 text). Six `modulator_artifact` records bring the total to 34 actions and add zero bytes. The archived `summary.json` shows `totalInjectedBytes: 0` because its writer skipped the event log.
- Included files:
  - [`pg17-sysver/spec.md`](pg17-sysver/spec.md): 15 KB specification given to both arms.
  - [`pg17-sysver/grader/check.mjs`](pg17-sysver/grader/check.mjs) and [`pg17-sysver/grader/hidden.sql`](pg17-sysver/grader/hidden.sql): external 28-check `--enable-cassert` grader.
  - [`pg17-sysver/artifacts/vanilla.patch`](pg17-sysver/artifacts/vanilla.patch), [`pg17-sysver/artifacts/profiled.patch`](pg17-sysver/artifacts/profiled.patch), [`pg17-sysver/artifacts/summary.json`](pg17-sysver/artifacts/summary.json), [`vanilla-check-report.json`](pg17-sysver/artifacts/vanilla-check-report.json), and [`profiled-check-report.json`](pg17-sysver/artifacts/profiled-check-report.json).
  - Full JSONL session transcripts: [GitHub Release `proof-pg17-sysver-v1`](https://github.com/PathGuided/modulator/releases/tag/proof-pg17-sysver-v1).
- Multi-model benchmark across 28 production scenarios at [PathGuided](https://pathguided.com): [Workhorses research study](https://pathguided.com/reports/workhorses).

## Running `scripts/ab.mjs` on Your Own Repository

Create a `tasks.json` manifest pointing at a local Git checkout and an external grading script:

```json
{
  "tasks": [
    {
      "name": "my-feature",
      "repo": "/path/to/target-repo",
      "spec": "/path/to/target-repo/spec.md",
      "prompt": "Implement every requirement in spec.md and run the verification suite.",
      "check": "node /path/to/external-grader/check.mjs"
    }
  ]
}
```

```sh
export DEEPSEEK_API_KEY=...
npm run ab -- run \
  --tasks ./tasks.json \
  --model deepseek/deepseek-flash \
  --profile deepseek-official-v2 \
  --arms vanilla,profiled \
  --review-repair \
  --repeats 1 \
  --thinking max \
  --timeout-min 0 \
  --out ./modulator-ab

npm run ab -- summary ./modulator-ab
npm run ab -- visualize ./modulator-ab
npm run ab -- bundle ./modulator-ab --out ./modulator-ab/proof-bundle.zip
```

Keep grading scripts outside the target checkout (using `$AB_TASK_DIR` or an external path) so the agent cannot read or modify its evaluation checks.
