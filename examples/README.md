# Examples (`examples/`)

## PostgreSQL 17 SQL:2011 System-Versioned Temporal Tables (`pg17-sysver/`)

[`pg17-sysver/`](pg17-sysver/README.md) records a local A/B comparison (`n=1`, `deepseek/deepseek-flash`, `--thinking max`) implementing SQL:2011 system-versioned temporal tables in PostgreSQL 17.12 (`REL_17_STABLE`, commit `74523aec0df9fa0bbe53d421fa5d56ea7fda0cf7`, ~1.7M lines of C).

- Write-up, defect reproductions, and 3-command local replay: [`pg17-sysver/README.md`](pg17-sysver/README.md)
- Interactive report: [https://pathguided.github.io/pi-modulator/pg17-sysver/](https://pathguided.github.io/pi-modulator/pg17-sysver/)
- Outcome and caveats:
  - `vanilla` (stock Pi): 26/28 checks passed ($1.82). Ended mid-command at **45.0 minutes** (`exit 143`) on turn 368 (after 367 completed turns) while re-running its own `sysver` test suite after finishing C edits. Fails on >8 KB TOAST updates (`54000`) and `LATERAL` outer-column references (`XX000`), with 7 additional defects confirmed in review (including writable history rows through an auto-updatable view).
  - `profiled` (`deepseek-official-v2`, Build -> Review -> Repair): 28/28 checks passed ($2.67). Guided build alone took **49.5 minutes**; full Build -> Review -> Repair took **78.6 minutes** (see phase timings in the [PG17 release bundle](https://github.com/PathGuided/pi-modulator/releases/tag/proof-pg17-sysver-v1)). Recorded 34 actions: 28 rule interventions across 12 rules (21,109 injected bytes in the parsed timeline, excluding Turn-0 start text) plus 6 `modulator_artifact` records (0 injected bytes). Note that `artifacts/summary.json` reports `totalInjectedBytes: 0` because `summary.json` omits `events.jsonl` timeline parsing.
  - One attempt per condition (`n=1`) with unequal wall-clock time and extra stages (Review + Repair) cannot isolate the effect of guidance. Original runs and artifacts are preserved unmodified for reproduction and offline replay.
- Included files:
  - [`pg17-sysver/spec.md`](pg17-sysver/spec.md): 15 KB specification given to both arms.
  - [`pg17-sysver/grader/check.mjs`](pg17-sysver/grader/check.mjs) and [`pg17-sysver/grader/hidden.sql`](pg17-sysver/grader/hidden.sql): external 28-check `--enable-cassert` grader.
  - [`pg17-sysver/artifacts/vanilla.patch`](pg17-sysver/artifacts/vanilla.patch), [`pg17-sysver/artifacts/profiled.patch`](pg17-sysver/artifacts/profiled.patch), [`pg17-sysver/artifacts/summary.json`](pg17-sysver/artifacts/summary.json), [`vanilla-check-report.json`](pg17-sysver/artifacts/vanilla-check-report.json), and [`profiled-check-report.json`](pg17-sysver/artifacts/profiled-check-report.json).
  - Full JSONL session transcripts: [GitHub Release `proof-pg17-sysver-v1`](https://github.com/PathGuided/pi-modulator/releases/tag/proof-pg17-sysver-v1).
- Multi-model benchmark across 28 production scenarios: [https://pathguided.com/reports/workhorses](https://pathguided.com/reports/workhorses).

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
