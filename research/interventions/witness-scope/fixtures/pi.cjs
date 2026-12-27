#!/usr/bin/env node
// Scripted substitute for the witness search only. It has no provider access.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const model = process.argv[process.argv.indexOf('--model') + 1];
const prompt = fs.readFileSync(0, 'utf8');
const dir = JSON.parse(/Save it in ("[^"]+")/.exec(prompt)[1]);
assert.ok(['mock/standard', 'mock/strict', 'offline/rush'].includes(model));
const rush = model === 'offline/rush';
if (rush) assert.doesNotMatch(prompt, /first-probe|ordinary rate failed/);
const source = rush ? 'rush.cjs' : model === 'mock/strict' ? 'strict.cjs' : 'standard.cjs';
const file = rush ? 'second-probe.cjs' : 'first-probe.cjs';
fs.copyFileSync(path.join(__dirname, source), path.join(dir, file));
const probe = { file, rel_dest: file, run_cmd: rush ? 'node second-probe.cjs' : 'node first-probe.cjs',
  summary: rush ? 'rush rate failed' : 'ordinary rate failed' };
console.log(JSON.stringify({ type: 'message_end', message: { role: 'assistant', stopReason: 'stop',
  content: [{ type: 'text', text: JSON.stringify({ witnesses: [probe] }) }] } }));
