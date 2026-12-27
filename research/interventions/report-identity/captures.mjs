import '../../../test/clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  appendFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { runBash } from '../../../src/harness/bash.mjs';
import { startModulator } from '../../../src/harness/modulator.mjs';

const git = (...args) => execFileSync('git', args, { cwd: import.meta.dirname, encoding: 'utf8' });
function checkout(cwd, ref) {
  assert.match(ref, /^[0-9a-f]{8}$/);
  const files = git('diff', '--name-only', '--diff-filter=M', ref + '^', ref, '--', ':(top)src', ':(top)test')
    .trim().split('\n').filter(file => file.endsWith('.mjs'));
  assert.ok(files.length >= 2);
  const stage = revision => {
    for (const file of files) {
      assert.match(file, /^(src|test)\/[a-zA-Z0-9_./-]+\.mjs$/);
      assert.ok(!file.includes('..'));
      const path = join(cwd, file);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, git('show', revision + ':' + file));
    }
  };
  git('init', '-q', cwd);
  stage(ref + '^');
  git('-C', cwd, 'add', '.');
  stage(ref);
  return files;
}

export async function fixture(ref, kind, visit) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'reports-')));
  try {
    const cwd = join(root, 'repo');
    const scratchDir = join(root, 'scratch');
    const files = checkout(cwd, ref);
    const { controller } = await startModulator({
      role: 'build', mode: 'active', model: 'mock/workhorse', sessionId: 'reports', cwd, repoPath: cwd,
      stacks: [], stateDir: join(root, 'state'), scratchDir, reviewDepth: 0,
      reviewRunner() { throw new Error('Unexpected review'); }, onWarning: console.error,
    });

    async function capture(id, command) {
      const event = { toolName: 'bash', toolCallId: id, input: { command } };
      const block = await controller.onToolCall(event);
      assert.ok(!block?.block && event.input.command === command);
      const run = await runBash({ command, cwd, timeoutS: 120 });
      assert.ok(!run.truncated && run.exitCode === 0 && !run.timedOut);
      const content = [{ type: 'text', text: run.text }];
      const changed = await controller.onToolResult({ ...event, content, isError: false, exitCode: 0,
        timedOut: false, cancelled: false, details: { truncation: { truncated: false } } });
      const delivered = changed?.content ?? content;
      const stored = changed?.details?.storedArtifactPath;
      assert.ok(delivered[0].text.length > 500);
      if (stored) {
        assert.ok(delivered[0].text.includes(stored));
        assert.equal(readFileSync(stored, 'utf8'), run.text);
      }
      controller.onTurnEnd();
      const step = [
        { role: 'assistant', content: [{ type: 'toolCall', id, name: 'bash', arguments: event.input }] },
        { role: 'toolResult', toolName: 'bash', toolCallId: id, isError: false, details: { exitCode: 0 },
          content: [...delivered, { type: 'text', text: 'Exit code 0' }] },
      ];
      return { step, stored, raw: run.text };
    }

    const diff = 'git diff -- src test';
    const original = await capture('first', diff);
    assert.ok(original.stored);
    let first = original;
    if (kind === 'spoof') {
      writeFileSync(join(cwd, 'diagnostics.txt'), original.step[1].content[0].text);
      first = await capture('copied', 'cat diagnostics.txt');
      assert.ok(!first.stored);
    }
    // A builder continues editing. The same inspection now gives a different report.
    appendFileSync(join(cwd, files[0]), '\n');
    const recent = await capture('latest', diff);
    assert.ok(recent.stored && recent.stored !== original.stored && recent.raw !== original.raw);
    await visit({ first, recent, original, files, scratchDir });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
