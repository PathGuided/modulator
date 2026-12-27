const on = 'fix-only = true\n';
const off = 'fix-only = false\n';
const root = 'ruff.toml', child = 'lib/ruff.toml';
const py = '[tool.ruff]\n';
const use = 'extend = "../ruff.toml"\n';
const nested = (top, sub) => ({ files: { [root]: top, [child]: sub } });
const config = (top, ...opts) => ({ files: { [root]: top }, options: ['--no-fix', ...opts] });
export const cases = {
  ancestor: { files: { [root]: on }, dir: 'api', target: 'api/src/model.py' },
  nested: { ...nested(off, on), dir: 'lib', target: 'lib/nested/a.py' },
  'child-off': { files: { [root]: on, 'lib/pyproject.toml': py + off } },
  'child-on': { files: { [root]: off, 'lib/.ruff.toml': on } },
  extends: { ...nested(on, use), dir: 'lib' },
  disable: { ...nested(on, use + off), dir: 'lib' },
  double: { files: { [root]: on, [child]: use, 'lib/src/.ruff.toml': use }, dir: 'lib/src', target: 'lib/src/item.py' },
  plain: { files: { [root]: 'fix = true\n' }, dir: 'jobs', target: 'jobs/job.py' },
  shadow: { files: { '.ruff.toml': off, [root]: on, [child]: on } },
  pyproject: { files: { 'pyproject.toml': py + on, 'lib/pyproject.toml': '[project]\nname="cli"\n' } },
  foreign: { ...nested(on, off), dir: 'lib', target: 'backend/util.py' },
  forced: { ...nested(off, on), options: ['--no-fix', '--config', child] },
  isolated: config(on, '--isolated'),
  'inline-on': config(off, '--config', 'fix-only=true'),
  'inline-off': config(on, '--config', 'fix-only=false'),
  package: { files: { [root]: on, 'pkg/setup.cfg': '[metadata]\nname = app\n' }, dir: 'pkg', target: 'pkg/src/main.py' },
  inspection: config(on, '--no-fix-only'),
  repair: { files: { [root]: on }, options: ['--fix', '--no-fix-only'] },
};
