import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { parseWorkflowCommand } from '../src/workflow/commands.mjs';
import { readSpecSkill, renderSpecSkill } from '../src/workflow/spec-skills.mjs';

// One case: node --test --test-name-pattern='<name>' test/spec-workflow.test.mjs
const HOST = { hostName: 'Example', command: (name) => `/example:${name}`, tools: { edit: 'Edit', oldText: 'old_string' } };
const lines = (text) => text.split('\n').filter(Boolean);

describe('workflow commands', () => {
  it('reads the form of each host with the path of the spec', () => {
    for (const prefix of ['/skill:modulator-build', '/modulator:build', '/modulator-build', '/modulator build', '$modulator-build']) {
      assert.deepEqual(parseWorkflowCommand(`${prefix} docs/a b.md`)?.command, 'build', prefix);
      assert.equal(parseWorkflowCommand(`${prefix} specs/x/spec.md carefully`).specPath, 'specs/x/spec.md', prefix);
    }
    assert.equal(parseWorkflowCommand('/modulator:build "my specs/spec.md"').specPath, 'my specs/spec.md');
    assert.equal(parseWorkflowCommand('/modulator:build @spec.md').specPath, 'spec.md');
  });

  it('accepts a task without a spec', () => {
    assert.deepEqual(parseWorkflowCommand('/modulator:build fix the login redirect'),
      { command: 'build', args: 'fix the login redirect', specPath: null });
  });

  it('does not take a mention, another command or a longer name for a command', () => {
    for (const prompt of ['Explain /modulator:build', '/modulator:builder x', '/modulator status', '/build x', 'modulator build', '', null]) {
      assert.equal(parseWorkflowCommand(prompt), null, String(prompt));
    }
  });
});

describe('spec skills for other hosts', () => {
  it('keep the tested text apart from the lines that name what the host lacks', () => {
    for (const [name, changedLines] of [['spec', 1], ['build', 12], ['review', 7]]) {
      const source = lines(readFileSync(new URL(`../pi-skills/modulator-${name}/SKILL.md`, import.meta.url), 'utf8').split('\n---\n')[1]);
      const kept = new Set(lines(readSpecSkill(name, HOST).body));
      const missing = source.filter((line) => !kept.has(line));
      assert.ok(missing.length <= changedLines, `${name}: ${missing.length} lines differ\n${missing.join('\n')}`);
    }
  });

  it('name no tool or command that exists only in Pi', () => {
    for (const name of ['spec', 'build', 'review']) assert.doesNotMatch(renderSpecSkill(name, HOST), /modulator_[a-z]|\/skill:/);
  });

  it('use the names of the host', () => {
    const { body } = readSpecSkill('build', HOST);
    assert.match(body, /`Edit`/);
    assert.match(body, /`old_string`/);
    assert.match(readSpecSkill('spec', HOST).body, /\/example:build/);
  });
});
