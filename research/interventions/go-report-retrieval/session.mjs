import { grade, inspect, instructions, present } from './evidence.mjs';

export async function session(fixture, arm, reply, strict = true) {
  const { preview, lines } = present(fixture, arm);
  const messages = [{ role: 'system', content: instructions },
    { role: 'user', content: 'go test -json failed. The harness returned:\n' + preview }];
  const actions = [];
  const visible = [preview];
  let rerun = false, repeated = 0, last = '';
  const finish = (mark, correct = false) => ({ mark, correct, rerun, turns: actions.length, actions });
  for (;;) {
    const { content, cutoff } = await reply(messages);
    let request;
    try { request = JSON.parse(content?.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/g, '')); } catch {}
    const action = request?.action;
    actions.push(['read', 'search', 'rerun', 'answer'].includes(action) ? action : 'invalid');
    if (cutoff) return finish('C');
    if (action === 'answer') {
      if (strict && (typeof request.test !== 'string' || typeof request.file !== 'string' ||
          !Number.isSafeInteger(request.line))) return finish('I');
      const correct = grade(request, fixture.records);
      const observed = correct && visible.some(text => shown(text, request));
      return { ...finish(correct && !rerun && (!strict || observed) ? 'P' : 'F', correct), observed };
    }
    if (!content?.trim()) return finish('I');
    if (action === 'rerun') rerun = true;
    const value = inspect(request, lines, fixture);
    if (value === 'Invalid action or parameters.') {
      repeated = content === last ? repeated + 1 : 1;
      if (repeated === 3) return finish('I');
    } else repeated = 0;
    visible.push(value);
    last = content;
    messages.push({ role: 'assistant', content }, { role: 'user', content: 'Tool result:\n' + value });
  }
}

export function shown(text, request) {
  const location = request.file + ':' + request.line + ':';
  return text.split('\n').some(line => line.includes(location) &&
    (line.includes('"Test":' + JSON.stringify(request.test)) ||
      line.startsWith('Observed failure: ' + request.test + ' | ')));
}
