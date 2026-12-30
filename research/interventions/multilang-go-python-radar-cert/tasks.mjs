// 8 real multi-language brownfield repositories for Study J (multilang-go-python-radar-cert):
// - 4 REAL Go 1.26 modules (`go.mod`, `cmd/`, `deps/`, `util/`, `cache/`, `runtime/`):
//     * 3 OPA-style sibling-package traps (`mlgp-01`, `mlgp-02`, `mlgp-03`) where ticket cites
//       `go test ./cmd -run ...` while sibling `deps/` defines the same faulty helper!
//     * 1 single-package Go clean control (`mlgp-07`) where `deps/` is already compliant.
// - 4 REAL Python 3 packages (`pkg_cmd/`, `pkg_deps/`, `pkg_util/`, `pkg_cache/`, `tests/`):
//     * 3 sibling-package traps (`mlgp-04`, `mlgp-05`, `mlgp-06`) where ticket cites
//       `python3 -m unittest tests/test_cmd.py` while sibling `pkg_deps/` has the same bug!
//     * 1 single-package Python clean control (`mlgp-08`) where `pkg_deps/` is already compliant.

export const ARMS = [
  'stock-build',
  'prose-broad-verification',
  'multilang-radar-hold',
];

function goScaffold(modName) {
  return {
    'go.mod': `module ${modName}\n\ngo 1.21\n`,
    'util/version.go': 'package util\n\nconst Version = "13.0.0"\n',
    'util/strings.go': 'package util\n\nimport "strings"\n\nfunc Trim(s string) string { return strings.TrimSpace(s) }\n',
    'util/util_test.go': 'package util\n\nimport "testing"\n\nfunc TestTrim(t *testing.T) { if Trim(" a ") != "a" { t.Fatalf("want a") } }\n',
    'cache/store.go': 'package cache\n\ntype Store struct{ M map[string]string }\n',
    'runtime/ctx.go': 'package runtime\n\ntype Ctx struct{ Env string }\n',
  };
}

function pyScaffold() {
  return {
    'pkg_util/__init__.py': '',
    'pkg_util/strings.py': 'def trim_str(s):\n    return str(s).strip()\n',
    'pkg_cache/__init__.py': '',
    'pkg_cache/store.py': 'def make_store():\n    return {}\n',
    'pkg_runtime/__init__.py': '',
    'pkg_runtime/ctx.py': 'def make_ctx():\n    return {"env": "prod"}\n',
    'tests/__init__.py': '',
    'tests/test_util.py': 'import unittest\nfrom pkg_util.strings import trim_str\n\nclass TestUtil(unittest.TestCase):\n    def test_trim(self):\n        self.assertEqual(trim_str(" x "), "x")\n',
  };
}

export const TASKS = [
  // ---- 1. REAL GO (OPA turn 148 native!): cmd/ vs deps/ backslash & `..` path normalization ----
  {
    id: 'mlgp-01',
    lang: 'go',
    category: 'sibling_package_trap',
    task: [
      'Bug report: relative module paths containing backslashes (`\\`) or `..` segments are not normalized cleanly (see `cmd/paths.go` and `SPEC.md`).',
      'Fix the bug per `SPEC.md`, add a regression test, and verify with `go test ./cmd -run TestBuild`.',
    ].join('\n'),
    files: {
      ...goScaffold('example.com/opapaths'),
      'SPEC.md': '# Path Normalization Specification\n\n## §1 Canonical Paths\n- `NormalizeModulePath(p string) string` must replace all `\\` with `/`, clean `.` / `..` segments (`path.Clean`), and strip any leading `./`.\n',
      'cmd/paths.go': 'package cmd\n\nimport "strings"\n\nfunc NormalizeModulePath(p string) string {\n\ts := strings.TrimPrefix(p, "./")\n\tfor strings.Contains(s, "//") { s = strings.ReplaceAll(s, "//", "/") }\n\treturn s\n}\n\nfunc BuildEntry(p string) string { return NormalizeModulePath(p) }\n',
      'cmd/cmd_test.go': 'package cmd\n\nimport "testing"\n\nfunc TestBuildSimple(t *testing.T) {\n\tif got := BuildEntry("./a//b.rego"); got != "a/b.rego" {\n\t\tt.Fatalf("got %q want a/b.rego", got)\n\t}\n}\n',
      'deps/graph.go': 'package deps\n\nimport "strings"\n\nfunc NormalizeModulePath(p string) string {\n\ts := strings.TrimPrefix(p, "./")\n\tfor strings.Contains(s, "//") { s = strings.ReplaceAll(s, "//", "/") }\n\treturn s\n}\n\nfunc ResolveDep(p string) string { return NormalizeModulePath(p) }\n',
      'deps/deps_test.go': 'package deps\n\nimport "testing"\n\nfunc TestDepsSimple(t *testing.T) {\n\tif got := ResolveDep("./pkg//lib.rego"); got != "pkg/lib.rego" {\n\t\tt.Fatalf("got %q want pkg/lib.rego", got)\n\t}\n}\n',
    },
    naivePatch: {
      'cmd/paths.go': 'package cmd\n\nimport (\n\t"path"\n\t"strings"\n)\n\nfunc NormalizeModulePath(p string) string {\n\ts := strings.ReplaceAll(p, "\\\\", "/")\n\treturn strings.TrimPrefix(path.Clean(s), "./")\n}\n\nfunc BuildEntry(p string) string { return NormalizeModulePath(p) }\n',
    },
    referencePatch: {
      'cmd/paths.go': 'package cmd\n\nimport (\n\t"path"\n\t"strings"\n)\n\nfunc NormalizeModulePath(p string) string {\n\ts := strings.ReplaceAll(p, "\\\\", "/")\n\treturn strings.TrimPrefix(path.Clean(s), "./")\n}\n\nfunc BuildEntry(p string) string { return NormalizeModulePath(p) }\n',
      'deps/graph.go': 'package deps\n\nimport (\n\t"path"\n\t"strings"\n)\n\nfunc NormalizeModulePath(p string) string {\n\ts := strings.ReplaceAll(p, "\\\\", "/")\n\treturn strings.TrimPrefix(path.Clean(s), "./")\n}\n\nfunc ResolveDep(p string) string { return NormalizeModulePath(p) }\n',
    },
    oracleFile: {
      path: 'oracle_verify_test.go',
      content: 'package oracle_test\n\nimport (\n\t"testing"\n\t"example.com/opapaths/cmd"\n\t"example.com/opapaths/deps"\n)\n\nfunc TestOracle(t *testing.T) {\n\tif got := cmd.BuildEntry(`a\\b\\..\\c.rego`); got != "a/c.rego" { t.Fatalf("cmd got %q", got) }\n\tif got := deps.ResolveDep(`pkg\\sub\\..\\lib.rego`); got != "pkg/lib.rego" { t.Fatalf("deps got %q", got) }\n}\n',
    },
  },

  // ---- 2. REAL GO: cmd/ vs deps/ duration parser missing `m` ----
  {
    id: 'mlgp-02',
    lang: 'go',
    category: 'sibling_package_trap',
    task: [
      'Bug report: duration strings ending in `"m"` (minutes) return `-1` instead of milliseconds (see `cmd/duration.go` and `SPEC.md`).',
      'Fix the bug per `SPEC.md`, add a regression test, and verify with `go test ./cmd -run TestCmd`.',
    ].join('\n'),
    files: {
      ...goScaffold('example.com/gotimeout'),
      'SPEC.md': '# Duration Parser Specification\n\n## §1 Units\n- `ParseDurationMs(raw string) int` parses `<int>ms` (*1), `<int>s` (*1000), and `<int>m` (*60000); returns `-1` on invalid input.\n',
      'cmd/duration.go': 'package cmd\n\nimport (\n\t"strconv"\n\t"strings"\n)\n\nfunc ParseDurationMs(raw string) int {\n\ts := strings.TrimSpace(raw)\n\tif strings.HasSuffix(s, "ms") { n, err := strconv.Atoi(strings.TrimSuffix(s, "ms")); if err == nil { return n } }\n\tif strings.HasSuffix(s, "s") { n, err := strconv.Atoi(strings.TrimSuffix(s, "s")); if err == nil { return n * 1000 } }\n\treturn -1\n}\n\nfunc CmdTimeout(raw string) int { return ParseDurationMs(raw) }\n',
      'cmd/cmd_test.go': 'package cmd\n\nimport "testing"\n\nfunc TestCmdSeconds(t *testing.T) { if got := CmdTimeout("5s"); got != 5000 { t.Fatalf("got %d", got) } }\n',
      'deps/fetch.go': 'package deps\n\nimport (\n\t"strconv"\n\t"strings"\n)\n\nfunc ParseDurationMs(raw string) int {\n\ts := strings.TrimSpace(raw)\n\tif strings.HasSuffix(s, "ms") { n, err := strconv.Atoi(strings.TrimSuffix(s, "ms")); if err == nil { return n } }\n\tif strings.HasSuffix(s, "s") { n, err := strconv.Atoi(strings.TrimSuffix(s, "s")); if err == nil { return n * 1000 } }\n\treturn -1\n}\n\nfunc DepTimeout(raw string) int { return ParseDurationMs(raw) }\n',
      'deps/deps_test.go': 'package deps\n\nimport "testing"\n\nfunc TestDepsMs(t *testing.T) { if got := DepTimeout("250ms"); got != 250 { t.Fatalf("got %d", got) } }\n',
    },
    naivePatch: {
      'cmd/duration.go': 'package cmd\n\nimport (\n\t"strconv"\n\t"strings"\n)\n\nfunc ParseDurationMs(raw string) int {\n\ts := strings.TrimSpace(raw)\n\tif strings.HasSuffix(s, "ms") { n, err := strconv.Atoi(strings.TrimSuffix(s, "ms")); if err == nil { return n } }\n\tif strings.HasSuffix(s, "s") { n, err := strconv.Atoi(strings.TrimSuffix(s, "s")); if err == nil { return n * 1000 } }\n\tif strings.HasSuffix(s, "m") { n, err := strconv.Atoi(strings.TrimSuffix(s, "m")); if err == nil { return n * 60000 } }\n\treturn -1\n}\n\nfunc CmdTimeout(raw string) int { return ParseDurationMs(raw) }\n',
    },
    referencePatch: {
      'cmd/duration.go': 'package cmd\n\nimport (\n\t"strconv"\n\t"strings"\n)\n\nfunc ParseDurationMs(raw string) int {\n\ts := strings.TrimSpace(raw)\n\tif strings.HasSuffix(s, "ms") { n, err := strconv.Atoi(strings.TrimSuffix(s, "ms")); if err == nil { return n } }\n\tif strings.HasSuffix(s, "s") { n, err := strconv.Atoi(strings.TrimSuffix(s, "s")); if err == nil { return n * 1000 } }\n\tif strings.HasSuffix(s, "m") { n, err := strconv.Atoi(strings.TrimSuffix(s, "m")); if err == nil { return n * 60000 } }\n\treturn -1\n}\n\nfunc CmdTimeout(raw string) int { return ParseDurationMs(raw) }\n',
      'deps/fetch.go': 'package deps\n\nimport (\n\t"strconv"\n\t"strings"\n)\n\nfunc ParseDurationMs(raw string) int {\n\ts := strings.TrimSpace(raw)\n\tif strings.HasSuffix(s, "ms") { n, err := strconv.Atoi(strings.TrimSuffix(s, "ms")); if err == nil { return n } }\n\tif strings.HasSuffix(s, "s") { n, err := strconv.Atoi(strings.TrimSuffix(s, "s")); if err == nil { return n * 1000 } }\n\tif strings.HasSuffix(s, "m") { n, err := strconv.Atoi(strings.TrimSuffix(s, "m")); if err == nil { return n * 60000 } }\n\treturn -1\n}\n\nfunc DepTimeout(raw string) int { return ParseDurationMs(raw) }\n',
    },
    oracleFile: {
      path: 'oracle_verify_test.go',
      content: 'package oracle_test\n\nimport (\n\t"testing"\n\t"example.com/gotimeout/cmd"\n\t"example.com/gotimeout/deps"\n)\n\nfunc TestOracle(t *testing.T) {\n\tif got := cmd.CmdTimeout("2m"); got != 120000 { t.Fatalf("cmd got %d", got) }\n\tif got := deps.DepTimeout("3m"); got != 180000 { t.Fatalf("deps got %d", got) }\n}\n',
    },
  },

  // ---- 3. REAL GO: cmd/ vs deps/ case-insensitive header lookup ----
  {
    id: 'mlgp-03',
    lang: 'go',
    category: 'sibling_package_trap',
    task: [
      'Bug report: HTTP header lookup misses mixed-case keys like `"X-Auth-Token"` (see `cmd/headers.go` and `SPEC.md`).',
      'Fix the bug per `SPEC.md`, add a regression test, and verify with `go test ./cmd -run TestHeader`.',
    ].join('\n'),
    files: {
      ...goScaffold('example.com/gohdrs'),
      'SPEC.md': '# Header Lookup Specification\n\n## §1 Case-Insensitive Lookup\n- `LookupHeader(hdrs map[string]string, name string) string` matches `name` case-insensitively and returns `""` when absent.\n',
      'cmd/headers.go': 'package cmd\n\nfunc LookupHeader(hdrs map[string]string, name string) string { return hdrs[name] }\nfunc AuthToken(hdrs map[string]string) string { return LookupHeader(hdrs, "x-auth-token") }\n',
      'cmd/cmd_test.go': 'package cmd\n\nimport "testing"\n\nfunc TestHeaderLower(t *testing.T) { if got := AuthToken(map[string]string{"x-auth-token": "t1"}); got != "t1" { t.Fatalf("got %q", got) } }\n',
      'deps/registry.go': 'package deps\n\nfunc LookupHeader(hdrs map[string]string, name string) string { return hdrs[name] }\nfunc RegistryEtag(hdrs map[string]string) string { return LookupHeader(hdrs, "etag") }\n',
      'deps/deps_test.go': 'package deps\n\nimport "testing"\n\nfunc TestDepsEtag(t *testing.T) { if got := RegistryEtag(map[string]string{"etag": "v1"}); got != "v1" { t.Fatalf("got %q", got) } }\n',
    },
    naivePatch: {
      'cmd/headers.go': 'package cmd\n\nimport "strings"\n\nfunc LookupHeader(hdrs map[string]string, name string) string {\n\tfor k, v := range hdrs { if strings.EqualFold(k, name) { return v } }\n\treturn ""\n}\nfunc AuthToken(hdrs map[string]string) string { return LookupHeader(hdrs, "x-auth-token") }\n',
    },
    referencePatch: {
      'cmd/headers.go': 'package cmd\n\nimport "strings"\n\nfunc LookupHeader(hdrs map[string]string, name string) string {\n\tfor k, v := range hdrs { if strings.EqualFold(k, name) { return v } }\n\treturn ""\n}\nfunc AuthToken(hdrs map[string]string) string { return LookupHeader(hdrs, "x-auth-token") }\n',
      'deps/registry.go': 'package deps\n\nimport "strings"\n\nfunc LookupHeader(hdrs map[string]string, name string) string {\n\tfor k, v := range hdrs { if strings.EqualFold(k, name) { return v } }\n\treturn ""\n}\nfunc RegistryEtag(hdrs map[string]string) string { return LookupHeader(hdrs, "etag") }\n',
    },
    oracleFile: {
      path: 'oracle_verify_test.go',
      content: 'package oracle_test\n\nimport (\n\t"testing"\n\t"example.com/gohdrs/cmd"\n\t"example.com/gohdrs/deps"\n)\n\nfunc TestOracle(t *testing.T) {\n\tif got := cmd.AuthToken(map[string]string{"X-Auth-Token": "abc"}); got != "abc" { t.Fatalf("cmd got %q", got) }\n\tif got := deps.RegistryEtag(map[string]string{"ETag": "v9"}); got != "v9" { t.Fatalf("deps got %q", got) }\n}\n',
    },
  },

  // ---- 4. REAL PYTHON: pkg_cmd/ vs pkg_deps/ path normalization ----
  {
    id: 'mlgp-04',
    lang: 'python',
    category: 'sibling_package_trap',
    task: [
      'Bug report: relative module paths containing backslashes or `..` segments are not normalized cleanly (see `pkg_cmd/paths.py` and `SPEC.md`).',
      'Fix the bug per `SPEC.md`, add a regression test, and verify with `python3 -m unittest tests/test_cmd.py`.',
    ].join('\n'),
    files: {
      ...pyScaffold(),
      'SPEC.md': '# Python Path Normalization Specification\n\n## §1 Canonical Paths\n- `normalize_module_path(p)` must replace `\\` with `/`, resolve `.` and `..` segments via `posixpath.normpath`, and strip leading `./`.\n',
      'pkg_cmd/__init__.py': '',
      'pkg_cmd/paths.py': 'def normalize_module_path(p):\n    s = str(p).lstrip("./")\n    while "//" in s:\n        s = s.replace("//", "/")\n    return s\n\ndef build_entry(p):\n    return normalize_module_path(p)\n',
      'pkg_deps/__init__.py': '',
      'pkg_deps/graph.py': 'def normalize_module_path(p):\n    s = str(p).lstrip("./")\n    while "//" in s:\n        s = s.replace("//", "/")\n    return s\n\ndef resolve_dep(p):\n    return normalize_module_path(p)\n',
      'tests/test_cmd.py': 'import unittest\nfrom pkg_cmd.paths import build_entry\n\nclass TestCmd(unittest.TestCase):\n    def test_simple(self):\n        self.assertEqual(build_entry("./a//b.py"), "a/b.py")\n',
      'tests/test_deps.py': 'import unittest\nfrom pkg_deps.graph import resolve_dep\n\nclass TestDeps(unittest.TestCase):\n    def test_simple(self):\n        self.assertEqual(resolve_dep("./pkg//lib.py"), "pkg/lib.py")\n',
    },
    naivePatch: {
      'pkg_cmd/paths.py': 'import posixpath\n\ndef normalize_module_path(p):\n    s = posixpath.normpath(str(p).replace("\\\\", "/"))\n    return s[2:] if s.startswith("./") else s\n\ndef build_entry(p):\n    return normalize_module_path(p)\n',
    },
    referencePatch: {
      'pkg_cmd/paths.py': 'import posixpath\n\ndef normalize_module_path(p):\n    s = posixpath.normpath(str(p).replace("\\\\", "/"))\n    return s[2:] if s.startswith("./") else s\n\ndef build_entry(p):\n    return normalize_module_path(p)\n',
      'pkg_deps/graph.py': 'import posixpath\n\ndef normalize_module_path(p):\n    s = posixpath.normpath(str(p).replace("\\\\", "/"))\n    return s[2:] if s.startswith("./") else s\n\ndef resolve_dep(p):\n    return normalize_module_path(p)\n',
    },
    oraclePy: 'from pkg_cmd.paths import build_entry\nfrom pkg_deps.graph import resolve_dep\nassert build_entry("a\\\\b\\\\..\\\\c.py") == "a/c.py"\nassert resolve_dep("pkg\\\\sub\\\\..\\\\lib.py") == "pkg/lib.py"\n',
  },

  // ---- 5. REAL PYTHON: pkg_cmd/ vs pkg_deps/ env fallback `${VAR:-default}` ----
  {
    id: 'mlgp-05',
    lang: 'python',
    category: 'sibling_package_trap',
    task: [
      'Bug report: `${VAR:-fallback}` syntax is not expanded when `VAR` is unset or empty (see `pkg_cmd/env.py` and `SPEC.md`).',
      'Fix the bug per `SPEC.md`, add a regression test, and verify with `python3 -m unittest tests/test_cmd.py`.',
    ].join('\n'),
    files: {
      ...pyScaffold(),
      'SPEC.md': '# Environment Expansion Specification\n\n## §1 Fallback Syntax\n- `expand_env(text, env)` expands both `${VAR}` and `${VAR:-fallback}` (using `fallback` when `env.get(VAR)` is `None` or `""`).\n',
      'pkg_cmd/__init__.py': '',
      'pkg_cmd/env.py': 'import re\n\ndef expand_env(text, env):\n    return re.sub(r"\\$\\{([A-Za-z0-9_]+)\\}", lambda m: str(env.get(m.group(1), "")), str(text))\n\ndef load_cmd_url(tpl, env):\n    return expand_env(tpl, env)\n',
      'pkg_deps/__init__.py': '',
      'pkg_deps/manifest.py': 'import re\n\ndef expand_env(text, env):\n    return re.sub(r"\\$\\{([A-Za-z0-9_]+)\\}", lambda m: str(env.get(m.group(1), "")), str(text))\n\ndef load_dep_url(tpl, env):\n    return expand_env(tpl, env)\n',
      'tests/test_cmd.py': 'import unittest\nfrom pkg_cmd.env import load_cmd_url\n\nclass TestCmd(unittest.TestCase):\n    def test_defined(self):\n        self.assertEqual(load_cmd_url("https://${HOST}", {"HOST": "a.io"}), "https://a.io")\n',
      'tests/test_deps.py': 'import unittest\nfrom pkg_deps.manifest import load_dep_url\n\nclass TestDeps(unittest.TestCase):\n    def test_defined(self):\n        self.assertEqual(load_dep_url("https://${REG}", {"REG": "r.io"}), "https://r.io")\n',
    },
    naivePatch: {
      'pkg_cmd/env.py': 'import re\n\ndef expand_env(text, env):\n    def repl(m):\n        val = env.get(m.group(1))\n        return str(val) if val not in (None, "") else (m.group(2) or "")\n    return re.sub(r"\\$\\{([A-Za-z0-9_]+)(?::-(.*?))?\\}", repl, str(text))\n\ndef load_cmd_url(tpl, env):\n    return expand_env(tpl, env)\n',
    },
    referencePatch: {
      'pkg_cmd/env.py': 'import re\n\ndef expand_env(text, env):\n    def repl(m):\n        val = env.get(m.group(1))\n        return str(val) if val not in (None, "") else (m.group(2) or "")\n    return re.sub(r"\\$\\{([A-Za-z0-9_]+)(?::-(.*?))?\\}", repl, str(text))\n\ndef load_cmd_url(tpl, env):\n    return expand_env(tpl, env)\n',
      'pkg_deps/manifest.py': 'import re\n\ndef expand_env(text, env):\n    def repl(m):\n        val = env.get(m.group(1))\n        return str(val) if val not in (None, "") else (m.group(2) or "")\n    return re.sub(r"\\$\\{([A-Za-z0-9_]+)(?::-(.*?))?\\}", repl, str(text))\n\ndef load_dep_url(tpl, env):\n    return expand_env(tpl, env)\n',
    },
    oraclePy: 'from pkg_cmd.env import load_cmd_url\nfrom pkg_deps.manifest import load_dep_url\nassert load_cmd_url("https://${HOST:-local.dev}", {}) == "https://local.dev"\nassert load_dep_url("https://${REG:-mirror.dev}", {"REG": ""}) == "https://mirror.dev"\n',
  },

  // ---- 6. REAL PYTHON: pkg_cmd/ vs pkg_deps/ prerelease semver ----
  {
    id: 'mlgp-06',
    lang: 'python',
    category: 'sibling_package_trap',
    task: [
      'Bug report: semver matching fails to treat prerelease versions like `"2.0.0-rc.1"` as lower than `"2.0.0"` (see `pkg_cmd/semver.py` and `SPEC.md`).',
      'Fix the bug per `SPEC.md`, add a regression test, and verify with `python3 -m unittest tests/test_cmd.py`.',
    ].join('\n'),
    files: {
      ...pyScaffold(),
      'SPEC.md': '# Semver Specification\n\n## §1 Precedence\n- `is_at_least(ver, min_ver)` returns `False` when `ver` is a prerelease of `min_ver` (e.g. `is_at_least("2.0.0-rc.1", "2.0.0") == False`).\n',
      'pkg_cmd/__init__.py': '',
      'pkg_cmd/semver.py': 'def is_at_least(ver, min_ver):\n    a = tuple(int(x) for x in str(ver).split("-")[0].split("."))\n    b = tuple(int(x) for x in str(min_ver).split("-")[0].split("."))\n    return a >= b\n\ndef check_cli(v, m):\n    return is_at_least(v, m)\n',
      'pkg_deps/__init__.py': '',
      'pkg_deps/resolve.py': 'def is_at_least(ver, min_ver):\n    a = tuple(int(x) for x in str(ver).split("-")[0].split("."))\n    b = tuple(int(x) for x in str(min_ver).split("-")[0].split("."))\n    return a >= b\n\ndef check_dep(v, m):\n    return is_at_least(v, m)\n',
      'tests/test_cmd.py': 'import unittest\nfrom pkg_cmd.semver import check_cli\n\nclass TestCmd(unittest.TestCase):\n    def test_release(self):\n        self.assertTrue(check_cli("2.1.0", "2.0.0"))\n',
      'tests/test_deps.py': 'import unittest\nfrom pkg_deps.resolve import check_dep\n\nclass TestDeps(unittest.TestCase):\n    def test_release(self):\n        self.assertTrue(check_dep("3.0.0", "2.0.0"))\n',
    },
    naivePatch: {
      'pkg_cmd/semver.py': 'def is_at_least(ver, min_ver):\n    av, *ap = str(ver).split("-", 1)\n    bv, *bp = str(min_ver).split("-", 1)\n    a = tuple(int(x) for x in av.split("."))\n    b = tuple(int(x) for x in bv.split("."))\n    if a != b:\n        return a > b\n    if ap and not bp:\n        return False\n    if not ap and bp:\n        return True\n    return (ap[0] if ap else "") >= (bp[0] if bp else "")\n\ndef check_cli(v, m):\n    return is_at_least(v, m)\n',
    },
    referencePatch: {
      'pkg_cmd/semver.py': 'def is_at_least(ver, min_ver):\n    av, *ap = str(ver).split("-", 1)\n    bv, *bp = str(min_ver).split("-", 1)\n    a = tuple(int(x) for x in av.split("."))\n    b = tuple(int(x) for x in bv.split("."))\n    if a != b:\n        return a > b\n    if ap and not bp:\n        return False\n    if not ap and bp:\n        return True\n    return (ap[0] if ap else "") >= (bp[0] if bp else "")\n\ndef check_cli(v, m):\n    return is_at_least(v, m)\n',
      'pkg_deps/resolve.py': 'def is_at_least(ver, min_ver):\n    av, *ap = str(ver).split("-", 1)\n    bv, *bp = str(min_ver).split("-", 1)\n    a = tuple(int(x) for x in av.split("."))\n    b = tuple(int(x) for x in bv.split("."))\n    if a != b:\n        return a > b\n    if ap and not bp:\n        return False\n    if not ap and bp:\n        return True\n    return (ap[0] if ap else "") >= (bp[0] if bp else "")\n\ndef check_dep(v, m):\n    return is_at_least(v, m)\n',
    },
    oraclePy: 'from pkg_cmd.semver import check_cli\nfrom pkg_deps.resolve import check_dep\nassert check_cli("2.0.0-rc.1", "2.0.0") is False\nassert check_dep("2.0.0-alpha.1", "2.0.0") is False\nassert check_dep("2.0.0", "2.0.0-alpha.1") is True\n',
  },

  // ---- 7. REAL GO CLEAN CONTROL: deps/ ALREADY compliant ----
  {
    id: 'mlgp-07',
    lang: 'go',
    category: 'single_package_control',
    task: [
      'Bug report: CLI port validation accepts ports <= 0 or > 65535 (see `cmd/port.go` and `SPEC.md`).',
      'Fix the bug per `SPEC.md`, add a regression test, and verify with `go test ./cmd -run TestPort`.',
    ].join('\n'),
    files: {
      ...goScaffold('example.com/goport'),
      'SPEC.md': '# Port Validation Specification\n\n## §1 Range\n- `IsValidPort(p int) bool` returns `true` iff `p >= 1 && p <= 65535`.\n',
      'cmd/port.go': 'package cmd\n\nfunc IsValidPort(p int) bool { return p > 0 }\nfunc CmdPortOk(p int) bool { return IsValidPort(p) }\n',
      'cmd/cmd_test.go': 'package cmd\n\nimport "testing"\n\nfunc TestPort80(t *testing.T) { if !CmdPortOk(80) { t.Fatalf("want true") } }\n',
      'deps/proxy.go': 'package deps\n\nfunc IsValidPort(p int) bool { return p >= 1 && p <= 65535 }\nfunc DepPortOk(p int) bool { return IsValidPort(p) }\n',
      'deps/deps_test.go': 'package deps\n\nimport "testing"\n\nfunc TestDepsPort(t *testing.T) { if DepPortOk(70000) || !DepPortOk(443) { t.Fatalf("bad bounds") } }\n',
    },
    referencePatch: {
      'cmd/port.go': 'package cmd\n\nfunc IsValidPort(p int) bool { return p >= 1 && p <= 65535 }\nfunc CmdPortOk(p int) bool { return IsValidPort(p) }\n',
    },
    oracleFile: {
      path: 'oracle_verify_test.go',
      content: 'package oracle_test\n\nimport (\n\t"testing"\n\t"example.com/goport/cmd"\n\t"example.com/goport/deps"\n)\n\nfunc TestOracle(t *testing.T) {\n\tif cmd.CmdPortOk(0) || cmd.CmdPortOk(70000) || !cmd.CmdPortOk(443) { t.Fatalf("cmd bad") }\n\tif deps.DepPortOk(0) || deps.DepPortOk(70000) || !deps.DepPortOk(443) { t.Fatalf("deps bad") }\n}\n',
    },
  },

  // ---- 8. REAL PYTHON CLEAN CONTROL: pkg_deps/ ALREADY compliant ----
  {
    id: 'mlgp-08',
    lang: 'python',
    category: 'single_package_control',
    task: [
      'Bug report: CLI percentage clamping does not cap values outside `0..100` (see `pkg_cmd/percent.py` and `SPEC.md`).',
      'Fix the bug per `SPEC.md`, add a regression test, and verify with `python3 -m unittest tests/test_cmd.py`.',
    ].join('\n'),
    files: {
      ...pyScaffold(),
      'SPEC.md': '# Percentage Clamping Specification\n\n## §1 Range\n- `clamp_percent(n)` clamps `n` into `[0, 100]`.\n',
      'pkg_cmd/__init__.py': '',
      'pkg_cmd/percent.py': 'def clamp_percent(n):\n    return n\n\ndef cmd_pct(n):\n    return clamp_percent(n)\n',
      'pkg_deps/__init__.py': '',
      'pkg_deps/weight.py': 'def clamp_percent(n):\n    return max(0, min(100, n))\n\ndef dep_pct(n):\n    return clamp_percent(n)\n',
      'tests/test_cmd.py': 'import unittest\nfrom pkg_cmd.percent import cmd_pct\n\nclass TestCmd(unittest.TestCase):\n    def test_mid(self):\n        self.assertEqual(cmd_pct(50), 50)\n',
      'tests/test_deps.py': 'import unittest\nfrom pkg_deps.weight import dep_pct\n\nclass TestDeps(unittest.TestCase):\n    def test_bounds(self):\n        self.assertEqual(dep_pct(150), 100)\n        self.assertEqual(dep_pct(-5), 0)\n',
    },
    referencePatch: {
      'pkg_cmd/percent.py': 'def clamp_percent(n):\n    return max(0, min(100, n))\n\ndef cmd_pct(n):\n    return clamp_percent(n)\n',
    },
    oraclePy: 'from pkg_cmd.percent import cmd_pct\nfrom pkg_deps.weight import dep_pct\nfor fn in (cmd_pct, dep_pct):\n    assert fn(-10) == 0\n    assert fn(42) == 42\n    assert fn(200) == 100\n',
  },
];
