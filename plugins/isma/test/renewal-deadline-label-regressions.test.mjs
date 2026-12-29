import test from 'node:test';
import assert from 'node:assert/strict';
import {renewalCtaDeadlineStatus} from '../mcp/renewal-conversation-brief.mjs';

const now = new Date('2026-02-15T12:00:00Z');
for (const status of ['Planned', 'In Progress', 'Waiting on customer']) {
  test(`first contact no longer applies to ${status} even with a stale deadline`, () => {
    const cta = {priority: 'P1', status, action_deadline: '2026-02-14T12:00:00Z', due_at: '2026-03-01'};
    const before = structuredClone(cta);
    assert.equal(renewalCtaDeadlineStatus(cta, now), 'Not applicable');
    assert.deepEqual(cta, before);
  });
}
test('first contact on a New task includes the exact boundary regardless of outcome', () => {
  const cta = {priority: 'P0', status: 'New', due_at: '2026-01-01'};
  for (const action_deadline of ['2026-02-14T12:00:00Z','2026-02-15T12:00:00Z','2026-02-15T13:00:00+01:00']) {
    assert.equal(renewalCtaDeadlineStatus({...cta, action_deadline}, now), 'Overdue');
  }
  assert.equal(renewalCtaDeadlineStatus({...cta, action_deadline: '2026-02-15T13:00:00Z'}, now), 'Within SLA');
});
test('a missing or invalid action deadline is unknown, not a claim that the CTA is on time', () => {
  for (const action_deadline of [undefined, null, '', 'not-a-date']) {
    assert.equal(renewalCtaDeadlineStatus({status: 'New', priority: 'P1', action_deadline}, now), 'Not established');
  }
});
