// The commands, the lines for the user and the sessions of the `dsh` plugin, in a stand-in for the host.
// One case: node --test --test-name-pattern='<name>' test/dsh-commands.test.mjs

import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { apply } from '../src/adapters/dsh/index.mjs';
import { readSettings } from '../src/adapters/dsh/config.mjs';
import { createNotices } from '../src/adapters/dsh/notices.mjs';
import { routeSessions } from '../src/adapters/dsh/sessions.mjs';
import { createCordisMock } from '../scripts/stand-in-hosts.mjs';

const LINE = 'Modulator · ';

function makeProject(outer, name, files) {
  const dir = join(outer, name);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: dir });
  git('init', '-q');
  git('add', '.');
  git('commit', '-qm', 'init');
  return dir;
}

/** The web profile: one plugin for the sessions of every folder. Returns what the user and the model get. */
function startWeb(t, config = {}) {
  const outer = realpathSync(mkdtempSync(join(tmpdir(), 'dsh-commands-')));
  t.after(() => rmSync(outer, { recursive: true, force: true }));
  const typescript = makeProject(outer, 'typescript', {
    'package.json': JSON.stringify({ type: 'module', scripts: { typecheck: 'tsc --noEmit' }, devDependencies: { typescript: '^5.9.0' } }),
    'tsconfig.json': '{}',
    'a.ts': 'export const a = 1;\n',
  });
  const plain = makeProject(outer, 'plain', { 'a.mjs': 'export const a = 1;\n' });
  const cordis = createCordisMock({ cwd: outer });
  const { get } = cordis.ctx;
  cordis.ctx.get = (name) => name === 'profileContext' ? { name: 'web' } : get(name);
  const commands = new Map();
  cordis.ctx.inject = (services, start) => {
    if (services.includes('commands')) {
      start({ commands: { register: (command) => commands.set(command.name, command) } });
    }
  };
  const shown = [];
  t.mock.method(process.stderr, 'write', (text) => { shown.push(text); return true; });
  const settings = { stateDir: join(outer, 'state'), disabled_rules: 'fresh-self-review', ...config };
  const plugin = apply(cordis.ctx, settings);
  t.after(() => plugin.dispose());

  function session(id, cwd) {
    const agent = cordis.makeAgent(id, cwd);
    const model = []; // Every text that the model gets from the plugin.
    return {
      agent,
      model,
      async say(text) {
        const message = { id: text, role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text }] };
        model.push(...cordis.assembleSystemPrompt(agent).map((section) => section.text));
        const { messages } = await cordis.preStep(agent, undefined, [message]);
        model.push(...messages.filter((other) => other !== message).map(({ content }) => content[0].text));
      },
      async edit(path) {
        const result = await cordis.invokeTool({
          agent, callId: `edit-${path}`, name: 'edit', args: { file_path: join(cwd, path), old_string: '= 1', new_string: '= 2' },
          execute: async () => {
            writeFileSync(join(cwd, path), 'export const a = 2;\n');
            return { content: [{ type: 'text', text: 'ok' }], isError: false };
          },
        });
        model.push(...[...result.finalContent, ...result.additionalContexts.flatMap(({ content }) => content)].map(({ text }) => text));
      },
      /** Whether the plugin holds the finish. */
      async finish() {
        const before = agent.steered.length;
        await cordis.turnStopping(agent);
        const steered = agent.steered.slice(before);
        model.push(...steered.map(({ content }) => content[0].text));
        return steered.length > 0;
      },
    };
  }
  return { typescript, plain, shown, session, settings, commands };
}

test('a build command turns on the finish checks of its session only, and no line reaches the model', async (t) => {
  const { typescript, shown, session } = startWeb(t);
  const [build, chat] = [session('build', typescript), session('chat', typescript)];
  await build.say('/modulator-build');
  await chat.say('change a');
  await build.edit('a.ts');
  await chat.edit('a.ts');
  assert.equal(await chat.finish(), false);
  assert.equal(await build.finish(), true, 'the session runs in the folder of its project, not in that of the process');

  assert.ok(build.model.some((text) => text.startsWith('<skill_content name="modulator-build">')));
  assert.ok(!chat.model.some((text) => text.includes('<skill_content')));
  assert.ok(shown.some((text) => text.startsWith(`${LINE}finish held`)));
  assert.deepEqual([...build.model, ...chat.model].filter((text) => text.includes(LINE)), []);
});

test('an edit from before the build command opens no check', async (t) => {
  const { typescript, session } = startWeb(t);
  const { say, edit, finish } = session('main', typescript);
  await say('change a');
  await edit('a.ts');
  await say('/modulator-build');
  assert.equal(await finish(), false);
});

test('silent mode leaves model input and finish unchanged after a build command', async (t) => {
  const { typescript, shown, session, commands } = startWeb(t, { mode: 'silent' });
  const { agent, say, edit, finish, model } = session('main', typescript);
  const result = commands.get('modulator-build').handler({ agent, rawInput: '' });
  assert.equal(result.kind, 'error');
  assert.deepEqual(agent.steered, []);
  await say('/modulator-build');
  assert.deepEqual(model, []);
  await edit('a.ts');
  assert.equal(await finish(), false);
  assert.deepEqual(shown, []);
});

test('a changed setting applies to a session without a message, and not to one that has started', async (t) => {
  const { typescript, shown, session, settings } = startWeb(t);
  const started = session('started', typescript);
  await started.say('/modulator-build');
  settings.mode = 'off'; // As the host does for a field that the form can change.
  const fresh = session('fresh', typescript);
  await fresh.say('/modulator-build');
  await fresh.edit('a.ts');
  assert.equal(await fresh.finish(), false);
  shown.length = 0;
  await started.edit('a.ts');
  assert.equal(await started.finish(), true);
  assert.ok(shown.some((text) => text.startsWith(LINE)));
});

test('readSettings reads the references that the host passes for the fields of the form', () => {
  assert.deepEqual(readSettings({ mode: { get: () => 'silent' }, role: { get: () => undefined }, stateDir: '/state' }),
    { mode: 'silent', stateDir: '/state' });
});

test('a fault in Modulator is reported once, and the step of the host runs once', async () => {
  const cordis = createCordisMock({ cwd: '/' });
  const problems = [];
  const sessions = routeSessions(cordis.ctx, {
    onProblem: (problem) => problems.push(problem),
    attach(ctx) {
      ctx.on('agent/pre-step', async (step, next) => { await next(); throw new Error('broken'); });
      ctx.on('agent/turn-stopping', async () => { throw new Error('broken'); });
      ctx.tools.guard(() => { throw new Error('broken'); });
      return { ok: true, active: true, dispose() {} };
    },
  });
  sessions.register();
  const agent = cordis.makeAgent('main');
  let steps = 0;
  cordis.ctx.on('agent/pre-step', async (step, next) => { steps += 1; return next(); });
  assert.equal((await cordis.preStep(agent)).kind, 'continue');
  assert.equal(steps, 1);
  await cordis.turnStopping(agent);
  assert.equal(cordis.guards[0]({ agent }), undefined);
  assert.equal(problems.length, 1);
});

test('only the owner of the host gets the lines in a page', () => {
  let route;
  const web = { webServer: { register: (definition) => { route = definition; return () => {}; } }, effect: (start) => start() };
  const notices = createNotices({ inject: (services, start) => start(web) });
  const connect = (kind) => {
    const page = { status: 0, text: '', on() {}, writeHead(status) { page.status = status; return page; }, write(text) { page.text += text; }, end() {} };
    route.handler({}, page, { principal: { kind } });
    return page;
  };
  const [owner, guest] = [connect('owner'), connect('guest')];
  notices.show('main', `${LINE}finish held`);
  assert.match(owner.text, /"session":"main","lines":\["Modulator · finish held"\]/);
  assert.deepEqual([guest.status, guest.text], [403, '']);
});
