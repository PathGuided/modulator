import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildPubSubContractNote } from '../src/adapters/pi/pubsub-guard.mjs';

describe('Eugster pub/sub event-contract guard', () => {
  it('flags decoupled string-literal and topic-constant subscribers reading dropped payload keys', () => {
    const dir = mkdtempSync(join(tmpdir(), 'modulator-pubsub-'));
    try {
      mkdirSync(join(dir, 'src/events'), { recursive: true });
      mkdirSync(join(dir, 'src/services'), { recursive: true });
      mkdirSync(join(dir, 'src/subscribers'), { recursive: true });

      writeFileSync(
        join(dir, 'src/events/topics.mjs'),
        `export const TOPICS = Object.freeze({ ORDER_PAID: 'order.paid' });\n`,
      );

      const pubBefore = `import { TOPICS } from '../events/topics.mjs';
export function markPaid(bus, orderId, amountCents) {
  bus.emit(TOPICS.ORDER_PAID, { orderId, amountCents });
}
`;
      const pubAfter = `import { TOPICS } from '../events/topics.mjs';
export function markPaid(bus, orderId, amountCents) {
  bus.emit(TOPICS.ORDER_PAID, { orderId, payment: { grossCents: amountCents } });
}
`;
      writeFileSync(join(dir, 'src/services/orders.mjs'), pubAfter);

      // Decoupled subscriber using raw string literal (zero import edge to orders.mjs or topics.mjs)
      writeFileSync(
        join(dir, 'src/subscribers/receipt-mailer.mjs'),
        `export function registerReceiptMailer(bus, outbox) {
  bus.on('order.paid', (evt) => {
    outbox.push({ id: evt.orderId, total: evt.amountCents });
  });
}
`,
      );

      // Unrelated subscriber on another topic
      writeFileSync(
        join(dir, 'src/subscribers/audit.mjs'),
        `export function registerAudit(bus, log) {
  bus.on('user.login', (evt) => {
    log.push(evt.amountCents);
  });
}
`,
      );

      const hit = buildPubSubContractNote(dir, 'src/services/orders.mjs', pubBefore, pubAfter);
      assert.ok(hit, 'should flag decoupled subscriber reading dropped key amountCents');
      assert.match(hit.text, /src\/subscribers\/receipt-mailer\.mjs:2/);
      assert.match(hit.text, /amountCents/);
      assert.doesNotMatch(hit.text, /audit\.mjs/);

      // Silent once subscriber is migrated
      writeFileSync(
        join(dir, 'src/subscribers/receipt-mailer.mjs'),
        `export function registerReceiptMailer(bus, outbox) {
  bus.on('order.paid', (evt) => {
    outbox.push({ id: evt.orderId, total: evt.payment.grossCents });
  });
}
`,
      );
      const afterMigration = buildPubSubContractNote(dir, 'src/services/orders.mjs', pubBefore, pubAfter);
      assert.equal(afterMigration, null, 'should emit nothing after decoupled subscriber is updated');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
