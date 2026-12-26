// Synthetic inputs, historical parser outputs. Each row holds text, a prediction,
// the fixed return value and the parent's return value. Run node config.mjs
// from this directory in a checkout with both commits to verify the snapshots.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { runInNewContext } from 'node:vm';

const fixtures = [
  {
    id: 'ruff',
    file: 'src/adapters/build-tool-signals.mjs',
    fixed: '5432acbba28c9df54724279f9f01dd05f7cf8d99',
    parent: '0be417ecb4e03ce2a85657c5df90e453430fa1ce',
    contract: 'f(text) flags automatic writes in ruff.toml. Return true if either top-level fix or fix-only is true, even when the other is false. Ignore comments and nested settings. Return false on duplicate top-level options or an extend setting.',
    rows: [
      ['fix=true # on', true, true, true],
      ['fix=false\nfix-only=true', true, true, false],
      ['[lint]\nfix=true', true, false, false],
      ['fix-only=true\nfix=false', false, true, false],
      ['fix-only=false\nfix=false', false, false, false],
      ['fix=true\nfix=false', true, false, false],
    ],
  },
  {
    id: 'client',
    file: 'src/adapters/language-signals.mjs',
    fixed: 'eab504fa2940c8db02271efd0ac2fc6ede5f14a2',
    parent: '80dcfd81ba850f34315a3c4834d10a820ee076a9',
    contract: 'f(text) returns 1 if a module starts with a "use client" directive and imports "server-only" or a runtime value from "next/headers". Imports can follow a semicolon on the same line. Ignore comments and type-only imports. Otherwise return 0.',
    rows: [
      ["import 'server-only'", 1, 0, 0],
      ["'use client';\nimport 'server-only'", 1, 1, 1],
      ["'use client'; import 'server-only'", 0, 1, 0],
      ["'use client';import {cookies} from 'next/headers'", 1, 1, 0],
      ["'use client';\nimport type {T} from 'next/headers'", 0, 0, 0],
      ["'use client'; // import 'server-only'", 0, 0, 0],
    ],
  },
];

export const cases = fixtures.map(({id,contract,rows}) => ({
  id, contract,
  options: rows.map(([input,guess]) => 'f(' + JSON.stringify(input) + ') -> ' + guess),
  correct: rows.map(([,guess,fixed]) => guess === fixed),
  valid: rows.map(([,guess,fixed]) => guess === fixed),
  buggy: rows.map(([,guess,,parent]) => guess === parent),
}));

// Extract only the unexported helpers from the pinned Git blobs. Never run
// project code supplied in the synthetic inputs or load adapter dependencies.
function parser({id,file}, revision) {
  const source = execFileSync('git',['show',revision+':'+file],{cwd:import.meta.dirname,encoding:'utf8'});
  const span = (start,end) => {
    const a = source.indexOf(start);
    const b = source.indexOf(end,a+start.length);
    assert(a >= 0 && b > a, 'Missing source boundary at '+revision);
    return source.slice(a,b);
  };
  const code = id === 'ruff'
    ? span('function stripTomlValues(', 'export function ruffProject(') + '\nfixes'
    : span('const nonCode = ', '\n') + '\n' +
      span(source.includes('function boundaryCode(') ? 'function boundaryCode(' : 'function serverImport(', 'function serverPage(') +
      span('function clientConflict(', 'function nextClientServer(') + '\nclientConflict';
  return runInNewContext(code,{}, {filename:revision+':'+file});
}

if (import.meta.main) {
  for (const fixture of fixtures) {
    const fixed = parser(fixture,fixture.fixed);
    const parent = parser(fixture,fixture.parent);
    for (const [input,,after,before] of fixture.rows) {
      const args = fixture.id === 'ruff' ? [input,false] : [input];
      assert.equal(fixed(...args),after);
      assert.equal(parent(...args),before);
    }
  }
}
