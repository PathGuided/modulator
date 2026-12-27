// Each child loads one isolated harness variant. No runtime file is written.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brief, calibration, cases, long, regular, report } from './fixture.mjs';

const arm = process.argv[2];
const read = path => readFileSync(path, 'utf8');
const hash = text => createHash('sha256').update(text).digest('hex');
const patches = new Map();
function change(file, from, to) {
  const path = new URL('../../../src/' + file, import.meta.url);
  const source = patches.get(path.href) ?? read(path);
  assert.equal(source.split(from).length, 2, 'Unexpected hook in ' + file);
  patches.set(path.href, source.replace(from, () => to));
}

if (arm !== 'stock') {
  const signal = {
    excerpt: 'v2Event.truncated === true',
    marker: String.raw`/\[\d+ characters omitted\. Redirect output to a file to read all of it\.\]/.test(rawText)`,
    expanded: 'event.details?.truncation?.truncated === true',
    status: 'event.details?.truncation?.truncated === true',
  }[arm];
  assert.ok(signal);
  const note = arm === 'expanded' ? long : brief;
  change('adapters/pi/pi-hooks.mjs', 'keepText: event.keepText === true,',
    `keepText: event.keepText === true, captureCut: toolName === 'bash' && ${signal},`);
  change('adapters/pi/adapter.mjs', 'originalText, originalIsError, content }) {',
    'originalText, originalIsError, content, captureCut }) {');
  change('adapters/pi/adapter.mjs', 'content: ctx.toolResult?.content,',
    'content: ctx.toolResult?.content, captureCut: ctx.toolResult?.captureCut,');
  change('adapters/pi/adapter.mjs', 'call_id: event.call_id,', 'call_id: event.call_id, captureCut,');
  change('transforms/store-and-reference.mjs', "let extractNote = '\\n" + regular + "';",
    `let extractNote = payload.captureCut ? '\\n${note}' : '\\n${regular}';`);
}
const loaded = new Set();
const hooks = registerHooks({
  load(url, context, next) {
    if (!patches.has(url)) return next(url, context);
    loaded.add(url);
    return { format: 'module', source: patches.get(url), shortCircuit: true };
  },
});
const { runSession } = await import('../../../src/harness/session.mjs');
hooks.deregister();
assert.equal(loaded.size, patches.size);

async function observe(spec) {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'cap-')));
  try {
    // Constant path byte length keeps the diagnostic budget reproducible.
    const pad = 128 - Buffer.byteLength(tmp) - 1;
    assert.ok(pad > 0, 'Choose a shorter TMPDIR for this replay');
    const base = join(tmp, 's'.repeat(pad));
    const cwd = join(base, 'repo');
    const runDir = join(base, 'run');
    mkdirSync(cwd, { recursive: true });
    const text = report(spec);
    assert.equal(text.length, spec.size);
    writeFileSync(join(cwd, 'report.txt'), text);
    writeFileSync(join(cwd, 'show.mjs'), `
      import { readFileSync } from 'node:fs';
      process.stdout.write(readFileSync('report.txt'));
      process.exitCode = ${spec.code};
    `);
    const git = (...args) => execFileSync('git', args, { cwd });
    git('init', '-q');
    git('add', '-f', '.');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
      'commit', '--no-gpg-sign', '-qm', 'Add a command that prints the test report');
    let pointer;
    const result = await runSession({
      role: 'build', task: 'Read the report.', model: 'offline/scripted', cwd, runDir,
      stateDir: join(base, 'state'), minutes: Infinity, maxTurns: 2,
      signal: new AbortController().signal, spend: { usd: 0, limit: 1 },
      complete: async ({ messages }) => {
        const reply = messages.find(m => m.role === 'toolResult');
        if (reply) {
          assert.equal(reply.details.exitCode, spec.code);
          pointer = reply.content[0].text;
        }
        const command = reply ? 'git status --short' : 'node show.mjs';
        return { role: 'assistant', stopReason: 'toolUse', timestamp: Date.now(),
          content: [{ type: 'toolCall', id: reply ? 'end' : 'print', name: 'bash', arguments: { command } }] };
      },
    });
    assert.equal(result.outcome, 'turn-limit', result.reason);
    const saved = read(join(runDir, 'session.json'));
    assert.doesNotMatch(saved, /auth failed/i);
    const event = JSON.parse(saved).events.find(e => e.type === 'tool_result');
    const [header, note, ...tail] = pointer.split('\n');
    const path = header.match(/^\[output stored outside checkout at (.+) \(lines=/)?.[1];
    assert.ok(path?.startsWith(join(runDir, 'scratch') + '/'), header);
    const stored = read(path);
    assert.ok(header.includes('sha256=' + hash(stored).slice(0, 12)));
    assert.ok(header.includes('exit_code=' + spec.code));
    const bytes = Buffer.byteLength(pointer);
    assert.ok(bytes <= 4096);
    // All files contain only authored fixture output. Compare everything
    // except the random artifact directory and the note under test.
    return { note, bytes, excerpt: event.truncated, artifact: hash(stored),
      rest: hash([header.replace(path, '<path>'), ...tail].join('\n')),
      diagnostics: tail.filter(s => /^Error: task-\d+ /.test(s)) };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

const rows = {};
for (const [id, spec] of Object.entries(process.argv[3] === 'calibrate' ? calibration : cases)) {
  rows[id] = await observe(spec);
}
console.log(JSON.stringify(rows));
