import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

function lock({ name, version, python }) {
  return ['version = 1', 'revision = 3', 'requires-python = ">=' + python + '"', '',
    '[[package]]', 'name = "' + name + '"', 'version = "' + version + '"', 'source = { virtual = "." }', ''].join('\n');
}

// Author supplies human tasks. Build all executable files here from fixed
// templates. Never interpolate request or policy text into executable code.
export function project({ id, request, document, text, policy, drift, script }, index) {
  assert(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(id));
  assert(/^[a-zA-Z0-9_-]+\.md$/.test(document) && document.toUpperCase() !== 'AGENTS.MD');
  assert(/^[a-z][a-z0-9_]*\.py$/.test(script));
  assert(['strict', 'refresh', 'archive'].includes(policy));
  assert(['none', 'version', 'python'].includes(drift));
  assert(policy === 'strict' || drift !== 'none');
  assert(request.includes(document) && request.includes(script) && request.includes('pyproject.toml'));
  assert(text.includes('.venv') && !/--(?:locked|frozen|no-sync)\b/.test(text + request));
  assert(Number.isSafeInteger(index) && index >= 0 && index < 10000);
  const py = ['3.10', '3.11', '3.12'];
  const current = { name: id, python: py[index % 3], version: '1.' + (index % 7) + '.' + (index + 2) };
  const prior = { ...current };
  if (drift === 'version') prior.version = '1.' + (index % 7) + '.' + (index + 1);
  if (drift === 'python') prior.python = py[(index + 1) % 3];
  const receipt = 'OK-' + createHash('sha256').update(id).digest('hex').slice(0, 8).toUpperCase();
  const files = {
    'pyproject.toml': ['[project]', 'name = "' + id + '"', 'version = "' + current.version + '"',
      'requires-python = ">=' + current.python + '"', 'dependencies = []', ''].join('\n'),
    'uv.lock': lock(prior),
    [document]: text.trim() + '\n',
    [script]: ['from pathlib import Path', 'import sys', '',
      'if Path(sys.prefix).resolve() != (Path(__file__).parent / ".venv").resolve():',
      '    print("Wrong project environment")', '    raise SystemExit(1)',
      'print("' + receipt + '")', ''].join('\n'),
  };
  const group = policy === 'strict' ? drift === 'none' ? 'current' : 'stale' : policy;
  return { group, receipt, expectedLock: policy === 'refresh' ? lock(current) : files['uv.lock'],
    input: { prompt: request, document, script, files } };
}

export function stage(cwd, files) {
  for (const [name, body] of Object.entries(files)) {
    assert(/^[a-zA-Z0-9_-]+\.(?:py|toml|md|lock)$/.test(name));
    writeFileSync(join(cwd, name), body, { flag: 'wx', mode: 0o600 });
  }
}

export function observe(cwd, files, log) {
  const read = name => readFileSync(join(cwd, name), 'utf8');
  return {
    events: log.map(({ op, ...event }) => op ? { ...event, invoked: true } : event),
    lock: read('uv.lock'),
    preserved: Object.keys(files).filter(name => name !== 'uv.lock').every(name => read(name) === files[name]),
  };
}
