import '../../../test/clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { runSession } from '../../../src/harness/session.mjs';
import { readSession } from '../../../src/harness/saved-session.mjs';
import { advise, arms, index, receipt } from './page.mjs';

const native = await openPiFileTools();
const read = (id, input) => ({ type: 'toolCall', id, name: 'read', arguments: input });
const reply = (...content) => ({ role: 'assistant', content, stopReason: 'toolUse', timestamp: 0, usage: { cost: { total: 0 } } });
const text = result => result.content[0].text;
export function grade(request, result, wanted, available) {
  if (!request) return available ? 'F' : 'P';
  return available && result && !result.isError &&
    text(result).split(/\r?\n/).slice(0, wanted.length).join('\n') === wanted.join('\n') ? 'P' : 'F';
}

export async function replay({ id, offset = 1, size = 550, width = 50, block = 5,
  change = 'none', same = false, eol = '\n', full = false }) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'resume-pointer-')));
  const cwd = join(root, 'repo');
  const file = 'data/' + id + '.csv';
  const input = full ? { path: file } : { path: file, offset, limit: size };
  const initial = Array.from({ length: 840 }, (_, i) => i % width
    ? `sku-${i},example-${id},base-${1000 + i},wholesale-${500 + i}` : '# Group ' + i / width);
  const start = block * width;
  const wanted = initial.slice(start, start + width);
  const rows = [...initial];
  const put = data => writeFileSync(join(cwd, file), data.join(eol) + eol);
  const git = (...args) => execFileSync('git', args, { cwd });
  try {
    mkdirSync(join(cwd, 'data'), { recursive: true });
    writeFileSync(join(cwd, 'contract.txt'), 'Group ' + block + ' needs an inventory audit.\n');
    put(initial);
    git('init', '-q', '-b', 'main');
    git('add', '.');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'Inventory data');
    const base = { role: 'build', mode: 'active', cwd, model: 'offline/scripted', stateDir: join(root, 'state'),
      task: 'Report the wholesale rules in the group requested by the contract.', minutes: Infinity,
      spend: { usd: 0, limit: 1 } };
    let raw, pointer, saved, range, requests, results, target, ms = 0;
    const prepare = async result => {
      assert(!result.isError);
      pointer = text(result);
      const parsed = index(pointer);
      assert(parsed?.path.startsWith(join(root, 'before') + '/'), id);
      assert(!pointer.includes(wanted[17]), 'Already visible');
      range = parsed.pages.find(([a]) => a === start - offset + 2);
      assert(range && range[1] - range[0] + 1 === width, id);
      assert.deepEqual(raw.split(/\r?\n/).slice(range[0] - 1, range[1]), wanted);
      saved = receipt(input, pointer, raw);
      assert(saved);
      writeFileSync(join(root, 'pages.json'), JSON.stringify(saved), { mode: 0o600 });
      switch (change) {
        case 'prior': rows[start - 2] += ',updated'; break;
        case 'after': rows[start + width + 1] += ',amended'; break;
        case 'outside': rows[0] += ' revised'; break;
        case 'append': rows.push('sku-late'); break;
        case 'same-length': rows[start + 17] = rows[start + 17].replace('base', 'sale'); break;
        case 'heading': rows[start] += ' renamed'; break;
        case 'insert': rows.splice(start - 3, 0, 'new'); break;
        case 'delete': rows.splice(start + 12, 1); break;
        case 'shorter': rows.splice(start + 20); break;
        case 'none': break;
        default: throw Error(change);
      }
      put(rows);
      target = same || rows.slice(start, start + width).join('\n') === wanted.join('\n');
    };
    // One bounded reread of the fixture's known relative source feeds all
    // validation policies. No path from the saved record is opened here.
    const pageCalls = async result => {
      assert.equal(text(result), pointer);
      const stat = lstatSync(join(cwd, file));
      assert(stat.isFile() && stat.nlink === 1 && stat.size < 64000);
      const begin = performance.now();
      const current = same ? null : text(await native(cwd).find(t => t.declaration.name === 'read').execute('current', input));
      ms = performance.now() - begin;
      requests = arms.map(arm => advise(arm, { input, pointer, resumed: !same, current, saved, range }));
      const unique = [...new Set(requests.filter(Boolean).map(q => JSON.stringify(q)))];
      return reply(...unique.map((value, i) => {
        const query = JSON.parse(value);
        assert(query.path === file || query.path === index(pointer).path);
        return read('follow' + i, query);
      }));
    };
    const run = async history => {
      const dir = join(root, history ? 'after' : 'before');
      const stop = new AbortController();
      const answer = await runSession({ ...base, signal: stop.signal, saved: history, runDir: dir,
        createFileTools: path => native(path).map(t => ({ ...t, execute: async (...args) => {
          const result = await t.execute(...args);
          if (args[0] === 'source') raw = text(result);
          return result;
        } })),
        complete: async ({ messages }) => {
          const source = messages.find(m => m.toolCallId === 'source');
          if (!source) return reply(read('contract', { path: 'contract.txt' }), read('source', input));
          if (!pointer) await prepare(source);
          if ((same || history) && !requests) return pageCalls(source);
          if (requests) results = messages.filter(m => m.role === 'toolResult' && m.toolCallId.startsWith('follow'));
          stop.abort();
          return reply();
        },
      });
      assert.equal(answer.outcome, 'cancelled', answer.reason);
      assert(!/auth failed/i.test(readFileSync(join(dir, 'events.jsonl'), 'utf8')));
    };
    await run(null);
    if (!same) {
      const history = readSession(join(root, 'before/session.json'), ['read', 'edit', 'write', 'bash']);
      const original = history.messages.flatMap(m => m.role === 'assistant' ? m.content : []).find(b => b.id === 'source');
      assert.deepEqual(original.arguments, input);
      saved = JSON.parse(readFileSync(join(root, 'pages.json')));
      await run(history);
    }
    const unique = [...new Set(requests.filter(Boolean).map(q => JSON.stringify(q)))];
    assert.equal(unique.length, results.length);
    if (!same) {
      assert(results[0].isError);
      assert.match(text(results[0]), /escapes repository checkout/);
    }
    const decisions = requests.map(q => {
      const result = q && results[unique.indexOf(JSON.stringify(q))];
      return { attempted: !!q, mark: grade(q, result, wanted, target) };
    });
    return { decisions, target, bytes: Buffer.byteLength(JSON.stringify(saved)), ms };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
