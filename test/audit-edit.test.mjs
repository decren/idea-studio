import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runAuditEditPair } from '../qa/audit-edit.js';

test('A6 requires both dependent edits and sends complete intermediate HTML, data and instruction', async () => {
  const firstData = [['entries', '["active"]']];
  const seen = [];
  const outcome = await runAuditEditPair('original html', async (input, kind, initial) => {
    seen.push({ input, kind, initial });
    if (seen.length === 1) return { ok: true, html: 'complete new html', data: firstData, repaired: true };
    return { ok: false, error: 'second edit failed' };
  });
  assert.equal(seen.length, 2);
  assert.equal(seen[1].kind, 'edit-followup');
  assert.equal(seen[1].input.html, 'complete new html');
  assert.deepEqual(seen[1].input.history, [seen[0].input.idea]);
  assert.deepEqual(seen[1].initial, firstData);
  assert.equal(outcome.ok, false);
  assert.equal(outcome.repaired, true);
  assert.match(outcome.error, /second edit failed/);
});

test('A6 stops a failed first edit instead of counting a second unrelated attempt', async () => {
  let calls = 0;
  const outcome = await runAuditEditPair('original html', async () => {
    calls++;
    return { ok: false, error: 'first edit failed' };
  });
  assert.equal(calls, 1);
  assert.equal(outcome.ok, false);
});
