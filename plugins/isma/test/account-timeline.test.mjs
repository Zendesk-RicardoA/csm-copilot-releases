import assert from "node:assert/strict";
import test from "node:test";

import { AccountTimelineReads } from "../mcp/account-timeline.mjs";
import { BetaError } from "../mcp/core.mjs";

const START = Date.parse("2026-11-15T12:00:00Z");
const OWNER = "invented-owner";
const OTHER_OWNER = "invented-other-owner";
const ACCOUNT = { accountId: "001FAKE00000001", accountName: "Invented account" };
const COMPANY_ID = "11111111-2222-4333-8444-555555555555";
const ACTIVITY_ID = "22222222-2222-4333-8444-555555555555";
const ACTIVITY = {
  Gsid: ACTIVITY_ID, GsCompanyId: COMPANY_ID, ActivityDate: "2026-11-11T12:00:00Z", TypeName: "Invented custom type",
};

function scope(status, ownerRef = OWNER) {
  return { ownerRef, ref: status.account_timeline_ref };
}

function accept(reads, status, request, result, source_status = "ok") {
  return reads.accept({ ...scope(status), request_ref: request.request_ref, source_status, result });
}

function metadata(object, names) {
  return { result: true, data: { [object]: { fields: names.map(fieldName => ({ fieldName })) } } };
}

function timelineRequest(reads, start) {
  const [company, activity] = start.native_requests;
  const crosswalk = accept(reads, start, company, metadata("company", ["Gsid", "SfdcAccountId"]));
  assert.equal(crosswalk.native_requests.length, 2);
  assert.equal(crosswalk.native_requests[1].tool, "run_query");
  assert.deepEqual(crosswalk.native_requests[1].arguments.query.select, ["Gsid", "SfdcAccountId"]);
  const activityChecked = accept(reads, start, activity,
    metadata("activity_timeline", ["Gsid", "GsCompanyId", "ActivityDate", "TypeName"]));
  const checked = accept(reads, start, activityChecked.native_requests[0], {
    result: true, data: [{ Gsid: COMPANY_ID, SfdcAccountId: ACCOUNT.accountId }],
  });
  assert.equal(checked.native_requests.length, 1);
  const [timeline] = checked.native_requests;
  assert.equal(timeline.tool, "fetch_timeline_activity_list");
  assert.deepEqual(timeline.arguments.select, ["Gsid", "GsCompanyId", "ActivityDate", "TypeName"]);
  assert.equal(timeline.arguments.contextual_user_query, "Recent Timeline activity for the selected account");
  return timeline;
}

test("deduplicates within the current owner scope and keeps account identity out of status", () => {
  const reads = new AccountTimelineReads({ now: () => START });
  let current = true;
  const params = { ownerRef: OWNER, selection: ACCOUNT, scopeKey: "invented-scope", isCurrent: () => current };
  const first = reads.start(params);
  const repeated = reads.start(params);
  assert.equal(first.status, "pending");
  assert.equal(first.account_timeline_ref, repeated.account_timeline_ref);
  assert.deepEqual(first.native_requests.map(request => request.arguments.object_name), ["company", "activity_timeline"]);
  assert.throws(() => reads.status(scope(first, OTHER_OWNER)), { code: "ACCOUNT_TIMELINE_READ_UNAVAILABLE" });
  assert.throws(() => reads.start({ ...params, selection: { ...ACCOUNT, accountId: "001FAKE00000002" } }), {
    code: "ACCOUNT_TIMELINE_SCOPE_CHANGED",
  });
  assert.notEqual(reads.start({ ...params, ownerRef: OTHER_OWNER }).account_timeline_ref, first.account_timeline_ref);
  const status = reads.status({ ...scope(first), includeRequests: false });
  assert.deepEqual(status, { account_timeline_ref: first.account_timeline_ref, status: "pending", timeline: { state: "pending", rows: [] } });
  current = false;
  assert.throws(() => accept(reads, first, first.native_requests[0], { result: false }), { code: "ACCOUNT_TIMELINE_SCOPE_CHANGED" });
  current = true;
  assert.throws(() => reads.status(scope(first)), { code: "ACCOUNT_TIMELINE_READ_UNAVAILABLE" });
});

test("emits only exact Timeline read controls and safe date/type rows, and rejects request replay", () => {
  const reads = new AccountTimelineReads({ now: () => START });
  const start = reads.start({ ownerRef: OWNER, selection: ACCOUNT });
  const request = timelineRequest(reads, start);
  const result = { result: true, data: { records: [ACTIVITY] } };
  const ready = accept(reads, start, request, result);
  assert.deepEqual(ready, {
    account_timeline_ref: start.account_timeline_ref, status: "ready",
    timeline: { state: "ready", rows: [{ date: "2026-11-11", type: "Other recorded activity" }] },
    native_requests: [],
  });
  assert.throws(() => accept(reads, start, request, result), { code: "ACCOUNT_TIMELINE_RECEIPT_INVALID" });
  assert.deepEqual(reads.recheck(scope(start)).native_requests, []);
});

test("rejects extra record fields and allows an explicit same-scope Timeline recheck", () => {
  const reads = new AccountTimelineReads({ now: () => START });
  const start = reads.start({ ownerRef: OWNER, selection: ACCOUNT });
  const request = timelineRequest(reads, start);
  const outOfScope = { ...ACTIVITY, Subject: "Invented extra subject" };
  const rejected = accept(reads, start, request, { result: true, data: { records: [ACTIVITY, outOfScope] } });
  assert.equal(rejected.status, "unavailable");
  assert.deepEqual(rejected.timeline.rows, []);
  assert.doesNotMatch(JSON.stringify(rejected), /Invented extra subject/);
  const retry = reads.recheck(scope(start));
  assert.equal(retry.status, "pending");
  assert.equal(retry.native_requests.length, 1);
  assert.equal(retry.native_requests[0].tool, "fetch_timeline_activity_list");
  assert.notEqual(retry.native_requests[0].request_ref, request.request_ref);
});

test("expires the owner-bound scope and its request references after fifteen minutes", () => {
  let now = START;
  const reads = new AccountTimelineReads({ now: () => now });
  const params = { ownerRef: OWNER, selection: ACCOUNT, scopeKey: "invented-scope" };
  const first = reads.start(params);
  now += 15 * 60_000;
  assert.throws(() => reads.status(scope(first)), { code: "ACCOUNT_TIMELINE_READ_UNAVAILABLE" });
  assert.throws(() => accept(reads, first, first.native_requests[0], { result: false }), {
    code: "ACCOUNT_TIMELINE_READ_UNAVAILABLE",
  });
  assert.notEqual(reads.start(params).account_timeline_ref, first.account_timeline_ref);
});

test("returns immediately from async resolution, checks current scope, and sanitizes resolver failure", async () => {
  const reads = new AccountTimelineReads({ now: () => START });
  let current = true;
  let executions = 0;
  let finish;
  const params = {
    ownerRef: OWNER, scopeKey: "invented-async-scope", isCurrent: () => current,
    readSelection: () => {
      executions += 1;
      return new Promise(resolve => { finish = resolve; });
    },
  };
  const start = reads.start(params);
  assert.equal(start.status, "resolving_account");
  assert.deepEqual(start.native_requests, []);
  assert.equal(executions, 0);
  assert.equal(reads.start(params).account_timeline_ref, start.account_timeline_ref);
  await Promise.resolve();
  assert.equal(executions, 1);
  finish(ACCOUNT);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(reads.status(scope(start)).status, "pending");
  assert.equal(reads.status(scope(start)).native_requests.length, 2);

  const stale = reads.start({ ...params, scopeKey: "invented-expiring-scope" });
  current = false;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(executions, 1);
  assert.throws(() => reads.status(scope(stale)), { code: "ACCOUNT_TIMELINE_READ_UNAVAILABLE" });

  const failure = reads.start({ ownerRef: OWNER, readSelection: async () => {
    throw new BetaError("INVENTED_FAILURE", "Invented provider detail with an account name");
  } });
  await new Promise(resolve => setImmediate(resolve));
  const unavailable = reads.status(scope(failure));
  assert.equal(unavailable.status, "unavailable");
  assert.deepEqual(unavailable.native_requests, []);
  assert.match(unavailable.timeline.reason, /selected account could not be verified/);
  assert.doesNotMatch(JSON.stringify(unavailable), /Invented provider detail/);
});

test("keeps Beacon available after a Timeline gap and checks one explicit commercial question independently", () => {
  const reads = new AccountTimelineReads({ now: () => START });
  const start = reads.start({ ownerRef: OWNER, selection: ACCOUNT });
  const selected = scope(start);
  assert.ok(start.native_requests.every(request => request.provider === "gainsight"));
  assert.throws(() => reads.startBeacon({ ...selected, question: "Draft an invented email" }), {
    code: "RENEWAL_BEACON_OFFER_REQUIRED",
  });
  assert.equal(accept(reads, start, start.native_requests[0], null, "unavailable").status, "unavailable");
  assert.throws(() => reads.beaconOffer(scope(start, OTHER_OWNER)), { code: "ACCOUNT_TIMELINE_READ_UNAVAILABLE" });
  const { beacon_offer: { question }, status } = reads.beaconOffer(selected);
  assert.equal(status, "not_started");
  assert.match(question, /Invented account/);
  assert.match(question, /Use only Product Retention/);
  assert.ok(!question.includes(ACCOUNT.accountId));
  assert.throws(() => reads.startBeacon({ ...selected, question: `${question} Find contact emails.` }), {
    code: "RENEWAL_BEACON_OFFER_REQUIRED",
  });
  const submit = reads.startBeacon({ ...selected, question }).native_request;
  assert.deepEqual({ provider: submit.provider, tool: submit.tool, arguments: submit.arguments }, {
    provider: "beacon", tool: "submit_agent_question", arguments: { QUESTION: question },
  });
  assert.throws(() => reads.startBeacon({ ...selected, question }), { code: "RENEWAL_BEACON_ALREADY_STARTED" });
  assert.equal(reads.beaconOffer(selected).native_request, undefined);

  const runId = "invented-commercial-run";
  const fetch = reads.acceptBeacon({ ...selected, request_ref: submit.request_ref, source_status: "ok",
    result: { status: "IN_PROGRESS", run_id: runId } }).native_request;
  assert.deepEqual(fetch.arguments, { RUN_ID: runId });
  const commercialRow = { product: "Invented Product", term_end: "2027-01-31", arr_amount: 0,
    arr_currency: "USD", arr_period: "annual", source: "Product Retention", as_of: "2026-11-15" };
  const finalText = JSON.stringify({ crm_account_id: ACCOUNT.accountId, commercial_rows: [commercialRow] });
  const terminal = { status: "SUCCEEDED", run_id: runId,
    agent_response: { message_payload: JSON.stringify({ content: [{ type: "text", text: finalText }] }) } };
  const complete = reads.acceptBeacon({ ...selected, request_ref: fetch.request_ref, source_status: "ok", result: terminal });
  assert.deepEqual(complete, { account_timeline_ref: selected.ref, status: "checked", elapsed_ms: 0,
    evidence: { commercial_rows: [commercialRow] } });
  assert.deepEqual(reads.beaconOffer(selected), complete);
  assert.throws(() => reads.acceptBeacon({ ...selected, request_ref: fetch.request_ref, source_status: "ok", result: terminal }), {
    code: "RENEWAL_BEACON_REQUEST_MISMATCH",
  });
  assert.equal(reads.status(selected).status, "unavailable");
  assert.equal(reads.status(selected).beacon, undefined);
});

test("keeps Beacon pending until the exact account resolves and rejects stale receipt scope", async () => {
  const reads = new AccountTimelineReads({ now: () => START });
  let current = true;
  const pending = reads.start({ ownerRef: OWNER, readSelection: async () => ACCOUNT, isCurrent: () => current });
  const selected = scope(pending);
  assert.equal(reads.beaconOffer(selected).status, "resolving_account");
  await new Promise(resolve => setImmediate(resolve));
  const { beacon_offer: { question } } = reads.beaconOffer(selected);
  const submit = reads.startBeacon({ ...selected, question }).native_request;
  current = false;
  assert.throws(() => reads.acceptBeacon({ ...selected, request_ref: submit.request_ref,
    source_status: "not_authorized", result: null }), { code: "ACCOUNT_TIMELINE_SCOPE_CHANGED" });
});
