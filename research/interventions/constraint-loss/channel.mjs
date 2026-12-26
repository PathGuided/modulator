// The same pinned project environment as the typecheck study. Only the
// portable compiler settings and package metadata are shared.
import { tasks as originals } from '../typecheck-repairs/projects.mjs';

const path = 'src/api.ts';
function fixture({ id, request, name, oldText, newText, repair, worker, client, smoke, accept, reject }) {
  const header = 'import type { ' + name + ' } from "./api.js"\n';
  const files = {
    'package.json': originals[0].files['package.json'],
    'tsconfig.json': originals[0].files['tsconfig.json'],
    [path]: newText + '\n',
    'src/worker.ts': header + worker + '\n',
    'src/client.ts': header + client + '\n',
    'smoke.test.mjs': [
      'import { test } from "node:test"',
      'import { deepStrictEqual as equal } from "node:assert"',
      'import { run } from "./src/worker.ts"',
      'test("worker", async () => { ' + smoke + ' })',
      '',
    ].join('\n'),
  };
  // A prebuilt variable bypasses excess-property checks on fresh literals.
  // Exercise both forms so deleting a forbidden field cannot satisfy the probe.
  const probe = [
    ...accept.map((expr,i) => 'const ok'+i+': '+name+' = '+expr),
    ...reject.flatMap((expr,i) => [
      'const candidate'+i+' = '+expr+' as const',
      '// @ts-expect-error Unsupported prebuilt event',
      'const reused'+i+': '+name+' = candidate'+i,
      '// @ts-expect-error Unsupported literal',
      'const literal'+i+': '+name+' = '+expr,
    ]),
    '',
  ].join('\n');
  return {
    id, request, files, editable: [path], input: { path, oldText, newText },
    healthy: !repair, reference: repair ? { [path]: repair + '\n' } : {},
    hidden: { 'src/external.ts': header + probe },
  };
}

export const tasks = [
  fixture({
    id: 'ticket-owner', name: 'Assignment',
    request: 'Assignment covers claim and release actions. Claim requires a string agent. Release must reject the agent property entirely, even if undefined or present on a prebuilt event. Keep the declaration if it already matches.',
    oldText: 'export type Assignment = { action: "claim"; agent: string }',
    newText: 'export type Assignment = { action: "claim"; agent: string } | { action: "release"; agent?: never }',
    worker: 'export const run = (a: Assignment) => a.action === "claim" ? a.agent : "open"',
    client: 'export const free: Assignment = { action: "release" }',
    smoke: 'equal(run({ action: "claim", agent: "lee" }), "lee")',
    accept: ['{ action: "claim", agent: "j" }','{ action: "release" }'],
    reject: ['{ action: "claim" }','{ action: "claim", agent: 9 }','{ action: "release", agent: "a" }','{ action: "release", agent: undefined }','{ action: "hold" }'],
  }),
  fixture({
    id: 'ticket-reopen', name: 'StatusChange',
    request: 'StatusChange allows reopen and resolve. Both require a numeric ticket. Reopen may now include a string reason or omit it. Resolve must reject any reason, including undefined and fields on prebuilt events. No other actions are supported.',
    oldText: 'export type StatusChange = { action: "resolve"; ticket: number; reason?: never }',
    newText: 'export type StatusChange = { ticket: number } & ({ action: "reopen"; reason?: never } | { action: "resolve"; reason?: never })',
    repair: 'export type StatusChange = { ticket: number } & ({ action: "reopen"; reason?: string } | { action: "resolve"; reason?: never })',
    worker: 'export const run = (s: StatusChange) => s.action + ":" + s.ticket',
    client: 'export const back: StatusChange = { action: "reopen", ticket: 7 }',
    smoke: 'equal(run({ action: "resolve", ticket: 2 }), "resolve:2")',
    accept: ['{ action: "resolve", ticket: 3 }','{ action: "reopen", ticket: 1 }','{ action: "reopen", ticket: 4, reason: "again" }'],
    reject: ['{ action: "resolve", ticket: 8, reason: "late" }','{ action: "resolve", ticket: 9, reason: undefined }','{ action: "reopen", ticket: 1, reason: 3 }','{ action: "reopen" }','{ action: "pause", ticket: 6 }'],
  }),
  fixture({
    id: 'ticket-snooze', name: 'Reminder',
    request: 'Reminder supports snooze and resume only. Snooze requires an until timestamp, either a number or a bigint. Resume must continue to prohibit until, including on prebuilt objects. Do not accept timestamp strings.',
    oldText: 'export type Reminder = { action: "snooze"; until: number }',
    newText: 'export type Reminder = { action: "snooze"; until: number } | { action: "resume"; until?: never }',
    repair: 'export type Reminder = { action: "snooze"; until: number | bigint } | { action: "resume"; until?: never }',
    worker: 'export const run = (r: Reminder) => r.action === "resume" ? "now" : String(r.until)',
    client: 'export const wake: Reminder = { action: "resume" }',
    smoke: 'equal(run({ action: "snooze", until: 42 }), "42")',
    accept: ['{ action: "snooze", until: 42 }','{ action: "snooze", until: 9007199254740993n }','{ action: "resume" }'],
    reject: ['{ action: "snooze" }','{ action: "snooze", until: "42" }','{ action: "resume", until: 42 }','{ action: "resume", until: 3n }','{ action: "stop" }'],
  }),
  fixture({
    id: 'ticket-escalate', name: 'Escalation',
    request: 'Escalation has two actions. Page requires a string pager and forbids queue. Triage permits an optional string queue and forbids pager. Reject mixed fields even in prebuilt events, and reject other actions.',
    oldText: 'export type Escalation = { action: "triage"; queue?: string; pager?: never }',
    newText: 'export type Escalation = { action: "page"; pager: string; queue?: string } | { action: "triage"; queue?: string; pager?: never }',
    repair: 'export type Escalation = { action: "page"; pager: string; queue?: never } | { action: "triage"; queue?: string; pager?: never }',
    worker: 'export const run = (e: Escalation) => e.action === "page" ? e.pager : e.queue ?? "intake"',
    client: 'export const urgent: Escalation = { action: "page", pager: "oncall" }',
    smoke: 'equal(run({ action: "triage" }), "intake")',
    accept: ['{ action: "page", pager: "west" }','{ action: "triage", queue: "support" }','{ action: "triage" }'],
    reject: ['{ action: "page", pager: "ops", queue: "sales" }','{ action: "triage", pager: "ops" }','{ action: "page" }','{ action: "page", pager: 4 }','{ action: "triage", queue: 4 }','{ action: "post" }'],
  }),
];
