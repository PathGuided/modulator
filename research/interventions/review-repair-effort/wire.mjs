// Adapt harness messages to a pinned, non-streaming OpenRouter call so the
// provider, reasoning usage and actual charge can be checked before dispatch.
import assert from 'node:assert/strict';
import { model, script, text, tool } from './host.mjs';

export const reserve = 0.15;
export const approved = 'Pareto Inference';
export function mayStart(spent, budget) {
  return Number.isFinite(spent) && spent >= 0 && spent + reserve <= budget;
}

function message({ role, content, toolCallId }) {
  if (typeof content === 'string') return { role, content };
  const visible = content.filter(b => b.type === 'text').map(b => b.text).join('\n');
  if (role === 'toolResult') return { role: 'tool', tool_call_id: toolCallId, content: visible };
  if (role === 'user') return { role, content: visible };
  assert.equal(role, 'assistant');
  const calls = content.filter(b => b.type === 'toolCall').map(b => ({
    id: b.id, type: 'function', function: { name: b.name, arguments: JSON.stringify(b.arguments) }
  }));
  return { role, content: visible, reasoning_content: content.find(b => b.type === 'thinking')?.thinking ?? '',
    ...(calls.length && { tool_calls: calls }) };
}

export function wire(context, effort, root) {
  assert.ok(['low', 'max'].includes(effort));
  const body = JSON.stringify({
    model, provider: { only: ['pareto-inference/fp8'], allow_fallbacks: false },
    stream: false, temperature: 0, max_tokens: 384000, usage: { include: true }, reasoning: { effort },
    tools: context.tools.map(({ name, description, parameters }) => ({
      type: 'function', function: { name, description, parameters }
    })),
    messages: [{ role: 'system', content: context.systemPrompt }, ...context.messages.map(message)]
  }).replaceAll(root + '/project', '/workspace').replaceAll(root, '/run-state');
  assert.ok(!/\/Users\/|\/private\/|\/var\/folders\/|auth failed/i.test(body));
  return JSON.parse(body);
}

export function decode(choice, usage) {
  const msg = choice.message, calls = msg.tool_calls ?? [];
  const blocks = [];
  if (msg.reasoning) blocks.push({ type: 'thinking', thinking: msg.reasoning });
  if (msg.content) blocks.push(text(msg.content));
  for (const call of calls) blocks.push(tool(call.id, call.function.name, JSON.parse(call.function.arguments)));
  return { ...script(blocks), usage: {
    input: usage.prompt_tokens - (usage.prompt_tokens_details?.cached_tokens ?? 0),
    cacheRead: usage.prompt_tokens_details?.cached_tokens ?? 0, output: usage.completion_tokens,
    cacheWrite: 0, cost: { total: usage.cost }
  } };
}
