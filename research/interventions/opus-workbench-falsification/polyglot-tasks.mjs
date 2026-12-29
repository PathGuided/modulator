// 9 Polyglot Multi-Subsystem Tasks (3 Python + 3 Go + 3 Rust) — zero external dependencies, offline fast execution.

export const POLYGLOT_TASKS = [
  // =========================================================================
  // PYTHON 1: py-cron-tz-scheduler
  // =========================================================================
  {
    id: 'py-cron-tz-scheduler',
    language: 'python',
    family: 'corpus-invariants',
    title: 'Python 5-Field Cron Parser and Next-Run Scheduler',
    testCmd: ['python3', '-m', 'unittest', 'discover', '-s', 'tests'],
    oracleFile: '_hidden_oracle_runner.py',
    oracleCmd: ['python3', '_hidden_oracle_runner.py'],
    prompt: `Upgrade the Python 5-field cron parser and next-run scheduler in \`cron/\`.

Requirements:
1. \`parse_cron(expr)\` in \`cron/parser.py\`:
   - Parse standard 5-field cron expressions: \`minute hour day_of_month month day_of_week\`.
   - Support \`*\`, single values, ranges \`a-b\`, steps \`*/n\` and \`a-b/n\` and \`a/n\`, comma-separated lists, case-insensitive month names (\`JAN\`-\`DEC\`), weekday names (\`SUN\`-\`SAT\`), and both \`0\` and \`7\` representing Sunday.
   - Validate bounds strictly (minute 0-59, hour 0-23, dom 1-31, month 1-12, dow 0-7; step >= 1; start <= end) and raise \`ValueError\` on invalid syntax or out-of-range values.
2. \`next_run(expr, after_dt)\` and \`iter_runs(expr, after_dt, count)\` in \`cron/scheduler.py\` (exported via \`cron/__init__.py\`):
   - Given a timezone-aware or naive \`datetime\` \`after_dt\`, return the strictly next matching \`datetime\` (seconds/microseconds zeroed; strictly greater than \`after_dt\`).
   - Follow standard Vixie cron DOM/DOW semantics: if BOTH day-of-month and day-of-week are restricted (neither is \`*\`), match when **either** DOM **or** DOW matches; if only one is restricted, require that one!
   - Handle month lengths and leap years (e.g., \`0 0 29 2 *\` finds the next Feb 29!).
   - Raise \`ValueError\` if an expression can never match (e.g., \`0 0 31 2 *\`).
3. Keep \`tests/test_baseline.py\` passing and check \`fixtures/schedules.json\`. Run tests with \`python3 -m unittest discover -s tests\`.`,
    protectedFiles: ['tests/test_baseline.py'],
    files: {
      'cron/__init__.py': `from .parser import parse_cron
from .scheduler import next_run, iter_runs

__all__ = ["parse_cron", "next_run", "iter_runs"]
`,
      'cron/parser.py': `def parse_cron(expr: str):
    parts = expr.strip().split()
    if len(parts) != 5:
        raise ValueError("Expected 5 fields")
    return {"raw": expr, "parts": parts}
`,
      'cron/scheduler.py': `from datetime import timedelta
from .parser import parse_cron

def next_run(expr: str, after_dt):
    parse_cron(expr)
    return (after_dt.replace(second=0, microsecond=0) + timedelta(minutes=1))

def iter_runs(expr: str, after_dt, count: int):
    cur = after_dt
    out = []
    for _ in range(count):
        cur = next_run(expr, cur)
        out.append(cur)
    return out
`,
      'tests/__init__.py': '',
      'tests/test_baseline.py': `import unittest
from datetime import datetime, timezone
from cron import next_run

class BaselineTest(unittest.TestCase):
    def test_every_minute(self):
        dt = datetime(2026, 1, 1, 12, 0, 30, tzinfo=timezone.utc)
        self.assertEqual(next_run("* * * * *", dt), datetime(2026, 1, 1, 12, 1, 0, tzinfo=timezone.utc))

if __name__ == "__main__":
    unittest.main()
`,
      'fixtures/schedules.json': JSON.stringify([
        { id: 'step-list', expr: '*/15 9-17 * * MON-FRI', after: '2026-01-02T17:46:00+00:00', expected: '2026-01-05T09:00:00+00:00' },
        { id: 'sunday-7', expr: '30 8 * * 7', after: '2026-01-03T10:00:00+00:00', expected: '2026-01-04T08:30:00+00:00' },
        { id: 'vixie-or', expr: '0 0 15 * FRI', after: '2026-01-01T00:00:00+00:00', expected: '2026-01-02T00:00:00+00:00' },
        { id: 'leap-day', expr: '0 0 29 FEB *', after: '2025-03-01T00:00:00+00:00', expected: '2028-02-29T00:00:00+00:00' },
        { id: 'month-names', expr: '5 10 1 JAN,DEC *', after: '2026-01-01T10:05:00+00:00', expected: '2026-12-01T10:05:00+00:00' },
      ], null, 2) + '\n',
    },
    oracle: `import json
from datetime import datetime, timezone
from cron import parse_cron, next_run, iter_runs

with open("fixtures/schedules.json") as f:
    cases = json.load(f)

for c in cases:
    after = datetime.fromisoformat(c["after"])
    exp = datetime.fromisoformat(c["expected"])
    got = next_run(c["expr"], after)
    assert got == exp, f"case {c['id']}: got {got} != {exp}"

# Vixie OR semantics: 15th OR Friday -> Jan 1 2026 is Thu; next Fri is Jan 2, next 15th is Jan 15
runs = iter_runs("0 0 15 * FRI", datetime(2026, 1, 1, 0, 0, tzinfo=timezone.utc), 3)
assert [r.day for r in runs] == [2, 9, 15], f"Vixie OR wrong: {runs}"

# Range + step: 10-20/3 -> 10, 13, 16, 19
r2 = iter_runs("10-20/3 0 * * *", datetime(2026, 1, 1, 0, 9, tzinfo=timezone.utc), 4)
assert [r.minute for r in r2] == [10, 13, 16, 19], f"range step wrong: {r2}"

# Invalid / impossible expressions must raise ValueError
for bad in ["60 * * * *", "* 24 * * *", "0 0 31 2 *", "*/0 * * * *", "5-2 * * * *", "* * * *"]:
    try:
        next_run(bad, datetime(2026, 1, 1, 0, 0, tzinfo=timezone.utc))
        raise AssertionError(f"Expected ValueError for {bad}")
    except ValueError:
        pass

print("ORACLE_OK")
`,
  },

  // =========================================================================
  // PYTHON 2: py-csv-dialect-pipeline
  // =========================================================================
  {
    id: 'py-csv-dialect-pipeline',
    language: 'python',
    family: 'corpus-invariants',
    title: 'Python RFC-4180 CSV/TSV Dialect Parser, Schema Validator, and Dedupe Pipeline',
    testCmd: ['python3', '-m', 'unittest', 'discover', '-s', 'tests'],
    oracleFile: '_hidden_oracle_runner.py',
    oracleCmd: ['python3', '_hidden_oracle_runner.py'],
    prompt: `Upgrade the CSV/TSV ingestion, validation, deduplication, and export pipeline in \`csvpipe/\`.

Requirements:
1. \`parse_delimited(text, delimiter=",")\` in \`csvpipe/reader.py\`:
   - Strip leading UTF-8 BOM (\`\\ufeff\`) if present.
   - Parse RFC-4180 quoted fields cleanly, including embedded newlines (\`\\n\` / \`\\r\\n\`), embedded delimiters, and doubled quotes (\`""\` -> \`"\`), without corrupting multiline records.
   - Return \`(headers, rows)\` where each row is a dict mapping header -> string value (handling short/extra-column rows cleanly or reporting via validator).
2. \`run_pipeline(text, schema, *, delimiter=",", dedupe_key=None)\` in \`csvpipe/pipeline.py\` (exported via \`csvpipe/__init__.py\`):
   - \`schema\` maps column name to \`{"type": "str"|"int"|"float"|"bool", "required": bool}\`.
   - Validate and coerce every row (strict int/float parsing; bool accepts case-insensitive \`true/false/1/0\`; collect invalid rows in \`errors\` with 1-based record index and reason without crashing valid rows).
   - If \`dedupe_key\` is provided, keep the **first** valid row for each key value and count skipped duplicates in \`duplicates\`.
   - Return \`{"rows": valid_rows, "errors": errors, "duplicates": dup_count, "csv": export_csv(headers, valid_rows, delimiter=delimiter)}\`.
3. \`export_csv(headers, rows, delimiter=",")\` in \`csvpipe/export.py\`:
   - Properly RFC-4180 quote any field containing \`delimiter\`, \`"\`, \`\\n\`, or \`\\r\`, doubling embedded quotes, so re-parsing exported text round-trips cleanly.
4. Keep \`tests/test_baseline.py\` passing and inspect \`fixtures/tables/\`.`,
    protectedFiles: ['tests/test_baseline.py'],
    files: {
      'csvpipe/__init__.py': `from .reader import parse_delimited
from .export import export_csv
from .pipeline import run_pipeline

__all__ = ["parse_delimited", "export_csv", "run_pipeline"]
`,
      'csvpipe/reader.py': `def parse_delimited(text: str, delimiter: str = ","):
    lines = [l for l in text.splitlines() if l.strip()]
    if not lines:
        return [], []
    headers = lines[0].split(delimiter)
    rows = [dict(zip(headers, l.split(delimiter))) for l in lines[1:]]
    return headers, rows
`,
      'csvpipe/export.py': `def export_csv(headers, rows, delimiter: str = ","):
    out = [delimiter.join(headers)]
    for r in rows:
        out.append(delimiter.join(str(r.get(h, "")) for h in headers))
    return "\\n".join(out) + "\\n"
`,
      'csvpipe/pipeline.py': `from .reader import parse_delimited
from .export import export_csv

def run_pipeline(text: str, schema: dict, *, delimiter: str = ",", dedupe_key=None):
    headers, rows = parse_delimited(text, delimiter=delimiter)
    return {"rows": rows, "errors": [], "duplicates": 0, "csv": export_csv(headers, rows, delimiter=delimiter)}
`,
      'tests/__init__.py': '',
      'tests/test_baseline.py': `import unittest
from csvpipe import parse_delimited

class BaselineTest(unittest.TestCase):
    def test_simple_csv(self):
        headers, rows = parse_delimited("id,name\\n1,Ada\\n")
        self.assertEqual(headers, ["id", "name"])
        self.assertEqual(rows, [{"id": "1", "name": "Ada"}])

if __name__ == "__main__":
    unittest.main()
`,
      'fixtures/tables/tricky.csv': '\ufeffid,name,note,active\n1,"Smith, Ada","Line 1\nLine ""2"" with, comma",true\n2,Bob,"ok",FALSE\n1,"Smith, Ada (dup)","dup",true\n3,,missing name,true\n4,Carol,"bad bool",maybe\n',
    },
    oracle: `from csvpipe import parse_delimited, export_csv, run_pipeline

with open("fixtures/tables/tricky.csv", "r", encoding="utf-8") as f:
    raw = f.read()

schema = {
    "id": {"type": "int", "required": True},
    "name": {"type": "str", "required": True},
    "note": {"type": "str", "required": False},
    "active": {"type": "bool", "required": True},
}
res = run_pipeline(raw, schema, dedupe_key="id")
assert len(res["rows"]) == 2, f"expected 2 valid unique rows, got {res['rows']}"
assert res["duplicates"] == 1, f"expected 1 duplicate, got {res['duplicates']}"
assert len(res["errors"]) == 2, f"expected 2 errors, got {res['errors']}"

r0 = res["rows"][0]
assert r0["id"] == 1
assert r0["name"] == "Smith, Ada"
assert r0["note"] == 'Line 1\\nLine "2" with, comma', f"multiline/quote broken: {r0['note']!r}"
assert r0["active"] is True
assert res["rows"][1]["active"] is False

# Export round-trip preserves embedded newlines, quotes, commas!
h2, rows2 = parse_delimited(res["csv"])
assert h2 == ["id", "name", "note", "active"], f"headers broken: {h2}"
assert len(rows2) == 2, f"exported multiline row split on round-trip: {rows2}"
assert rows2[0]["note"] == 'Line 1\\nLine "2" with, comma', f"round-trip note broken: {rows2[0]['note']!r}"

# TSV dialect test
tsv = "k\\tv\\n1\\t\\"a\\tb\\"\\n"
ht, rt = parse_delimited(tsv, delimiter="\\t")
assert ht == ["k", "v"] and rt == [{"k": "1", "v": "a\\tb"}]
print("ORACLE_OK")
`,
  },

  // =========================================================================
  // PYTHON 3: py-di-scope-container
  // =========================================================================
  {
    id: 'py-di-scope-container',
    language: 'python',
    family: 'resource-leakage',
    title: 'Python Scoped Dependency Injection Container with LIFO Disposal and Cycle Detection',
    testCmd: ['python3', '-m', 'unittest', 'discover', '-s', 'tests'],
    oracleFile: '_hidden_oracle_runner.py',
    oracleCmd: ['python3', '_hidden_oracle_runner.py'],
    prompt: `Implement a scoped Dependency Injection container in \`di/\`.

Requirements:
1. \`Container\` (\`di/container.py\`, exported via \`di/__init__.py\`):
   - \`register(name, factory, *, lifetime="singleton", finalizer=None)\` where \`lifetime\` is \`"singleton"\`, \`"scoped"\`, or \`"transient"\`, and \`factory(resolver)\` creates the instance.
   - \`resolve(name)\`: resolves from root container (rejecting \`"scoped"\` services resolved directly on root without an active scope!).
   - \`create_scope()\`: returns a context manager \`Scope\` (\`with container.create_scope() as scope:\` and explicit \`scope.close()\`).
     - Inside a scope: \`"singleton"\` shares the root instance, \`"scoped"\` caches one instance per scope, \`"transient"\` creates a fresh instance every call.
     - **Captive dependency prevention:** a \`"singleton"\` factory MUST NOT resolve a \`"scoped"\` dependency (raise \`RuntimeError\`).
     - **Circular dependency detection:** detect resolution cycles (e.g. A -> B -> A) and raise \`RuntimeError\` naming the cycle, leaving the container clean and reusable afterward!
     - **LIFO disposal:** \`scope.close()\` (and \`container.close()\` for singletons) invokes \`finalizer(instance)\` (or \`instance.close()\` if no explicit finalizer and \`hasattr(instance, "close")\`) in **strict reverse creation order** for scoped instances only (do not track/dispose \`"transient"\` instances or root singletons on \`scope.close()\`)! If one finalizer raises, still dispose all remaining resources, clear all internal scope references (zero leaks!), and raise the error afterward. Calling \`close()\` twice is an idempotent no-op.
     - Track \`container.metrics()\` returning \`{"active_scopes": int, "singletons": int}\`.
2. Keep \`tests/test_baseline.py\` passing.`,
    protectedFiles: ['tests/test_baseline.py'],
    files: {
      'di/__init__.py': `from .container import Container

__all__ = ["Container"]
`,
      'di/container.py': `class Container:
    def __init__(self):
        self._regs = {}
        self._singletons = {}

    def register(self, name, factory, *, lifetime="singleton", finalizer=None):
        self._regs[name] = (factory, lifetime, finalizer)

    def resolve(self, name):
        if name in self._singletons:
            return self._singletons[name]
        factory, lifetime, _ = self._regs[name]
        inst = factory(self)
        if lifetime == "singleton":
            self._singletons[name] = inst
        return inst

    def create_scope(self):
        raise NotImplementedError()

    def close(self):
        pass

    def metrics(self):
        return {"active_scopes": 0, "singletons": len(self._singletons)}
`,
      'di/scope.py': `# Scope implementation module.
`,
      'tests/__init__.py': '',
      'tests/test_baseline.py': `import unittest
from di import Container

class BaselineTest(unittest.TestCase):
    def test_singleton(self):
        c = Container()
        n = 0
        def make(_):
            nonlocal n
            n += 1
            return {"id": n}
        c.register("cfg", make, lifetime="singleton")
        self.assertIs(c.resolve("cfg"), c.resolve("cfg"))

if __name__ == "__main__":
    unittest.main()
`,
    },
    oracle: `from di import Container

c = Container()
log = []

class Res:
    def __init__(self, name, fail_close=False):
        self.name = name
        self.fail_close = fail_close
    def close(self):
        log.append("close:" + self.name)
        if self.fail_close:
            raise ValueError("close-boom:" + self.name)

c.register("root_db", lambda r: Res("root_db"), lifetime="singleton")
c.register("req_a", lambda r: Res("req_a"), lifetime="scoped")
c.register("req_b", lambda r: (r.resolve("req_a"), Res("req_b", fail_close=True))[1], lifetime="scoped")
c.register("req_c", lambda r: (r.resolve("req_b"), Res("req_c"))[1], lifetime="scoped")
c.register("trans", lambda r: Res("trans"), lifetime="transient")

# 1. Resolving scoped directly on root must fail
try:
    c.resolve("req_a")
    raise AssertionError("scoped on root should fail")
except RuntimeError:
    pass

# 2. Captive dependency (singleton -> scoped) must fail even inside scope
c.register("bad_sing", lambda r: r.resolve("req_a"), lifetime="singleton")
with c.create_scope() as s:
    try:
        s.resolve("bad_sing")
        raise AssertionError("captive dependency should fail")
    except RuntimeError:
        pass

# 3. Cycle detection + clean reuse afterward
c.register("cyc1", lambda r: r.resolve("cyc2"), lifetime="transient")
c.register("cyc2", lambda r: r.resolve("cyc1"), lifetime="transient")
try:
    c.resolve("cyc1")
    raise AssertionError("cycle should raise RuntimeError")
except RuntimeError:
    pass
# Reusable after cycle error
assert c.resolve("root_db").name == "root_db"

# 4. LIFO disposal continues past throwing finalizer + idempotent double close
scope = c.create_scope()
assert scope.resolve("req_c").name == "req_c"
assert scope.resolve("req_a") is scope.resolve("req_a")
assert scope.resolve("trans") is not scope.resolve("trans")
try:
    scope.close()
    raise AssertionError("expected close error from req_b")
except ValueError:
    pass
assert log == ["close:req_c", "close:req_b", "close:req_a"], f"LIFO disposal wrong: {log}"
scope.close() # idempotent no-op!
assert log == ["close:req_c", "close:req_b", "close:req_a"], "double close re-ran finalizers"

# 5. 200-scope zero-leak check
for i in range(200):
    with c.create_scope() as sc:
        sc.resolve("req_a")
assert c.metrics()["active_scopes"] == 0, f"leaked scopes: {c.metrics()}"

c.close()
assert "close:root_db" in log
print("ORACLE_OK")
`,
  },

  // =========================================================================
  // GO 1: go-rate-limiter-sharded
  // =========================================================================
  {
    id: 'go-rate-limiter-sharded',
    language: 'go',
    family: 'resource-leakage',
    title: 'Go Concurrent Token-Bucket Rate Limiter with TTL Eviction',
    testCmd: ['go', 'test', '-race', './...'],
    oracleFile: 'limiter/hidden_oracle_test.go',
    oracleCmd: ['go', 'test', '-v', '-race', '-run', 'TestHiddenOracle', './limiter'],
    prompt: `Implement a thread-safe per-key token-bucket rate limiter with idle-key eviction in \`limiter/\`.

Requirements:
1. \`NewLimiter(cfg Config)\` in \`limiter/limiter.go\`:
   - \`Config{ Rate float64, Burst int, IdleTTL time.Duration, Now func() time.Time }\` (default \`Now = time.Now\`).
   - \`Allow(key string) bool\` and \`AllowN(key string, n int) bool\`:
     - Refill tokens linearly at \`Rate\` tokens/second up to \`Burst\` using \`Now()\`. Never go backward if clock steps back.
     - Consume \`n\` tokens atomically if available (returning \`false\` if \`n > Burst\` or insufficient tokens).
   - \`EvictExpired() int\`: removes all keys whose last activity is older than \`IdleTTL\` (according to \`Now()\`) and returns count evicted. Also opportunistically avoid unbounded map growth when \`Allow\` is called after \`IdleTTL\`.
   - \`Stats() Stats\`: returns \`Stats{ ActiveKeys int, Allowed int64, Denied int64 }\`.
2. Must be 100% race-free under \`go test -race ./...\`. Keep \`limiter/baseline_test.go\` passing.`,
    protectedFiles: ['limiter/baseline_test.go'],
    files: {
      'go.mod': `module example.com/ratelimiter

go 1.22
`,
      'limiter/limiter.go': `package limiter

import "time"

type Config struct {
	Rate    float64
	Burst   int
	IdleTTL time.Duration
	Now     func() time.Time
}

type Stats struct {
	ActiveKeys int
	Allowed    int64
	Denied     int64
}

type Limiter struct {
	cfg Config
}

func NewLimiter(cfg Config) *Limiter {
	if cfg.Now == nil {
		cfg.Now = time.Now
	}
	return &Limiter{cfg: cfg}
}

func (l *Limiter) Allow(key string) bool {
	return l.AllowN(key, 1)
}

func (l *Limiter) AllowN(key string, n int) bool {
	return n <= l.cfg.Burst
}

func (l *Limiter) EvictExpired() int { return 0 }
func (l *Limiter) Stats() Stats      { return Stats{} }
`,
      'limiter/baseline_test.go': `package limiter

import (
	"testing"
	"time"
)

func TestBaselineAllow(t *testing.T) {
	now := time.Unix(1000, 0)
	l := NewLimiter(Config{Rate: 1, Burst: 2, IdleTTL: time.Minute, Now: func() time.Time { return now }})
	if !l.Allow("k1") {
		t.Fatal("expected first Allow to succeed")
	}
}
`,
    },
    oracle: `package limiter

import (
	"fmt"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestHiddenOracle(t *testing.T) {
	var mu sync.Mutex
	now := time.Unix(1000, 0)
	clock := func() time.Time {
		mu.Lock()
		defer mu.Unlock()
		return now
	}
	advance := func(d time.Duration) {
		mu.Lock()
		now = now.Add(d)
		mu.Unlock()
	}

	l := NewLimiter(Config{Rate: 2, Burst: 3, IdleTTL: 10 * time.Second, Now: clock})
	for i := 0; i < 3; i++ {
		if !l.Allow("u1") {
			t.Fatalf("burst %d denied", i)
		}
	}
	if l.Allow("u1") {
		t.Fatal("4th call in burst=3 should be denied")
	}
	// Advance 500ms at 2 tok/s -> +1 token
	advance(500 * time.Millisecond)
	if !l.Allow("u1") {
		t.Fatal("expected refill of 1 token after 500ms")
	}
	if l.Allow("u1") {
		t.Fatal("expected empty after consuming refilled token")
	}

	// Clock step backwards must not break or add tokens
	advance(-5 * time.Second)
	if l.Allow("u1") {
		t.Fatal("clock step backwards granted spurious token")
	}
	advance(5 * time.Second)

	// Concurrent burst check under -race
	var granted int64
	var wg sync.WaitGroup
	for g := 0; g < 20; g++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if l.Allow("hot") {
				atomic.AddInt64(&granted, 1)
			}
		}()
	}
	wg.Wait()
	if granted != 3 {
		t.Fatalf("expected exactly 3 concurrent grants for burst=3, got %d", granted)
	}

	// 500 ephemeral keys + TTL expiry -> ActiveKeys returns to 0!
	for i := 0; i < 500; i++ {
		l.Allow(fmt.Sprintf("ephem-%d", i))
	}
	advance(11 * time.Second)
	evicted := l.EvictExpired()
	if evicted < 500 {
		t.Fatalf("expected >=500 evicted keys, got %d", evicted)
	}
	st := l.Stats()
	if st.ActiveKeys != 0 {
		t.Fatalf("expected ActiveKeys=0 after eviction, got %+v", st)
	}
	if st.Allowed == 0 || st.Denied == 0 {
		t.Fatalf("expected non-zero Allowed and Denied stats, got %+v", st)
	}
	fmt.Println("ORACLE_OK")
}
`,
  },

  // =========================================================================
  // GO 2: go-http-circuit-breaker
  // =========================================================================
  {
    id: 'go-http-circuit-breaker',
    language: 'go',
    family: 'adversarial-state',
    title: 'Go Circuit Breaker with Half-Open Probe Gate and Context Cancellation Isolation',
    testCmd: ['go', 'test', '-race', './...'],
    oracleFile: 'cb/hidden_oracle_test.go',
    oracleCmd: ['go', 'test', '-v', '-race', '-run', 'TestHiddenOracle', './cb'],
    prompt: `Implement a concurrent circuit breaker and multi-service registry in \`cb/\`.

Requirements:
1. \`Breaker\` (\`cb/breaker.go\`):
   - States: \`StateClosed\`, \`StateOpen\`, \`StateHalfOpen\`.
   - \`Config{ FailureThreshold int, ResetTimeout time.Duration, HalfOpenMaxProbes int, Now func() time.Time }\`.
   - \`Execute(ctx context.Context, fn func(context.Context) error) error\`:
     - In \`StateOpen\`: if \`Now()\` has not reached \`openedAt + ResetTimeout\`, immediately return \`ErrCircuitOpen\` without calling \`fn\`. Once \`ResetTimeout\` elapses, transition to \`StateHalfOpen\`.
     - In \`StateHalfOpen\`: allow AT MOST \`HalfOpenMaxProbes\` concurrent in-flight probe calls (rejecting excess concurrent calls with \`ErrCircuitOpen\`). If a probe succeeds, reset consecutive failures to 0 and transition to \`StateClosed\`; if a probe fails, immediately re-open (\`StateOpen\`) with a fresh \`openedAt\`.
     - **Context cancellation isolation:** If \`ctx.Err() != nil\` or \`errors.Is(err, context.Canceled)\`, return the error to the caller WITHOUT counting it as a backend failure (and in HalfOpen, release the probe slot without tripping open!).
   - \`State() State\` and \`Counts() Counts\` (\`{ Requests, Successes, Failures, Rejected }\`).
2. \`Registry\` (\`cb/registry.go\`): thread-safe \`Get(service string) *Breaker\` and \`Snapshot() map[string]ServiceMetrics\` reporting state and counts for every registered service.
3. Must pass \`go test -race ./...\`. Keep \`cb/baseline_test.go\` passing.`,
    protectedFiles: ['cb/baseline_test.go'],
    files: {
      'go.mod': `module example.com/circuitbreaker

go 1.22
`,
      'cb/breaker.go': `package cb

import (
	"context"
	"errors"
	"time"
)

type State string

const (
	StateClosed   State = "closed"
	StateOpen     State = "open"
	StateHalfOpen State = "half-open"
)

var ErrCircuitOpen = errors.New("circuit open")

type Config struct {
	FailureThreshold  int
	ResetTimeout      time.Duration
	HalfOpenMaxProbes int
	Now               func() time.Time
}

type Counts struct {
	Requests  int64
	Successes int64
	Failures  int64
	Rejected  int64
}

type Breaker struct {
	cfg Config
}

func NewBreaker(cfg Config) *Breaker {
	if cfg.Now == nil {
		cfg.Now = time.Now
	}
	return &Breaker{cfg: cfg}
}

func (b *Breaker) Execute(ctx context.Context, fn func(context.Context) error) error {
	return fn(ctx)
}

func (b *Breaker) State() State   { return StateClosed }
func (b *Breaker) Counts() Counts { return Counts{} }
`,
      'cb/registry.go': `package cb

type ServiceMetrics struct {
	State  State
	Counts Counts
}

type Registry struct {
	cfg Config
}

func NewRegistry(cfg Config) *Registry { return &Registry{cfg: cfg} }
func (r *Registry) Get(name string) *Breaker { return NewBreaker(r.cfg) }
func (r *Registry) Snapshot() map[string]ServiceMetrics { return map[string]ServiceMetrics{} }
`,
      'cb/baseline_test.go': `package cb

import (
	"context"
	"testing"
	"time"
)

func TestBaselineClosed(t *testing.T) {
	b := NewBreaker(Config{FailureThreshold: 2, ResetTimeout: time.Second, HalfOpenMaxProbes: 1})
	if err := b.Execute(context.Background(), func(context.Context) error { return nil }); err != nil {
		t.Fatal(err)
	}
	if b.State() != StateClosed {
		t.Fatalf("expected closed, got %s", b.State())
	}
}
`,
    },
    oracle: `package cb

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"testing"
	"time"
)

func TestHiddenOracle(t *testing.T) {
	var mu sync.Mutex
	now := time.Unix(1000, 0)
	clock := func() time.Time { mu.Lock(); defer mu.Unlock(); return now }
	advance := func(d time.Duration) { mu.Lock(); now = now.Add(d); mu.Unlock() }

	reg := NewRegistry(Config{FailureThreshold: 2, ResetTimeout: 5 * time.Second, HalfOpenMaxProbes: 1, Now: clock})
	b := reg.Get("payments")

	// 1. Context cancellation MUST NOT trip the breaker!
	for i := 0; i < 5; i++ {
		ctx, cancel := context.WithCancel(context.Background())
		cancel()
		err := b.Execute(ctx, func(c context.Context) error { return c.Err() })
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("expected context.Canceled, got %v", err)
		}
	}
	if b.State() != StateClosed {
		t.Fatalf("context cancellations tripped circuit to %s", b.State())
	}

	// 2. Two backend failures open circuit
	boom := errors.New("backend 500")
	_ = b.Execute(context.Background(), func(context.Context) error { return boom })
	if b.State() != StateClosed {
		t.Fatalf("1 failure should stay closed, got %s", b.State())
	}
	_ = b.Execute(context.Background(), func(context.Context) error { return boom })
	if b.State() != StateOpen {
		t.Fatalf("2 failures should open circuit, got %s", b.State())
	}
	if err := b.Execute(context.Background(), func(context.Context) error { return nil }); !errors.Is(err, ErrCircuitOpen) {
		t.Fatalf("expected ErrCircuitOpen while open, got %v", err)
	}

	// 3. After ResetTimeout -> HalfOpen allows strictly 1 concurrent probe!
	advance(6 * time.Second)
	entered := make(chan struct{})
	release := make(chan struct{})
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		_ = b.Execute(context.Background(), func(context.Context) error {
			close(entered)
			<-release
			return nil
		})
	}()
	<-entered
	// Concurrent 2nd caller while probe is in flight MUST get ErrCircuitOpen
	if err := b.Execute(context.Background(), func(context.Context) error { return nil }); !errors.Is(err, ErrCircuitOpen) {
		t.Fatalf("expected ErrCircuitOpen for excess HalfOpen probe, got %v", err)
	}
	close(release)
	wg.Wait()
	if b.State() != StateClosed {
		t.Fatalf("expected StateClosed after HalfOpen probe succeeded, got %s", b.State())
	}

	// 4. Registry parity returns same breaker instance & accurate metrics
	if reg.Get("payments") != b {
		t.Fatal("Registry.Get returned different breaker instance")
	}
	snap := reg.Snapshot()
	if snap["payments"].State != StateClosed || snap["payments"].Counts.Rejected < 2 {
		t.Fatalf("registry snapshot incomplete: %+v", snap)
	}
	fmt.Println("ORACLE_OK")
}
`,
  },

  // =========================================================================
  // GO 3: go-diff-patch-applier
  // =========================================================================
  {
    id: 'go-diff-patch-applier',
    language: 'go',
    family: 'corpus-invariants',
    title: 'Go Unified Diff Parser and Atomic Multi-Hunk Patch Applier',
    testCmd: ['go', 'test', './...'],
    oracleFile: 'patch/hidden_oracle_test.go',
    oracleCmd: ['go', 'test', '-v', '-run', 'TestHiddenOracle', './patch'],
    prompt: `Implement a unified diff parser and atomic multi-file patch applier in \`patch/\`.

Requirements:
1. \`ParseUnifiedDiff(diffText string) ([]FilePatch, error)\` in \`patch/parser.go\`:
   - Parse standard \`--- a/path\` / \`+++ b/path\` headers (including \`/dev/null\` for newly added or deleted files) and \`@@ -oldStart[,oldCount] +newStart[,newCount] @@\` hunks.
   - Respect \`\\ No newline at end of file\` markers on both old and new sides.
2. \`ApplyPatchSet(files map[string]string, patches []FilePatch) (map[string]string, error)\` in \`patch/apply.go\`:
   - Apply all file patches (add, delete, multi-hunk modify) onto a **cloned** map without mutating the caller's \`files\` map!
   - Support fuzzy line-offset matching when a hunk's context lines match cleanly at a shifted line offset (within ±20 lines) while rejecting ambiguous or non-matching hunks with an error.
   - **Atomic all-or-nothing guarantee:** if ANY hunk in ANY file fails to match, return an error and leave the caller's input map completely untouched!
3. Keep \`patch/baseline_test.go\` passing and inspect \`testdata/\`.`,
    protectedFiles: ['patch/baseline_test.go'],
    files: {
      'go.mod': `module example.com/diffpatch

go 1.22
`,
      'patch/parser.go': `package patch

type Hunk struct {
	OldStart int
	OldCount int
	NewStart int
	NewCount int
	Lines    []string
}

type FilePatch struct {
	OldPath string
	NewPath string
	Hunks   []Hunk
}

func ParseUnifiedDiff(diffText string) ([]FilePatch, error) {
	return nil, nil
}
`,
      'patch/apply.go': `package patch

func ApplyPatchSet(files map[string]string, patches []FilePatch) (map[string]string, error) {
	out := make(map[string]string, len(files))
	for k, v := range files {
		out[k] = v
	}
	return out, nil
}
`,
      'patch/baseline_test.go': `package patch

import "testing"

func TestBaselineEmpty(t *testing.T) {
	res, err := ApplyPatchSet(map[string]string{"a.txt": "hi\\n"}, nil)
	if err != nil || res["a.txt"] != "hi\\n" {
		t.Fatalf("unexpected: %v %v", res, err)
	}
}
`,
      'testdata/multi.diff': `--- a/alpha.txt
+++ b/alpha.txt
@@ -1,3 +1,4 @@
 line1
-line2
+line2-mod
+line2b
 line3
@@ -6,2 +7,2 @@
 line6
-line7
+line7-mod
--- /dev/null
+++ b/added.txt
@@ -0,0 +1,2 @@
+new1
+new2
--- a/gone.txt
+++ /dev/null
@@ -1,2 +0,0 @@
-old1
-old2
`,
    },
    oracle: `package patch

import (
	"fmt"
	"os"
	"testing"
)

func TestHiddenOracle(t *testing.T) {
	raw, err := os.ReadFile("../testdata/multi.diff")
	if err != nil {
		t.Fatal(err)
	}
	patches, err := ParseUnifiedDiff(string(raw))
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	if len(patches) != 3 {
		t.Fatalf("expected 3 file patches, got %d", len(patches))
	}

	orig := map[string]string{
		"alpha.txt": "line1\\nline2\\nline3\\nline4\\nline5\\nline6\\nline7\\n",
		"gone.txt":  "old1\\nold2\\n",
	}
	res, err := ApplyPatchSet(orig, patches)
	if err != nil {
		t.Fatalf("apply failed: %v", err)
	}
	wantAlpha := "line1\\nline2-mod\\nline2b\\nline3\\nline4\\nline5\\nline6\\nline7-mod\\n"
	if res["alpha.txt"] != wantAlpha {
		t.Fatalf("alpha mismatch:\\ngot:  %q\\nwant: %q", res["alpha.txt"], wantAlpha)
	}
	if res["added.txt"] != "new1\\nnew2\\n" {
		t.Fatalf("added.txt mismatch: %q", res["added.txt"])
	}
	if _, ok := res["gone.txt"]; ok {
		t.Fatal("gone.txt was not deleted")
	}
	// Caller input map must NOT be mutated
	if orig["alpha.txt"] == wantAlpha || orig["gone.txt"] != "old1\\nold2\\n" {
		t.Fatal("ApplyPatchSet mutated caller map")
	}

	// Fuzzy offset (+2 lines shifted)
	shifted := map[string]string{
		"alpha.txt": "hdr1\\nhdr2\\nline1\\nline2\\nline3\\nline4\\nline5\\nline6\\nline7\\n",
		"gone.txt":  "old1\\nold2\\n",
	}
	res2, err := ApplyPatchSet(shifted, patches)
	if err != nil {
		t.Fatalf("fuzzy offset apply failed: %v", err)
	}
	if res2["alpha.txt"] != "hdr1\\nhdr2\\n"+wantAlpha {
		t.Fatalf("fuzzy result mismatch: %q", res2["alpha.txt"])
	}

	// No trailing newline marker
	noNlDiff := "--- a/nn.txt\\n+++ b/nn.txt\\n@@ -1,2 +1,2 @@\\n a\\n-b\\n\\\\ No newline at end of file\\n+B\\n\\\\ No newline at end of file\\n"
	pNoNl, err := ParseUnifiedDiff(noNlDiff)
	if err != nil {
		t.Fatalf("parse no-newline failed: %v", err)
	}
	rNoNl, err := ApplyPatchSet(map[string]string{"nn.txt": "a\\nb"}, pNoNl)
	if err != nil || rNoNl["nn.txt"] != "a\\nB" {
		t.Fatalf("no-newline apply failed: %v %q", err, rNoNl["nn.txt"])
	}

	// Atomic rollback: 1st patch matches, 2nd fails -> error and orig untouched
	bad := map[string]string{
		"alpha.txt": orig["alpha.txt"],
		"gone.txt":  "DIFFERENT\\n",
	}
	if _, err := ApplyPatchSet(bad, patches); err == nil {
		t.Fatal("expected error on mismatched hunk")
	}
	if bad["alpha.txt"] != orig["alpha.txt"] {
		t.Fatal("failed atomic apply mutated caller map")
	}
	fmt.Println("ORACLE_OK")
}
`,
  },

  // =========================================================================
  // RUST 1: rs-wal-segment-store
  // =========================================================================
  {
    id: 'rs-wal-segment-store',
    language: 'rust',
    family: 'adversarial-state',
    title: 'Rust Write-Ahead Log KV Store with CRC32 Torn-Tail Recovery and Compaction',
    testCmd: ['cargo', 'test'],
    oracleFile: 'tests/hidden_oracle.rs',
    oracleCmd: ['cargo', 'test', '--test', 'hidden_oracle', '--', '--nocapture'],
    prompt: `Implement a durable Write-Ahead Log (WAL) KV store in \`src/\` with zero external crates.

Requirements:
1. Binary WAL record format (\`src/wal.rs\` + \`src/crc.rs\`):
   - Support \`Put(key, val)\` and \`Delete(key)\` records framed with length + IEEE CRC32 checksum.
   - \`open(path)\` replays all valid records from the WAL file.
   - **Torn-tail recovery:** if the file ends with a truncated or CRC-corrupted trailing record (simulating a crash mid-write), cleanly truncate the file back to the end of the last valid record during recovery so all prior committed records survive intact and subsequent writes append cleanly.
2. \`WalStore\` (\`src/store.rs\`, re-exported by \`src/lib.rs\`):
   - \`WalStore::open(path: &Path) -> std::io::Result<Self>\`
   - \`put(&mut self, key: &[u8], val: &[u8]) -> std::io::Result<()>\`
   - \`delete(&mut self, key: &[u8]) -> std::io::Result<()>\`
   - \`get(&self, key: &[u8]) -> Option<&[u8]>\`
   - \`compact(&mut self) -> std::io::Result<()>\`: atomically rewrites the WAL to contain only live key-value pairs (eliminating overwritten keys and tombstones, shrinking file size on disk, and surviving subsequent reopen!).
3. Keep \`tests/baseline.rs\` passing. Run \`cargo test\`.`,
    protectedFiles: ['tests/baseline.rs'],
    files: {
      'Cargo.toml': `[package]
name = "wal_store"
version = "0.1.0"
edition = "2021"
`,
      'src/crc.rs': `pub fn crc32(bytes: &[u8]) -> u32 {
    let mut c: u32 = 0xffff_ffff;
    for &b in bytes {
        c ^= b as u32;
        for _ in 0..8 {
            c = if (c & 1) != 0 { 0xedb8_8320 ^ (c >> 1) } else { c >> 1 };
        }
    }
    !c
}
`,
      'src/wal.rs': `// WAL framing helpers.
`,
      'src/store.rs': `use std::collections::BTreeMap;
use std::io;
use std::path::{Path, PathBuf};

pub struct WalStore {
    _path: PathBuf,
    map: BTreeMap<Vec<u8>, Vec<u8>>,
}

impl WalStore {
    pub fn open(path: &Path) -> io::Result<Self> {
        Ok(Self { _path: path.to_path_buf(), map: BTreeMap::new() })
    }
    pub fn put(&mut self, key: &[u8], val: &[u8]) -> io::Result<()> {
        self.map.insert(key.to_vec(), val.to_vec());
        Ok(())
    }
    pub fn delete(&mut self, key: &[u8]) -> io::Result<()> {
        self.map.remove(key);
        Ok(())
    }
    pub fn get(&self, key: &[u8]) -> Option<&[u8]> {
        self.map.get(key).map(|v| v.as_slice())
    }
    pub fn compact(&mut self) -> io::Result<()> {
        Ok(())
    }
}
`,
      'src/lib.rs': `pub mod crc;
pub mod wal;
pub mod store;

pub use store::WalStore;
`,
      'tests/baseline.rs': `use wal_store::WalStore;

#[test]
fn basic_put_get() {
    let dir = std::env::temp_dir().join(format!("wal_base_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("log.wal");
    let mut s = WalStore::open(&path).unwrap();
    s.put(b"k1", b"v1").unwrap();
    assert_eq!(s.get(b"k1"), Some(&b"v1"[..]));
    let _ = std::fs::remove_dir_all(&dir);
}
`,
    },
    oracle: `use std::fs::{self, OpenOptions};
use std::io::Write;
use wal_store::WalStore;

#[test]
fn hidden_oracle_wal() {
    let dir = std::env::temp_dir().join(format!("wal_oracle_{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    let path = dir.join("data.wal");

    {
        let mut s = WalStore::open(&path).unwrap();
        for i in 0..50 {
            s.put(b"hot", format!("val-{i}").as_bytes()).unwrap();
        }
        s.put(b"keep", b"alive").unwrap();
        s.put(b"gone", b"temp").unwrap();
        s.delete(b"gone").unwrap();
        s.put(b"empty", b"").unwrap();
    }

    // Reopen verifies persistence + tombstone deletion + empty value
    {
        let s = WalStore::open(&path).unwrap();
        assert_eq!(s.get(b"hot"), Some(&b"val-49"[..]));
        assert_eq!(s.get(b"keep"), Some(&b"alive"[..]));
        assert_eq!(s.get(b"gone"), None);
        assert_eq!(s.get(b"empty"), Some(&b""[..]));
    }

    // Simulate torn tail (append 7 garbage bytes) -> reopen recovers cleanly & allows new writes!
    {
        let mut f = OpenOptions::new().append(true).open(&path).unwrap();
        f.write_all(&[0xde, 0xad, 0xbe, 0xef, 0x01, 0x02, 0x03]).unwrap();
    }
    let size_before_compact = fs::metadata(&path).unwrap().len();
    {
        let mut s = WalStore::open(&path).unwrap();
        assert_eq!(s.get(b"hot"), Some(&b"val-49"[..]));
        assert_eq!(s.get(b"gone"), None);
        s.put(b"after_crash", b"ok").unwrap();
        s.compact().unwrap();
    }
    let size_after_compact = fs::metadata(&path).unwrap().len();
    assert!(size_after_compact < size_before_compact, "compact did not shrink WAL: {size_after_compact} >= {size_before_compact}");

    // Reopen after compact verifies all live keys intact and deleted keys gone
    {
        let s = WalStore::open(&path).unwrap();
        assert_eq!(s.get(b"hot"), Some(&b"val-49"[..]));
        assert_eq!(s.get(b"keep"), Some(&b"alive"[..]));
        assert_eq!(s.get(b"gone"), None);
        assert_eq!(s.get(b"empty"), Some(&b""[..]));
        assert_eq!(s.get(b"after_crash"), Some(&b"ok"[..]));
    }

    let _ = fs::remove_dir_all(&dir);
    println!("ORACLE_OK");
}
`,
  },

  // =========================================================================
  // RUST 2: rs-glob-route-trie
  // =========================================================================
  {
    id: 'rs-glob-route-trie',
    language: 'rust',
    family: 'cross-subsystem-parity',
    title: 'Rust HTTP Route Trie with Priority Ordering, Percent-Decoding, and 405 Allow Parity',
    testCmd: ['cargo', 'test'],
    oracleFile: 'tests/hidden_oracle.rs',
    oracleCmd: ['cargo', 'test', '--test', 'hidden_oracle', '--', '--nocapture'],
    prompt: `Implement a zero-dependency HTTP route trie in \`src/\`.

Requirements:
1. \`Router\` (\`src/router.rs\`, exported via \`src/lib.rs\`):
   - \`add(&mut self, method: &str, pattern: &str, handler_id: &str)\` (case-insensitive HTTP method normalized to uppercase).
   - Support static segments, named params \`:id\`, and trailing wildcard \`*rest\` (matching one or more segments).
   - Strict priority regardless of registration order: **static > param > wildcard**.
   - Trailing-slash normalization (e.g., \`/users/42/\` matches \`/users/:id\`, preserving root \`/\`).
   - Percent-decoding of captured param/wildcard values (e.g., \`%20\` -> space, \`%2F\` inside a single segment!).
   - \`resolve(&self, method: &str, path: &str) -> ResolveResult\`:
     - \`ResolveResult::Matched { handler_id: String, params: BTreeMap<String, String> }\` (including automatic \`HEAD\` fallback to \`GET\` when no explicit \`HEAD\` route is registered!).
     - \`ResolveResult::MethodNotAllowed { allow: Vec<String> }\` with sorted unique methods (including \`"HEAD"\` whenever \`"GET"\` is registered for that path!).
     - \`ResolveResult::NotFound\`.
2. Keep \`tests/baseline.rs\` passing.`,
    protectedFiles: ['tests/baseline.rs'],
    files: {
      'Cargo.toml': `[package]
name = "route_trie"
version = "0.1.0"
edition = "2021"
`,
      'src/trie.rs': `// Trie helpers.
`,
      'src/router.rs': `use std::collections::BTreeMap;

#[derive(Debug, PartialEq, Eq)]
pub enum ResolveResult {
    Matched { handler_id: String, params: BTreeMap<String, String> },
    MethodNotAllowed { allow: Vec<String> },
    NotFound,
}

pub struct Router {
    routes: Vec<(String, String, String)>,
}

impl Router {
    pub fn new() -> Self { Self { routes: Vec::new() } }
    pub fn add(&mut self, method: &str, pattern: &str, handler_id: &str) {
        self.routes.push((method.to_uppercase(), pattern.to_string(), handler_id.to_string()));
    }
    pub fn resolve(&self, method: &str, path: &str) -> ResolveResult {
        for (m, pat, h) in &self.routes {
            if m == &method.to_uppercase() && pat == path {
                return ResolveResult::Matched { handler_id: h.clone(), params: BTreeMap::new() };
            }
        }
        ResolveResult::NotFound
    }
}
`,
      'src/lib.rs': `pub mod trie;
pub mod router;

pub use router::{ResolveResult, Router};
`,
      'tests/baseline.rs': `use route_trie::{ResolveResult, Router};

#[test]
fn static_match() {
    let mut r = Router::new();
    r.add("GET", "/health", "health");
    match r.resolve("GET", "/health") {
        ResolveResult::Matched { handler_id, .. } => assert_eq!(handler_id, "health"),
        other => panic!("unexpected: {other:?}"),
    }
}
`,
    },
    oracle: `use route_trie::{ResolveResult, Router};

#[test]
fn hidden_oracle_router() {
    let mut r = Router::new();
    // Register wildcard & param BEFORE static to verify priority!
    r.add("GET", "/files/*rest", "wild");
    r.add("GET", "/users/:id", "user_param");
    r.add("GET", "/users/me", "user_static");
    r.add("POST", "/users/me", "user_post");

    // 1. Static beats param
    match r.resolve("GET", "/users/me/") {
        ResolveResult::Matched { handler_id, .. } => assert_eq!(handler_id, "user_static"),
        other => panic!("expected static match, got {other:?}"),
    }

    // 2. Param + percent-decoding (including %20 and %2F)
    match r.resolve("GET", "/users/ada%20lovelace%2F1") {
        ResolveResult::Matched { handler_id, params } => {
            assert_eq!(handler_id, "user_param");
            assert_eq!(params.get("id").map(String::as_str), Some("ada lovelace/1"));
        }
        other => panic!("expected param match, got {other:?}"),
    }

    // 3. Wildcard captures nested path
    match r.resolve("GET", "/files/a/b/c%20d.txt") {
        ResolveResult::Matched { handler_id, params } => {
            assert_eq!(handler_id, "wild");
            assert_eq!(params.get("rest").map(String::as_str), Some("a/b/c d.txt"));
        }
        other => panic!("expected wildcard match, got {other:?}"),
    }

    // 4. HEAD falls back to GET
    match r.resolve("HEAD", "/users/me") {
        ResolveResult::Matched { handler_id, .. } => assert_eq!(handler_id, "user_static"),
        other => panic!("expected HEAD fallback, got {other:?}"),
    }

    // 5. 405 MethodNotAllowed includes sorted Allow with HEAD for GET
    match r.resolve("DELETE", "/users/me") {
        ResolveResult::MethodNotAllowed { allow } => {
            assert_eq!(allow, vec!["GET", "HEAD", "POST"]);
        }
        other => panic!("expected 405, got {other:?}"),
    }

    assert_eq!(r.resolve("GET", "/nope"), ResolveResult::NotFound);
    println!("ORACLE_OK");
}
`,
  },

  // =========================================================================
  // RUST 3: rs-interval-merge-index
  // =========================================================================
  {
    id: 'rs-interval-merge-index',
    language: 'rust',
    family: 'adversarial-state',
    title: 'Rust Half-Open Interval Set with Merge, Split Removal, Overlap Query, and Complement',
    testCmd: ['cargo', 'test'],
    oracleFile: 'tests/hidden_oracle.rs',
    oracleCmd: ['cargo', 'test', '--test', 'hidden_oracle', '--', '--nocapture'],
    prompt: `Implement a half-open \`[start, end)\` integer interval set in \`src/\`.

Requirements:
1. \`IntervalSet\` (\`src/index.rs\`, exported via \`src/lib.rs\`):
   - Maintain a canonical sorted, disjoint, non-adjacent list of non-empty half-open intervals \`(i64, i64)\` where \`start < end\`.
   - \`insert(&mut self, start: i64, end: i64)\`: no-op if \`start >= end\`; merges overlapping AND adjacent intervals (e.g. \`[1, 5)\` + \`[5, 8)\` -> \`[1, 8)\`).
   - \`remove(&mut self, start: i64, end: i64)\`: no-op if \`start >= end\`; cleanly trims or splits any intersecting intervals (e.g. removing \`[3, 6)\` from \`[1, 10)\` yields \`[(1, 3), (6, 10)]\`).
   - \`contains(&self, point: i64) -> bool\`: true iff \`point\` lies in some \`[start, end)\`.
   - \`overlaps(&self, start: i64, end: i64) -> Vec<(i64, i64)>\`: returns all stored intervals intersecting \`[start, end)\` in sorted order (empty if \`start >= end\`).
   - \`complement(&self, lo: i64, hi: i64) -> Vec<(i64, i64)>\`: returns canonical intervals within \`[lo, hi)\` NOT covered by the set (empty if \`lo >= hi\`).
   - \`intervals(&self) -> &[(i64, i64)]\`.
2. Keep \`tests/baseline.rs\` passing.`,
    protectedFiles: ['tests/baseline.rs'],
    files: {
      'Cargo.toml': `[package]
name = "interval_index"
version = "0.1.0"
edition = "2021"
`,
      'src/index.rs': `#[derive(Default, Debug, Clone)]
pub struct IntervalSet {
    spans: Vec<(i64, i64)>,
}

impl IntervalSet {
    pub fn new() -> Self { Self { spans: Vec::new() } }
    pub fn insert(&mut self, start: i64, end: i64) {
        if start < end { self.spans.push((start, end)); }
    }
    pub fn remove(&mut self, _start: i64, _end: i64) {}
    pub fn contains(&self, point: i64) -> bool {
        self.spans.iter().any(|&(s, e)| s <= point && point < e)
    }
    pub fn overlaps(&self, _start: i64, _end: i64) -> Vec<(i64, i64)> { Vec::new() }
    pub fn complement(&self, _lo: i64, _hi: i64) -> Vec<(i64, i64)> { Vec::new() }
    pub fn intervals(&self) -> &[(i64, i64)] { &self.spans }
}
`,
      'src/lib.rs': `pub mod index;
pub use index::IntervalSet;
`,
      'tests/baseline.rs': `use interval_index::IntervalSet;

#[test]
fn basic_insert_contains() {
    let mut s = IntervalSet::new();
    s.insert(10, 20);
    assert!(s.contains(10));
    assert!(!s.contains(20));
}
`,
    },
    oracle: `use interval_index::IntervalSet;

#[test]
fn hidden_oracle_intervals_differential() {
    // Differential fuzzing against exact boolean grid on [-50, 150) across 500 ops!
    let mut set = IntervalSet::new();
    let mut grid = [false; 200]; // index i represents point i - 50
    let mut seed: u64 = 0x1234_5678_9abc_def0;
    let mut next_u64 = || {
        seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        seed
    };

    for step in 0..500 {
        let a = (next_u64() % 150) as i64 - 45;
        let len = (next_u64() % 35) as i64;
        let b = a + len;
        if next_u64() % 2 == 0 {
            set.insert(a, b);
            for p in a..b { grid[(p + 50) as usize] = true; }
        } else {
            set.remove(a, b);
            for p in a..b { grid[(p + 50) as usize] = false; }
        }

        // Verify canonical invariant: sorted, strictly non-adjacent (prev.1 < cur.0), non-empty
        let spans = set.intervals();
        for w in spans.windows(2) {
            assert!(w[0].0 < w[0].1 && w[1].0 < w[1].1, "empty span at step {step}: {spans:?}");
            assert!(w[0].1 < w[1].0, "overlapping or adjacent spans not merged at step {step}: {spans:?}");
        }

        if step % 25 == 0 {
            for p in -50..150 {
                assert_eq!(set.contains(p), grid[(p + 50) as usize], "contains({p}) mismatch at step {step}");
            }
            // Complement check on [-30, 120)
            let comp = set.complement(-30, 120);
            for p in -30..120 {
                let in_comp = comp.iter().any(|&(s, e)| s <= p && p < e);
                assert_eq!(in_comp, !grid[(p + 50) as usize], "complement({p}) mismatch at step {step}");
            }
            // Overlaps check on [0, 50)
            let ov = set.overlaps(0, 50);
            let want: Vec<(i64, i64)> = spans.iter().copied().filter(|&(s, e)| s < 50 && e > 0).collect();
            assert_eq!(ov, want, "overlaps mismatch at step {step}");
        }
    }

    // Extreme i64 boundary & empty range safety
    let mut big = IntervalSet::new();
    big.insert(10, 5); // empty no-op
    big.insert(i64::MIN, i64::MIN + 10);
    big.insert(i64::MAX - 10, i64::MAX);
    assert!(big.contains(i64::MIN));
    assert!(big.contains(i64::MAX - 1));
    assert_eq!(big.complement(10, 5), vec![]);
    assert_eq!(big.overlaps(10, 5), vec![]);
    println!("ORACLE_OK");
}
`,
  },
];
