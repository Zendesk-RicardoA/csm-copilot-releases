import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { startInventedRenewalHost } from "./fixtures/renewal-delivery-test-host.mjs";
import { hash, startMultiRecipientHost } from "./fixtures/outreach-multi-recipient-host.mjs";

const ACCOUNT = "Invented Orchard";
const CRM_ID = "001000000000000AAA";
const COMPANY_ID = "00000000-0000-4000-8000-000000000003";
const ACTIVITY_ID = "00000000-0000-4000-8000-000000000008";
const TOOLS = [
  "beta_start_account_timeline", "beta_get_account_timeline", "beta_accept_account_timeline_result",
  "beta_get_account_beacon_offer", "beta_start_account_beacon_check", "beta_accept_account_beacon_result",
];

function hostFor(t) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "invented-account-native-"));
  const host = startInventedRenewalHost(temp, { scenario: "native_connector_pilot" });
  t.after(() => {
    host.stop();
    fs.rmSync(temp, { recursive: true, force: true });
  });
  return { host, temp };
}

async function ok(host, tool, args) {
  const { result, value } = await host.call(tool, args);
  assert.equal(result.isError, false, JSON.stringify(value));
  return value;
}

async function rejected(host, tool, args) {
  const { result, value } = await host.call(tool, args);
  assert.equal(result.isError, true, JSON.stringify(value));
  return value;
}

function request(value, tool, object) {
  const item = value.native_requests.find(row => row.tool === tool && (!object || row.arguments.object_name === object));
  assert.ok(item, "Expected native request " + tool);
  return item;
}

function meta(object, names) {
  return { result: true, data: { [object]: { fields: names.map(fieldName => ({ fieldName })) } } };
}

async function afterResolution(host, start) {
  const args = { account_timeline_ref: start.account_timeline_ref };
  let value = start;
  for (let attempt = 0; attempt < 20 && value.status === "resolving_account"; attempt += 1) {
    value = await ok(host, "beta_get_account_timeline", args);
  }
  assert.notEqual(value.status, "resolving_account");
  return value;
}

function timelineReceipt(start, request_ref, source_status, result) {
  return { account_timeline_ref: start.account_timeline_ref, request_ref, source_status, ...(result ? { result } : {}) };
}

async function attachTimeline(host, start) {
  const company = request(start, "get_object_metadata", "company");
  const metadata = request(start, "get_object_metadata", "activity_timeline");
  const first = timelineReceipt(start, company.request_ref, "ok", meta("company", ["Gsid", "SfdcAccountId"]));
  let current = await ok(host, "beta_accept_account_timeline_result", first);
  await rejected(host, "beta_accept_account_timeline_result", first);
  current = await ok(host, "beta_accept_account_timeline_result", timelineReceipt(start, metadata.request_ref, "ok",
    meta("activity_timeline", ["Gsid", "GsCompanyId", "ActivityDate", "TypeName"])));
  const crosswalk = request(current, "run_query");
  assert.deepEqual(crosswalk.arguments.query.select, ["Gsid", "SfdcAccountId"]);
  assert.deepEqual(crosswalk.arguments.query.where[0].value, [CRM_ID]);
  current = await ok(host, "beta_accept_account_timeline_result", timelineReceipt(start, crosswalk.request_ref, "ok",
    { result: true, data: [{ Gsid: COMPANY_ID, SfdcAccountId: CRM_ID }] }));
  assert.deepEqual(current.native_requests.map(row => row.tool), ["fetch_timeline_activity_list"]);
  const activity = current.native_requests[0];
  assert.deepEqual(activity.arguments.select, ["Gsid", "GsCompanyId", "ActivityDate", "TypeName"]);
  const date = new Date().toISOString();
  const ready = await ok(host, "beta_accept_account_timeline_result", timelineReceipt(start, activity.request_ref, "ok", {
    result: true, data: { records: [{ Gsid: ACTIVITY_ID, GsCompanyId: COMPANY_ID, ActivityDate: date, TypeName: "Email" }] },
  }));
  assert.equal(ready.status, "ready");
  assert.deepEqual(ready.timeline.rows, [{ date: date.slice(0, 10), type: "Email" }]);
  assert.deepEqual(ready.native_requests, []);
  assert.doesNotMatch(JSON.stringify(ready), new RegExp([ACTIVITY_ID, COMPANY_ID, CRM_ID, ACCOUNT].join("|")));
  return ready;
}

test("standalone native reads require exact in-book and owner-bound scope and preserve Timeline when Beacon fails", { timeout: 30_000 }, async t => {
  const { host, temp } = hostFor(t);
  const listed = await host.send("tools/list");
  for (const name of TOOLS) {
    const schema = listed.result.tools.find(item => item.name === name)?.inputSchema;
    assert.equal(schema?.additionalProperties, false, name);
    for (const raw of ["account_id", "crm_account_id", "owner_ref", "gsid"]) assert.equal(Object.hasOwn(schema.properties, raw), false);
  }
  await rejected(host, "beta_start_account_timeline", { account_name: ACCOUNT, account_id: CRM_ID });

  const fragment = await ok(host, "beta_start_account_timeline", { account_name: "Invented Orc" });
  const unverified = await afterResolution(host, fragment);
  assert.equal(unverified.status, "unavailable");
  assert.deepEqual(unverified.native_requests, []);

  const started = await ok(host, "beta_start_account_timeline", { account_name: "  invented orchard  " });
  assert.equal(started.status, "resolving_account");
  assert.deepEqual(started.native_requests, []);
  assert.doesNotMatch(JSON.stringify(started), new RegExp(CRM_ID));
  const pending = await afterResolution(host, started);
  assert.deepEqual(pending.native_requests.map(row => row.arguments.object_name), ["company", "activity_timeline"]);
  const scope = { account_timeline_ref: pending.account_timeline_ref };
  await rejected(host, "beta_get_account_timeline", { ...scope, owner_ref: "invented-foreign-owner" });
  const runtimePath = path.join(temp, "invented-runtime.json");
  const saved = fs.readFileSync(runtimePath, "utf8");
  try {
    const foreign = JSON.parse(saved);
    foreign.identity.subject = "invented-foreign-owner";
    fs.writeFileSync(runtimePath, JSON.stringify(foreign));
    const wrongOwner = await rejected(host, "beta_get_account_timeline", scope);
    assert.equal(wrongOwner.code, "ACCOUNT_TIMELINE_READ_UNAVAILABLE");
  } finally {
    fs.writeFileSync(runtimePath, saved);
  }
  const foreignRef = await rejected(host, "beta_accept_account_timeline_result", {
    ...scope, request_ref: "00000000-0000-4000-8000-000000000009", source_status: "unavailable",
  });
  assert.equal(foreignRef.code, "ACCOUNT_TIMELINE_RECEIPT_INVALID");
  const ready = await attachTimeline(host, pending);

  const offered = await ok(host, "beta_get_account_beacon_offer", scope);
  assert.equal(typeof offered.beacon_offer.question, "string");
  assert.match(offered.beacon_offer.question, /Invented Orchard/);
  assert.doesNotMatch(offered.beacon_offer.question, new RegExp(CRM_ID));
  const question = offered.beacon_offer.question;
  await rejected(host, "beta_start_account_beacon_check", { ...scope, question });
  await rejected(host, "beta_start_account_beacon_check", { ...scope, question: "Invented wrong question", explicit_submission_requested: true });
  const beacon = await ok(host, "beta_start_account_beacon_check", { ...scope, question, explicit_submission_requested: true });
  assert.equal(beacon.native_request.tool, "submit_agent_question");
  assert.equal(beacon.native_request.arguments.QUESTION, question);
  const failed = await ok(host, "beta_accept_account_beacon_result", {
    ...scope, request_ref: beacon.native_request.request_ref, source_status: "timed_out",
  });
  assert.equal(failed.status, "timed_out");
  const unchanged = await ok(host, "beta_get_account_timeline", scope);
  assert.deepEqual(unchanged.timeline.rows, ready.timeline.rows);
});

test("normal account meeting preparation can opt into Timeline without waiting for it", { timeout: 30_000 }, async t => {
  const { host } = hostFor(t);
  const started = await ok(host, "beta_start_meeting_prep_account_brief", {
    account_name: ACCOUNT, include_account_timeline: true,
  });
  assert.equal(started.status, "in_progress");
  let value = started;
  for (let attempt = 0; attempt < 12 && value.status === "in_progress"; attempt += 1) {
    value = await ok(host, "beta_continue_meeting_prep_account_brief", {
      account_brief_ref: started.account_brief_ref, wait_seconds: 1,
    });
  }
  assert.notEqual(value.status, "in_progress");
  assert.match(value.account_brief_display.markdown, /Invented Orchard/);
  assert.ok(value.account_timeline?.account_timeline_ref);
  assert.equal(value.account_timeline.timeline.state, "pending");
  assert.equal(value.account_timeline.native_requests, undefined);
  const native = await ok(host, "beta_get_account_timeline", {
    account_timeline_ref: value.account_timeline.account_timeline_ref,
  });
  assert.deepEqual(native.native_requests.map(row => row.arguments.object_name), ["company", "activity_timeline"]);
  assert.equal(value.display_delivery_request.tool, "beta_get_meeting_prep_brief_display");
});

test("normal renewal can opt into standalone Timeline and keeps its baseline on source failure", { timeout: 30_000 }, async t => {
  const { host, temp } = hostFor(t);
  const created = await ok(host, "beta_create_authorized_journey_a_case", { language: "en" });
  const case_id = created.case_id;
  const queue = await ok(host, "beta_read_owned_cta_queue", { case_id });
  const [{ work_item_ref }] = queue.queue;
  const started = await ok(host, "beta_prepare_renewal_conversation_brief", {
    case_id, work_item_ref, include_account_timeline: true,
  });
  assert.equal(started.status, "collecting");
  assert.equal(started.native_connector_pilot, undefined);
  const timeline = started.account_timeline;
  assert.ok(timeline?.account_timeline_ref);
  assert.deepEqual(timeline.native_requests.map(row => row.arguments.object_name), ["company", "activity_timeline"]);

  const company = request(timeline, "get_object_metadata", "company");
  const failure = await ok(host, "beta_accept_account_timeline_result",
    timelineReceipt(timeline, company.request_ref, "sign_in_required"));
  assert.equal(failure.status, "unavailable");
  assert.deepEqual(failure.timeline.rows, []);
  const args = { case_id, renewal_conversation_run_id: started.renewal_conversation_run_id };
  let result;
  for (let attempt = 0; attempt < 12; attempt += 1) {
    result = await host.call("beta_continue_renewal_preparation", { ...args, wait_seconds: 1 });
    assert.equal(result.result.isError, false, JSON.stringify(result.value));
    if (result.value.status !== "collecting") break;
  }
  assert.equal(result.value.account_brief_read_state, "completed");
  assert.match(result.result.content[0].text, /Progress metric candidates/);
  const statePath = path.join(temp, "state", case_id + ".json");
  const recorded = fs.readFileSync(statePath, "utf8");
  assert.doesNotMatch(recorded, new RegExp([CRM_ID, COMPANY_ID, timeline.account_timeline_ref].join("|")));
  const stillUnavailable = await ok(host, "beta_get_account_timeline", { account_timeline_ref: timeline.account_timeline_ref });
  assert.deepEqual(stillUnavailable.timeline, failure.timeline);
  assert.equal(fs.readFileSync(statePath, "utf8"), recorded);
});

test("named outreach keeps the Timeline handoff bound to the same completed contact evidence", { timeout: 30_000 }, async t => {
  const host = startMultiRecipientHost();
  t.after(() => { host.stop(); host.cleanup(); });
  const created = await host.call("beta_create_authorized_journey_a_case", { language: "en" });
  assert.equal(created.isError, false, JSON.stringify(created));
  const case_id = created.case_id;
  const selection = await host.call("beta_register_selected_account", { case_id, account_name: ACCOUNT });
  assert.equal(selection.status, "selected", JSON.stringify(selection));
  const started = await host.call(selection.continuation_request.tool, {
    ...selection.continuation_request.arguments, include_account_timeline: true,
  });
  assert.equal(started.isError, false, JSON.stringify(started));
  const timeline = started.account_timeline;
  assert.ok(timeline?.account_timeline_ref);
  assert.deepEqual(timeline.native_requests.map(row => row.arguments.object_name), ["company", "activity_timeline"]);
  const initialVerification = host.record(case_id).journey_state.contexts.journey_a.contact_verification;

  const args = { case_id, contact_evidence_run_id: started.contact_evidence_run_id };
  let evidence;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    evidence = await host.call("beta_continue_journey_a_contact_evidence", args);
    assert.equal(evidence.isError, false, JSON.stringify(evidence));
    if (evidence.relationship_context_state === "completed") break;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  assert.equal(evidence.relationship_context_state, "completed");
  assert.equal(evidence.account_timeline.account_timeline_ref, timeline.account_timeline_ref);
  assert.equal(evidence.recommended_contacts.length, 2);
  assert.equal(evidence.completion_request.tool, "beta_complete_journey_a_contact_evidence");
  const completed = await host.call(evidence.completion_request.tool, evidence.completion_request.arguments);
  assert.equal(completed.isError, false, JSON.stringify(completed));
  assert.equal(completed.private_artifact_bound, false);
  const completedRecord = host.record(case_id);
  const verification = completedRecord.journey_state.contexts.journey_a.contact_verification;
  assert.notEqual(verification.checked_at, initialVerification.checked_at);
  assert.equal(verification.completed_evidence_digest, hash(started.contact_evidence_run_id));
  assert.doesNotMatch(JSON.stringify(completedRecord), new RegExp([CRM_ID, timeline.account_timeline_ref].join("|")));

  const request = { account_timeline_ref: timeline.account_timeline_ref };
  const queries = host.queryCount();
  const after = await host.call("beta_get_account_timeline", request);
  assert.equal(after.status, "pending");
  const [company] = after.native_requests;
  const crosswalk = await host.call("beta_accept_account_timeline_result", {
    ...request, request_ref: company.request_ref, source_status: "ok", result: meta("company", ["Gsid", "SfdcAccountId"]),
  });
  assert.equal(crosswalk.isError, false, JSON.stringify(crosswalk));
  const companyRead = crosswalk.native_requests.find(item => item.tool === "run_query");
  assert.deepEqual(companyRead.arguments.query.where[0].value, [CRM_ID]);
  assert.equal(host.queryCount(), queries);
  assert.deepEqual(host.record(case_id), completedRecord);

  const repeatedSelection = await host.call("beta_register_selected_account", { case_id, account_name: ACCOUNT });
  const newEvidence = await host.call(repeatedSelection.continuation_request.tool, repeatedSelection.continuation_request.arguments);
  assert.equal(newEvidence.isError, false, JSON.stringify(newEvidence));
  assert.equal(newEvidence.account_timeline, undefined);
  const stale = await host.call("beta_get_account_timeline", request);
  assert.equal(stale.isError, true);
  assert.equal(stale.code, "ACCOUNT_TIMELINE_SCOPE_CHANGED");
});

test("Outreach reuses the exact in-book meeting account while the account brief is still preparing", { timeout: 30_000 }, async t => {
  const host = startMultiRecipientHost();
  t.after(() => { host.stop(); host.cleanup(); });
  const hold = path.join(host.dir, "source-count.txt.hold-supporting-evidence");
  fs.writeFileSync(hold, "");

  const created = await host.call("beta_create_authorized_journey_a_case", { language: "en" });
  assert.equal(created.isError, false, JSON.stringify(created));
  const case_id = created.case_id;
  const started = await host.call("beta_start_meeting_prep_account_brief", { account_name: ACCOUNT });
  assert.equal(started.status, "in_progress", JSON.stringify(started));
  const account_brief_ref = started.account_brief_ref;
  let meeting = started;
  for (let attempt = 0; attempt < 6 && !meeting.outreach_account_selection; attempt += 1) {
    meeting = await host.call("beta_continue_meeting_prep_account_brief", { account_brief_ref, wait_seconds: 1 });
    assert.equal(meeting.isError, false, JSON.stringify(meeting));
  }
  assert.equal(meeting.status, "in_progress");
  assert.deepEqual(meeting.outreach_account_selection, {
    status: "verified", account_display_name: ACCOUNT, account_brief_ref,
  });
  assert.doesNotMatch(JSON.stringify(meeting.outreach_account_selection), new RegExp(CRM_ID));

  const queried = host.queryCount();
  const selectionArgs = { case_id, account_name: ACCOUNT, account_brief_ref };
  for (const invalid of [
    { ...selectionArgs, account_name: "Invented Other Account" },
    { ...selectionArgs, account_brief_ref: "aaaaaaaaaaaaaaaaaaaaaaaa" },
    { ...selectionArgs, account_runtime_id: CRM_ID, selection_origin: "handoff" },
  ]) {
    const rejection = await host.call("beta_register_selected_account", invalid);
    assert.equal(rejection.isError, true, JSON.stringify(rejection));
  }
  const runtimePath = path.join(host.dir, "runtime.json");
  const runtime = fs.readFileSync(runtimePath, "utf8");
  try {
    const foreign = JSON.parse(runtime);
    foreign.identity.subject = "invented-foreign-owner";
    fs.writeFileSync(runtimePath, JSON.stringify(foreign));
    const foreignCase = await host.call("beta_create_authorized_journey_a_case", { language: "en" });
    assert.equal(foreignCase.isError, false, JSON.stringify(foreignCase));
    const rejection = await host.call("beta_register_selected_account", { ...selectionArgs, case_id: foreignCase.case_id });
    assert.equal(rejection.isError, true, JSON.stringify(rejection));
  } finally {
    fs.writeFileSync(runtimePath, runtime);
  }
  const selection = await host.call("beta_register_selected_account", selectionArgs);
  assert.equal(selection.status, "selected", JSON.stringify(selection));
  assert.equal(selection.source_selection_reused, true);
  assert.equal(selection.account_display_name, ACCOUNT);
  assert.doesNotMatch(JSON.stringify(selection), new RegExp(CRM_ID));
  assert.equal(host.queryCount(), queried, "Account registration should reuse the verified meeting identity without a Snowflake lookup");

  const outreach = await host.call(selection.continuation_request.tool, {
    ...selection.continuation_request.arguments, include_account_timeline: true,
  });
  assert.equal(outreach.isError, false, JSON.stringify(outreach));
  assert.ok(outreach.contact_evidence_run_id);
  assert.equal(outreach.account_timeline.status, "pending");
  assert.deepEqual(outreach.account_timeline.native_requests.map(row => row.arguments.object_name), ["company", "activity_timeline"]);
  assert.equal(host.queryCount(), queried + 1, "Outreach should query only the selected account's contact snapshot at start");
  assert.doesNotMatch(JSON.stringify(host.record(case_id)), new RegExp([CRM_ID, account_brief_ref].join("|")));

  const continuationArgs = { case_id, contact_evidence_run_id: outreach.contact_evidence_run_id };
  const baseline = await host.call("beta_continue_journey_a_contact_evidence", continuationArgs);
  assert.equal(baseline.isError, false, JSON.stringify(baseline));
  assert.ok(baseline.brief);
  assert.equal(baseline.relationship_context_state, "managed_internally");
  assert.equal(baseline.account_timeline.timeline.state, "pending");

  const receiptHost = {
    async call(tool, args) {
      const value = await host.call(tool, args);
      return { result: { isError: value.isError }, value };
    },
  };
  const queriesBeforeTimeline = host.queryCount();
  const ready = await attachTimeline(receiptHost, outreach.account_timeline);
  const continued = await host.call("beta_continue_journey_a_contact_evidence", continuationArgs);
  assert.equal(continued.isError, false, JSON.stringify(continued));
  assert.equal(continued.relationship_context_state, "managed_internally");
  assert.deepEqual(continued.brief, baseline.brief);
  assert.equal(continued.account_timeline.account_timeline_ref, outreach.account_timeline.account_timeline_ref);
  assert.deepEqual(continued.account_timeline.timeline, ready.timeline);
  assert.equal(continued.account_timeline.native_requests, undefined);
  assert.equal(host.queryCount(), queriesBeforeTimeline);
  fs.unlinkSync(hold);
});

test("Daily Focus and Book of Business exclude automatic account connector handoffs", { timeout: 30_000 }, async t => {
  const host = startMultiRecipientHost(null, { loader: "./preinstall-synthetic-loader.mjs" });
  t.after(() => { host.stop(); host.cleanup(); });
  const daily = await host.call("beta_read_daily_focus_work_signals");
  assert.equal(daily.status, "ready", JSON.stringify(daily));
  assert.ok(daily.work_signals.length > 0);

  const started = await host.call("beta_start_book_of_business_summary", { dimensions: ["crm_region"] });
  assert.equal(started.status, "in_progress", JSON.stringify(started));
  let summary = started;
  for (let attempt = 0; attempt < 20 && summary.status === "in_progress"; attempt += 1) {
    summary = await host.call("beta_continue_book_of_business_read", {
      book_read_ref: started.book_read_ref, wait_seconds: 1,
    });
  }
  assert.equal(summary.status, "ready", JSON.stringify(summary));
  assert.equal(summary.summary.account_count, 2);

  for (const result of [daily, started, summary]) {
    assert.equal(result.account_timeline, undefined);
    assert.equal(result.native_requests, undefined);
    assert.equal(result.beacon_offer, undefined);
  }
});

test("an explicit single-account follow-up can reuse a verified reference in all three workflows", { timeout: 30_000 }, async t => {
  const { host, temp } = hostFor(t);
  const fields = ["Gsid", "Name", "SfdcAccountId", "Success_Owner_c__gc"];
  let state = await ok(host, "beta_start_named_account_pilot", { account_name: ACCOUNT, workflow: "daily_focus" });
  const named_account_ref = state.named_account_ref;
  const company = { Gsid: COMPANY_ID, Name: ACCOUNT, SfdcAccountId: CRM_ID,
    Success_Owner_c__gc: "00000000-0000-4000-8000-000000000002" };
  for (const result of [meta("company", fields), { result: true, data: [company] }, { result: true, data: [company] }]) {
    state = await ok(host, "beta_accept_named_account_pilot", {
      named_account_ref, request_ref: state.native_request.request_ref, result,
    });
  }
  assert.equal(state.status, "verified");
  assert.equal(state.same_salesforce_id && state.same_current_success_owner, true);
  for (const workflow of ["portfolio_analytics", "renewal_conversation_brief"]) {
    const reused = await ok(host, "beta_start_named_account_pilot", { account_name: ACCOUNT, workflow });
    assert.equal(reused.named_account_ref, named_account_ref);
    assert.equal(reused.native_request, undefined);
  }
  const timeline = await ok(host, "beta_start_account_timeline", { account_name: ACCOUNT, named_account_ref });
  assert.notEqual(timeline.status, "resolving_account");
  assert.ok(timeline.native_requests.length > 0);
  const { case_id } = await ok(host, "beta_create_authorized_journey_a_case", { language: "en" });
  const queue = await ok(host, "beta_read_owned_cta_queue", { case_id });
  const [{ work_item_ref }] = queue.queue;
  const renewal = await ok(host, "beta_prepare_renewal_conversation_brief", { case_id, work_item_ref, named_account_ref });
  assert.equal(renewal.account_identity_source, "verified_account_reused");
  const persisted = fs.readFileSync(path.join(temp, "state", case_id + ".json"), "utf8");
  for (const privateValue of [named_account_ref, CRM_ID, company.Success_Owner_c__gc]) {
    assert.equal(persisted.includes(privateValue), false);
  }
});
