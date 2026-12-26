// Post-registration consumer checks. Keep the original hidden files and scores intact.
import assert from 'node:assert/strict';
import {audit} from '../typecheck-repairs/consumer-audit.mjs';
import {project} from './fixtures.mjs';

// Declare the tuples separately so contextual typing cannot make an inline literal mutable.
const probes = {
  'paint-rgb': [
    'import type { Paint } from "./api.js"',
    'declare const rgb: readonly [number, number, number]',
    'declare const rgba: readonly [number, number, number, number]',
    'const a: Paint = { name: "red", channels: rgb }',
    'const b: Paint = { name: "blue", channels: rgba }',
    'declare const paint: Paint',
    '// @ts-expect-error Consumers cannot mutate the supplied channels.',
    'paint.channels![0] = 7',
  ],
  'route-params': [
    'import type { Route } from "./api.js"',
    'declare const health: readonly ["health"]',
    'declare const item: readonly ["item", number]',
    'const a: Route = health',
    'const b: Route = item',
    'declare const route: Route',
    '// @ts-expect-error The route tuple must be read-only.',
    'route[0] = "health"',
  ],
  'search-cursor': [
    'import type { Search } from "./api.js"',
    '// @ts-expect-error Omit the before cursor instead of explicitly setting undefined.',
    'const bad: Search = { query: "x", before: undefined }',
  ],
  'metric-key': [
    'import type { Metric } from "./api.js"',
    '// @ts-expect-error Even an empty suffix needs the colon.',
    'const bad: Metric = { value: 1, key: "tag" }',
  ],
};

export const targets = new Set(Object.keys(probes));

export function strengthen(t) {
  if (!targets.has(t.id)) return t;
  const path = 'src/sensitivity.ts';
  assert.ok(!Object.hasOwn(t.hidden,path));
  return {...t,hidden:{...t.hidden,[path]:probes[t.id].join('\n')+'\n'}};
}

if (import.meta.main) {
  const weak = {
    'paint-rgb':'export type Paint = { name: string; channels?: [number, number, number, number?] }',
    'route-params':'export type Route = ["health"] | ["item", number]',
    'search-cursor':'export type Search = { query: string } & ({ before?: string | undefined; after?: never } | { before?: never; after?: string })',
    'metric-key':'export interface Metric { value: number; key?: `tag:${string}` | "tag" }',
  };
  const pass = {typeOnly:true,project:true,consumers:true};
  for (const id of targets) {
    const t = project(id), extra = strengthen(t);
    const files = {...t.files,'src/api.ts':weak[id]+'\n'};
    assert.deepEqual(audit(t,files),pass,id);
    assert.deepEqual(audit(extra,files),{...pass,consumers:false},id);
    assert.deepEqual(audit(extra,{...t.files,...t.reference}),pass,id);
    console.log(id,'rejected the weakened declaration and accepted the reference');
  }
}
