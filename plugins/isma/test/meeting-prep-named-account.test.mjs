import assert from 'node:assert/strict';
import test from 'node:test';
import { buildNamedMeetingPrepAccountSql, readSourceNamedMeetingPrepAccount } from '../mcp/meeting-prep-named-account.mjs';
import { readNamedMeetingPrepAccountWithSession } from '../mcp/meeting-prep-account-brief.mjs';
import { readOwnedCtaQueueWithSession, readOwnedMeetingPrepCtaWithSession } from '../mcp/journey-a-cta-queue.mjs';
import { startMultiRecipientHost, hash } from './fixtures/outreach-multi-recipient-host.mjs';
import { accountId, accountName, ctaId, sourceUser, PersistentSnowflakeSession } from './fixtures/meeting-prep-named-account-loader.mjs';

const authority = {
  identitySubject: hash('zdp-global:' + sourceUser), connectionName: 'zdp-global', approvedReadOnlyRoles: ['PUBLIC'],
};
const selected = { ROW_TYPE: 'account', ACCOUNT_ID: accountId, ACCOUNT_NAME: accountName, BILLING_COUNTRY: 'Exampleland' };
const identity = { ROW_TYPE: 'scope', CURRENT_USER: sourceUser, CURRENT_ROLE: 'PUBLIC', CURRENT_WAREHOUSE: 'INVENTED_WH' };

test('bounded named search escapes literal text, keeps name precedence, and revalidates cases by exact digest', () => {
  const name = "Invented % O'Ridge";
  const sql = buildNamedMeetingPrepAccountSql({ accountName: name, authority });
  assert.match(sql, /CONTAINS\(UPPER\(TRIM\(account\.NAME\)\), UPPER\('Invented % O''Ridge'\)\)/);
  assert.match(sql, /UPPER\(account\.ID\).*THEN 0/);
  assert.match(sql, /company\.SFDC_ACCOUNT_ID = account\.ID/);
  assert.match(sql, /CURRENT_USER\(\).*CURRENT_ROLE\(\)/);
  assert.match(sql, /WHERE LOWER\(SHA2\(CONCAT\('zdp-global', ':', CURRENT_USER\(\)\), 256\)\) = '[a-f0-9]{64}'/);
  assert.match(sql, /AND UPPER\(CURRENT_ROLE\(\)\) IN \('PUBLIC'\)/);
  assert.throws(() => buildNamedMeetingPrepAccountSql({ accountName: name }), { code: 'MEETING_PREP_SOURCE_IDENTITY_REQUIRED' });

  assert.match(sql, /LIMIT 11/);
  assert.doesNotMatch(sql, /SUCCESS_OWNER_C_GC|GAINSIGHT_USER_BCV|LIKE/);
  const digest = hash('account:' + accountId), exact = buildNamedMeetingPrepAccountSql({ accountRefDigest: digest, authority });
  assert.ok(exact.includes(digest));
  assert.doesNotMatch(exact, /CONTAINS|GAINSIGHT_COMPANY_BCV/);
  assert.throws(() => buildNamedMeetingPrepAccountSql({ accountRefDigest: accountId, authority }), { code: 'MEETING_PREP_ACCOUNT_DIGEST_INVALID' });
});

test('named account resolution leaves ambiguous, unapproved and changed source identities unselected', async () => {
  const byRows = (rows, extra = {}) => readSourceNamedMeetingPrepAccount({
    session: { query: async () => rows }, accountName, authority, timeoutMs: 90_000, ...extra,
  });
  const other = { ...selected, ACCOUNT_ID: '001000000000001AAA', BILLING_COUNTRY: 'Other Exampleland' };
  const collision = await byRows([identity, selected, other]);
  assert.equal(collision.status, 'account_selection_required');
  assert.equal(collision.accounts.length, 2);
  assert.doesNotMatch(JSON.stringify(collision), /00100000000000|invented\.named/);
  await assert.rejects(byRows([{ ...identity, CURRENT_ROLE: 'INVENTED_PRIVILEGED' }, selected]), { code: 'MEETING_PREP_READ_ONLY_ROLE_REQUIRED' });
  await assert.rejects(byRows([{ ...identity, CURRENT_USER: 'other@example.invalid' }, selected]), { code: 'MEETING_PREP_SOURCE_IDENTITY_MISMATCH' });
  const wrongDigest = await byRows([identity, other], { accountName: null, accountRefDigest: hash('account:' + accountId) });
  assert.equal(wrongDigest.status, 'account_not_found');
  assert.doesNotMatch(JSON.stringify(wrongDigest), /Other Exampleland/);

  let reads = 0;
  const book = await readNamedMeetingPrepAccountWithSession({
    session: { query: async () => { reads++; return [{ ROW_TYPE: 'scope', SCOPE_COUNT: 1, ACCOUNT_MATCH_COUNT: 1 }, selected]; } },
    accountName, authority,
  });
  assert.equal(book.account_scope, 'csm_book');
  assert.equal(reads, 1);

  const inBookFragment = { ...selected, ACCOUNT_ID: other.ACCOUNT_ID, ACCOUNT_NAME: accountName + ' Services' };
  const exact = await readNamedMeetingPrepAccountWithSession({
    session: { query: async sql => sql.includes('best_accounts')
      ? [{ ROW_TYPE: 'scope', SCOPE_COUNT: 1, ACCOUNT_MATCH_COUNT: 1 }, inBookFragment]
      : [identity, selected] },
    accountName, authority,
  });
  assert.equal(exact.accountId, accountId);
  assert.equal(exact.account_scope, 'named_account');
});

test('moved CTA stays an alert and can be rechecked only for the exact meeting account and owned CTA', async () => {
  const session = new PersistentSnowflakeSession();
  const result = await readOwnedCtaQueueWithSession({ session });
  assert.equal(result.ownership_alerts.length, 1);
  assert.equal(result.queue.length, 0);
  assert.equal(result.runtimeSelectionByWorkItem.size, 0);
  const ref = result.ownership_alerts[0].work_item_ref;
  const selection = result.runtimeMeetingPrepSelectionByWorkItem.get(ref);
  assert.equal(selection.ctaDisposition, 'ownership_alert');
  assert.doesNotMatch(JSON.stringify(result), /001000000000000AAA|invented-moved-cta|runtimeMeetingPrep/);

  const cta = await readOwnedMeetingPrepCtaWithSession({ session, selection });
  assert.equal(cta.title, 'Invented queue review');
  assert.equal(cta.due_at, '2026-10-10T10:00:00.000Z');
  assert.equal(cta.disposition, 'ownership_alert');
  await assert.rejects(readOwnedMeetingPrepCtaWithSession({ session, selection: { ...selection, ctaId: ctaId + '-changed' } }),
    { code: 'MEETING_PREP_CTA_SCOPE_CHANGED' });
});

async function finish(host, startName, startInput, continueName, refField) {
  const started = await host.call(startName, startInput);
  assert.equal(started.status, 'in_progress', JSON.stringify(started));
  for (let i = 0; i < 50; i++) {
    await new Promise(resolve => setTimeout(resolve, 10));
    const result = await host.call(continueName, { [refField]: started[refField], wait_seconds: 0 });
    if (result.status !== 'in_progress') return result;
  }
  assert.fail('The invented account read did not finish.');
}

async function startNamedAccountHost(t) {
  const host = startMultiRecipientHost(null, {
    identitySubject: authority.identitySubject, loader: './meeting-prep-named-account-loader.mjs', localSourceValidation: true,
  });
  t.after(() => { host.stop(); host.cleanup(); });
  await host.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {} });
  return host;
}

test('the actual MCP opens an out-of-book brief and selected-call case without using the manager or CTA queue tools', async t => {
  const host = await startNamedAccountHost(t);
  const brief = await finish(host, 'beta_start_meeting_prep_account_brief', { account_name: accountName },
    'beta_continue_meeting_prep_account_brief', 'account_brief_ref');
  assert.ok(['ready', 'partial'].includes(brief.status), JSON.stringify(brief));
  assert.equal(brief.account_scope, 'named_account');
  const accountDigest = brief.account_intelligence_receipt.account_ref_digest;
  assert.equal(accountDigest, hash('account:' + accountId));
  const delivered = await host.rpc('tools/call', {
    name: brief.display_delivery_request.tool, arguments: brief.display_delivery_request.arguments,
  });
  assert.equal(delivered.result.content[0].text, brief.account_brief_display.markdown);
  for (const required of ['Invented Orchard', 'Invented queue review', '| Product | Value |', 'Recent conversations', 'Data limits']) {
    assert.ok(brief.account_brief_display.markdown.includes(required), required);
  }
  assert.doesNotMatch(brief.account_brief_display.markdown, /001000000000000AAA|invented-moved-cta/);

  const calls = await finish(host, 'beta_start_converge_call_lookup', {
    account_name: accountName, start_date: '2026-08-01', end_date: '2026-08-31',
  }, 'beta_continue_meeting_prep_call_lookup', 'call_lookup_ref');
  assert.equal(calls.status, 'converge_lookup_required', JSON.stringify(calls));
  assert.equal(calls.native_request.arguments.identifier, accountId);
  const list = await host.call('beta_accept_converge_call_candidates', {
    converge_lookup_ref: calls.converge_lookup_ref, truncated: false,
    calls: [{ conversation_key: 'opaque:invented/named/key', call_start_datetime: '2026-08-11T09:30:00Z', summary: 'Invented discussion' }],
  });
  assert.equal(list.status, 'call_selection_required', JSON.stringify(list));
  const entry = await host.call('beta_create_meeting_prep_case_from_call_selection', {
    call_selection_ref: list.candidates[0].call_selection_ref, language: 'en',
  });
  assert.equal(entry.isError, false, JSON.stringify(entry));
  const saved = host.record(entry.case_id);
  assert.equal(saved.account_scope, 'named_account');
  assert.equal(saved.account_ref_digest, accountDigest);
  assert.equal(saved.account_intelligence_core?.content_digest, brief.account_intelligence_receipt.content_digest);
  assert.doesNotMatch(JSON.stringify(saved), /001000000000000AAA|invented-moved-cta|opaque:invented/);

  const fresh = await finish(host, 'beta_start_meeting_prep_account_brief', {
    case_id: entry.case_id, refresh_requested_by_csm: true,
  }, 'beta_continue_meeting_prep_account_brief', 'account_brief_ref');
  assert.ok(['ready', 'partial'].includes(fresh.status), JSON.stringify(fresh));
  assert.equal(fresh.account_scope, 'named_account');
  assert.equal(fresh.account_intelligence_receipt.account_ref_digest, accountDigest);
  assert.equal(host.calls.some(tool => /manager|owned_cta_queue|render_private/.test(tool)), false);
});

test('the actual MCP carries a verified moved CTA through call selection and the case-bound evidence table', async t => {
  const host = await startNamedAccountHost(t);
  const ctaCase = await host.call('beta_create_authorized_journey_a_case', { language: 'en' });
  assert.equal(ctaCase.isError, false, JSON.stringify(ctaCase));
  const queue = await host.call('beta_read_owned_cta_queue', { case_id: ctaCase.case_id });
  assert.equal(queue.status, 'ready', JSON.stringify(queue));
  assert.equal(queue.queue.length, 0);
  assert.equal(queue.ownership_alerts.length, 1);
  const owned = { case_id: ctaCase.case_id, work_item_ref: queue.ownership_alerts[0].work_item_ref };
  const dateRange = { start_date: '2026-08-01', end_date: '2026-08-31' };
  const invalid = await host.call('beta_start_converge_call_lookup', {
    ...dateRange, owned_cta_selection: { ...owned, work_item_ref: 'a'.repeat(64) },
  });
  assert.equal(invalid.code, 'MEETING_PREP_CTA_SELECTION_EXPIRED');
  assert.equal(invalid.native_request, undefined);

  const lookup = await finish(host, 'beta_start_converge_call_lookup', {
    owned_cta_selection: owned, ...dateRange,
  }, 'beta_continue_meeting_prep_call_lookup', 'call_lookup_ref');
  assert.equal(lookup.status, 'converge_lookup_required', JSON.stringify(lookup));
  assert.equal(lookup.native_request.arguments.identifier, accountId);
  const candidates = await host.call('beta_accept_converge_call_candidates', {
    converge_lookup_ref: lookup.converge_lookup_ref, truncated: false,
    calls: [{ conversation_key: 'opaque:invented/cta/key', call_start_datetime: '2026-08-11T09:30:00Z' }],
  });
  assert.equal(candidates.status, 'call_selection_required', JSON.stringify(candidates));
  const entry = await host.call('beta_create_meeting_prep_case_from_call_selection', {
    call_selection_ref: candidates.candidates[0].call_selection_ref, language: 'en',
  });
  assert.equal(entry.isError, false, JSON.stringify(entry));
  assert.equal(host.record(entry.case_id).selected_cta_ref, owned.work_item_ref);
  assert.equal(host.record(entry.case_id).account_intelligence_core ?? null, null);
  const brief = await finish(host, 'beta_start_meeting_prep_account_brief', { case_id: entry.case_id },
    'beta_continue_meeting_prep_account_brief', 'account_brief_ref');
  assert.ok(['ready', 'partial'].includes(brief.status), JSON.stringify(brief));
  assert.equal(brief.selected_cta_ref, owned.work_item_ref);
  assert.equal(brief.account_scope, 'named_account');
  const cta = brief.account_brief_display.sections.find(section => section.id === 'cta_context')?.markdown;
  assert.match(cta, /\| Selected CTA \| Value \|/);
  assert.match(cta, /Invented queue review/);
  assert.match(cta, /In Progress/);
  assert.match(cta, /2026-10-10/);
  assert.match(cta, /[Oo]utcome due/);
  assert.match(cta, /You own this CTA. The account is outside your current book./);
  assert.equal(host.record(entry.case_id).account_intelligence_core.content_digest, brief.account_intelligence_receipt.content_digest);
  assert.doesNotMatch(JSON.stringify(host.record(entry.case_id)), /001000000000000AAA|invented-moved-cta|opaque:invented|Invented queue review/);

  const call = await host.call('beta_get_selected_converge_call_request', { case_id: entry.case_id });
  const bound = await host.call('beta_bind_converge_call_evidence', {
    case_id: entry.case_id, revision: brief.case_status.revision,
    call_read_ref: call.call_read_ref, source_status: 'transcript_available',
    linked_account_ids: [accountId], source_result_digest: hash('invented call result'),
    findings: [{ category: 'pain_point', paraphrase: 'Some tickets reach the wrong team.', topic_reference: 'Routing 04:20', confidence: 'high' }],
  });
  assert.equal(bound.status, 'evidence_bound', JSON.stringify(bound));
  const reviewScope = { case_id: entry.case_id, revision: bound.case_status.revision };
  const identityApproved = await host.call('beta_record_approval', { ...reviewScope, gate: 'identity' });
  assert.equal(identityApproved.isError, false, JSON.stringify(identityApproved));
  const evidence = await host.rpc('tools/call', { name: 'beta_get_meeting_prep_evidence_review', arguments: reviewScope });
  assert.equal(evidence.result.isError, false, JSON.stringify(evidence));
  assert.match(evidence.result.content[0].text, /Invented queue review/);
  assert.match(evidence.result.content[0].text, /Some tickets reach the wrong team.*Routing 04:20/);
  const evidenceDigest = JSON.parse(evidence.result.content[1].text).review_digest;
  const evidenceApproved = await host.call('beta_record_approval', { ...reviewScope, gate: 'evidence', review_digest: evidenceDigest });
  assert.equal(evidenceApproved.isError, false, JSON.stringify(evidenceApproved));

  const recommendation = await host.rpc('tools/call', {
    name: 'beta_bind_recommendation_review_package',
    arguments: { ...reviewScope, recommendation_rows: [{
      recommendation_ref: 'recommendation:1', finding_refs: ['finding:1'],
      capability: 'Zendesk routing rules', rationale: 'Route a selected ticket category to the responsible team.',
      measure: 'First assignment accuracy', baseline_action: 'Review first assignments in a sample of tickets.',
    }] },
  });
  assert.equal(recommendation.result.isError, false, JSON.stringify(recommendation));
  assert.match(recommendation.result.content[0].text, /CTA outcome due.*2026-10-10/);
  assert.match(recommendation.result.content[0].text, /recommendation:1.*Some tickets reach the wrong team.*Zendesk routing rules.*Review first assignments/);
  const recommendationDigest = JSON.parse(recommendation.result.content[1].text).review_digest;
  assert.equal((await host.call('beta_record_approval', {
    ...reviewScope, gate: 'recommendations', review_digest: recommendationDigest,
  })).isError, false);
});
