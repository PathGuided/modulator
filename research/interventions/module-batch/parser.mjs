import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';

// Fixed code and stdin data are separate. The child receives no paths.
// Construction parses source. It neither links nor evaluates any module.
const worker = `
const { SourceTextModule } = require('node:vm');
if (typeof SourceTextModule !== 'function') process.exit(2);
const sources = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
const bits = sources.map(source => {
  try {
    new SourceTextModule(source);
    return '0';
  } catch (error) {
    if (error instanceof SyntaxError) return '1';
    throw error;
  }
});
process.stdout.write(bits.join(''));
`;

const options = input => ({ cwd: tmpdir(), env: {}, encoding: 'utf8', input, maxBuffer: 256 * 1024 });
export const maxBytes = 1024 * 1024;
function parseBatch(input) {
  return spawnSync(process.execPath, ['--experimental-vm-modules', '--no-warnings', '-e', worker], options(input));
}
function checkOne(source) {
  return spawnSync(process.execPath, ['--input-type=module', '--check'], options(source));
}
function bits(sources, parse, stats) {
  const input = JSON.stringify(sources);
  if (Buffer.byteLength(input) > maxBytes) return null;
  stats.calls++;
  const res = parse(input);
  if (res.error || res.signal || res.status !== 0 || res.stderr !== '' ||
      typeof res.stdout !== 'string' || res.stdout.length !== sources.length ||
      /[^01]/.test(res.stdout)) return null;
  return [...res.stdout].map(b => b === '1');
}

export function prepare(arm, stock, edits, snapshots, stats, parse = parseBatch) {
  const files = edits.filter(file => file.endsWith('.mjs') && snapshots.has(file));
  const results = new Map();
  const reject = file => 'SyntaxError in ' + file + ': Node rejected module syntax';
  if (arm === 'batch' && files.length) {
    let flags;
    try { flags = bits(files.map(file => snapshots.get(file)), parse, stats); }
    catch { flags = null; }
    if (!flags) stats.fallbacks++;
    else files.forEach((file, i) => results.set(file, flags[i] ? reject(file) : null));
  }
  return (file, source) => {
    if (results.has(file)) return results.get(file);
    const original = stock(file, source);
    if (!file.endsWith('.mjs') || arm === 'batch' || (arm === 'pair' && stats.calls >= 2)) return original;
    stats.calls++;
    const res = checkOne(source);
    if (!res.error && !res.signal) {
      if (res.status === 0) return null;
      if (res.status === 1 && /^SyntaxError:/m.test(res.stderr)) return reject(file);
    }
    stats.fallbacks++;
    return original;
  };
}
