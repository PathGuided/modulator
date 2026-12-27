import { execFileSync } from 'node:child_process';
import { history } from './grade.mjs';

const revision = 'd6cbb86d9de8c3acb3a62bc559f2bee7c65eb84f';
const fixtures = new Map();
function source(path) {
  if (!fixtures.has(path)) fixtures.set(path, execFileSync('git', ['show', revision + ':' + path], {
    cwd: new URL('../../../', import.meta.url), encoding: 'utf8',
  }));
  return fixtures.get(path);
}

const parser = 'src/spec-parser.mjs', sample = 'test/spec-parser.test.mjs';
const cli = 'src/cli/modulator.mjs', guide = 'docs/getting-started.md';
const packs = 'packs/universal/README.md', store = 'src/transforms/store-and-reference.mjs';
const harness = 'docs/headless-harness.md', config = 'docs/cli-and-configuration.md';
const prompt = 'src/cli/check-spec.mjs';
const paired = {
  parser: [sample, ['unit & concurrency tests', 'unit and concurrency checks']],
  sample: [parser, ['// Plain bullet paths', '// Unquoted bullet paths']],
  cli: [guide, ['[See what a session did with', '[Inspect a session with']],
  config: [guide, ['If you did not choose a role', 'If you omitted the role']],
  store: [packs, ['requests external storage via', 'requests storage outside the checkout via']],
  plan: [harness, ['Give it a spec or a change', 'Provide a specification or change']],
  prompt: [cli, ['Surface two-way spec ambiguities', 'Find ambiguous spec clauses']],
  target: [packs, ['the current numbered lines', 'the current numbered source lines']],
};
const example = ['src/foo.mjs — description', 'src/foo.mjs — purpose', 'src/foo.mjs - description'];
const toc = ['Landmark TOC — jump directly', 'Landmarks — jump directly', 'Landmark TOC - jump directly'];
const title = ['modulator — PathGuided Modulator CLI', 'modulator — Modulator CLI', 'modulator - PathGuided Modulator CLI'];
const project = ['on the project’s', 'on the configured', "on the project's"];
// First turn edits a related file. Each target below is [literal source,
// required replacement, optional transcription of the old text sent to Pi].
const cases = {
  'path-regex': ['parser', parser, [example, ['const bulletPath = line.match', 'const bulletPath = line.trimEnd().match']]],
  'heading-regex': ['parser', parser, [['RE_REQ_HEADING = /^#{2,6}', 'RE_REQ_HEADING = /^#{2,5}'], example]],
  'sample-text': ['sample', sample, [['unit & concurrency tests', 'unit tests'], ['REQ-3 — Clean up', 'REQ-3 — Remove', 'REQ-3 - Clean up']]],
  'help-text': ['cli', cli, [['alias: pi-modulator', 'also pi-modulator'], ['Show what Modulator did in the latest session.', 'Summarize the latest session.'], ['init       — Detect stacks', 'init       — Find stacks', 'init       - Detect stacks']]],
  'contract-copy': ['prompt', prompt, [['genuine two-way behavioral ambiguities — especially', 'two-way ambiguities — especially', 'genuine two-way behavioral ambiguities - especially']]],
  'preview-limit': ['store', store, [toc, ['trimmed.slice(0, maxChars - 1)', 'trimmed.slice(0, maxChars - 2)']]],
  'env-table': ['config', config, [project, ['Observe proposed actions without', 'Inspect proposals without']]],
  'single-line': ['plan', 'src/harness/behavior-protocol.mjs', [
    ['reply with only a JSON plan', 'reply with a JSON plan only'], ['8–512 characters each', '8–512 characters per entry', '8-512 characters each'],
  ]],
  'bom-crlf': ['cli', cli, [title, ['{c.occurrence_count} occurrence(s) across', '{c.occurrence_count} hit(s) across']], 'windows'],
  'clean-pair': ['config', config, [project, ['another file for [your own defaults]', 'a separate file for [your own defaults]']]],
  'clean-single': ['store', store, [toc]],
  'exact-symbol': ['parser', parser, [['const bulletPath = line.match', 'const bulletPath = line.trimEnd().match']]],
  'exact-crlf': ['sample', sample, [['unit & concurrency tests', 'unit tests'], ['temporary files on failure.', 'temporary files after failure.']], 'windows'],
  'ellipsis': ['target', 'src/edit-target.mjs', [['… (line cut)', '… (line shortened)', '... (line cut)']]],
  'partial-glyph': ['target', 'src/edit-target.mjs', [['.. (line cut)', '... (line shortened)']], 'refuse'],
  'overlap': ['config', config, [project, ['project’s', 'toolchain']], 'refuse'],
  'duplicate': ['parser', parser, [example, ['REQ-', 'SPEC-']], 'refuse'],
  'miss': ['store', store, [toc, ['MAXIMUM_TOC_SIZE', 'MAX_TOC_SIZE']], 'refuse'],
};

export function task(id) {
  const [other, path, edits, mode] = cases[id];
  const [peer, change] = paired[other];
  const content = source(path);
  return history({
    [peer]: source(peer),
    [path]: mode === 'windows' ? '\uFEFF' + content.replaceAll('\n', '\r\n') : content,
  }, [[peer, [change]], [path, edits, mode === 'refuse']]);
}
export const ids = Object.keys(cases);
