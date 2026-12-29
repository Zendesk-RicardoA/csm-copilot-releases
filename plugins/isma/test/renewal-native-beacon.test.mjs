import assert from 'node:assert/strict';
import test from 'node:test';
import {
  acceptRenewalBeaconResult,
  renewalBeaconOffer,
  renewalBeaconStatus,
  startRenewalBeaconCheck,
} from '../mcp/renewal-native-beacon.mjs';

const accountName = 'Invented Orchard';
const accountId = 'invented-crm-account';
const runId = 'invented-beacon-run';

function evidenceFor(...termEnds) {
  return {
    review_package: {
      shared_account_intelligence: {
        contract: 'AccountIntelligenceCoreV1',
        account: { display_name: accountName, identity_state: 'authoritative' },
        sections: {
          account_header: { facts: { renewal_date: { value: '2027-05-01', state: 'checked' } } },
          commercial_footprint: { facts: { subscriptions: termEnds.map(term_end => ({ term_end })) } },
        },
      },
    },
  };
}

const offer = renewalBeaconOffer({ evidence: evidenceFor('2027-05-01', '2027-09-01'), accountName });
const envelope = value => ({ isError: false, content: [{ type: 'text', text: JSON.stringify(value) }] });
const success = (facts, id = runId) => envelope({
  status: 'SUCCEEDED',
  run_id: id,
  agent_response: {
    message_payload: JSON.stringify({
      content: [{ type: 'text', text: typeof facts === 'string' ? facts : JSON.stringify(facts) }],
      tags: { internal: 'Example internal metadata' },
    }),
  },
});
const commercialRow = {
  product: 'Invented Product Professional',
  term_end: '2027-09-01',
  arr_amount: 0,
  arr_currency: 'USD',
  arr_period: 'annual',
  source: 'Product Retention',
  as_of: '2027-01-02T03:04:05Z',
};

function accept(pilot, pending, result, source_status = 'ok', now = 1500) {
  return acceptRenewalBeaconResult(pilot, {
    request_ref: pending.native_request.request_ref,
    source_status,
    result,
  }, now);
}

function started() {
  const pilot = { accountId, accountName };
  const submit = startRenewalBeaconCheck(pilot, { question: offer.question, offer }, 1000);
  return { pilot, submit };
}

test('offers one narrow check when the native commercial facts identify a question', () => {
  assert.match(offer.reason, /different term end dates/);
  assert.match(offer.question, /one machine-readable JSON object/);
  assert.match(offer.question, /Do not read Gong, calls, transcripts/);
  assert.equal(renewalBeaconOffer({ evidence: evidenceFor('2027-05-01'), accountName }), null);
  assert.equal(renewalBeaconOffer({ evidence: evidenceFor('2027-05-01'), accountName: 'Invented Other' }), null);
  assert.match(renewalBeaconOffer({ evidence: evidenceFor(null), accountName }).reason, /missing term end dates/);
});

test('accepts one exact commercial submit and polls the same run with current references', () => {
  const { pilot, submit } = started();
  assert.throws(() => startRenewalBeaconCheck(pilot, { question: offer.question, offer }), {
    code: 'RENEWAL_BEACON_ALREADY_STARTED',
  });
  const unrelated = { accountId, accountName };
  assert.throws(() => startRenewalBeaconCheck(unrelated, {
    question: 'Research transcripts.',
    offer: { reason: 'Untrusted browser input', question: 'Research transcripts.' },
  }), { code: 'RENEWAL_BEACON_OFFER_REQUIRED' });
  assert.equal(renewalBeaconStatus(unrelated).status, 'not_started');
  assert.equal(submit.status, 'submit_required');
  assert.equal(submit.native_request.tool, 'submit_agent_question');
  assert.deepEqual(submit.native_request.arguments, { QUESTION: offer.question });

  const submitted = envelope({ status: 'IN_PROGRESS', run_id: runId });
  const fetch = accept(pilot, submit, submitted);
  assert.equal(fetch.status, 'fetch_required');
  assert.equal(fetch.native_request.tool, 'fetch_agent_answer');
  assert.deepEqual(fetch.native_request.arguments, { RUN_ID: runId });
  assert.throws(() => accept(pilot, submit, submitted), { code: 'RENEWAL_BEACON_REQUEST_MISMATCH' });
  assert.throws(() => accept(pilot, fetch, envelope({
    status: 'RUNNING', run_id: 'invented-other-run',
  })), { code: 'RENEWAL_BEACON_RUN_MISMATCH' });

  const next = accept(pilot, fetch, envelope({ status: 'RUNNING', run_id: runId }));
  assert.notEqual(next.native_request.request_ref, fetch.native_request.request_ref);
  assert.deepEqual(next.native_request.arguments, { RUN_ID: runId });
  const complete = accept(pilot, next, success({ crm_account_id: accountId, commercial_rows: [commercialRow] }));
  assert.deepEqual(complete, { status: 'checked', elapsed_ms: 500, evidence: { commercial_rows: [commercialRow] } });
  assert.equal(pilot.beacon.nativeRequest, undefined);
  assert.equal(pilot.beacon.runId, undefined);
  assert.equal(pilot.beacon.question, undefined);
  assert.throws(() => accept(pilot, next, submitted), { code: 'RENEWAL_BEACON_REQUEST_MISMATCH' });
});

test('keeps prose, wrong accounts, invalid source details and duplicate evidence unverified', () => {
  const invalidFacts = [
    'I ran no queries and cannot verify this source.',
    { crm_account_id: 'invented-other-account', commercial_rows: [commercialRow] },
    { crm_account_id: accountId, commercial_rows: [{ ...commercialRow, source: 'Different dataset' }] },
    { crm_account_id: accountId, commercial_rows: [{ ...commercialRow, as_of: '2027-02-31' }] },
    { crm_account_id: accountId, commercial_rows: [commercialRow, { ...commercialRow }] },
    { crm_account_id: accountId, commercial_rows: [{ ...commercialRow, arr_currency: null }] },
    { crm_account_id: accountId, commercial_rows: [{ ...commercialRow, extra: 'Unexpected prose' }] },
  ];
  for (const facts of invalidFacts) {
    const { pilot, submit } = started();
    const fetch = accept(pilot, submit, envelope({ status: 'IN_PROGRESS', run_id: runId }));
    const done = accept(pilot, fetch, success(facts));
    assert.deepEqual(Object.keys(done).sort(), ['elapsed_ms', 'gap', 'status', 'suggested_question']);
    assert.equal(done.status, 'unverified');
    assert.match(done.suggested_question, /one machine-readable JSON object/);
  }
});

test('keeps sign-in and timeout terminal without storing raw tool output', () => {
  const auth = started();
  const signIn = accept(auth.pilot, auth.submit, {
    isError: true,
    content: [{ type: 'text', text: 'Authentication for beacon was requested and accepted. Retry.' }],
  }, 'unavailable');
  assert.equal(signIn.status, 'sign_in_required');
  assert.equal(signIn.native_request, undefined);
  const timed = started();
  const result = accept(timed.pilot, timed.submit, null, 'timed_out');
  assert.equal(result.status, 'timed_out');
  assert.equal(result.native_request, undefined);
  assert.equal(result.evidence, undefined);
});

test('requires a text-only projection of the native final answer before accepting commercial rows', () => {
  const { pilot, submit } = started();
  const fetch = accept(pilot, submit, { status: 'IN_PROGRESS', run_id: runId });
  const result = accept(pilot, fetch, {
    status: 'SUCCEEDED', run_id: runId,
    agent_response: { message_payload: JSON.stringify({ content: [
      { type: 'tool_result', tool_result: 'Invented unrelated provider data' },
      { type: 'text', text: JSON.stringify({ crm_account_id: accountId, commercial_rows: [commercialRow] }) },
      { type: 'suggested_queries', suggested_queries: [] },
    ] }) },
  });
  assert.equal(result.status, 'unverified');
  assert.equal(result.evidence, undefined);
  assert.doesNotMatch(JSON.stringify(result), /Invented unrelated provider data/);
});
