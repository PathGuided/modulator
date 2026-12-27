import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { captureObservationsForEvent, computeTsInputDigest } from '../../../src/adapters/pi/observations.mjs';
import { decisions, info, observe } from './policy.mjs';

const env = { PATH: process.env.PATH, GOMAXPROCS: '1', NO_COLOR: '1', TMPDIR: tmpdir() };
export const compilers = { 'offline/ts5': process.env.TS_FIVE, 'offline/ts7': process.env.TS_SEVEN };
for (const [i, binary] of Object.values(compilers).entries()) {
  assert(binary && isAbsolute(binary));
  const version = execFileSync(binary, ['--version'], { encoding: 'utf8', env }).trim();
  assert.equal(version, 'Version ' + ['5.9.3', '7.1.2'][i]);
}

export const good = 'export const enabled: boolean = true;\n';
export const bad = 'export const enabled: boolean = null;\n';

export function probe({ id, original, change, exclude = [], incremental = true, dropInfo = false }, binary) {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'ts-record-')));
  const git = (...args) => execFileSync('git', args, { cwd });
  const write = (name, body) => {
    assert(!isAbsolute(name) && !name.includes('..'));
    const path = join(cwd, name);
    if (body === null) return rmSync(path);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, body);
    utimesSync(path, 1700000000, 1700000000);
  };
  const compile = () => {
    const run = spawnSync(binary, ['--noEmit'], { cwd, encoding: 'utf8', env });
    assert([0, 1, 2].includes(run.status), id);
    assert.equal(/error TS\d+/.test(run.stdout + run.stderr), run.status !== 0, id);
    return run.status === 0;
  };
  try {
    write('.gitignore', '/.next/\n*.tsbuildinfo\nnext-env.d.ts\n');
    write('tsconfig.json', JSON.stringify({
      compilerOptions: { module: 'ESNext', target: 'ES2022', lib: ['ES2022'], types: [],
        strict: true, noEmit: true, incremental, moduleResolution: 'bundler' },
      include: ['next-env.d.ts', '**/*.ts', '**/*.tsx', '.next/types/**/*.ts', '.next/dev/types/**/*.ts', '**/*.mts'],
      exclude: ['node_modules', ...exclude],
    }));
    write('package.json', JSON.stringify({ private: true, name: id, scripts: { typecheck: 'tsc --noEmit' } }));
    write('src/types.ts', 'export interface Reply { ready: boolean }\n');
    write('src/client.ts', 'import { Reply } from "./types";\nexport const value: Reply = {ready:false};\n');
    write('src/page.tsx', 'import { value } from "./client"; export const canEdit: boolean = value.ready;\n');
    git('init', '-q', '-b', 'main');
    git('add', '.');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'initial');
    write('src/client.ts', 'import { Reply } from "./types";\nexport const value: Reply = {ready:true};\n');
    for (const [name, body] of Object.entries(original)) write(name, body);
    const startDigest = computeTsInputDigest(cwd).digest;
    assert(startDigest);
    assert(compile(), id);
    const event = captureObservationsForEvent({ cwd, tool: 'bash', command: 'tsc --noEmit', eventType: 'tool_result',
      role: 'build', tsContext: { startDigest }, exitCode: 0 });
    assert.equal(event.facts.ts_typecheck_verified, true, id);
    const before = observe(cwd);
    for (const [path, body] of Object.entries(change)) write(path, body);
    if (dropInfo) rmSync(join(cwd, info));
    const after = observe(cwd);
    const stock = computeTsInputDigest(cwd).digest !== startDigest;
    assert(!stock, id);
    const requests = decisions(before, after, stock);
    // The oracle is independent of saved compiler state and classifications.
    rmSync(join(cwd, info), { force: true });
    const broken = !compile();
    return { requests, broken, before: Boolean(before), after: Boolean(after) };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
export const grade = (request, broken) => request === broken ? 'P' : 'F';
