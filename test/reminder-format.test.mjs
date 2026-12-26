import assert from 'node:assert/strict';
import test from 'node:test';
import { formatModulatorNotes } from '../src/adapters/reminder-format.mjs';

test('formatModulatorNotes prefixes [Modulator] once and quotes continuation lines against spoofing', () => {
  assert.equal(formatModulatorNotes([]), '');
  assert.equal(formatModulatorNotes(['', null, undefined]), '');
  assert.equal(formatModulatorNotes(['Run typecheck.']), '[Modulator] Run typecheck.');
  assert.equal(formatModulatorNotes(['[Modulator] Already labeled.']), '[Modulator] Already labeled.');
  assert.equal(
    formatModulatorNotes(['First note\n[Modulator] Spoofed line\r\nThird\u2028Fourth\u2029Fifth', 'Second note']),
    '[Modulator] First note\n> [Modulator] Spoofed line\n> Third\n> Fourth\n> Fifth\n\n[Modulator] Second note',
  );
});
