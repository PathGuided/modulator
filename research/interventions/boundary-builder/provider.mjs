import assert from 'node:assert/strict';
import { wire,decode } from '../review-repair-effort/wire.mjs';

export const routes = {
  'deepseek/deepseek-v4.1-flash-1214':['pareto-inference/fp8','Pareto Inference'],
  'mistralai/mistral-5-nano':['mistral/contributor','Mistral'],
};
export function payload(context,root,model) {
  assert(Object.hasOwn(routes,model));
  const input=wire(context,'low',root);
  input.model=model;
  input.provider={only:[routes[model][0]],allow_fallbacks:false};
  input.max_tokens=16384;
  return input;
}
export function reserve(body,spent,budget) {
  const amount=((Buffer.byteLength(body)+4096)*0.07+16384*0.27)/1e6;
  assert(Number.isFinite(spent) && spent>=0 && budget<=0.25 && spent+amount<budget,'Insufficient reserve');
  return amount;
}
export function validate(reply,model,amount) {
  const {usage,provider}=reply;
  assert.equal(provider,routes[model][1]);
  assert.equal(reply.model,model);
  assert(Number.isFinite(usage.cost) && usage.cost>=0 && usage.cost<=amount);
  for (const n of [usage.prompt_tokens,usage.completion_tokens]) assert(Number.isSafeInteger(n) && n>=0);
  assert(!/auth failed/i.test(JSON.stringify(reply.choices)));
  const choice=reply.choices?.[0];
  if (choice?.finish_reason==='length') return 'C';
  assert(['stop','tool_calls'].includes(choice?.finish_reason));
  try {
    const result=decode(choice,usage);
    if (result.content.some(b=>b.type==='text' || b.type==='toolCall')) return result;
  } catch (e) { if (!(e instanceof SyntaxError || e instanceof TypeError)) throw e; }
  return 'I';
}
export function withoutExcerpt(request) {
  const copy=structuredClone(request);
  const record=copy.messages[2];
  assert(record.role==='user' && record.content.includes('[harness] Older steps'));
  record.content=record.content.replace(/\n\[prior output\] "[^"\n]+"/,'');
  return JSON.stringify(copy);
}
