import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { captureOutputSummary } from '../../../src/adapters/pi/observations.mjs';

const eligible = text => {
  const s = captureOutputSummary(text);
  return s.output_bytes >= 16384 || s.output_lines >= 300;
};
export const distinctive = line => line.trim().length >= 16 && /[A-Za-z]/.test(line);
export const digest = text => createHash('sha256').update(text).digest('hex');

export const complete = (text, target) => Boolean(target) &&
  ('\n' + text.replace(/\r\n/g, '\n') + '\n').includes('\n' + target + '\n');

async function history(archive, phase, title, reset = false) {
  const unzip = spawn('unzip', ['-p', archive, 'profiled-1/' + phase + 'events.jsonl'], { stdio: ['ignore', 'pipe', 'inherit'] });
  const finished = once(unzip, 'close');
  const starts = new Map(), recent = [], pages = [], edits = [];
  let turn = 0, shells = 0, ranges = 0, session = 0;
  const calls = [];
  for await (const line of createInterface({ input: unzip.stdout })) {
    const e = JSON.parse(line);
    if (e.type === 'session') {
      session++;
      if (reset) recent.length = 0;
    }
    if (e.type === 'turn_start') turn++;
    if (e.type === 'tool_execution_start') starts.set(e.toolCallId, e);
    if (e.type !== 'tool_execution_end') continue;
    const start = starts.get(e.toolCallId);
    starts.delete(e.toolCallId);
    calls.push(e.toolCallId);
    if (start.toolName === 'bash') shells++;
    if (e.isError || (!phase && turn <= 100)) continue;
    if (start.toolName === 'edit') {
      const { path, edits: changes } = start.args;
      if (!changes || !path) continue;
      edits.push({ session, turn, changes, path: path.replace(/^\.\//, '') });
    } else if (start.toolName === 'bash' && e.result?.content?.length === 1) {
      const text = e.result.content[0].text, cmd = start.args.command;
      if (!text || !cmd || text.includes('\0')) continue;
      const lines = text.split(/\r?\n/);
      if (/\bsed -n ['"]?\d+,\d+p\b/.test(cmd)) {
        ranges++;
        if (eligible(text)) pages.push({ session, title, turn, cmd, text, lines, recent: recent.slice() });
      }
      recent.push(new Set(lines.filter(distinctive).slice(0, 2000).map(digest)));
      if (recent.length > 12) recent.shift();
    }
  }
  assert.equal((await finished)[0], 0);
  // All candidate inputs are complete before attaching any future labels.
  const examples = [];
  function support(allowContext, maxGap, full) {
    const exposed = new Set(), matched = new Set();
    let hunks = 0, usable = 0, hits = 0;
    for (const edit of edits) for (const { oldText, newText } of edit.changes) {
      hunks++;
      const after = new Set(newText.split(/\r?\n/));
      const lines = oldText.split(/\r?\n/).filter(line => distinctive(line) && (allowContext || !after.has(line)));
      if (lines.length) usable++;
      for (const page of pages.slice().reverse()) {
        if (reset && page.session !== edit.session) continue;
        if (page.turn >= edit.turn || edit.turn - page.turn > maxGap || !page.cmd.includes(edit.path)) continue;
        if (full ? !page.text.includes(oldText) || !lines.length : !lines.some(line => page.lines.includes(line))) continue;
        hits++;
        matched.add(edit);
        exposed.add(page);
        break;
      }
    }
    return [hunks, usable, hits, matched.size, exposed.size];
  }
  const supportTable = [support(false, 25, false), support(true, 25, false),
    support(false, Infinity, false), support(true, Infinity, false), support(true, Infinity, true)];
  let matchedEdits = 0, anchors = 0;
  const assigned = new Set();
  for (const { turn, path, changes, session } of edits) {
    let matched = false;
    for (const { oldText } of changes) {
      const lines = oldText.split(/\r?\n/).filter(l => distinctive(l));
      for (const page of pages.slice().reverse()) {
        if (reset && page.session !== session) continue;
        if (page.turn >= turn || !page.cmd.includes(path)) continue;
        const target = oldText.replace(/\r\n/g, '\n').replace(/\n$/, '');
        if (!lines.length || !complete(page.text, target)) continue;
        anchors++;
        matched = true;
        if (!assigned.has(page)) {
          examples.push({ page, target });
          assigned.add(page);
        }
        break;
      }
    }
    if (matched) matchedEdits++;
  }
  return { calls, examples, stats: { title, supportTable, turns: turn, shells, ranges, stored: pages.length, edits: edits.length,
    matchedEdits, anchors, examples: examples.length } };
}

export async function load(file, reset = false) {
  assert.equal(digest(readFileSync(file)), '35687feac58f9d7133ced74ff1d461f90b1862c683eb896748ebf52585c4d587');
  if (reset) return history(file, '', 'build', true);
  const cohorts = [await history(file, '', 'build'), await history(file, 'repair-', 'repair')];
  const ids = new Set(cohorts[0].calls);
  assert.equal(cohorts[1].calls.length, 216);
  assert(cohorts[1].calls.every(id => ids.has(id)));
  return { stats: cohorts.map(c => c.stats), examples: cohorts.flatMap(c => c.examples) };
}
if (import.meta.main) console.log(JSON.stringify((await load(process.argv[2])).stats));
