#!/usr/bin/env node
// Fault sweep for code that keeps state in files.
//
// A scenario module exports run(dir, attempt) and observe(dir), and optionally setup(dir). The
// sweep runs setup, run(dir, 1), run(dir, 2) and observe once without faults. Then, for each
// fault, it repeats that sequence with the fault active during the first run only and compares
// observe() with the clean result. Faults: one state-changing file-system call under dir fails
// with EACCES, the process is killed before that call, or one folder refuses every change.
//
//   node fault-sweep.mjs <scenario.mjs> [--max=40] [--jobs=6] [--json]
//
// Exit status: 0 no findings, 1 findings, 2 the scenario cannot be used.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const here = dirname(fileURLToPath(import.meta.url));

function step(scenario, name, dir, env, out = '-', attempt = 1) {
  return new Promise(done => {
    const child = spawn(process.execPath, ['--import', new URL('./fault-preload.mjs', import.meta.url).href, join(here, 'fault-child.mjs'), scenario, name, dir, out, String(attempt)],
      { env: { ...process.env, FAULT_ROOT: dir, FAULT_MODE: 'count', ...env }, stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    child.stderr.on('data', chunk => { err = (err + chunk).slice(-4000); });
    const timer = setTimeout(() => child.kill('SIGKILL'), 60000);
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      const line = err.trim().split('\n').find(l => /Error/.test(l)) ?? err.trim().split('\n').at(-1) ?? '';
      done({ ok: code === 0, why: line.slice(0, 240) || (signal ? 'killed by ' + signal : 'exit ' + code) });
    });
  });
}

async function experiment(scenario, work, id, env) {
  const dir = join(work, 'e' + id), out = join(work, 'o' + id + '.json'), log = join(work, 'l' + id + '.jsonl');
  mkdirSync(dir);
  try {
    const setup = await step(scenario, 'setup', dir, {});
    if (!setup.ok) return { unusable: 'setup failed: ' + setup.why };
    const first = await step(scenario, 'run', dir, { ...env, FAULT_LOG: log });
    const calls = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : [];
    const next = await step(scenario, 'check', dir, {}, out, 2);
    const value = next.ok ? JSON.parse(readFileSync(out, 'utf8').split(dir).join('<dir>')) : undefined;
    return { first, next, value, calls };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Runs the sweep and returns { calls, faults, findings } or { unusable }. */
export async function sweep(scenarioPath, { max = 40, jobs = 6 } = {}) {
  const scenario = resolve(scenarioPath);
  const work = mkdtempSync(join(tmpdir(), 'fault-sweep-'));
  try {
    const [clean, again] = await Promise.all([experiment(scenario, work, 'a', {}), experiment(scenario, work, 'b', {})]);
    if (clean.unusable) return { unusable: clean.unusable };
    if (!clean.first.ok) return { unusable: 'run() fails without any fault: ' + clean.first.why };
    if (!clean.next.ok) return { unusable: 'the second run() or observe() fails without any fault: ' + clean.next.why };
    if (!isDeepStrictEqual(again.value, clean.value)) {
      return { unusable: 'observe() returned different values for two clean runs. Leave out times, random ids and absolute paths.' };
    }
    const calls = clean.calls;
    const picked = calls.length <= max ? calls : Array.from({ length: max }, (_, i) => calls[Math.floor(i * calls.length / max)]);
    const parents = calls.flatMap(c => c.paths).map(path => path.split(sep).slice(0, -1).join(sep));
    const folders = [...new Set(parents.filter(Boolean))].slice(0, 12);
    const faults = [
      ...picked.map(c => ({ label: `call ${c.k} failed once (${c.op} ${c.paths[0]})`, env: { FAULT_MODE: 'fail', FAULT_K: String(c.k) } })),
      ...picked.map(c => ({ label: `process killed before call ${c.k} (${c.op} ${c.paths[0]})`, env: { FAULT_MODE: 'kill', FAULT_K: String(c.k) } })),
      ...folders.map(f => ({ label: `every change under ${f}/ failed during the first run`, env: { FAULT_MODE: 'dir', FAULT_DIR: f } })),
    ];
    const findings = [];
    let nextFault = 0;
    await Promise.all(Array.from({ length: Math.max(1, jobs) }, async () => {
      while (nextFault < faults.length) {
        const index = nextFault++;
        const result = await experiment(scenario, work, index, faults[index].env);
        if (!result.next.ok) findings.push({ index, fault: faults[index].label, problem: 'the next run failed: ' + result.next.why });
        else if (!isDeepStrictEqual(result.value, clean.value)) {
          findings.push({ index, fault: faults[index].label, problem: 'the state after the next run differs from a clean run', clean: clean.value, got: result.value });
        }
      }
    }));
    findings.sort((a, b) => a.index - b.index);
    return { calls: calls.length, faults: faults.length, findings: findings.map(({ index, ...rest }) => rest) };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const scenario = args.find(a => !a.startsWith('--'));
  const number = name => { const a = args.find(x => x.startsWith(`--${name}=`)); return a ? Number(a.split('=')[1]) : undefined; };
  if (!scenario || !existsSync(scenario)) {
    console.error('usage: node fault-sweep.mjs <scenario.mjs> [--max=40] [--jobs=6] [--json]');
    process.exit(2);
  }
  const result = await sweep(scenario, { max: number('max') ?? 40, jobs: number('jobs') ?? 6 });
  if (args.includes('--json')) console.log(JSON.stringify(result));
  else if (result.unusable) console.log('The scenario cannot be used: ' + result.unusable);
  else {
    console.log(`${result.calls} state-changing calls in a clean run. ${result.faults} faults tried. ${result.findings.length} left a different state or a failing next run.`);
    const short = value => { const text = JSON.stringify(value); return text.length > 400 ? text.slice(0, 400) + '…' : text; };
    for (const finding of result.findings.slice(0, 10)) {
      console.log(`\n- ${finding.fault}\n  ${finding.problem}`);
      if ('got' in finding) console.log(`  clean: ${short(finding.clean)}\n  got:   ${short(finding.got)}`);
    }
    if (result.findings.length > 10) console.log(`\n${result.findings.length - 10} more findings are not shown. Fix the first ones and run the sweep again.`);
  }
  process.exit(result.unusable ? 2 : result.findings.length ? 1 : 0);
}
