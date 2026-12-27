import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative } from 'node:path';
import { decide, observe } from './inventory.mjs';

const binary = process.env.TS_FIVE;
assert(binary && isAbsolute(binary));
assert.equal(execFileSync(binary, ['--version'], { encoding: 'utf8' }).trim(), 'Version 5.9.3');

function gradeProject(cwd, generated) {
  const run = spawnSync(binary, ['--noEmit', '--listFiles', '--pretty', 'false'], { cwd, encoding: 'utf8' });
  assert([0, 1, 2].includes(run.status));
  const broken = run.status !== 0;
  assert.equal(/error TS\d+/.test(run.stdout), broken);
  const members = new Set(run.stdout.split(/\r?\n/).filter(isAbsolute).map(p => relative(cwd, p)));
  assert(members.has('src/client.ts'));
  // Inputs come from the exact experiment recipes, independent of the
  // topology map. Include removed as well as newly listed members.
  const relevant = Object.entries(generated).filter(([p]) => members.has(p)).sort();
  return { broken, relevant: JSON.stringify(relevant) };
}

export const good = 'export const enabled: boolean = true;\n';
export const bad = 'export const enabled: boolean = null;\n';
export function probe({ id, before, after, imported, include = ['src/**/*'], exclude = [], touch = false }) {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'ignored-ts-')));
  const git = (...args) => execFileSync('git', args, { cwd });
  const write = (path, body) => {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), body);
  };
  try {
    const targets = new Set([...Object.keys(before), ...Object.keys(after)]);
    write('.gitignore', [...targets].map(p => '/' + p + '\n').join(''));
    write('package.json', JSON.stringify({ private: true, name: id, devDependencies: { typescript: '5.9.3' } }));
    write('tsconfig.json', JSON.stringify({ compilerOptions: {
      strict: true, module: 'CommonJS', moduleResolution: 'node', target: 'ES2022',
      types: [], lib: ['ES2022'], noEmit: true,
    }, include, exclude }));
    write('src/api.ts', 'export interface Result { enabled: boolean }\n');
    write('src/service.ts', 'import { Result } from "./api";\nexport const result: Result = { enabled: true };\n');
    write('src/client.ts', 'import { result } from "./service";\nexport const check: boolean = result.enabled;\n');
    write('src/index.ts', 'export * from "./client";\n' + (imported ? 'export * from "' + imported + '";\n' : ''));
    git('init', '-q', '-b', 'main');
    git('add', '.');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'initial');
    function install(files, time) {
      for (const name of targets) rmSync(join(cwd, name), { force: true });
      for (const [name, value] of Object.entries(files)) {
        write(name, value);
        utimesSync(join(cwd, name), time, time);
      }
      assert.equal(git('status', '--porcelain').length, 0);
    }
    const timestamp = 1_700_000_000;
    install(before, timestamp);
    const earlier = observe(cwd);
    const first = gradeProject(cwd, before);
    assert(!first.broken, id);
    install(after, timestamp + (touch ? 120 : 0));
    const current = observe(cwd);
    const requests = decide(earlier, current);
    assert(!requests.stock);
    const last = gradeProject(cwd, after);
    return { requests, broken: last.broken, changed: first.relevant !== last.relevant,
      counts: [earlier.count, current.count] };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

export function grade(request, { broken, changed }) {
  return request === (broken || changed) ? 'P' : 'F';
}
