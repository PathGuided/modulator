import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildHttpRouteContractNote,
  normalizeUriPathTemplate,
} from '../src/adapters/pi/http-route-guard.mjs';

describe('Fielding HTTP route-to-consumer contract guard', () => {
  it('normalizes Express, OpenAPI, regex, and JS template-literal URI paths identically', () => {
    assert.equal(
      normalizeUriPathTemplate('/v1/projects/:projectId/webhooks/:hookId/rotate'),
      '/v1/projects/*/webhooks/*/rotate',
    );
    assert.equal(
      normalizeUriPathTemplate('${baseUrl}/v1/projects/${projId}/webhooks/${webhookId}/rotate?dryRun=true'),
      '/v1/projects/*/webhooks/*/rotate',
    );
    assert.equal(
      normalizeUriPathTemplate('https://api.example.com/v1/projects/{id}/webhooks/{wid}/rotate'),
      '/v1/projects/*/webhooks/*/rotate',
    );
  });

  it('flags unadapted decoupled SDK and BFF consumers with zero ESM imports and stays silent on siblings', () => {
    const dir = mkdtempSync(join(tmpdir(), 'modulator-http-route-'));
    try {
      mkdirSync(join(dir, 'services/api/routes'), { recursive: true });
      mkdirSync(join(dir, 'packages/sdk'), { recursive: true });
      mkdirSync(join(dir, 'services/bff'), { recursive: true });

      const routeBefore = `
export const ROUTE_SPEC = { method: "POST", path: "/v1/projects/:projectId/webhooks/:hookId/rotate" };
export function handleRotate(req) {
  return { status: 200, body: { secret: "sec_1", rotatedAt: "2026-01-01" } };
}
`;
      const routeAfter = `
export const ROUTE_SPEC = { method: "POST", path: "/v1/projects/:projectId/webhooks/:hookId/rotate" };
export function handleRotate(req) {
  const reason = req.body.reason;
  return { status: 201, body: { data: { signingSecret: "sec_2", rotatedAt: "2026-01-02", reason } } };
}
`;
      writeFileSync(join(dir, 'services/api/routes/webhooks.mjs'), routeAfter);

      // Decoupled SDK consumer (no import from services/api)
      writeFileSync(
        join(dir, 'packages/sdk/webhooks-client.mjs'),
        `export async function rotateWebhook(baseUrl, projId, webhookId) {
  const res = await httpRequest("POST", \`\${baseUrl}/v1/projects/\${projId}/webhooks/\${webhookId}/rotate\`);
  if (res.status !== 200) throw new Error("failed");
  return res.body.secret;
}
`,
      );

      // Untouched sibling route consumer (different URI template)
      writeFileSync(
        join(dir, 'services/bff/projects-loader.mjs'),
        `export async function listProjects(baseUrl) {
  const res = await fetch(\`\${baseUrl}/v1/projects\`, { method: "GET" });
  if (res.status !== 200) throw new Error("failed");
  return res.body.secret;
}
`,
      );

      const hit = buildHttpRouteContractNote(dir, 'services/api/routes/webhooks.mjs', routeBefore, routeAfter);
      assert.ok(hit, 'should flag unadapted SDK consumer');
      assert.match(hit.text, /packages\/sdk\/webhooks-client\.mjs:2/);
      assert.match(hit.text, /projects old field '\.body\.secret'/);
      assert.match(hit.text, /checks old HTTP status 200 \(now 201\)/);
      assert.match(hit.text, /omits required request body field 'reason'/);
      assert.doesNotMatch(hit.text, /projects-loader\.mjs/);

      // Once consumer is migrated, guard becomes silent
      writeFileSync(
        join(dir, 'packages/sdk/webhooks-client.mjs'),
        `export async function rotateWebhook(baseUrl, projId, webhookId, reason) {
  const res = await httpRequest("POST", \`\${baseUrl}/v1/projects/\${projId}/webhooks/\${webhookId}/rotate\`, { reason });
  if (res.status !== 201) throw new Error("failed");
  return res.body.data.signingSecret;
}
`,
      );
      const afterMigration = buildHttpRouteContractNote(
        dir,
        'services/api/routes/webhooks.mjs',
        routeBefore,
        routeAfter,
      );
      assert.equal(afterMigration, null, 'should emit nothing once consumers are migrated');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
