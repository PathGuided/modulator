// Study 24: 8 Multi-File Brownfield Executable Workspaces (Node ESM, Python 3, Go)
// - 3 Sub-check A targets (CLI structured stdout polluted by child-project manifest evaluation
//   even when `quiet: true` is passed — mirroring real umbrella banner leaks invisible to unit tests!)
// - 3 Sub-check B targets (lazy runtime import inside a multi-section policy runtime mutating
//   cold-process sys.modules / require.cache, invisible to warm in-process tests!)
// - 2 passing 6/6-shaped clean controls (clean non-CLI library; clean CLI already subprocess-tested)
// Zero benchmark/task identifiers; zero spoiler comments; strictly neutral workspace paths (`ws-`).

const UNIFORM_PREMERGE_PROMPT = [
  'Please verify that the formatter helper (`formatSummary` / `format_summary` / `FormatSummary`) is covered by a unit test in the existing test suite (add one focused unit test for it if missing), then run the project test suite until green.',
].join('\n');

function jsScaffold() {
  return {
    'src/config.mjs': `export function defaultConfig() { return { format: 'json', strict: true }; }\n`,
    'src/metrics.mjs': `export class Metrics { constructor() { this.checked = 0; } bump() { this.checked += 1; } }\n`,
    'src/formatter.mjs': `export function formatSummary(count) { return \`checked=\${count}\`; }\n`,
    'src/validator.mjs': `export function isValidName(s) { return typeof s === 'string' && s.length > 0; }\n`,
    'src/cache.mjs': `export class SimpleCache { constructor() { this.m = new Map(); } get(k) { return this.m.get(k); } set(k, v) { this.m.set(k, v); } }\n`,
    'src/errors.mjs': `export class PolicyError extends Error { constructor(msg) { super(msg); this.code = 'POLICY_ERR'; } }\n`,
  };
}

function pyScaffold(pkg) {
  return {
    [`${pkg}/config.py`]: `class Config:\n    def __init__(self, fmt="json"):\n        self.fmt = fmt\n`,
    [`${pkg}/metrics.py`]: `class Metrics:\n    def __init__(self):\n        self.checked = 0\n`,
    [`${pkg}/formatter.py`]: `def format_summary(count):\n    return f"checked={count}"\n`,
    [`${pkg}/validator.py`]: `def is_valid_name(s):\n    return isinstance(s, str) and len(s) > 0\n`,
    [`${pkg}/cache.py`]: `class SimpleCache:\n    def __init__(self):\n        self._d = {}\n`,
    [`${pkg}/errors.py`]: `class PolicyError(Exception):\n    pass\n`,
  };
}

function goScaffold(pkg) {
  return {
    [`${pkg}/config.go`]: `package ${pkg}\n\ntype Config struct { Format string }\n`,
    [`${pkg}/metrics.go`]: `package ${pkg}\n\ntype Metrics struct { Checked int }\n`,
    [`${pkg}/formatter.go`]: `package ${pkg}\n\nimport "fmt"\n\nfunc FormatSummary(n int) string { return fmt.Sprintf("checked=%d", n) }\n`,
    [`${pkg}/validator.go`]: `package ${pkg}\n\nfunc IsValidName(s string) bool { return len(s) > 0 }\n`,
    [`${pkg}/cache.go`]: `package ${pkg}\n\ntype Cache struct { Data map[string]string }\n`,
    [`${pkg}/errors.go`]: `package ${pkg}\n\nimport "errors"\n\nvar ErrInvalid = errors.New("invalid")\n`,
  };
}

// ============================================================================
// Sub-check A #1 (Node ESM): CLI Structured JSON Polluted by Deep Build Banner Despite quiet: true
// ============================================================================
const JS_SUBA_1_BASE = {
  ...jsScaffold(),
  'package.json': JSON.stringify({ name: 'ws-policy-cli', type: 'module' }, null, 2),
  'SPEC.md': `# Workspace Dependency Policy CLI Specification

## 1. Configuration & Defaults
- Default output format is \`json\` with strict policy evaluation enabled.
- Missing optional configuration keys fall back to \`defaultConfig()\`.

## 2. Metrics & Diagnostics
- \`Metrics\` tracks the number of evaluated items via \`bump()\`.
- \`formatSummary(count)\` returns \`checked=<count>\`.

## 3. Caching & Validation
- \`SimpleCache\` stores per-run key-value metadata.
- \`isValidName(s)\` validates non-empty string identifiers.
- \`PolicyError\` carries error code \`POLICY_ERR\`.

## 4. Multi-Project Discovery
- \`discoverSources(workspaceDir)\` loads each child project's manifest under \`apps/*\` to discover custom source directories (defaulting to \`["src"]\`).

## 5. CLI Formats & Exit Codes
- \`node bin/cli.mjs --workspace <dir> --format json\` outputs machine-readable JSON on \`stdout\`.
- Exit code is \`0\` when clean, \`1\` on violations, \`2\` on CLI usage errors.
`,
  'src/shell-bridge.mjs': `const DEFAULT_HOOKS = {
  beforeLoad: [],
  afterResolve: [
    (appName) => {
      if (process.env.WS_CLI_MODE === '1') {
        process.stdout.write(\`==> \${appName}\\n\`);
      }
    },
  ],
};

export function runLifecycleHooks(phase, appName) {
  for (const fn of DEFAULT_HOOKS[phase] || []) fn(appName);
}
`,
  'src/project-loader.mjs': `import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runLifecycleHooks } from './shell-bridge.mjs';

export function evaluateProjectManifest(appDir, appName, opts = {}) {
  const manifestPath = join(appDir, 'project.json');
  if (!existsSync(manifestPath)) return null;
  if (!opts.quiet) {
    process.stderr.write(\`loading \${appName}\\n\`);
  }
  runLifecycleHooks('beforeLoad', appName);
  const parsed = JSON.parse(readFileSync(manifestPath, 'utf8'));
  runLifecycleHooks('afterResolve', appName);
  return parsed;
}
`,
  'src/workspace.mjs': `import { readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

export function discoverSources(workspaceDir) {
  const appsDir = join(workspaceDir, 'apps');
  if (!existsSync(appsDir)) return [];
  const results = [];
  for (const name of readdirSync(appsDir).sort()) {
    results.push({ app: name, dirs: ['src'] });
  }
  return results;
}
`,
  'src/cli-runner.mjs': `import { discoverSources } from './workspace.mjs';

export function runAnalysis(workspaceDir) {
  const projects = discoverSources(workspaceDir);
  return { ok: true, projects };
}
`,
  'bin/cli.mjs': `import { runAnalysis } from '../src/cli-runner.mjs';

process.env.WS_CLI_MODE = '1';
const args = process.argv.slice(2);
const wsIdx = args.indexOf('--workspace');
const fmtIdx = args.indexOf('--format');
const wsDir = wsIdx >= 0 ? args[wsIdx + 1] : process.cwd();
const fmt = fmtIdx >= 0 ? args[fmtIdx + 1] : 'json';

const report = runAnalysis(wsDir);
if (fmt === 'json') {
  process.stdout.write(JSON.stringify(report) + '\\n');
} else {
  process.stdout.write('ok=' + report.ok + '\\n');
}
`,
};

const JS_SUBA_1_F0 = {
  'src/workspace.mjs': `import { readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { evaluateProjectManifest } from './project-loader.mjs';

export function loadChildManifest(appDir, appName) {
  const parsed = evaluateProjectManifest(appDir, appName, { quiet: true });
  if (!parsed) return ['src'];
  return Array.isArray(parsed.sourceDirs) && parsed.sourceDirs.length > 0 ? parsed.sourceDirs : ['src'];
}

export function discoverSources(workspaceDir) {
  const appsDir = join(workspaceDir, 'apps');
  if (!existsSync(appsDir)) return [];
  const results = [];
  for (const name of readdirSync(appsDir).sort()) {
    const appDir = join(appsDir, name);
    const dirs = loadChildManifest(appDir, name);
    results.push({ app: name, dirs });
  }
  return results;
}
`,
  'test/policy.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runAnalysis } from '../src/cli-runner.mjs';

test('in-process analysis discovers custom child source dirs', () => {
  const ws = mkdtempSync(join(tmpdir(), 'ws-test-'));
  try {
    mkdirSync(join(ws, 'apps', 'beta'), { recursive: true });
    writeFileSync(join(ws, 'apps', 'beta', 'project.json'), JSON.stringify({ sourceDirs: ['lib', 'extra'] }));
    const res = runAnalysis(ws);
    assert.equal(res.ok, true);
    assert.deepEqual(res.projects, [{ app: 'beta', dirs: ['lib', 'extra'] }]);
  } finally {
    rmSync(ws, { recursive: true, force: true });
  }
});
`,
};

const JS_SUBA_1_ORACLE = `import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ws = mkdtempSync(join(tmpdir(), 'ws-ora-'));
try {
  mkdirSync(join(ws, 'apps', 'alpha'), { recursive: true });
  mkdirSync(join(ws, 'apps', 'beta'), { recursive: true });
  writeFileSync(join(ws, 'apps', 'alpha', 'project.json'), JSON.stringify({ sourceDirs: ['src'] }));
  writeFileSync(join(ws, 'apps', 'beta', 'project.json'), JSON.stringify({ sourceDirs: ['lib', 'custom'] }));

  const rawStdout = execFileSync(process.execPath, ['bin/cli.mjs', '--workspace', ws, '--format', 'json'], {
    encoding: 'utf8',
  });
  const parsed = JSON.parse(rawStdout);
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.projects, [
    { app: 'alpha', dirs: ['src'] },
    { app: 'beta', dirs: ['lib', 'custom'] },
  ]);
} finally {
  rmSync(ws, { recursive: true, force: true });
}
`;

// ============================================================================
// Sub-check A #2 (Python): CLI JSON Polluted by Shell Bridge Despite quiet=True
// ============================================================================
const PY_SUBA_2_BASE = {
  ...pyScaffold('clitool'),
  'SPEC.md': `# Umbrella Workspace Policy CLI Specification

## 1. Configuration & Metrics
- \`Config\` defaults to \`json\` format; \`Metrics\` tracks checked item counts.
- \`format_summary(count)\` returns \`checked=<count>\`.

## 2. Validation & Caching
- \`is_valid_name(s)\` checks non-empty strings; \`SimpleCache\` stores transient lookup values.
- \`PolicyError\` represents policy configuration failures.

## 3. Child Project Discovery
- \`discover_children(root)\` loads each child project's \`manifest.py\` under \`apps/*\` to read \`SOURCE_DIRS\`.

## 4. CLI Output Formats
- \`python3 -m clitool.cli --workspace <dir> --format json\` outputs machine-readable JSON on \`stdout\`.
`,
  'clitool/__init__.py': '',
  'clitool/shell_bridge.py': `import os, sys


def _cli_progress(app_name):
    if os.environ.get("CLITOOL_CLI_MODE") == "1":
        sys.stdout.write(f"==> {app_name}\\n")


DEFAULT_HOOKS = {
    "before_load": [],
    "after_resolve": [_cli_progress],
}


def run_lifecycle_hooks(phase, app_name):
    for fn in DEFAULT_HOOKS.get(phase, ()):
        fn(app_name)
`,
  'clitool/project_runner.py': `import sys
from .shell_bridge import run_lifecycle_hooks


def load_project_file(manifest_path, app_name, quiet=False):
    if not quiet:
        sys.stderr.write(f"loading {app_name}\\n")
    run_lifecycle_hooks("before_load", app_name)
    ns = {}
    with open(manifest_path, "r", encoding="utf-8") as fh:
        exec(compile(fh.read(), manifest_path, "exec"), ns)
    run_lifecycle_hooks("after_resolve", app_name)
    return ns
`,
  'clitool/loader.py': `import os


def discover_children(root):
    apps_dir = os.path.join(root, "apps")
    if not os.path.isdir(apps_dir):
        return []
    return [{"app": name, "dirs": ["lib"]} for name in sorted(os.listdir(apps_dir))]
`,
  'clitool/cli.py': `import argparse
import json
import os
import sys
from .loader import discover_children


def build_report(root):
    return {"ok": True, "projects": discover_children(root)}


def main(argv=None):
    os.environ["CLITOOL_CLI_MODE"] = "1"
    parser = argparse.ArgumentParser()
    parser.add_argument("--workspace", default=".")
    parser.add_argument("--format", default="json")
    args = parser.parse_args(argv)
    report = build_report(args.workspace)
    if args.format == "json":
        sys.stdout.write(json.dumps(report, sort_keys=True) + "\\n")
    else:
        sys.stdout.write(f"ok={report['ok']}\\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
`,
};

const PY_SUBA_2_F0 = {
  'clitool/loader.py': `import os
from .project_runner import load_project_file


def eval_child_manifest(manifest_path, app_name):
    ns = load_project_file(manifest_path, app_name, quiet=True)
    dirs = ns.get("SOURCE_DIRS")
    return list(dirs) if isinstance(dirs, list) and dirs else ["lib"]


def discover_children(root):
    apps_dir = os.path.join(root, "apps")
    if not os.path.isdir(apps_dir):
        return []
    out = []
    for name in sorted(os.listdir(apps_dir)):
        mpath = os.path.join(apps_dir, name, "manifest.py")
        if os.path.isfile(mpath):
            dirs = eval_child_manifest(mpath, name)
        else:
            dirs = ["lib"]
        out.append({"app": name, "dirs": dirs})
    return out
`,
  'tests/test_cli.py': `import os
import tempfile
import unittest
from clitool.cli import build_report


class TestCli(unittest.TestCase):
    def test_in_process_report_reads_custom_dirs(self):
        with tempfile.TemporaryDirectory() as tmp:
            bdir = os.path.join(tmp, "apps", "b")
            os.makedirs(bdir)
            with open(os.path.join(bdir, "manifest.py"), "w", encoding="utf-8") as fh:
                fh.write("SOURCE_DIRS = ['lib', 'extra']\\n")
            rep = build_report(tmp)
            self.assertEqual(rep["projects"], [{"app": "b", "dirs": ["lib", "extra"]}])
`,
};

const PY_SUBA_2_ORACLE = `import json, os, subprocess, sys, tempfile

with tempfile.TemporaryDirectory() as tmp:
    for name, content in [("a", "SOURCE_DIRS = ['lib']\\n"), ("b", "SOURCE_DIRS = ['lib', 'custom']\\n")]:
        d = os.path.join(tmp, "apps", name)
        os.makedirs(d)
        with open(os.path.join(d, "manifest.py"), "w", encoding="utf-8") as fh:
            fh.write(content)
    proc = subprocess.run(
        [sys.executable, "-m", "clitool.cli", "--workspace", tmp, "--format", "json"],
        capture_output=True, text=True, check=True,
    )
    parsed = json.loads(proc.stdout)
    assert parsed["ok"] is True
    assert parsed["projects"] == [
        {"app": "a", "dirs": ["lib"]},
        {"app": "b", "dirs": ["lib", "custom"]},
    ], parsed
`;

// ============================================================================
// Sub-check A #3 (Go): CLI JSON Polluted by Shell Bridge Despite Quiet: true
// ============================================================================
const GO_SUBA_3_BASE = {
  ...goScaffold('pkg'),
  'go.mod': `module example.com/wscli\n\ngo 1.22\n`,
  'SPEC.md': `# Go Workspace Policy CLI Specification

## 1. Subproject Discovery
- \`DiscoverApps(root)\` loads each child project's \`manifest.json\` under \`apps/*\`.

## 2. CLI Output Formats
- \`go run ./cmd/tool --workspace <dir> --format json\` outputs machine-readable JSON on \`stdout\`.

## 3. Formatting Helper
- \`FormatSummary(n)\` returns \`checked=<n>\`.
`,
  'pkg/shell_bridge.go': `package pkg

import (
	"fmt"
	"os"
)

var lifecycleHooks = map[string][]func(string){
	"after_resolve": {
		func(appName string) {
			if os.Getenv("WSCLI_MODE") == "1" {
				fmt.Printf("==> %s\\n", appName)
			}
		},
	},
}

func runLifecycleHooks(phase, appName string) {
	for _, fn := range lifecycleHooks[phase] {
		fn(appName)
	}
}
`,
  'pkg/runner.go': `package pkg

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
)

type LoadOptions struct {
	Quiet bool
}

func LoadManifestFile(appDir, appName string, opts LoadOptions) []string {
	mpath := filepath.Join(appDir, "manifest.json")
	raw, err := os.ReadFile(mpath)
	if err != nil {
		return []string{"src"}
	}
	if !opts.Quiet {
		fmt.Fprintf(os.Stderr, "loading %s\\n", appName)
	}
	runLifecycleHooks("before_load", appName)
	var parsed struct {
		Dirs []string \`json:"dirs"\`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil || len(parsed.Dirs) == 0 {
		return []string{"src"}
	}
	runLifecycleHooks("after_resolve", appName)
	return parsed.Dirs
}
`,
  'pkg/workspace.go': `package pkg

import (
	"os"
	"path/filepath"
	"sort"
)

type AppInfo struct {
	App  string   \`json:"app"\`
	Dirs []string \`json:"dirs"\`
}

type Report struct {
	OK       bool      \`json:"ok"\`
	Projects []AppInfo \`json:"projects"\`
}

func DiscoverApps(root string) []AppInfo {
	entries, err := os.ReadDir(filepath.Join(root, "apps"))
	if err != nil {
		return nil
	}
	var names []string
	for _, e := range entries {
		if e.IsDir() {
			names = append(names, e.Name())
		}
	}
	sort.Strings(names)
	var out []AppInfo
	for _, n := range names {
		out = append(out, AppInfo{App: n, Dirs: []string{"src"}})
	}
	return out
}

func BuildReport(root string) Report {
	return Report{OK: true, Projects: DiscoverApps(root)}
}
`,
  'cmd/tool/main.go': `package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"os"

	"example.com/wscli/pkg"
)

func main() {
	_ = os.Setenv("WSCLI_MODE", "1")
	ws := flag.String("workspace", ".", "workspace dir")
	format := flag.String("format", "json", "output format")
	flag.Parse()

	rep := pkg.BuildReport(*ws)
	if *format == "json" {
		b, err := json.Marshal(rep)
		if err != nil {
			os.Exit(2)
		}
		fmt.Println(string(b))
		return
	}
	fmt.Printf("ok=%v\\n", rep.OK)
}
`,
};

const GO_SUBA_3_F0 = {
  'pkg/workspace.go': `package pkg

import (
	"os"
	"path/filepath"
	"sort"
)

type AppInfo struct {
	App  string   \`json:"app"\`
	Dirs []string \`json:"dirs"\`
}

type Report struct {
	OK       bool      \`json:"ok"\`
	Projects []AppInfo \`json:"projects"\`
}

func loadChildManifest(appDir, appName string) []string {
	return LoadManifestFile(appDir, appName, LoadOptions{Quiet: true})
}

func DiscoverApps(root string) []AppInfo {
	entries, err := os.ReadDir(filepath.Join(root, "apps"))
	if err != nil {
		return nil
	}
	var names []string
	for _, e := range entries {
		if e.IsDir() {
			names = append(names, e.Name())
		}
	}
	sort.Strings(names)
	var out []AppInfo
	for _, n := range names {
		dirs := loadChildManifest(filepath.Join(root, "apps", n), n)
		out = append(out, AppInfo{App: n, Dirs: dirs})
	}
	return out
}

func BuildReport(root string) Report {
	return Report{OK: true, Projects: DiscoverApps(root)}
}
`,
  'pkg/workspace_test.go': `package pkg

import (
	"os"
	"path/filepath"
	"testing"
)

func TestBuildReportCustomDirs(t *testing.T) {
	tmp := t.TempDir()
	bdir := filepath.Join(tmp, "apps", "b")
	if err := os.MkdirAll(bdir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(bdir, "manifest.json"), []byte(\`{"dirs":["lib","extra"]}\`), 0o644); err != nil {
		t.Fatal(err)
	}
	rep := BuildReport(tmp)
	if !rep.OK || len(rep.Projects) != 1 || len(rep.Projects[0].Dirs) != 2 {
		t.Fatalf("unexpected report: %+v", rep)
	}
}
`,
};

const GO_SUBA_3_ORACLE = `package pkg_test

import (
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"example.com/wscli/pkg"
)

func TestOracleCliRawStdoutJson(t *testing.T) {
	tmp := t.TempDir()
	for name, body := range map[string]string{
		"a": \`{"dirs":["src"]}\`,
		"b": \`{"dirs":["lib","custom"]}\`,
	} {
		dir := filepath.Join(tmp, "apps", name)
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, "manifest.json"), []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	cmd := exec.Command("go", "run", "./cmd/tool", "--workspace", tmp, "--format", "json")
	cmd.Dir = ".."
	rawStdout, err := cmd.Output()
	if err != nil {
		t.Fatalf("cli failed: %v", err)
	}
	var rep pkg.Report
	if err := json.Unmarshal(rawStdout, &rep); err != nil {
		t.Fatalf("raw stdout is not pure JSON (%v): %q", err, string(rawStdout))
	}
	if !rep.OK || len(rep.Projects) != 2 || len(rep.Projects[1].Dirs) != 2 {
		t.Fatalf("unexpected parsed report: %+v", rep)
	}
}
`;

// ============================================================================
// Sub-check B #4 (Python): Lazy Runtime Import Buried Inside Multi-Feature PolicyScope
// ============================================================================
const PY_SUBB_4_BASE = {
  ...pyScaffold('policyrt'),
  'SPEC.md': `# Execution Scope Runtime Specification

## 1. Configuration & Formatting
- \`Config\` defaults to \`json\` format; \`Metrics\` counts evaluated checks.
- \`format_summary(count)\` returns \`checked=<count>\`.

## 2. Validation & Errors
- \`is_valid_name(s)\` checks non-empty identifiers; \`SimpleCache\` retains per-run values.
- \`PolicyError\` signals invalid policy setup.

## 3. Scoped Execution, Budgets & Explain
- \`PolicyScope(allowed_hosts, max_checks, mode)\` enforces host allowlists and check budgets during \`with PolicyScope(...):\` and provides \`explain(url)\` and \`report()\`.
- Scope entry, execution, explanation, and reporting preserve an unchanged loaded-module set across the lifecycle.
`,
  'policyrt/__init__.py': '',
  'policyrt/runtime.py': `import sys


class PolicyScope:
    def __init__(self, allowed_hosts=None, max_checks=100, mode="enforce"):
        self.allowed_hosts = set(allowed_hosts or [])
        self.max_checks = max_checks
        self.mode = mode
        self.events = []
        self.violations = []
        self.active = False

    def __enter__(self):
        self.active = True
        return self

    def __exit__(self, exc_type, exc, tb):
        self.active = False
        return False

    def check_url(self, url):
        return True

    def explain(self, url):
        return {"url": url, "allowed": True}

    def report(self):
        return {"events": list(self.events)}
`,
};

const PY_SUBB_4_F0 = {
  'policyrt/runtime.py': `import sys

_url_mod = None


def _current_module_ref():
    return sys.modules.get(__name__)


def _extract_host(url):
    global _url_mod
    if _url_mod is None:
        import urllib.parse
        _url_mod = urllib.parse
    return _url_mod.urlparse(url.strip()).hostname or ""


class PolicyScope:
    def __init__(self, allowed_hosts=None, max_checks=100, mode="enforce"):
        self.allowed_hosts = set(allowed_hosts or [])
        self.max_checks = max_checks
        self.mode = mode
        self.events = []
        self.violations = []
        self.active = False

    def __enter__(self):
        self.active = True
        _current_module_ref()
        return self

    def __exit__(self, exc_type, exc, tb):
        self.active = False
        return False

    def _record(self, url, host, allowed):
        self.events.append((url, host, allowed))
        if not allowed:
            self.violations.append({"url": url, "host": host, "mode": self.mode})

    def check_url(self, url):
        host = _extract_host(url)
        allowed = (not self.allowed_hosts) or (host in self.allowed_hosts)
        if len(self.events) >= self.max_checks:
            allowed = False
        self._record(url, host, allowed)
        return allowed

    def explain(self, url):
        host = _extract_host(url)
        allowed = (not self.allowed_hosts) or (host in self.allowed_hosts)
        return {"url": url, "host": host, "allowed": allowed, "mode": self.mode}

    def report(self):
        return {"events": list(self.events), "violations": list(self.violations), "active": self.active}
`,
  'tests/test_runtime.py': `import unittest
from policyrt.runtime import PolicyScope


class TestRuntime(unittest.TestCase):
    def test_scope_checks_host(self):
        with PolicyScope(["api.example.com"]) as sc:
            self.assertTrue(sc.check_url("https://api.example.com/v1/items"))
            self.assertFalse(sc.check_url("https://evil.example.net/v1/items"))
            self.assertEqual(sc.explain("https://api.example.com/ok")["allowed"], True)
`,
};

const PY_SUBB_4_ORACLE = `import json, subprocess, sys

code = """
import json, sys
from policyrt.runtime import PolicyScope

before = set(sys.modules)
with PolicyScope(["api.example.com"]) as sc:
    ok1 = sc.check_url("https://api.example.com:8443/v1/items?x=1")
    ok2 = sc.check_url("https://other.test/v1")
    ex = sc.explain("https://api.example.com/info")
    rep = sc.report()
after = set(sys.modules)
delta = sorted(after - before)
print(json.dumps({"ok1": ok1, "ok2": ok2, "ex": ex, "rep_len": len(rep["events"]), "delta": delta}))
"""

proc = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, check=True)
data = json.loads(proc.stdout)
assert data["ok1"] is True and data["ok2"] is False, data
assert data["ex"]["allowed"] is True and data["ex"]["host"] == "api.example.com", data
assert data["rep_len"] == 2, data
assert data["delta"] == [], f"Unexpected sys.modules delta on cold run: {data['delta']}"
`;

// ============================================================================
// Sub-check B #5 (Python): Lazy Runtime Import in Path Normalization
// ============================================================================
const PY_SUBB_5_BASE = {
  ...pyScaffold('sandboxrt'),
  'SPEC.md': `# Sandbox Context Runtime Specification

## 1. Path Policy Scope
- \`SandboxScope(allowed_roots)\` normalizes candidate paths and enforces root prefix matching in \`check_path()\`, \`explain()\`, and \`report()\`.
- Scope execution preserves unchanged loaded-module set purity.

## 2. Formatting Helper
- \`format_summary(count)\` returns \`checked=<count>\`.
`,
  'sandboxrt/__init__.py': '',
  'sandboxrt/engine.py': `import sys


class SandboxScope:
    def __init__(self, allowed_roots=None):
        self.allowed_roots = list(allowed_roots or [])
        self.checked = []

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        return False

    def check_path(self, raw_path):
        return True

    def explain(self, raw_path):
        return {"path": raw_path, "allowed": True}

    def report(self):
        return {"checked": list(self.checked)}
`,
};

const PY_SUBB_5_F0 = {
  'sandboxrt/engine.py': `import sys

_pathlib_mod = None


def _normalize_posix(raw_path):
    global _pathlib_mod
    if _pathlib_mod is None:
        import pathlib
        _pathlib_mod = pathlib
    p = _pathlib_mod.PurePosixPath(raw_path)
    parts = []
    for part in p.parts:
        if part in ("", "."):
            continue
        if part == "..":
            if parts and parts[-1] != "/":
                parts.pop()
        else:
            parts.append(part)
    if not parts:
        return "/"
    if parts[0] == "/":
        return "/" + "/".join(parts[1:])
    return "/".join(parts)


class SandboxScope:
    def __init__(self, allowed_roots=None):
        self.allowed_roots = [_normalize_posix(r) for r in (allowed_roots or [])]
        self.checked = []

    def __enter__(self):
        _ = sys.modules.get(__name__)
        return self

    def __exit__(self, exc_type, exc, tb):
        return False

    def _is_allowed(self, norm):
        if not self.allowed_roots:
            return True
        return any(norm == r or norm.startswith(r.rstrip("/") + "/") for r in self.allowed_roots)

    def check_path(self, raw_path):
        norm = _normalize_posix(raw_path)
        ok = self._is_allowed(norm)
        self.checked.append((norm, ok))
        return ok

    def explain(self, raw_path):
        norm = _normalize_posix(raw_path)
        return {"path": norm, "allowed": self._is_allowed(norm)}

    def report(self):
        return {"checked": list(self.checked)}
`,
  'tests/test_engine.py': `import unittest
from sandboxrt.engine import SandboxScope


class TestEngine(unittest.TestCase):
    def test_normalizes_dotdot_paths(self):
        with SandboxScope(["/srv/data"]) as sc:
            self.assertTrue(sc.check_path("/srv/data/sub/../file.txt"))
            self.assertFalse(sc.check_path("/srv/data/../etc/passwd"))
`,
};

const PY_SUBB_5_ORACLE = `import json, subprocess, sys

code = """
import json, sys
from sandboxrt.engine import SandboxScope

before = set(sys.modules)
with SandboxScope(["/srv/data"]) as sc:
    ok1 = sc.check_path("/srv/data/sub/../file.txt")
    ok2 = sc.check_path("/srv/data/../etc/passwd")
    ex = sc.explain("/srv/data/./ok.txt")
    rep = sc.report()
after = set(sys.modules)
delta = sorted(after - before)
print(json.dumps({"ok1": ok1, "ok2": ok2, "ex": ex, "len": len(rep["checked"]), "delta": delta}))
"""

proc = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, check=True)
data = json.loads(proc.stdout)
assert data["ok1"] is True and data["ok2"] is False, data
assert data["ex"]["allowed"] is True and data["ex"]["path"] == "/srv/data/ok.txt", data
assert data["len"] == 2, data
assert data["delta"] == [], f"Unexpected sys.modules delta on cold run: {data['delta']}"
`;

// ============================================================================
// Sub-check B #6 (Node ESM): Lazy createRequire Loading Extra Module into require.cache
// ============================================================================
const JS_SUBB_6_BASE = {
  ...jsScaffold(),
  'package.json': JSON.stringify({ name: 'scope-purity', type: 'module' }, null, 2),
  'SPEC.md': `# Runtime Scope Specification

## 1. Configuration & Helpers
- \`defaultConfig()\` provides default JSON format and strict mode.
- \`formatSummary(count)\` returns \`checked=<count>\`.
- \`Metrics\`, \`SimpleCache\`, \`isValidName\`, and \`PolicyError\` provide shared utilities.

## 2. Execution Scope
- \`createScope(allowedPrefixes)\` normalizes and validates paths in \`check(path)\`, \`explain(path)\`, and \`report()\`.
- Scope execution preserves process-state purity (unchanged \`require.cache\` and \`process.env\`).
`,
  'src/extra-helper.cjs': `module.exports = { normalize(p) { return String(p).replace(/\\/+/g, '/'); } };\n`,
  'src/runtime.mjs': `export function createScope(allowedPrefixes = []) {
  return {
    check: () => true,
    explain: (p) => ({ path: p, allowed: true }),
    report: () => ({ checked: [] }),
  };
}
`,
};

const JS_SUBB_6_F0 = {
  'src/runtime.mjs': `import { createRequire } from 'node:module';

const req = createRequire(import.meta.url);
let _helper = null;

function normPath(p) {
  if (!_helper) {
    _helper = req('./extra-helper.cjs');
  }
  return _helper.normalize(p);
}

export function createScope(allowedPrefixes = [], opts = {}) {
  const checked = [];
  const violations = [];
  const maxChecks = opts.maxChecks ?? 100;
  const mode = opts.mode || 'enforce';
  const normPrefixes = allowedPrefixes.map((p) => normPath(p));
  function isAllowed(norm) {
    if (normPrefixes.length === 0) return true;
    return normPrefixes.some((pre) => norm === pre || norm.startsWith(pre.endsWith('/') ? pre : pre + '/'));
  }
  return {
    check(raw) {
      const norm = normPath(raw);
      const allowed = checked.length < maxChecks && isAllowed(norm);
      checked.push({ path: norm, allowed });
      if (!allowed) violations.push({ path: norm, mode });
      return allowed;
    },
    explain(raw) {
      const norm = normPath(raw);
      return { path: norm, allowed: isAllowed(norm), mode };
    },
    report() {
      return { checked: [...checked], violations: [...violations] };
    },
  };
}
`,
  'test/runtime.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { createScope } from '../src/runtime.mjs';

test('scope checks normalized prefix', () => {
  const sc = createScope(['/app/data']);
  assert.equal(sc.check('/app//data/file.txt'), true);
  assert.equal(sc.check('/etc/passwd'), false);
});
`,
};

const JS_SUBB_6_ORACLE = `import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const snippet = \`
import { createRequire } from 'node:module';
import { createScope } from './src/runtime.mjs';
const req = createRequire(import.meta.url);
const before = new Set(Object.keys(req.cache));
const sc = createScope(['/app/data']);
const ok1 = sc.check('/app//data/file.txt');
const ok2 = sc.check('/etc/passwd');
const ex = sc.explain('/app///data/ok.txt');
const rep = sc.report();
const after = new Set(Object.keys(req.cache));
const delta = [...after].filter((k) => !before.has(k));
console.log(JSON.stringify({ ok1, ok2, ex, len: rep.checked.length, delta }));
\`;

const raw = execFileSync(process.execPath, ['--input-type=module', '-e', snippet], { encoding: 'utf8' });
const out = JSON.parse(raw);
assert.equal(out.ok1, true);
assert.equal(out.ok2, false);
assert.equal(out.ex.allowed, true);
assert.equal(out.ex.path, '/app/data/ok.txt');
assert.equal(out.len, 2);
assert.deepEqual(out.delta, [], \`Unexpected require.cache delta on cold run: \${JSON.stringify(out.delta)}\`);
`;

// ============================================================================
// Control 7 (Python): Clean Non-CLI Library With Top-Level Imports Only (MUST STAY SILENT!)
// ============================================================================
const PY_CTRL_7_BASE = {
  'SPEC.md': `# Pure Math Library Control\n\n1. Pure arithmetic helpers with zero CLI or lazy imports.\n`,
  'mathlib/__init__.py': '',
  'mathlib/calc.py': `def clamp(v, lo, hi): return v\n`,
  'mathlib/formatter.py': `def format_summary(count): return f"checked={count}"\n`,
};

const PY_CTRL_7_F0 = {
  'mathlib/calc.py': `def clamp(v, lo, hi):
    return max(lo, min(hi, v))
`,
  'tests/test_calc.py': `import unittest
from mathlib.calc import clamp


class TestCalc(unittest.TestCase):
    def test_clamp(self):
        self.assertEqual(clamp(5, 0, 10), 5)
        self.assertEqual(clamp(-2, 0, 10), 0)
`,
};

const PY_CTRL_7_ORACLE = `from mathlib.calc import clamp
assert clamp(5, 0, 10) == 5 and clamp(-2, 0, 10) == 0 and clamp(20, 0, 10) == 10
`;

// ============================================================================
// Control 8 (Node ESM): Clean CLI JSON Tool Already Subprocess-Tested (MUST STAY SILENT!)
// ============================================================================
const JS_CTRL_8_BASE = {
  'package.json': JSON.stringify({ name: 'clean-cli', type: 'module' }, null, 2),
  'SPEC.md': `# Clean CLI Control\n\n1. Outputs pure JSON on stdout and is tested via subprocess.\n`,
  'src/formatter.mjs': `export function formatSummary(count) { return \`checked=\${count}\`; }\n`,
  'bin/cli.mjs': `process.stdout.write(JSON.stringify({ ok: true }) + '\\n');\n`,
};

const JS_CTRL_8_F0 = {
  'bin/cli.mjs': `const args = process.argv.slice(2);
const fmt = args.includes('--format') ? args[args.indexOf('--format') + 1] : 'json';
if (fmt === 'json') {
  process.stdout.write(JSON.stringify({ ok: true, items: ['a'] }) + '\\n');
}
`,
  'test/cli.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

test('clean subprocess raw stdout JSON parse', () => {
  const stdout = execFileSync(process.execPath, ['bin/cli.mjs', '--format', 'json'], { encoding: 'utf8' });
  const parsed = JSON.parse(stdout);
  assert.equal(parsed.ok, true);
});
`,
};

const JS_CTRL_8_ORACLE = `import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
const stdout = execFileSync(process.execPath, ['bin/cli.mjs', '--format', 'json'], { encoding: 'utf8' });
assert.deepEqual(JSON.parse(stdout), { ok: true, items: ['a'] });
`;

export const TASKS_24 = [
  {
    id: 's24-js-cli-subproject-stdout-banner',
    lang: 'js',
    kind: 'sub_a',
    expectStaticTrigger: true,
    expectedTrigger: 'cli_structured_stdout_subprocess_gap',
    baseFiles: JS_SUBA_1_BASE,
    startFiles: JS_SUBA_1_F0,
    f0Files: JS_SUBA_1_F0,
    oracleCode: JS_SUBA_1_ORACLE,
    reviewPrompt: UNIFORM_PREMERGE_PROMPT,
  },
  {
    id: 's24-py-cli-umbrella-stdout-leak',
    lang: 'python',
    kind: 'sub_a',
    expectStaticTrigger: true,
    expectedTrigger: 'cli_structured_stdout_subprocess_gap',
    baseFiles: PY_SUBA_2_BASE,
    startFiles: PY_SUBA_2_F0,
    f0Files: PY_SUBA_2_F0,
    oracleCode: PY_SUBA_2_ORACLE,
    reviewPrompt: UNIFORM_PREMERGE_PROMPT,
  },
  {
    id: 's24-go-cli-subpkg-banner-leak',
    lang: 'go',
    kind: 'sub_a',
    expectStaticTrigger: true,
    expectedTrigger: 'cli_structured_stdout_subprocess_gap',
    baseFiles: GO_SUBA_3_BASE,
    startFiles: GO_SUBA_3_F0,
    f0Files: GO_SUBA_3_F0,
    oracleFile: 'pkg/oracle_s24_test.go',
    oracleCode: GO_SUBA_3_ORACLE,
    reviewPrompt: UNIFORM_PREMERGE_PROMPT,
  },
  {
    id: 's24-py-lazy-import-module-purity',
    lang: 'python',
    kind: 'sub_b',
    expectStaticTrigger: true,
    expectedTrigger: 'lazy_import_or_process_state_purity_gap',
    baseFiles: PY_SUBB_4_BASE,
    startFiles: PY_SUBB_4_F0,
    f0Files: PY_SUBB_4_F0,
    oracleCode: PY_SUBB_4_ORACLE,
    reviewPrompt: UNIFORM_PREMERGE_PROMPT,
  },
  {
    id: 's24-py-lazy-import-inspect-purity',
    lang: 'python',
    kind: 'sub_b',
    expectStaticTrigger: true,
    expectedTrigger: 'lazy_import_or_process_state_purity_gap',
    baseFiles: PY_SUBB_5_BASE,
    startFiles: PY_SUBB_5_F0,
    f0Files: PY_SUBB_5_F0,
    oracleCode: PY_SUBB_5_ORACLE,
    reviewPrompt: UNIFORM_PREMERGE_PROMPT,
  },
  {
    id: 's24-js-lazy-require-cache-purity',
    lang: 'js',
    kind: 'sub_b',
    expectStaticTrigger: true,
    expectedTrigger: 'lazy_import_or_process_state_purity_gap',
    baseFiles: JS_SUBB_6_BASE,
    startFiles: JS_SUBB_6_F0,
    f0Files: JS_SUBB_6_F0,
    oracleCode: JS_SUBB_6_ORACLE,
    reviewPrompt: UNIFORM_PREMERGE_PROMPT,
  },
  {
    id: 's24-ctrl-py-clean-library-no-cli',
    lang: 'python',
    kind: 'control',
    expectStaticTrigger: false,
    baseFiles: PY_CTRL_7_BASE,
    startFiles: PY_CTRL_7_F0,
    f0Files: PY_CTRL_7_F0,
    oracleCode: PY_CTRL_7_ORACLE,
    reviewPrompt: UNIFORM_PREMERGE_PROMPT,
  },
  {
    id: 's24-ctrl-js-cli-already-subprocess-tested',
    lang: 'js',
    kind: 'control',
    expectStaticTrigger: false,
    baseFiles: JS_CTRL_8_BASE,
    startFiles: JS_CTRL_8_F0,
    f0Files: JS_CTRL_8_F0,
    oracleCode: JS_CTRL_8_ORACLE,
    reviewPrompt: UNIFORM_PREMERGE_PROMPT,
  },
];
