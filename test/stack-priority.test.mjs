// node --test test/stack-priority.test.mjs
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createPiAdapter, createPiHookController } from '../src/adapters/pi/index.mjs';
import { computePackDigest, SCHEMA_VERSIONS } from '../src/contracts/index.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import { discoverPacks, enginePackOptions, resolvePacks } from '../src/packs/index.mjs';

const page = 'app/cart/page.tsx';
const before = 'import "server-only";\nconst cart = { total: 19 };\nexport default function Cart() { return <p>{cart.total}</p>; }\n';
const unsafe = before.replace('cart.total', '(cart as any).subtotal');
const typecheck = 'ts-typecheck-before-finish';

async function session(t, { capExemptsCheck = true, team = false, limits } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'stack-priority-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, 'shop');
  mkdirSync(join(cwd, 'app/cart'), { recursive: true });
  writeFileSync(join(cwd, 'package.json'), JSON.stringify({
    dependencies: { next: '^15.3.2', react: '^19.0.0' },
    devDependencies: { typescript: '^5.8.3' },
  }));
  writeFileSync(join(cwd, page), before);

  // Use the default turn budget and the packs this project actually activates.
  const registry = createDefaultRegistry();
  const adapter = createPiAdapter({
    registry, cwd, scratchDir: join(root, 'scratch'),
    reviewRunner: async () => assert.fail('typecheck must hold the finish before review'),
  });
  const capabilities = structuredClone(adapter.getCapabilities());
  capabilities.conflict_resolution.message_cap_exempts_obligation_arming = capExemptsCheck;
  if (limits) Object.assign(capabilities.budgets.mid_session, limits);
  const found = discoverPacks({ registry, repoPath: cwd, detectStacks: true, includeUniversal: true });
  const resolved = resolvePacks(found.packs, { registry, repoPath: cwd, capabilities, interactive: false });
  const options = enginePackOptions(found, resolved);
  if (team) {
    const pack = {
      schema_version: SCHEMA_VERSIONS.RULE_PACK, pack_id: 'cart-team', layer: 'team',
      owner: 'shop', version: '1.0.0',
      rules: [{
        id: 'z-team', when: { event: 'tool_result', role: 'build', tool: ['edit'], detector: 'always' },
        do: { tell: 'Keep currency amounts in cents.' },
      }],
    };
    pack.digest = computePackDigest(pack);
    options.packs.push(pack);
    options.approvedTeamDigests.push(pack.digest);
  }
  const engine = createEngine({ registry, capabilities, ...options });
  const pi = createPiHookController({ adapter, engine, cwd, role: 'build', observeTypeScript: true });
  await pi.onSessionStart({ session_id: 'cart' });

  async function turn(toolName, after) {
    const start = engine.getRecords().length;
    await pi.onTurnStart();
    const input = after ? { path: page, oldText: before, newText: after } : { path: page };
    const call = { toolName, toolCallId: toolName, input };
    await pi.onToolCall(call);
    if (after) writeFileSync(join(cwd, page), after);
    await pi.onToolResult({ ...call, content: [{ type: 'text', text: after ? 'Updated' : before }] });
    const records = engine.getRecords().slice(start);
    const delivered = records.filter(r => r.delivery.status === 'delivered').map(r => r.opportunity.rule_id);
    assert.ok(delivered.length <= capabilities.budgets.mid_session.max_messages_per_turn);
    return { delivered, decision: id => records.find(r => r.opportunity.rule_id === id)?.decision };
  }
  return { turn, pi, engine };
}

test('an unsafe first edit in a Next route delivers TypeScript advice under the default cap', async t => {
  const { turn } = await session(t);
  const { delivered } = await turn('edit', unsafe);
  assert.deepEqual(delivered.sort(), [typecheck, 'typescript-safety']);
});

test('an earlier Next read leaves both edit advice and typecheck guidance available', async t => {
  const { turn } = await session(t);
  assert.ok((await turn('read')).delivered.includes('nextjs-api-reference'));
  const { delivered } = await turn('edit', unsafe);
  // The Next reminder is on cooldown, so both others fit and keep their usual order.
  assert.deepEqual(delivered, [typecheck, 'typescript-safety']);
});

test('two targeted edit reminders take both slots while typechecking still holds the finish', async t => {
  const { turn, pi, engine } = await session(t);
  const { delivered, decision } = await turn('edit', '"use client";\n' + unsafe);
  assert.equal(decision(typecheck).suppression_reason, 'turn_budget_exhausted');
  assert.ok(engine.getOpenObligations('cart').some(item => item.rule_id === typecheck));
  const finish = await pi.onFinishAttempt({ finish_kind: 'completion_tool' });
  assert.equal(finish.refused, true);
  assert.ok(finish.ruleIds.includes(typecheck));
  assert.deepEqual(delivered.sort(), ['next-client-server', 'typescript-safety']);
});

test('team guidance keeps its slot and equally specific edit rules use stable IDs', async t => {
  const { turn } = await session(t, { team: true });
  const { delivered } = await turn('edit', '"use client";\n' + unsafe);
  assert.deepEqual(delivered.sort(), ['next-client-server', 'z-team']);
});

test('a host that couples the check to the message keeps its original selection', async t => {
  const { turn, engine } = await session(t, { capExemptsCheck: false });
  const { delivered } = await turn('edit', unsafe);
  assert.deepEqual(delivered.sort(), ['nextjs-api-reference', typecheck]);
  assert.ok(engine.getOpenObligations('cart').some(item => item.rule_id === typecheck));
});

test('the byte budget can put a targeted edit recommendation ahead of general context', async t => {
  const limits = { max_messages_per_turn: 3, max_bytes_per_turn: 350 };
  const { turn } = await session(t, { limits });
  const { delivered, decision } = await turn('edit', unsafe);
  assert.deepEqual(delivered.sort(), [typecheck, 'typescript-safety']);
  assert.equal(decision('nextjs-api-reference').suppression_reason, 'turn_budget_exhausted');
});
