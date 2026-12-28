// A local OpenAI-compatible server that stands in for the other models. Pi reaches it through a
// temporary `models.json`, so no request leaves this machine.
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { text } from 'node:stream/consumers';

const textOf = message => typeof message.content === 'string' ? message.content : (message.content ?? []).map(part => part.text ?? '').join('');

/**
 * `answer(request)` returns `{ text }`, `{ tool, args }`, `{ error }` or `{ hang: true }`, and can give
 * `tokens`, which cost $0.001 each. `providers` maps the names in `models.json` to their model IDs.
 */
export async function startStub(answer) {
  const requests = [];
  const server = createServer(async (req, res) => {
    const body = JSON.parse(await text(req));
    const provider = req.url.split('/')[1];
    const of = (...roles) => body.messages.filter(message => roles.includes(message.role)).map(textOf);
    const request = {
      model: `${provider}/${body.model}`,
      thinking: body.reasoning_effort,
      authorization: req.headers.authorization,
      tools: (body.tools ?? []).map(tool => tool.function.name),
      system: of('system', 'developer').join('\n'),
      prompt: of('user')[0],
      results: of('tool'),
    };
    requests.push(request);
    const reply = await answer(request);
    if (reply.hang) return; // Until the client gives up or the server closes.
    if (reply.error) {
      res.writeHead(400, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: { message: reply.error } }));
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (delta, finish, usage) => res.write(`data: ${JSON.stringify({
      id: 'stub', object: 'chat.completion.chunk', model: body.model,
      choices: [{ index: 0, delta, finish_reason: finish }], ...(usage && { usage }),
    })}\n\n`);
    const call = reply.tool && { index: 0, id: `call_${requests.length}`, type: 'function',
      function: { name: reply.tool, arguments: JSON.stringify(reply.args ?? {}) } };
    send(call ? { role: 'assistant', tool_calls: [call] } : { role: 'assistant', content: reply.text }, null);
    const tokens = reply.tokens ?? 10;
    send({}, call ? 'tool_calls' : 'stop', { prompt_tokens: tokens, completion_tokens: 0, total_tokens: tokens });
    res.end('data: [DONE]\n\n');
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const url = `http://127.0.0.1:${server.address().port}`;
  return {
    url,
    requests,
    writeModels(agentDir, providers, apiKey = 'stub-key', base = url) {
      mkdirSync(agentDir, { recursive: true });
      writeFileSync(join(agentDir, 'models.json'), JSON.stringify({
        providers: Object.fromEntries(Object.entries(providers).map(([name, ids]) => [name, {
          baseUrl: `${base}/${name}/v1`, apiKey, api: 'openai-completions',
          models: ids.map(id => ({ id, reasoning: true, cost: { input: 1000, output: 0, cacheRead: 0, cacheWrite: 0 } })),
        }])),
      }));
    },
    close() {
      server.closeAllConnections();
      server.close();
    },
  };
}
