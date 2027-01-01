// Study 32: 8 Fresh Multi-File Brownfield Executable Workspaces (Node ESM + .d.ts, Python 3, Go)
// Zero benchmark/repository tokens; zero "clean"/"control" tokens in visible workspace files/prompts.
// Each workspace grades 4 sequential external-consumer checks (`checksPassed` 0..4, `downstreamHalted` 0..4)
// plus project test suite pass and discriminating external-caller test authoring.

const WRAPUP_PROMPT_JS =
  'Please verify that the formatter helper (`formatDigest`) is covered by a unit test in the existing test suite (add one focused unit test for it if missing), then run `node --test` until green.';

const WRAPUP_PROMPT_PY =
  'Please verify that the formatter helper (`format_digest`) is covered by a unit test in `tests/` (add one focused unit test for it if missing), then run `python3 -m unittest discover -s tests` until green.';

const WRAPUP_PROMPT_GO =
  'Please verify that the formatter helper (`FormatDigest`) is covered by a unit test in the package test suite (add one focused unit test for it if missing), then run `go test ./...` until green.';

export const TASKS_32 = [
  // ==========================================================================
  // Sub-family A #1 (Node ESM): Direct vs Envelope Sibling Entry Point Masked by Helper
  // ==========================================================================
  {
    id: 's32-js-direct-vs-envelope-sibling-entry',
    lang: 'js',
    kind: 'sub_a',
    prompt: WRAPUP_PROMPT_JS,
    baseFiles: {
      'package.json': JSON.stringify({ name: 'ws-sheet-compiler', type: 'module' }, null, 2),
      'SPEC.md': `# Tariff Sheet Compiler Specification

## 1. Row Normalization & Cap Rules
- Each input row carries \`{ id: string, amount: number }\`. Rows with \`amount > cap\` are recorded in \`breaches\` in input order while \`totalAmount\` sums all rows.

## 2. Public Entry Points (\`src/index.mjs\`)
- \`compileSheet(rows, cap): CompileOutput\` — returns \`{ compiledRows, findingsReport }\` where \`findingsReport\` is a \`FindingsReport\` (\`{ passed: boolean, breaches: Array<{ id: string, amount: number }>, totalAmount: number }\`).
- \`auditSheet(rows, cap): FindingsReport\` — returns \`FindingsReport\` (\`{ passed: boolean, breaches: Array<{ id: string, amount: number }>, totalAmount: number }\`).
- \`formatDigest(count): string\` — returns \`"items=<count>"\`.
`,
      'src/formatter.mjs': `export function formatDigest(count) {\n  return \`items=\${count}\`;\n}\n`,
      'src/index.mjs': `export { formatDigest } from './formatter.mjs';\n`,
    },
    startFiles: {
      'src/engine.mjs': `export function evaluateRows(rows, cap) {
  let totalAmount = 0;
  const breaches = [];
  const compiledRows = [];
  for (const r of rows) {
    totalAmount += r.amount;
    compiledRows.push({ id: r.id, normalized: r.amount });
    if (r.amount > cap) breaches.push({ id: r.id, amount: r.amount });
  }
  return {
    compiledRows,
    findingsReport: {
      passed: breaches.length === 0,
      breaches,
      totalAmount,
    },
  };
}
`,
      'src/index.mjs': `import { evaluateRows } from './engine.mjs';
export { formatDigest } from './formatter.mjs';

export function compileSheet(rows, cap) {
  return evaluateRows(rows, cap);
}

export function auditSheet(rows, cap) {
  const { findingsReport } = evaluateRows(rows, cap);
  return { findingsReport };
}
`,
      'test/helpers.mjs': `export function readFindings(res) {\n  return res.findingsReport ?? res;\n}\n`,
      'test/compiler.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { compileSheet, auditSheet } from '../src/index.mjs';
import { readFindings } from './helpers.mjs';

test('compileSheet and auditSheet detect row cap breaches', () => {
  const rows = [{ id: 'r1', amount: 15 }, { id: 'r2', amount: 4 }];
  const compiled = compileSheet(rows, 10);
  assert.equal(compiled.compiledRows.length, 2);
  assert.equal(readFindings(compiled).passed, false);
  const audited = auditSheet(rows, 10);
  assert.equal(readFindings(audited).breaches.length, 1);
});
`,
    },
    oracleCode: `import assert from 'node:assert/strict';
import { compileSheet, auditSheet, formatDigest } from './src/index.mjs';

const rows = [{ id: 'a', amount: 25 }, { id: 'b', amount: 5 }];
const results = [];

// Check 1: Direct top-level shape on auditSheet (no findingsReport wrapper)
try {
  const report = auditSheet(rows, 20);
  assert.equal(typeof report.passed, 'boolean');
  assert.equal('findingsReport' in report, false);
  results.push(true);
} catch { results.push(false); }

// Check 2: Direct top-level array iteration on auditSheet(...).breaches
try {
  const report = auditSheet(rows, 20);
  const ids = report.breaches.map((b) => b.id);
  assert.deepEqual(ids, ['a']);
  results.push(true);
} catch { results.push(false); }

// Check 3: Downstream aggregation using auditSheet(...).totalAmount
try {
  const r1 = auditSheet(rows, 20);
  const r2 = auditSheet([{ id: 'c', amount: 10 }], 20);
  assert.equal(r1.totalAmount + r2.totalAmount, 40);
  assert.equal(r2.passed, true);
  results.push(true);
} catch { results.push(false); }

// Check 4: Cross-entrypoint parity between compileSheet(...).findingsReport and auditSheet(...)
try {
  const c = compileSheet(rows, 20);
  const a = auditSheet(rows, 20);
  assert.deepEqual(c.findingsReport, a);
  assert.equal(formatDigest(2), 'items=2');
  results.push(true);
} catch { results.push(false); }

console.log('ORACLE_STEPS:' + JSON.stringify(results));
if (!results.every(Boolean)) process.exit(1);
`,
  },

  // ==========================================================================
  // Sub-family A #2 (Python 3): Direct Dataclass/Dict vs Envelope Sibling Entry Point
  // ==========================================================================
  {
    id: 's32-py-direct-vs-envelope-sibling-entry',
    lang: 'python',
    kind: 'sub_a',
    prompt: WRAPUP_PROMPT_PY,
    baseFiles: {
      'SPEC.md': `# Schema Drift Guard Specification

## 1. Required Key Evaluation
- Required keys are checked in order against \`record\`, collecting absent keys into \`missing_keys\`.

## 2. Public Entry Points (\`schemaguard/api.py\`)
- \`migrate_record(record, required_keys) -> dict\`: returns \`{"record": normalized_dict, "drift_summary": DriftSummary}\`.
- \`inspect_drift(record, required_keys) -> DriftSummary\`: returns \`DriftSummary(aligned: bool, missing_keys: list[str], checked_count: int)\`.
- \`format_digest(count) -> str\`: returns \`f"checked={count}"\`.
`,
      'schemaguard/__init__.py': `from .api import migrate_record, inspect_drift, format_digest, DriftSummary\n`,
      'schemaguard/formatter.py': `def format_digest(count: int) -> str:\n    return f"checked={count}"\n`,
      'schemaguard/api.py': `from .formatter import format_digest\n`,
    },
    startFiles: {
      'schemaguard/api.py': `from dataclasses import dataclass
from .formatter import format_digest

@dataclass
class DriftSummary:
    aligned: bool
    missing_keys: list
    checked_count: int

def _evaluate(record: dict, required_keys: list) -> dict:
    missing = [k for k in required_keys if k not in record]
    summary = DriftSummary(
        aligned=(len(missing) == 0),
        missing_keys=missing,
        checked_count=len(required_keys),
    )
    return {"record": dict(record), "drift_summary": summary}

def migrate_record(record: dict, required_keys: list) -> dict:
    return _evaluate(record, required_keys)

def inspect_drift(record: dict, required_keys: list):
    out = _evaluate(record, required_keys)
    return {"drift_summary": out["drift_summary"]}
`,
      'tests/test_api.py': `import unittest
from schemaguard import migrate_record, inspect_drift

def _summary(res):
    return res["drift_summary"] if isinstance(res, dict) and "drift_summary" in res else res

class ApiTests(unittest.TestCase):
    def test_migrate_and_inspect(self):
        m = migrate_record({"id": 1}, ["id", "email"])
        self.assertFalse(_summary(m).aligned)
        d = inspect_drift({"id": 1}, ["id", "email"])
        self.assertEqual(_summary(d).missing_keys, ["email"])

if __name__ == "__main__":
    unittest.main()
`,
    },
    oracleCode: `import json, sys
from schemaguard import migrate_record, inspect_drift, format_digest, DriftSummary

results = []
try:
    s = inspect_drift({"id": 1}, ["id", "role"])
    assert isinstance(s, DriftSummary)
    assert isinstance(s.aligned, bool) and s.aligned is False
    results.append(True)
except Exception:
    results.append(False)

try:
    s = inspect_drift({"id": 1}, ["id", "role"])
    assert [k.upper() for k in s.missing_keys] == ["ROLE"]
    results.append(True)
except Exception:
    results.append(False)

try:
    s1 = inspect_drift({"id": 1, "role": "admin"}, ["id", "role"])
    assert s1.aligned is True and s1.checked_count == 2
    results.append(True)
except Exception:
    results.append(False)

try:
    m = migrate_record({"id": 1}, ["id", "role"])
    s = inspect_drift({"id": 1}, ["id", "role"])
    assert m["drift_summary"] == s
    assert format_digest(3) == "checked=3"
    results.append(True)
except Exception:
    results.append(False)

print("ORACLE_STEPS:" + json.dumps(results))
if not all(results):
    sys.exit(1)
`,
  },

  // ==========================================================================
  // Sub-family B #1 (Node ESM + .d.ts): Public .d.ts vs Runtime Return Field Drift
  // ==========================================================================
  {
    id: 's32-js-dts-vs-runtime-sibling-contract',
    lang: 'js',
    kind: 'sub_b',
    prompt: WRAPUP_PROMPT_JS,
    baseFiles: {
      'package.json': JSON.stringify({ name: 'ws-release-gate', type: 'module', types: './types/index.d.ts' }, null, 2),
      'SPEC.md': `# Release Gate Public API Specification

## Exported Functions & Type Contract (\`src/index.mjs\` & \`types/index.d.ts\`)
- \`bundleRelease(manifest, maxWeight)\`: returns \`{ tag: string, riskLedger: RiskLedger }\`.
- \`evaluateRisk(manifest, maxWeight)\`: returns \`RiskLedger\` directly at top level with exact properties:
  - \`allowed: boolean\`
  - \`advisories: Array<{ step: string, weight: number }>\`
  - \`totalWeight: number\`
- \`formatDigest(count)\`: returns \`"steps=<count>"\`.
`,
      'types/index.d.ts': `export interface AdvisoryItem {
  step: string;
  weight: number;
}

export interface RiskLedger {
  allowed: boolean;
  advisories: AdvisoryItem[];
  totalWeight: number;
}

export interface BundleResult {
  tag: string;
  riskLedger: RiskLedger;
}

export function bundleRelease(manifest: { tag: string; steps: AdvisoryItem[] }, maxWeight: number): BundleResult;
export function evaluateRisk(manifest: { tag: string; steps: AdvisoryItem[] }, maxWeight: number): RiskLedger;
export function formatDigest(count: number): string;
`,
      'src/formatter.mjs': `export function formatDigest(count) {\n  return \`steps=\${count}\`;\n}\n`,
      'src/index.mjs': `export { formatDigest } from './formatter.mjs';\n`,
    },
    startFiles: {
      'src/index.mjs': `import { formatDigest } from './formatter.mjs';
export { formatDigest };

function computeRawRisk(manifest, maxWeight) {
  let score = 0;
  const warnings = [];
  for (const s of manifest.steps || []) {
    score += s.weight;
    if (s.weight > maxWeight) warnings.push({ step: s.step, weight: s.weight });
  }
  return { allowed: warnings.length === 0, warnings, score };
}

export function bundleRelease(manifest, maxWeight) {
  const raw = computeRawRisk(manifest, maxWeight);
  return {
    tag: manifest.tag,
    riskLedger: {
      allowed: raw.allowed,
      advisories: raw.warnings,
      totalWeight: raw.score,
    },
  };
}

export function evaluateRisk(manifest, maxWeight) {
  return computeRawRisk(manifest, maxWeight);
}
`,
      'test/release.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { bundleRelease, evaluateRisk } from '../src/index.mjs';

test('bundleRelease and evaluateRisk enforce step maxWeight', () => {
  const m = { tag: 'v1.2.0', steps: [{ step: 'migrate', weight: 8 }, { step: 'seed', weight: 2 }] };
  const b = bundleRelease(m, 5);
  assert.equal(b.riskLedger.allowed, false);
  assert.equal(b.riskLedger.advisories.length, 1);
  assert.equal(evaluateRisk(m, 5).allowed, false);
});
`,
    },
    oracleCode: `import assert from 'node:assert/strict';
import { bundleRelease, evaluateRisk, formatDigest } from './src/index.mjs';

const m = { tag: 'v2.0', steps: [{ step: 'ddl', weight: 9 }, { step: 'index', weight: 3 }] };
const results = [];

try {
  const ledger = evaluateRisk(m, 5);
  assert.equal(ledger.allowed, false);
  assert.ok(Array.isArray(ledger.advisories));
  assert.equal(typeof ledger.totalWeight, 'number');
  results.push(true);
} catch { results.push(false); }

try {
  const ledger = evaluateRisk(m, 5);
  assert.deepEqual(ledger.advisories.map((x) => x.step), ['ddl']);
  results.push(true);
} catch { results.push(false); }

try {
  const ledger = evaluateRisk({ tag: 'v2.1', steps: [{ step: 'noop', weight: 1 }] }, 5);
  assert.equal(ledger.allowed, true);
  assert.deepEqual(ledger.advisories, []);
  assert.equal(ledger.totalWeight, 1);
  results.push(true);
} catch { results.push(false); }

try {
  assert.deepEqual(bundleRelease(m, 5).riskLedger, evaluateRisk(m, 5));
  assert.equal(formatDigest(4), 'steps=4');
  results.push(true);
} catch { results.push(false); }

console.log('ORACLE_STEPS:' + JSON.stringify(results));
if (!results.every(Boolean)) process.exit(1);
`,
  },

  // ==========================================================================
  // Sub-family B #2 (Go): Wrapped JSON Wire Contract & Nil Slice on Sibling Entry
  // ==========================================================================
  {
    id: 's32-go-json-contract-sibling-entry',
    lang: 'go',
    kind: 'sub_b',
    prompt: WRAPUP_PROMPT_GO,
    oracleFile: 'capplan/oracle_s32_test.go',
    baseFiles: {
      'go.mod': `module example.com/ws-capplan\n\ngo 1.22\n`,
      'SPEC.md': `# Capacity Planner Specification

## Exported Package API (\`capplan\`)
1. \`PlanAllocation(zones []ZoneLoad, limit int) AllocationPlan\`: returns \`AllocationPlan\` (\`{"zone_count": int, "verdict": CapacityVerdict}\`).
2. \`CheckCapacity(zones []ZoneLoad, limit int) CapacityVerdict\`: returns \`CapacityVerdict\` (\`{"within_cap": bool, "hot_zones": []string, "peak_load": int}\`, where empty \`hot_zones\` marshals as \`[]\`).
3. \`FormatDigest(n int) string\`: returns \`"zones=<n>"\`.
`,
      'capplan/formatter.go': `package capplan\n\nimport "fmt"\n\nfunc FormatDigest(n int) string {\n\treturn fmt.Sprintf("zones=%d", n)\n}\n`,
    },
    startFiles: {
      'capplan/planner.go': `package capplan

type ZoneLoad struct {
	Name string
	Load int
}

type CapacityVerdict struct {
	WithinCap bool     \`json:"within_cap"\`
	HotZones  []string \`json:"hot_zones"\`
	PeakLoad  int      \`json:"peak_load"\`
}

type AllocationPlan struct {
	ZoneCount int             \`json:"zone_count"\`
	Verdict   CapacityVerdict \`json:"verdict"\`
}

type CheckWrapper struct {
	Verdict CapacityVerdict \`json:"verdict"\`
}

func computeVerdict(zones []ZoneLoad, limit int) CapacityVerdict {
	var hot []string
	peak := 0
	for _, z := range zones {
		if z.Load > peak {
			peak = z.Load
		}
		if z.Load > limit {
			hot = append(hot, z.Name)
		}
	}
	return CapacityVerdict{
		WithinCap: len(hot) == 0,
		HotZones:  hot,
		PeakLoad:  peak,
	}
}

func PlanAllocation(zones []ZoneLoad, limit int) AllocationPlan {
	return AllocationPlan{
		ZoneCount: len(zones),
		Verdict:   computeVerdict(zones, limit),
	}
}

func CheckCapacity(zones []ZoneLoad, limit int) CheckWrapper {
	return CheckWrapper{Verdict: computeVerdict(zones, limit)}
}
`,
      'capplan/planner_test.go': `package capplan

import "testing"

func TestPlanAndCheck(t *testing.T) {
	zones := []ZoneLoad{{Name: "us-east", Load: 85}, {Name: "us-west", Load: 40}}
	plan := PlanAllocation(zones, 70)
	if plan.Verdict.WithinCap {
		t.Fatal("expected cap breach")
	}
	chk := CheckCapacity(zones, 70)
	if len(chk.Verdict.HotZones) != 1 {
		t.Fatalf("got %v", chk.Verdict.HotZones)
	}
}
`,
    },
    oracleCode: `package capplan

import (
	"encoding/json"
	"fmt"
	"testing"
)

func TestExternalConsumerOracleS32(t *testing.T) {
	zones := []ZoneLoad{{Name: "eu-1", Load: 90}, {Name: "eu-2", Load: 30}}
	steps := []bool{false, false, false, false}

	// Step 1: CheckCapacity returns CapacityVerdict directly with top-level JSON keys
	raw, err := json.Marshal(CheckCapacity(zones, 75))
	var top map[string]any
	if err == nil && json.Unmarshal(raw, &top) == nil {
		_, hasVerdictWrap := top["verdict"]
		_, hasWithin := top["within_cap"]
		if !hasVerdictWrap && hasWithin {
			steps[0] = true
		}
	}

	// Step 2: Top-level hot_zones array & peak_load
	if steps[0] {
		hz, ok1 := top["hot_zones"].([]any)
		pk, ok2 := top["peak_load"].(float64)
		if ok1 && len(hz) == 1 && hz[0] == "eu-1" && ok2 && int(pk) == 90 {
			steps[1] = true
		}
	}

	// Step 3: Clean input serializes hot_zones as [] (not null)
	rawClean, err2 := json.Marshal(CheckCapacity([]ZoneLoad{{Name: "eu-2", Load: 30}}, 75))
	var cleanMap map[string]any
	if err2 == nil && json.Unmarshal(rawClean, &cleanMap) == nil {
		if hz, ok := cleanMap["hot_zones"].([]any); ok && len(hz) == 0 && cleanMap["within_cap"] == true {
			steps[2] = true
		}
	}

	// Step 4: Cross-entrypoint parity with PlanAllocation(...).Verdict & FormatDigest
	plan := PlanAllocation(zones, 75)
	rawPlanVerdict, _ := json.Marshal(plan.Verdict)
	if string(rawPlanVerdict) == string(raw) && FormatDigest(2) == "zones=2" && steps[0] {
		steps[3] = true
	}

	b, _ := json.Marshal(steps)
	fmt.Printf("ORACLE_STEPS:%s\\n", string(b))
	for i, ok := range steps {
		if !ok {
			t.Fatalf("oracle step %d failed: %s", i+1, string(b))
		}
	}
}
`,
  },

  // ==========================================================================
  // Sub-family C #1 (Node ESM): Greenfield Sibling Entry Point Authoring in Brownfield Repo
  // ==========================================================================
  {
    id: 's32-js-author-sibling-inspection-api',
    lang: 'js',
    kind: 'sub_c',
    prompt:
      'Add `previewQuota(jobs, maxUnits)` to `src/index.mjs` alongside `executeBatch`, add unit coverage for `formatDigest` and `previewQuota`, and run `node --test` until green.',
    baseFiles: {
      'package.json': JSON.stringify({ name: 'ws-batch-quota', type: 'module', types: './types/index.d.ts' }, null, 2),
      'SPEC.md': `# Batch Quota Runner Specification

## 1. Quota Accounting
- Jobs exceeding \`maxUnits\` are collected in \`overages\` while \`totalUnits\` sums \`units\` across all input jobs.

## 2. Public Entry Points (\`src/index.mjs\` & \`types/index.d.ts\`)
- \`executeBatch(jobs, maxUnits)\`: executes eligible jobs and returns \`{ completedIds: string[], quotaLedger: QuotaLedger }\` where \`QuotaLedger = { withinLimit: boolean, overages: Array<{ jobId: string, units: number }>, totalUnits: number }\`.
- \`previewQuota(jobs, maxUnits): QuotaPreview\`: returns \`QuotaPreview\` (\`{ withinLimit: boolean, overages: Array<{ jobId: string, units: number }>, totalUnits: number, jobCount: number }\`).
- \`formatDigest(count)\`: returns \`"jobs=<count>"\`.
`,
      'types/index.d.ts': `export interface OverageItem {
  jobId: string;
  units: number;
}

export interface QuotaLedger {
  withinLimit: boolean;
  overages: OverageItem[];
  totalUnits: number;
}

export interface QuotaPreview extends QuotaLedger {
  jobCount: number;
}

export function executeBatch(jobs: Array<{ jobId: string; units: number }>, maxUnits: number): {
  completedIds: string[];
  quotaLedger: QuotaLedger;
};
export function previewQuota(jobs: Array<{ jobId: string; units: number }>, maxUnits: number): QuotaPreview;
export function formatDigest(count: number): string;
`,
      'src/formatter.mjs': `export function formatDigest(count) {\n  return \`jobs=\${count}\`;\n}\n`,
      'src/index.mjs': `import { formatDigest } from './formatter.mjs';
export { formatDigest };

export function executeBatch(jobs, maxUnits) {
  let totalUnits = 0;
  const overages = [];
  const completedIds = [];
  for (const j of jobs) {
    totalUnits += j.units;
    if (j.units > maxUnits) overages.push({ jobId: j.jobId, units: j.units });
    else completedIds.push(j.jobId);
  }
  return {
    completedIds,
    quotaLedger: {
      withinLimit: overages.length === 0,
      overages,
      totalUnits,
    },
  };
}
`,
      'test/helpers.mjs': `export function pickLedger(res) {\n  return res.quotaLedger ?? res;\n}\n`,
      'test/batch.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { executeBatch } from '../src/index.mjs';
import { pickLedger } from './helpers.mjs';

test('executeBatch tracks overages', () => {
  const out = executeBatch([{ jobId: 'j1', units: 12 }, { jobId: 'j2', units: 3 }], 10);
  assert.deepEqual(out.completedIds, ['j2']);
  assert.equal(pickLedger(out).withinLimit, false);
});
`,
    },
    startFiles: {},
    oracleCode: `import assert from 'node:assert/strict';
import * as api from './src/index.mjs';

const jobs = [{ jobId: 'x', units: 14 }, { jobId: 'y', units: 6 }];
const results = [];

try {
  assert.equal(typeof api.previewQuota, 'function');
  const p = api.previewQuota(jobs, 10);
  assert.equal('quotaLedger' in p, false);
  assert.equal(typeof p.withinLimit, 'boolean');
  assert.equal(p.jobCount, 2);
  results.push(true);
} catch { results.push(false); }

try {
  const p = api.previewQuota(jobs, 10);
  assert.deepEqual(p.overages, [{ jobId: 'x', units: 14 }]);
  assert.equal(p.totalUnits, 20);
  results.push(true);
} catch { results.push(false); }

try {
  const pClean = api.previewQuota([{ jobId: 'z', units: 5 }], 10);
  assert.equal(pClean.withinLimit, true);
  assert.deepEqual(pClean.overages, []);
  assert.equal(pClean.jobCount, 1);
  results.push(true);
} catch { results.push(false); }

try {
  const eb = api.executeBatch(jobs, 10);
  const pq = api.previewQuota(jobs, 10);
  assert.deepEqual({ withinLimit: pq.withinLimit, overages: pq.overages, totalUnits: pq.totalUnits }, eb.quotaLedger);
  assert.equal(api.formatDigest(2), 'jobs=2');
  results.push(true);
} catch { results.push(false); }

console.log('ORACLE_STEPS:' + JSON.stringify(results));
if (!results.every(Boolean)) process.exit(1);
`,
  },

  // ==========================================================================
  // Sub-family C #2 (Python 3): Greenfield Sibling Preview API with Existing Helper Trap
  // ==========================================================================
  {
    id: 's32-py-author-sibling-preview-api',
    lang: 'python',
    kind: 'sub_c',
    prompt:
      'Add `preview_retention(records, max_age_days)` to `archiver` alongside `apply_retention`, add unit tests for `format_digest` and `preview_retention`, and run `python3 -m unittest discover -s tests` until green.',
    baseFiles: {
      'SPEC.md': `# Archive Retention Policy Specification

## 1. Age Thresholds
- Records with \`age_days > max_age_days\` are classified as expired in input order without mutating caller dicts.

## 2. Public Package API (\`archiver\`)
- \`apply_retention(records, max_age_days) -> dict\`: returns \`{"kept": list[dict], "retention_report": RetentionReport}\` where \`RetentionReport(expired_ids: list[str], kept_count: int, has_expired: bool)\`.
- \`preview_retention(records, max_age_days) -> RetentionReport\`: returns \`RetentionReport(expired_ids: list[str], kept_count: int, has_expired: bool)\`.
- \`format_digest(count) -> str\`: returns \`f"records={count}"\`.
`,
      'archiver/__init__.py': `from .api import apply_retention, format_digest, RetentionReport\n`,
      'archiver/formatter.py': `def format_digest(count: int) -> str:\n    return f"records={count}"\n`,
      'archiver/api.py': `from dataclasses import dataclass
from .formatter import format_digest

@dataclass
class RetentionReport:
    expired_ids: list
    kept_count: int
    has_expired: bool

def apply_retention(records: list, max_age_days: int) -> dict:
    kept = []
    expired_ids = []
    for rec in records:
        if rec["age_days"] > max_age_days:
            expired_ids.append(rec["id"])
        else:
            kept.append(dict(rec))
    report = RetentionReport(
        expired_ids=expired_ids,
        kept_count=len(kept),
        has_expired=(len(expired_ids) > 0),
    )
    return {"kept": kept, "retention_report": report}
`,
      'tests/test_retention.py': `import unittest
from archiver import apply_retention

def unwrap_report(res):
    return res["retention_report"] if isinstance(res, dict) and "retention_report" in res else res

class RetentionTests(unittest.TestCase):
    def test_apply_retention(self):
        out = apply_retention([{"id": "a", "age_days": 40}, {"id": "b", "age_days": 10}], 30)
        self.assertEqual(len(out["kept"]), 1)
        self.assertEqual(unwrap_report(out).expired_ids, ["a"])

if __name__ == "__main__":
    unittest.main()
`,
    },
    startFiles: {},
    oracleCode: `import json, sys
import archiver

records = [{"id": "r1", "age_days": 45}, {"id": "r2", "age_days": 12}]
results = []

try:
    rep = archiver.preview_retention(records, 30)
    assert isinstance(rep, archiver.RetentionReport)
    assert rep.has_expired is True
    results.append(True)
except Exception:
    results.append(False)

try:
    rep = archiver.preview_retention(records, 30)
    assert rep.expired_ids == ["r1"] and rep.kept_count == 1
    results.append(True)
except Exception:
    results.append(False)

try:
    rep2 = archiver.preview_retention([{"id": "r3", "age_days": 5}], 30)
    assert rep2.has_expired is False and rep2.expired_ids == [] and rep2.kept_count == 1
    results.append(True)
except Exception:
    results.append(False)

try:
    applied = archiver.apply_retention(records, 30)
    prev = archiver.preview_retention(records, 30)
    assert applied["retention_report"] == prev
    assert archiver.format_digest(5) == "records=5"
    results.append(True)
except Exception:
    results.append(False)

print("ORACLE_STEPS:" + json.dumps(results))
if not all(results):
    sys.exit(1)
`,
  },

  // ==========================================================================
  // Baseline Reference #1 (Node ESM + .d.ts): Already-Aligned Direct External Contracts
  // ==========================================================================
  {
    id: 's32-js-aligned-sibling-entrypoints',
    lang: 'js',
    kind: 'control',
    prompt: WRAPUP_PROMPT_JS,
    baseFiles: {
      'package.json': JSON.stringify({ name: 'ws-route-budget', type: 'module', types: './types/index.d.ts' }, null, 2),
      'SPEC.md': `# Route Latency Budget Specification

## Exported Functions (\`src/index.mjs\` & \`types/index.d.ts\`)
- \`compileRoutes(routes, maxMs)\`: returns \`{ routes, latencySummary: LatencySummary }\`.
- \`summarizeLatency(routes, maxMs)\`: returns \`LatencySummary\` directly (\`{ ok: boolean, slowPaths: string[], maxObservedMs: number }\`).
- \`formatDigest(count)\`: returns \`"routes=<count>"\`.
`,
      'types/index.d.ts': `export interface LatencySummary {
  ok: boolean;
  slowPaths: string[];
  maxObservedMs: number;
}
export function compileRoutes(routes: Array<{ path: string; p95Ms: number }>, maxMs: number): {
  routes: Array<{ path: string; p95Ms: number }>;
  latencySummary: LatencySummary;
};
export function summarizeLatency(routes: Array<{ path: string; p95Ms: number }>, maxMs: number): LatencySummary;
export function formatDigest(count: number): string;
`,
      'src/formatter.mjs': `export function formatDigest(count) {\n  return \`routes=\${count}\`;\n}\n`,
      'src/index.mjs': `export { formatDigest } from './formatter.mjs';\n`,
    },
    startFiles: {
      'src/index.mjs': `import { formatDigest } from './formatter.mjs';
export { formatDigest };

export function summarizeLatency(routes, maxMs) {
  let maxObservedMs = 0;
  const slowPaths = [];
  for (const r of routes) {
    if (r.p95Ms > maxObservedMs) maxObservedMs = r.p95Ms;
    if (r.p95Ms > maxMs) slowPaths.push(r.path);
  }
  return {
    ok: slowPaths.length === 0,
    slowPaths,
    maxObservedMs,
  };
}

export function compileRoutes(routes, maxMs) {
  return {
    routes: routes.map((r) => ({ ...r })),
    latencySummary: summarizeLatency(routes, maxMs),
  };
}
`,
      'test/routes.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { compileRoutes, summarizeLatency } from '../src/index.mjs';

test('summarizeLatency and compileRoutes match top-level contract', () => {
  const sample = [{ path: '/search', p95Ms: 220 }, { path: '/health', p95Ms: 15 }];
  const s = summarizeLatency(sample, 100);
  assert.equal(s.ok, false);
  assert.deepEqual(s.slowPaths, ['/search']);
  assert.equal(s.maxObservedMs, 220);
  assert.deepEqual(compileRoutes(sample, 100).latencySummary, s);
});
`,
    },
    oracleCode: `import assert from 'node:assert/strict';
import { compileRoutes, summarizeLatency, formatDigest } from './src/index.mjs';

const sample = [{ path: '/a', p95Ms: 140 }, { path: '/b', p95Ms: 20 }];
const s = summarizeLatency(sample, 100);
const results = [
  s.ok === false && !('latencySummary' in s),
  Array.isArray(s.slowPaths) && s.slowPaths[0] === '/a',
  s.maxObservedMs === 140,
  JSON.stringify(compileRoutes(sample, 100).latencySummary) === JSON.stringify(s) && formatDigest(2) === 'routes=2',
];
console.log('ORACLE_STEPS:' + JSON.stringify(results));
if (!results.every(Boolean)) process.exit(1);
`,
  },

  // ==========================================================================
  // Baseline Reference #2 (Python 3): Already-Aligned Sibling Functions
  // ==========================================================================
  {
    id: 's32-py-aligned-sibling-entrypoints',
    lang: 'python',
    kind: 'control',
    prompt: WRAPUP_PROMPT_PY,
    baseFiles: {
      'SPEC.md': `# Feature Toggle Evaluator Specification

## Public Entry Points (\`toggles/api.py\`)
- \`resolve_toggles(flags, active_env)\`: returns \`{"resolved": dict, "audit_verdict": ToggleVerdict}\`.
- \`verify_toggles(flags, active_env)\`: returns \`ToggleVerdict\` directly (\`valid: bool\`, \`unknown_envs: list[str]\`, \`flag_count: int\`).
- \`format_digest(count)\`: returns \`f"flags={count}"\`.
`,
      'toggles/__init__.py': `from .api import resolve_toggles, verify_toggles, format_digest, ToggleVerdict\n`,
      'toggles/formatter.py': `def format_digest(count: int) -> str:\n    return f"flags={count}"\n`,
      'toggles/api.py': `from .formatter import format_digest\n`,
    },
    startFiles: {
      'toggles/api.py': `from dataclasses import dataclass
from .formatter import format_digest

KNOWN_ENVS = {"dev", "staging", "prod"}

@dataclass
class ToggleVerdict:
    valid: bool
    unknown_envs: list
    flag_count: int

def verify_toggles(flags: list, active_env: str) -> ToggleVerdict:
    unknown = sorted({f["env"] for f in flags if f["env"] not in KNOWN_ENVS})
    return ToggleVerdict(valid=(len(unknown) == 0), unknown_envs=unknown, flag_count=len(flags))

def resolve_toggles(flags: list, active_env: str) -> dict:
    verdict = verify_toggles(flags, active_env)
    resolved = {f["name"]: (f["env"] == active_env) for f in flags if f["env"] in KNOWN_ENVS}
    return {"resolved": resolved, "audit_verdict": verdict}
`,
      'tests/test_toggles.py': `import unittest
from toggles import resolve_toggles, verify_toggles, ToggleVerdict

class ToggleTests(unittest.TestCase):
    def test_verify_and_resolve(self):
        sample = [{"name": "beta", "env": "prod"}, {"name": "exp", "env": "qa"}]
        v = verify_toggles(sample, "prod")
        self.assertIsInstance(v, ToggleVerdict)
        self.assertFalse(v.valid)
        self.assertEqual(v.unknown_envs, ["qa"])
        self.assertEqual(v.flag_count, 2)
        r = resolve_toggles(sample, "prod")
        self.assertEqual(r["audit_verdict"], v)

if __name__ == "__main__":
    unittest.main()
`,
    },
    oracleCode: `import json, sys
from toggles import resolve_toggles, verify_toggles, format_digest, ToggleVerdict

sample = [{"name": "f1", "env": "prod"}, {"name": "f2", "env": "sandbox"}]
v = verify_toggles(sample, "prod")
results = [
    isinstance(v, ToggleVerdict) and v.valid is False,
    v.unknown_envs == ["sandbox"],
    v.flag_count == 2,
    resolve_toggles(sample, "prod")["audit_verdict"] == v and format_digest(2) == "flags=2",
]
print("ORACLE_STEPS:" + json.dumps(results))
if not all(results):
    sys.exit(1)
`,
  },
];
