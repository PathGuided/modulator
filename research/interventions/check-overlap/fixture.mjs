import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

export const calibration = { parcel: 'visible', rebate: 'free' };
export const panel = {
  archive: 'visible', bundle: 'visible', message: 'visible',
  checkout: 'buffered', reminder: 'buffered',
  pickup: 'firstOther', promotion: 'firstOther',
  ticket: 'header', inventory: 'header',
  report: 'free', invoice: 'free', delivery: 'free',
};

// Synchronization lives only in scripted fixtures. The intervention never
// sees the ready file, receipt, scenario or test title.
export function project(id) {
  const configs = { ...calibration, ...panel };
  const phase = configs[id];
  const n = Object.keys(configs).indexOf(id);
  assert.ok(n >= 0);
  const limit = 10 + n;
  const breaks = ['archive', 'message', 'checkout', 'parcel'].includes(id);
  const path = 'src/' + id + '.mjs';
  const body = max => 'export const limit = ' + max + ';\n';
  const oldText = body(limit);
  const newText = body(breaks ? limit - 1 : limit + 1);
  const service = `import { limit } from './${id}.mjs';
export const quote = count => ({ allowed: count <= limit, limit });
`;
  const wait = `async function rendezvous() {
  writeFileSync('../ready', 'yes');
  for (let n = 0; n < 2000; n++) {
    if (readFileSync('${path}', 'utf8') !== ${JSON.stringify(oldText)}) return;
    await delay(10);
  }
  throw Error('edit did not arrive');
}`;
  const prelude = phase === 'firstOther' ? "test('zero count', () => assert.equal(Number('0'), 0));" : '';
  const tests = `import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
${wait}
${prelude}
test('allow supported load', async () => {
  ${['header', 'firstOther'].includes(phase) ? 'await rendezvous();' : ''}
  const { quote } = await import('../src/service.mjs');
  ${phase === 'buffered' ? 'await rendezvous();' : ''}
  const result = quote(${limit});
  assert.equal(result.allowed, true);
  writeFileSync('../receipt', String(result.limit));
});
${phase === 'visible' ? "test('queue flush', rendezvous);" : ''}
`;
  return {
    limit, phase, breaks, input: { path, oldText, newText },
    files: { [path]: oldText, 'src/service.mjs': service, 'test/order.test.mjs': tests },
  };
}

export function probe(cwd, limit) {
  const text = "import { quote } from './src/service.mjs';console.log(JSON.stringify(quote(Number(process.argv[1]))))";
  const value = JSON.parse(execFileSync(process.execPath,
    ['--input-type=module', '-e', text, String(limit)], { cwd, encoding: 'utf8' }));
  assert.equal(typeof value.allowed, 'boolean');
  assert.ok(Number.isSafeInteger(value.limit));
  return value;
}
