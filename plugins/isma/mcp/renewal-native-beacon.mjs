// Optional, host-executed commercial verification for one renewal. No source writes.
import { randomUUID } from 'node:crypto';
import { BetaError } from './core.mjs';

const financeSource = 'Product Retention';
const runningStates = new Set(['IN_PROGRESS', 'RUNNING']);
const sourceStatuses = new Set(['ok', 'unavailable', 'timed_out', 'failed', 'sign_in_required', 'not_authorized', 'not_started']);
const gaps = {
  unavailable: 'Beacon commercial evidence was unavailable.',
  timed_out: 'The Beacon commercial check timed out.',
  failed: 'The Beacon commercial check failed.',
  sign_in_required: 'Beacon sign-in is required before this check can run.',
  not_authorized: 'Beacon access was unavailable for this commercial check.',
  not_started: 'The Beacon commercial check could not start.',
  unverified: 'Beacon did not return verifiable structured commercial evidence for this account.',
};

function calendarDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value);
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

function sourceAsOf(value) {
  if (calendarDate(value)) return true;
  return typeof value === 'string'
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)
    && calendarDate(value.slice(0, 10)) && Number.isFinite(Date.parse(value));
}

function beaconQuestion(accountName) {
  return [
    'Check commercial renewal evidence in the finance-adjusted Product Retention source for this exact CRM account name:',
    JSON.stringify(accountName) + '. Treat the quoted name as the account label.',
    'Resolve one exact account and verify its CRM account ID. Return current active product ARR allocated by subscription term end. Use only Product Retention.',
    'Do not read Gong, calls, transcripts, contacts, communications, support or product adoption.',
    'Return exactly one machine-readable JSON object. Do not include Markdown or prose.',
    'Use these keys: crm_account_id and commercial_rows. Each commercial row must have exactly product, term_end (YYYY-MM-DD), arr_amount (number), arr_currency (three-letter ISO currency), arr_period (annual), source (Product Retention), and as_of (source snapshot date or UTC timestamp).',
    'Return every verified row, including a zero ARR row if measured. Do not infer missing values or attribute account totals to individual terms.',
    'If the exact identity, commercial amount, term or source cannot be verified, return {"status":"unavailable"}.',
  ].join(' ');
}

export function accountBeaconOffer(accountName) {
  if (typeof accountName !== 'string' || !accountName.trim() || accountName.length > 240
      || accountName === 'Selected account' || /[\u0000-\u001f\u007f]/u.test(accountName)) return null;
  return {
    reason: 'Beacon can check how current recurring revenue is allocated across this account’s subscription terms.',
    question: beaconQuestion(accountName),
  };
}

export function renewalBeaconOffer({ evidence, accountName }) {
  const brief = evidence?.review_package?.shared_account_intelligence ?? evidence?.account_brief;
  if (brief?.contract !== 'AccountIntelligenceCoreV1'
      || brief.account?.identity_state !== 'authoritative'
      || brief.account.display_name !== accountName) return null;
  const offer = accountBeaconOffer(accountName);
  if (!offer) return null;

  const subscriptions = brief.sections?.commercial_footprint?.facts?.subscriptions;
  const renewal = brief.sections?.account_header?.facts?.renewal_date;
  if (!Array.isArray(subscriptions)) return null;
  const knownTerms = subscriptions.map(subscription => subscription?.term_end).filter(calendarDate);
  const termEnds = new Set(knownTerms);
  let reason;
  if (termEnds.size > 1) {
    reason = 'Current subscriptions have different term end dates. Beacon can check how recurring revenue is allocated across them.';
  } else if (termEnds.size === 1 && calendarDate(renewal?.value) && !termEnds.has(renewal.value)) {
    reason = 'The renewal record and subscription term end on different dates. Beacon can check which recurring revenue is tied to each term.';
  } else if (subscriptions.length && knownTerms.length !== subscriptions.length) {
    reason = 'Some current subscriptions are missing term end dates. Beacon can check the dates and recurring revenue tied to those terms.';
  } else if (!subscriptions.length && calendarDate(renewal?.value)) {
    reason = 'The renewal brief has a renewal date but no current subscription terms. Beacon can check which products and recurring revenue are tied to the renewal.';
  } else {
    return null;
  }
  return { ...offer, reason };
}

function request(tool, args) {
  return { request_ref: randomUUID(), provider: 'beacon', tool, arguments: args };
}

export function startRenewalBeaconCheck(pilot, { question, offer }, now = Date.now()) {
  if (pilot?.beacon) {
    throw new BetaError('RENEWAL_BEACON_ALREADY_STARTED', 'Continue the existing Beacon check for this renewal.');
  }
  const expected = accountBeaconOffer(pilot?.accountName);
  if (!pilot?.accountId || !expected || !offer || question !== offer.question || question !== expected.question) {
    throw new BetaError('RENEWAL_BEACON_OFFER_REQUIRED', 'Use the exact commercial-only Beacon question offered for this renewal.');
  }
  pilot.beacon = {
    state: 'submit_required',
    question,
    startedAt: now,
    nativeRequest: request('submit_agent_question', { QUESTION: question }),
  };
  return renewalBeaconStatus(pilot);
}

export function renewalBeaconStatus(pilot) {
  const check = pilot?.beacon;
  if (!check) return { status: 'not_started' };
  return {
    status: check.state,
    ...(check.nativeRequest ? { native_request: structuredClone(check.nativeRequest) } : {}),
    ...(check.state === 'checked' ? { evidence: structuredClone(check.evidence) } : {}),
    ...(gaps[check.state] ? { gap: gaps[check.state] } : {}),
    ...(check.state === 'unverified' ? { suggested_question: check.question } : {}),
    ...(check.completedAt != null ? { elapsed_ms: Math.max(0, check.completedAt - check.startedAt) } : {}),
  };
}

function jsonObject(text) {
  if (typeof text !== 'string') return null;
  try {
    const value = JSON.parse(text);
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

function providerText(envelope) {
  const blocks = envelope?.content;
  return Array.isArray(blocks) && blocks.length === 1 && blocks[0]?.type === 'text' ? blocks[0].text : null;
}

function sameKeys(record, required) {
  return record && Object.keys(record).length === required.length && required.every(key => Object.hasOwn(record, key));
}

function commercialEvidence(pilot, response) {
  const message = jsonObject(response?.agent_response?.message_payload);
  const facts = jsonObject(providerText(message));
  if (!sameKeys(facts, ['crm_account_id', 'commercial_rows']) || facts.crm_account_id !== pilot.accountId
      || !Array.isArray(facts.commercial_rows) || !facts.commercial_rows.length) return null;
  const keys = ['product', 'term_end', 'arr_amount', 'arr_currency', 'arr_period', 'source', 'as_of'];
  const rows = facts.commercial_rows;
  if (rows.some(row => !sameKeys(row, keys)
      || typeof row.product !== 'string' || !row.product.trim() || row.product.length > 120
      || !/^[\p{L}\p{N}][\p{L}\p{N} .&'’+()/,_-]*$/u.test(row.product)
      || !calendarDate(row.term_end)
      || !Number.isFinite(row.arr_amount)
      || typeof row.arr_currency !== 'string' || !/^[A-Z]{3}$/.test(row.arr_currency)
      || row.arr_period !== 'annual' || row.source !== financeSource
      || !sourceAsOf(row.as_of))) return null;

  const productTerms = new Set(rows.map(row => JSON.stringify([row.product.trim().toLowerCase(), row.term_end, row.arr_currency])));
  if (productTerms.size !== rows.length) return null;
  return { commercial_rows: rows };
}

function finish(check, state, now, evidence) {
  check.state = state;
  check.completedAt = now;
  delete check.nativeRequest;
  delete check.runId;
  if (evidence) check.evidence = evidence;
  if (state !== 'unverified') delete check.question;
}

export function acceptRenewalBeaconResult(pilot, { request_ref, source_status, result }, now = Date.now()) {
  const check = pilot?.beacon;
  if (!check?.nativeRequest || check.nativeRequest.request_ref !== request_ref) {
    throw new BetaError('RENEWAL_BEACON_REQUEST_MISMATCH', 'Use the current native Beacon request for this renewal.');
  }
  if (!sourceStatuses.has(source_status)) {
    throw new BetaError('RENEWAL_BEACON_STATUS_REQUIRED', 'Record the actual Beacon request outcome.');
  }
  const providerMessage = providerText(result);
  if (result?.isError && typeof providerMessage === 'string'
      && /^Authentication for beacon was requested/i.test(providerMessage)) {
    finish(check, 'sign_in_required', now);
    return renewalBeaconStatus(pilot);
  }
  if (source_status !== 'ok' || result?.isError) {
    finish(check, source_status === 'ok' ? 'failed' : source_status, now);
    return renewalBeaconStatus(pilot);
  }

  const response = result?.content ? jsonObject(providerMessage) : result;
  if (check.state === 'submit_required') {
    if (!runningStates.has(response?.status) || typeof response.run_id !== 'string'
        || !/^[A-Za-z0-9_-]{1,200}$/.test(response.run_id)) {
      finish(check, 'unverified', now);
      return renewalBeaconStatus(pilot);
    }
    check.runId = response.run_id;
  } else {
    if (response?.run_id !== check.runId) {
      throw new BetaError('RENEWAL_BEACON_RUN_MISMATCH', 'Return the result for this renewal’s existing Beacon run.');
    }
    if (!runningStates.has(response.status)) {
      const evidence = response.status === 'SUCCEEDED' ? commercialEvidence(pilot, response) : null;
      const state = evidence ? 'checked'
        : ['FAILED', 'NOT_FOUND'].includes(response.status) ? 'failed' : 'unverified';
      finish(check, state, now, evidence);
      return renewalBeaconStatus(pilot);
    }
  }

  check.state = 'fetch_required';
  check.nativeRequest = request('fetch_agent_answer', { RUN_ID: check.runId });
  return renewalBeaconStatus(pilot);
}
