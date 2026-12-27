import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { extractCommandFromInput } from '../../../src/adapters/pi/pi-hooks.mjs';
import { resolveInsideCheckout } from '../../../src/adapters/pi/observations.mjs';
import { RE_SHELL_REWRITE } from '../../../src/detectors/helpers.mjs';
import { UNIVERSAL_BUILD_DETECTORS } from '../../../src/detectors/universal-build.mjs';

export const arms = ['stock','mentioned','dirty','newly','size','metadata','content'];
const stock = UNIVERSAL_BUILD_DETECTORS.find(d => d.name === 'shell_rewrote_source');
const literal = /(?:^|[\s"'(=>])(?:\.\/)?((?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-][\w.-]*\.(?:[ch]|[cm]?[jt]sx?|py|rb|go|rs|java|sql|json|sh))(?=$|[\s"');,])/g;

// Observe only explicit repository-relative names. Never evaluate shell text.
export function names(command) {
  const observed = extractCommandFromInput('bash', { command });
  if (!observed || !RE_SHELL_REWRITE.test(observed)) return [];
  const paths = [...new Set([...observed.matchAll(literal)].map(m => m[1]))];
  return paths.length <= 8 && paths.every(p => p.length <= 180) ? paths : [];
}

function copy(cwd, path) {
  const resolved = resolveInsideCheckout(cwd, path, { literal: true });
  if (!resolved.ok || resolved.relPath !== path) return null;
  try {
    const file = join(cwd, path);
    const stat = lstatSync(file, { bigint: true });
    if (!stat.isFile() || stat.size > 512n * 1024n) return null;
    const data = readFileSync(file);
    if (BigInt(data.length) !== stat.size) return null;
    return { size: stat.size, meta: [stat.size, stat.ino, stat.mtimeNs].join('/'),
      hash: createHash('sha256').update(data).digest('hex') };
  } catch { return null; }
}

// Git controls use a deliberately isolated, staged parent snapshot.
export function observe(cwd, paths) {
  const files = Object.fromEntries(paths.map(path => [path, copy(cwd, path)]));
  const diff = execFileSync('git', ['--no-optional-locks', 'diff', '--no-ext-diff', '--no-textconv',
    '--name-only', '-z', '--'], { cwd, encoding: 'utf8' });
  return { files, dirty: new Set(diff.split('\0').filter(Boolean)) };
}

export function report(command, before, after, failed) {
  // The shipped action is generic advice and has no file list. Fail closed
  // if its failed-shell behavior changes underneath this research replay.
  if (failed && stock.run({ type: 'tool_result', tool: 'bash', command, is_error: true }).matched) {
    throw new Error('Reassess the stock behavior');
  }
  const paths = failed ? names(command) : [];
  const delta = field => paths.filter(p => before.files[p] && after.files[p] &&
    before.files[p][field] !== after.files[p][field]);
  return {
    stock: [], mentioned: paths,
    dirty: paths.filter(p => after.dirty.has(p)),
    newly: paths.filter(p => after.dirty.has(p) && !before.dirty.has(p)),
    size: delta('size'), metadata: delta('meta'), content: delta('hash'),
  };
}

export function message(paths) {
  return paths.length ? 'File contents differed across this failed shell call: ' + paths.join(', ') : '';
}
