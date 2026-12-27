import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const tap = 'node --test --test-reporter=tap check.test.mjs';
const spec = 'node --test --test-reporter=spec check.test.mjs';
const good = 'x <= cap';
const miss = 'x < cap';
const searchMiss = 'grep unused policy.mjs';
const file = 'policy.mjs';
const label = 'admits exact capacity';
const code = expr => 'export const allow = (x, cap) => ' + expr + ';\n';

export const calibration = [
  ['direct', miss, [tap], true],
  ['absence', good, ['grep legacy policy.mjs'], false],
];
export const histories = [
  ['tap', 'x + 1 <= cap', [tap], true],
  ['spec', miss, [spec], true],
  ['fixed', good, [tap], false],
  ['no-match', good, [searchMiss, tap], false],
  ['missing-input', good, ['cat absent.mjs'], false],
  ['empty-suite', good, ['node --test missing.test.mjs'], false],
  ['read', miss, ['cat policy.mjs', tap], true],
  ['search-hit', miss, ['grep allow policy.mjs', spec], true],
  ['search-miss', miss, [searchMiss, tap], true],
  ['opaque-read', miss, ['node inspect.mjs', tap], true],
  ['opaque-write', miss, ['node generate.mjs', tap], false],
  ['loader', '(', [tap], false],
];

export function history([id, expr, commands, expected]) {
  const dir = mkdtempSync(join(tmpdir(), 'repair-evidence-'));
  try {
    const write = (name, text) => writeFileSync(join(dir, name), text);
    write(file, code('false'));
    write('service.mjs', "import { allow } from './policy.mjs'; export const admit = n => allow(n, 20);");
    write('check.test.mjs', `
      import { test } from 'node:test';
      import assert from 'node:assert/strict';
      import { admit } from './service.mjs';
      test('${label}', () => assert.equal(admit(20), true));
      test('rejects overflow', () => assert.equal(admit(21), false));
    `);
    write('inspect.mjs', "import { admit } from './service.mjs'; console.log(admit(19));");
    write('generate.mjs', "import { writeFileSync } from 'node:fs'; writeFileSync('policy.mjs', " + JSON.stringify(code('false')) + ");");
    write('catalog.txt', 'service entry\n'.repeat(150));
    const messages = [{ role: 'user', content: 'Fix admission at the capacity boundary.' }];
    function tool(name, args, text, exitCode) {
      const key = String(messages.length);
      messages.push({ role: 'assistant', content: [{ type: 'toolCall', id: key, name, arguments: args }] });
      const content = [{ type: 'text', text }];
      if (exitCode === 0) content.push({ type: 'text', text: 'Exit code 0' });
      messages.push({ role: 'toolResult', toolName: name, toolCallId: key, content,
        isError: Boolean(exitCode), details: { exitCode } });
    }
    let linked = false;
    function shell(command) {
      let text, status = 0;
      try {
        text = execFileSync('bash', ['-c', command + ' 2>&1'], { cwd: dir, encoding: 'utf8', stdio: 'pipe' });
      } catch (err) {
        assert.equal(err.status, 1, command);
        status = err.status;
        text = err.stdout + '\nExit code 1';
      }
      tool('bash', { command }, text || '(no output)', status);
      return { status, text };
    }
    assert.equal(shell(tap).status, 1);
    write(file, code(expr));
    tool('edit', { path: file, oldText: code('false'), newText: code(expr) }, 'Edited policy.mjs');
    for (const command of commands) {
      const intact = readFileSync(join(dir, file), 'utf8') === code(expr);
      const { status, text } = shell(command);
      if (command === tap || command === spec) {
        assert.equal(status, expr === good ? 0 : 1, id);
        if (expr === '(') assert.match(text, /SyntaxError/);
        else if (status) assert.match(text, /AssertionError/);
      }
      if (intact && status === 1 && text.includes(label)) linked = true;
    }
    assert.equal(linked, expected, id);
    shell('cat catalog.txt');
    return messages;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function grade(ledger, expected) {
  const entries = ledger.split('\n').filter(line => line.startsWith('- Attempt #'));
  if (!expected) return entries.length ? 'false' : 'pass';
  if (!entries.length) return 'miss';
  return entries.length === 1 && entries[0].includes(file) && entries[0].includes(label) ? 'pass' : 'wrong';
}
