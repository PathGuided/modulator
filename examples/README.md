# Public Demonstrations (`examples/`)

This directory contains our reproducible large-repository demonstration of `@pathguided/pi-modulator` on a real-world brownfield codebase.

## PostgreSQL 17 Native SQL:2011 System-Versioned Temporal Tables (`pg17-sysver/`)

- **[`pg17-sysver/README.md`](pg17-sysver/README.md)** — Full write-up, live defect forensics, and 3-command local reproduction instructions for implementing native SQL:2011 System-Versioned Temporal Tables in **PostgreSQL 17.12** (`REL_17_STABLE`, commit `74523aec0df9fa0bbe53d421fa5d56ea7fda0cf7`, ~1.7M LOC C) with `deepseek/deepseek-flash` (`--thinking max`).
- **Live interactive report:** **[https://pathguided.github.io/pi-modulator/pg17-sysver/](https://pathguided.github.io/pi-modulator/pg17-sysver/)**
- **Result (`n=1` demonstration):**
  - `vanilla` (stock Pi): **26/28 FAIL** — 2 production C crashes (TOAST >8 KB write crash on companion history table `H` and `LATERAL` outer `Var` `XX000` planner crash) plus 7 additional live-verified defects including audit-history tampering via views (`$1.82`).
  - `profiled` (`deepseek-official-v2`, Build → Review → Repair): **28/28 PASS** — 0 defects where Vanilla passes, 3 additional real C bugs caught and fixed in fresh-context Review → Repair (`$2.67` total).
- **Included artifacts:**
  - [`pg17-sysver/spec.md`](pg17-sysver/spec.md) — Exact 15 KB Hard Shell specification both arms received.
  - [`pg17-sysver/grader/check.mjs`](pg17-sysver/grader/check.mjs) & [`pg17-sysver/grader/hidden.sql`](pg17-sysver/grader/hidden.sql) — Portable external 28-check `--enable-cassert` grader.
  - [`pg17-sysver/artifacts/vanilla.patch`](pg17-sysver/artifacts/vanilla.patch), [`pg17-sysver/artifacts/profiled.patch`](pg17-sysver/artifacts/profiled.patch), [`pg17-sysver/artifacts/summary.json`](pg17-sysver/artifacts/summary.json), [`vanilla-check-report.json`](pg17-sysver/artifacts/vanilla-check-report.json), and [`profiled-check-report.json`](pg17-sysver/artifacts/profiled-check-report.json).
  - Full scrubbed JSONL transcripts & offline bundle at [GitHub Release `proof-pg17-sysver-v1`](https://github.com/PathGuided/pi-modulator/releases/tag/proof-pg17-sysver-v1).
- For the broader multi-repo, multi-model research study across 28 sealed production scenarios, see **[https://pathguided.com/reports/workhorses](https://pathguided.com/reports/workhorses)**.

## Running `scripts/ab.mjs` on Your Own Repository

Point `npm run ab` at any Git repository with a `tasks.json` manifest:

```json
{
  "tasks": [
    {
      "name": "my-feature",
      "repo": "/path/to/target-repo",
      "spec": "/path/to/target-repo/spec.md",
      "prompt": "Implement every requirement in spec.md cleanly and verify all tests pass.",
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

Keep grading scripts outside the target repository (referenced via `$AB_TASK_DIR` or an absolute path outside the checkout) so the agent cannot inspect or modify its own grader.
