import assert from "node:assert/strict";
import test from "node:test";

import {
  acceptRenewalGainsightResult,
  createRenewalGainsightPilot,
  recheckRenewalGainsightTimeline,
  renewalGainsightPilotStatus,
} from "../mcp/renewal-native-gainsight.mjs";

const START = Date.parse("2026-11-15T12:00:00Z");
const ACCOUNT = "001FAKE00000001";
const COMPANY = "11111111-2222-4333-8444-555555555555";
const CTA = "22222222-2222-4333-8444-555555555555";
const OWNER = "33333333-2222-4333-8444-555555555555";
const ACTIVITY = "44444444-2222-4333-8444-555555555555";
const FOREIGN_COMPANY = "55555555-2222-4333-8444-555555555555";
const baseline = {
  title: "P0: Invented renewal",
  status: "Open",
  priority: "P0",
  dueAt: "2026-12-01T10:00:00Z",
  ownerId: OWNER,
  asOf: "2026-11-15T11:59:00Z",
};

function create(options = {}) {
  return createRenewalGainsightPilot({
    accountId: ACCOUNT, accountName: "Invented account", ctaId: CTA, baseline, startedAt: START, ...options,
  });
}

function requestBy(status, tool, object) {
  return status.native_requests.find((request) => request.tool === tool
    && (!object || request.arguments.object_name === object));
}

function metadata(object, names) {
  return { result: true, data: { [object]: {
    fields: {
      _cols: ["fieldName", "label", "dataType", "picklistValues", "lookupVia", "lookupTarget"],
      rows: names.map((field) => [field, field, "STRING", null, null, null]),
    },
  } } };
}

function accept(pilot, request, result, at = START + 1_000) {
  return acceptRenewalGainsightResult(pilot, { request_ref: request.request_ref, source_status: "ok", result }, at);
}

function startReads(pilot = create(), crosswalkAccount = ACCOUNT) {
  const opening = renewalGainsightPilotStatus(pilot, START);
  const company = requestBy(opening, "get_object_metadata", "company");
  const timeline = requestBy(opening, "get_object_metadata", "activity_timeline");
  const cta = requestBy(opening, "get_object_metadata", "call_to_action");
  const companyReady = accept(pilot, company, metadata("company", ["Gsid", "SfdcAccountId"]));
  accept(pilot, timeline, metadata("activity_timeline", ["GsCompanyId", "ActivityDate", "TypeName", "Gsid"]));
  if (cta) accept(pilot, cta, metadata("call_to_action", ["Gsid", "Name", "CompanyId", "OwnerId", "IsClosed", "DueDate"]));
  const crosswalk = requestBy(companyReady, "run_query");
  const available = accept(pilot, crosswalk, {
    result: true, data: [{ Gsid: COMPANY, SfdcAccountId: crosswalkAccount }], recordCount: 1,
  });
  return { pilot, opening, crosswalk, available };
}

const activity = {
  Gsid: ACTIVITY, GsCompanyId: COMPANY, ActivityDate: "2026-11-11T12:00:00Z", TypeName: "Email",
};

test("Gainsight native operations discover metadata and verify the exact Salesforce account before data reads", () => {
  const { opening, crosswalk, available } = startReads();
  assert.equal(opening.native_requests.length, 3);
  assert.ok(opening.native_requests.every((item) => item.provider === "gainsight" && item.tool === "get_object_metadata"));
  assert.equal(crosswalk.arguments.query.where[0].name, "SfdcAccountId");
  assert.deepEqual(crosswalk.arguments.query.where[0].value, [ACCOUNT]);
  assert.equal(crosswalk.arguments.query.limit, 2);
  const timeline = requestBy(available, "fetch_timeline_activity_list");
  assert.deepEqual(timeline.arguments.select, ["Gsid", "GsCompanyId", "ActivityDate", "TypeName"]);
  assert.deepEqual(timeline.arguments.where.conditions.map(({ fieldName }) => fieldName), ["GsCompanyId", "ActivityDate"]);
  assert.equal(timeline.arguments.limit, undefined);
  const cta = requestBy(available, "fetch_cta_list");
  assert.deepEqual(cta.arguments.where.conditions.map(({ fieldName, value }) => [fieldName, value]), [["Gsid", [CTA]]]);
  assert.equal(JSON.stringify(available).includes("originating_user_query"), false);
});

test("Timeline reports a bounded, late, verified result with dates and types only", () => {
  const { pilot, available } = startReads();
  const request = requestBy(available, "fetch_timeline_activity_list");
  const pending = renewalGainsightPilotStatus(pilot, START + 25_001);
  assert.equal(pending.timeline.state, "pending");
  assert.equal(pending.timeline.late, true);
  assert.equal(requestBy(recheckRenewalGainsightTimeline(pilot, START + 25_001), request.tool).request_ref, request.request_ref);
  const command = {
    request_ref: request.request_ref, source_status: "ok",
    result: { content: [{ type: "text", text: JSON.stringify({
      result: true, data: { records: [activity] }, count: 15,
    }) }] },
  };
  const attached = acceptRenewalGainsightResult(pilot, command, START + 29_000);
  assert.deepEqual(attached.timeline.rows, [
    { date: "2026-11-11", type: "Email" },
  ]);
  assert.equal(attached.timeline.state, "partial");
  assert.equal(attached.timeline.late, true);
  assert.equal(JSON.stringify(attached.timeline).includes(ACTIVITY), false);
  assert.equal(JSON.stringify(attached.timeline).includes(COMPANY), false);
  assert.throws(() => acceptRenewalGainsightResult(pilot, command, START + 29_001),
    { code: "RENEWAL_GAINSIGHT_RECEIPT_INVALID" });
});

test("Timeline rejects a whole result with any extra record field", () => {
  const { pilot, available } = startReads();
  const request = requestBy(available, "fetch_timeline_activity_list");
  const outOfScope = { ...activity, Subject: "Invented subject", ExternalAttendees: "Invented contact" };
  const attached = accept(pilot, request, { result: true, data: { records: [activity, outOfScope] } });
  assert.equal(attached.timeline.state, "unavailable");
  assert.match(attached.timeline.reason, /outside the allowed date-and-type scope/);
  assert.deepEqual(attached.timeline.rows, []);
  assert.doesNotMatch(JSON.stringify(attached.timeline), /Invented subject|Invented contact/);
});

test("Timeline maps an unrecognized type to a fixed public label", () => {
  const { pilot, available } = startReads();
  const request = requestBy(available, "fetch_timeline_activity_list");
  const attached = accept(pilot, request, { result: true, data: {
    records: [{ ...activity, TypeName: "Invented custom activity label" }],
  } });
  assert.deepEqual(attached.timeline.rows, [{ date: "2026-11-11", type: "Other recorded activity" }]);
});

test("Timeline-only scope emits no CTA requests and preserves not-requested on company failure", () => {
  const { opening, available } = startReads(create({ timelineOnly: true }));
  assert.deepEqual(opening.native_requests.map(request => request.arguments.object_name), ["company", "activity_timeline"]);
  assert.deepEqual(available.native_requests.map(request => request.tool), ["fetch_timeline_activity_list"]);
  assert.deepEqual(available.cta_comparison, { state: "not_requested", fields: [] });

  const failure = create({ timelineOnly: true });
  const company = requestBy(renewalGainsightPilotStatus(failure, START), "get_object_metadata", "company");
  const unavailable = accept(failure, company, { result: false });
  assert.deepEqual(unavailable.native_requests, []);
  assert.equal(unavailable.timeline.state, "unavailable");
  assert.deepEqual(unavailable.cta_comparison, { state: "not_requested", fields: [] });
});

test("Timeline identity mismatch has no attachable records and recheck never recreates shadow requests", () => {
  const { pilot, available } = startReads();
  const request = requestBy(available, "fetch_timeline_activity_list");
  const rejected = accept(pilot, request, { result: true, data: { records: [{ ...activity, GsCompanyId: FOREIGN_COMPANY }] } });
  assert.equal(rejected.timeline.state, "unavailable");
  assert.deepEqual(rejected.timeline.rows, []);
  const retry = recheckRenewalGainsightTimeline(pilot, START + 2_000);
  assert.equal(retry.native_requests.length, 1);
  assert.equal(retry.native_requests[0].tool, "fetch_timeline_activity_list");
  assert.notEqual(retry.native_requests[0].request_ref, request.request_ref);
  assert.equal(renewalGainsightPilotStatus(pilot, START + 2_000).cta_comparison.state, "pending");
});

test("Shadow comparison exposes normalized fields without exposing connector identifiers", () => {
  const { pilot, available } = startReads();
  const request = requestBy(available, "fetch_cta_list");
  const checked = accept(pilot, request, { structuredContent: { result: true, data: [{
    Gsid: CTA, CompanyId: COMPANY, OwnerId: OWNER, IsClosed: true, Name: "p0: Invented renewal",
    StatusId__gr: { Name: "Closed" }, DueDate: "2026-12-01",
  }] } });
  assert.equal(checked.cta_comparison.state, "different");
  const fields = Object.fromEntries(checked.cta_comparison.fields.map(({ field, state }) => [field, state]));
  assert.deepEqual(fields, { title: "match", status: "different", priority: "match", open: "different", owner: "match", outcome_due_date: "match" });
  assert.equal(JSON.stringify(checked.cta_comparison).includes(OWNER), false);
  assert.equal(JSON.stringify(checked.cta_comparison).includes(CTA), false);
});

test("Malformed or expired native results leave the run unbound", () => {
  const { pilot, available } = startReads();
  const request = requestBy(available, "fetch_timeline_activity_list");
  assert.throws(() => accept(pilot, request, { result: true, data: {} }), { code: "RENEWAL_GAINSIGHT_RESULT_INVALID" });
  assert.throws(() => accept(pilot, request, { result: true, data: [] }, START + 16 * 60_000),
    { code: "RENEWAL_GAINSIGHT_RECEIPT_INVALID" });
  assert.equal(renewalGainsightPilotStatus(pilot, START + 2_000).timeline.state, "pending");
});

test("Salesforce crosswalk accepts a compatible long ID and rejects an incorrect suffix", () => {
  const valid = startReads(create(), ACCOUNT + "YDA");
  assert.ok(requestBy(valid.available, "fetch_timeline_activity_list"));
  const rejected = startReads(create(), ACCOUNT + "AAA");
  assert.equal(rejected.available.timeline.state, "unavailable");
  assert.equal(rejected.available.native_requests.length, 0);
});

test("CTA shadow rejects a paginated, incomplete exact result", () => {
  const { pilot, available } = startReads();
  const request = requestBy(available, "fetch_cta_list");
  const checked = accept(pilot, request, {
    result: true,
    data: [{ Gsid: CTA, CompanyId: COMPANY }],
    pagination: { total_records: 2, has_more: true },
  });
  assert.equal(checked.cta_comparison.state, "unavailable");
  assert.deepEqual(checked.cta_comparison.fields, []);
});
