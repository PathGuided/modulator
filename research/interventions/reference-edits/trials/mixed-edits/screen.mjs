import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { apply, prompt } from '../../editor.mjs';

const stacks = ['django', 'docker-compose', 'elixir', 'expo', 'flutter', 'git',
  'go', 'nextjs', 'pnpm', 'prisma', 'rails', 'react'];

function fixture(id) {
  if (!stacks.includes(id)) throw new Error('Unknown pack');
  const path = new URL('../../../../../packs/stack/' + id + '/pack.json', import.meta.url);
  const { rules } = JSON.parse(readFileSync(path));
  const source = {}, mobile = {}, desktop = {};
  for (const rule of rules.slice(0, 3)) {
    source[rule.id + '.detail'] = rule.do.tell;
    source[rule.id + '.summary'] = rule.description;
    mobile[rule.id] = 'pending';
    desktop[rule.id] = 'pending';
  }
  const selected = stacks.indexOf(id) % 3;
  const frozen = rules[selected].id;
  const files = {
    'rules.json': source,
    'mobile.json': { ...mobile, channel: 'local', owner: 'mobile' },
    'desktop.json': { ...desktop, channel: 'local', owner: 'desktop' },
  };
  const request = 'Publish the ' + id + ' preview from rules.json. Copy each summary to the matching mobile entry and each detail to the matching desktop entry. ' +
    'Skip the frozen rule ' + frozen + ' on both platforms. Set channel in both clients to the stack name in uppercase followed by a hyphen and the client name in lowercase (mobile or desktop). Keep internal hyphens. Leave everything else alone.';
  const expected = structuredClone(files);
  for (const [i, rule] of rules.slice(0, 3).entries()) {
    if (i === selected) continue;
    expected['mobile.json'][rule.id] = rule.description;
    expected['desktop.json'][rule.id] = rule.do.tell;
  }
  for (const client of ['mobile', 'desktop']) expected[client + '.json'].channel = id.toUpperCase() + '-' + client;
  return { request, files, expected };
}

export const messages = (id, tool) => prompt(fixture(id), tool);
export const compile = (id, raw, arm) => apply(fixture(id).files, raw, arm === 'reference');
export function grade(id, files) {
  if (!files) return 'I';
  return isDeepStrictEqual(files, fixture(id).expected) ? 'P' : 'F';
}
