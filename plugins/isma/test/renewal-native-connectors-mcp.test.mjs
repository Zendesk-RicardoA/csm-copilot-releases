import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startInventedRenewalHost } from './fixtures/renewal-delivery-test-host.mjs';

const accountId = '001000000000000AAA';
const companyId = '00000000-0000-4000-8000-000000000003';
const ctaId = '00000000-0000-4000-8000-000000000001';
const ownerId = '00000000-0000-4000-8000-000000000002';

async function start(t, enabled, timelineOnly = false) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'invented-renewal-native-'));
  const server = startInventedRenewalHost(temp, { scenario: 'native_connector_pilot' });
  t.after(() => { server.stop(); fs.rmSync(temp, { recursive: true, force: true }); });
  const created = await server.call('beta_create_authorized_journey_a_case', { language: 'en' });
  const case_id = created.value.case_id;
  const queue = await server.call('beta_read_owned_cta_queue', { case_id });
  const started = await server.call('beta_prepare_renewal_conversation_brief', {
    case_id, work_item_ref: queue.value.queue[0].work_item_ref, ...(enabled ? { native_connector_pilot: true, native_pilot_timeline_only: timelineOnly } : {}),
  });
  assert.equal(started.result.isError, false, JSON.stringify(started.value));
  const args = { case_id, renewal_conversation_run_id: started.value.renewal_conversation_run_id };
  const statePath = path.join(temp, 'state', case_id + '.json');
  return { server, args, started: started.value, statePath };
}

function findRequest(state, tool, object) {
  const request = state.native_requests.find(item => item.tool === tool && (!object || item.arguments.object_name === object));
  assert.ok(request, tool + ' request missing');
  return request;
}

async function accept(f, revision, request, result, source_status = 'ok') {
  const received = await f.server.call('beta_accept_renewal_native_connector_result', {
    ...f.args, revision, provider: request.provider, request_ref: request.request_ref, source_status, ...(result ? { result } : {}),
  });
  assert.equal(received.result.isError, false, JSON.stringify(received.value));
  return received.value;
}

function metadata(object, names) {
  return { result: true, data: { [object]: { fields: { _cols: ['fieldName', 'label'], rows: names.map(name => [name, name]) } } } };
}

test('the regular renewal entry point keeps the pilot off by default', { timeout: 30_000 }, async t => {
  const f = await start(t, false);
  assert.equal(f.started.native_connector_pilot, undefined);
  const completed = await f.server.call('beta_continue_renewal_preparation', { ...f.args, wait_seconds: 1 });
  assert.match(completed.result.content[0].text, /Progress metric candidates/);
  assert.doesNotMatch(completed.result.content[0].text, /Optional Beacon commercial check|Gainsight Timeline/);
});

test('the renewal baseline delivers while native reads are pending and the shadow never changes review state', { timeout: 30_000 }, async t => {
  const f = await start(t, true);
  assert.equal(f.started.first_usable_answer.cta_status, 'New');
  assert.equal(f.started.first_usable_answer.priority, 'P1');
  const native = f.started.native_connector_pilot;
  assert.ok(native.native_requests.length >= 1);
  assert.ok(native.native_requests.every(request => request.provider === 'gainsight'));
  const completed = await f.server.call('beta_continue_renewal_preparation', { ...f.args, wait_seconds: 1 });
  assert.equal(completed.value.execution_receipt.statement_order.length, 18);
  assert.match(completed.result.content[0].text, /Gainsight Timeline/);
  assert.match(completed.result.content[0].text, /pending|still pending/i);
  assert.match(completed.result.content[0].text, /all mapped instances/);
  assert.equal(completed.value.next_action.kind, 'select_cards');
  assert.equal(completed.value.native_connector_pilot.beacon.status, 'not_started');

  const recorded = fs.readFileSync(f.statePath, 'utf8');
  const revision = f.started.revision;
  let state = await accept(f, revision, findRequest(native, 'get_object_metadata', 'activity_timeline'),
    metadata('activity_timeline', ['Gsid', 'GsCompanyId', 'ActivityDate', 'TypeName']));
  state = await accept(f, revision, findRequest(state, 'get_object_metadata', 'call_to_action'),
    metadata('call_to_action', ['Gsid', 'CompanyId', 'Name', 'OwnerId', 'IsClosed', 'DueDate', 'StatusId']));
  state = await accept(f, revision, findRequest(state, 'get_object_metadata', 'company'),
    metadata('company', ['Gsid', 'SfdcAccountId']));
  state = await accept(f, revision, findRequest(state, 'run_query'),
    { result: true, data: [{ Gsid: companyId, SfdcAccountId: accountId }] });
  state = await accept(f, revision, findRequest(state, 'fetch_cta_list'), { result: true, data: [{
    Gsid: ctaId, CompanyId: companyId, Name: 'P1: Non-Monthly Renewal', OwnerId: ownerId,
    StatusId__gr: { Name: 'Completed' }, IsClosed: true, DueDate: '2026-10-01',
  }] });
  assert.equal(state.gainsight.cta_comparison.state, 'different');
  assert.ok(state.gainsight.cta_comparison.fields.some(field => field.field === 'open' && field.state === 'different'));
  const timeline = findRequest(state, 'fetch_timeline_activity_list');
  assert.deepEqual(timeline.arguments.select, ['Gsid', 'GsCompanyId', 'ActivityDate', 'TypeName']);
  const activityDate = new Date().toISOString();
  state = await accept(f, revision, timeline, { result: true, data: { records: [{
    Gsid: '00000000-0000-4000-8000-000000000008', GsCompanyId: companyId,
    ActivityDate: activityDate, TypeName: 'Email',
  }] } });
  assert.equal(state.gainsight.timeline.state, 'ready');
  assert.deepEqual(state.gainsight.timeline.rows, [{ date: activityDate.slice(0, 10), type: 'Email' }]);
  assert.equal(fs.readFileSync(f.statePath, 'utf8'), recorded);

  const recheck = await f.server.call('beta_get_renewal_native_connector_pilot',
    { ...f.args, revision: state.revision, recheck_timeline: true });
  assert.deepEqual(recheck.value.native_requests, []);
  const updated = await f.server.call('beta_continue_renewal_preparation', { ...f.args, wait_seconds: 0 });
  assert.ok(updated.result.content[0].text.includes('| Date | Recorded activity type |\n| --- | --- |'));
  assert.ok(updated.result.content[0].text.includes('| ' + activityDate.slice(0, 10) + ' | Email |'));
  assert.doesNotMatch(updated.result.content[0].text, /Recorded activity type \| Subject/);
  assert.match(updated.result.content[0].text, /\| status \| New \|/);
  assert.deepEqual(updated.value.candidate_table_ids, completed.value.candidate_table_ids);
  assert.equal(fs.readFileSync(f.statePath, 'utf8'), recorded);
});

test('Timeline-only mode completes the baseline with no native CTA or Beacon request', { timeout: 30_000 }, async t => {
  const f = await start(t, true, true);
  assert.deepEqual(f.started.native_connector_pilot.native_requests.map(request => request.arguments.object_name), ['company', 'activity_timeline']);
  const delivered = await f.server.call('beta_continue_renewal_preparation', { ...f.args, wait_seconds: 1 });
  assert.equal(delivered.result.isError, false);
  assert.equal(delivered.value.native_connector_pilot.gainsight.timeline.state, 'pending');
  assert.equal(delivered.value.native_connector_pilot.gainsight.cta_comparison.state, 'not_requested');
  assert.equal(delivered.value.native_connector_pilot.beacon_offer, undefined);
});

test('sign-in failure leaves the baseline ready and Beacon requires the offered question', { timeout: 30_000 }, async t => {
  const f = await start(t, true);
  await accept(f, f.started.revision,
    findRequest(f.started.native_connector_pilot, 'get_object_metadata', 'company'), null, 'sign_in_required');
  const completed = await f.server.call('beta_continue_renewal_preparation', { ...f.args, wait_seconds: 1 });
  assert.match(completed.result.content[0].text, /Gainsight requires sign-in/);
  const pilot = completed.value.native_connector_pilot;
  assert.ok(pilot.beacon_offer);
  assert.equal(pilot.beacon.status, 'not_started');
  const bad = await f.server.call('beta_start_renewal_beacon_check', {
    ...f.args, revision: completed.value.revision, question: 'Invented unrelated question',
  });
  assert.equal(bad.value.code, 'RENEWAL_BEACON_OFFER_REQUIRED');
  const approved = await f.server.call('beta_start_renewal_beacon_check', {
    ...f.args, revision: completed.value.revision, question: pilot.beacon_offer.question,
  });
  const submit = findRequest(approved.value, 'submit_agent_question');
  assert.equal(submit.arguments.QUESTION, pilot.beacon_offer.question);
  const submitted = await accept(f, completed.value.revision, submit, { run_id: 'invented-beacon-run', status: 'IN_PROGRESS' });
  assert.equal(findRequest(submitted, 'fetch_agent_answer').arguments.RUN_ID, 'invented-beacon-run');
});
