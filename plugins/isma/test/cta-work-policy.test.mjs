import assert from "node:assert/strict";
import test from "node:test";
import { ctaPriorityFrom, ctaWorkTiming, ctaUnghostingGuidance,
  firstContactSlaState, outcomeDeadlineState } from "../mcp/cta-work-policy.mjs";
import { presentOwnedCtaQueue, renderOwnedCtaQueue, buildOwnedCtaQueueSql } from "../mcp/journey-a-cta-queue.mjs";
import { getRenewalSequenceGuidance } from "../mcp/renewal-sequence-guidance.mjs";
import { renewalCtaDeadlineStatus } from "../mcp/renewal-conversation-brief.mjs";

const now = new Date("2026-11-09T12:00:00Z");
function row({ status = "New", title = "P0: Invented adoption", created = "2026-10-01T12:00:00Z",
  due = "2026-11-20T12:00:00Z", id = "invented-cta" } = {}) {
  return { CTA_ID: id, ACCOUNT_ID: "invented-account", ACCOUNT_NAME: "Invented account",
    CTA_NAME: title, CTA_STATUS: status, CTA_CREATED_AT: created, CTA_DUE_AT: due,
    CTA_STATUS_IS_OPEN: true, CTA_DISPOSITION: "queue" };
}

test("first-contact SLA uses creation plus 7 or 14 days for every P0/P1 title", () => {
  for (const [title, priority, deadline] of [
    ["P0: Invented adoption", "P0", "2026-11-08T12:00:00.000Z"],
    [" p1 : Invented assessment", "P1", "2026-11-15T12:00:00.000Z"],
    ["P0: Non-Monthly Renewal (Partner)", "P0", "2026-11-08T12:00:00.000Z"],
  ]) {
    const item = presentOwnedCtaQueue([row({ title, created: "2026-11-01T12:00:00Z" })], now).queue[0];
    assert.equal(item.priority, priority);
    assert.equal(item.action_deadline, deadline);
    if (!title.includes("Renewal")) assert.deepEqual(item.sequence_days, []);
  }
  assert.equal(ctaPriorityFrom("An invented P0: mention"), null);
  assert.equal(ctaPriorityFrom("P10: Invented"), null);
});

test("only New carries a first-contact deadline even when the original target is long past", () => {
  for (const status of ["Planned", "In Progress", "Working", "Completed", "Closed Lost", "Closed No Action"]) {
    const timing = ctaWorkTiming({ priority: "P0", status,
      createdAt: "2026-10-01T12:00:00Z", dueAt: "2026-11-20T12:00:00Z", now });
    assert.equal(timing.actionDeadline, null, status);
    assert.equal(timing.actionState, "not_applicable", status);
    assert.equal(renewalCtaDeadlineStatus({ priority: "P0", status,
      action_deadline: "2026-10-08T12:00:00Z" }, now), "Not applicable", status);
  }
});

test("first-contact and outcome deadlines remain independent in the same queue row", () => {
  const item = presentOwnedCtaQueue([row()], now).queue[0];
  assert.equal(item.action_state, "overdue");
  assert.equal(item.outcome_state, "upcoming");
  assert.equal(item.outcome_deadline, "2026-11-20T12:00:00.000Z");
  const table = renderOwnedCtaQueue([item]);
  assert.match(table, /First-contact SLA \| Outcome due/);
  assert.match(table, /2026-10-08 \(Overdue\)/);
  assert.match(table, /2026-11-20 \(Outcome pending\)/);
  assert.doesNotMatch(table, /Due soon/);
});

test("Planned and In Progress can miss the outcome deadline without missing first contact", () => {
  for (const status of ["Planned", "In Progress"]) {
    const item = presentOwnedCtaQueue([row({ status, due: "2026-11-01T12:00:00Z" })], now).queue[0];
    assert.equal(item.action_state, "not_applicable");
    assert.equal(item.outcome_state, "overdue");
    const table = renderOwnedCtaQueue([item]);
    assert.match(table, /Not applicable \| 2026-11-01 \(Outcome overdue\)/);
    assert.doesNotMatch(table, /2026-10-08/);
  }
});

test("missing creation, due dates and status stay visible instead of becoming fabricated deadlines", () => {
  const item = presentOwnedCtaQueue([row({ created: null, due: null })], now).queue[0];
  assert.equal(item.action_state, "missing_created_at");
  assert.equal(item.outcome_state, "missing_due_date");
  assert.equal(item.outcome_deadline, null);
  assert.ok(item.warnings.includes("PRIORITY_CTA_CREATED_AT_MISSING"));
  assert.ok(item.warnings.includes("CTA_OUTCOME_DUE_DATE_MISSING"));
  assert.equal(firstContactSlaState({ priority: "P0", status: null, now }), "status_missing");
  const planned = presentOwnedCtaQueue([row({ status: "Planned", created: null })], now).queue[0];
  assert.equal(planned.action_state, "not_applicable");
  assert.ok(!planned.warnings.includes("PRIORITY_CTA_CREATED_AT_MISSING"));
});

test("terminal outcomes do not create overdue work and source due dates are not replaced with a 30-day guess", () => {
  const timing = ctaWorkTiming({ priority: "P0", status: "Completed",
    createdAt: "2026-01-01T00:00:00Z", dueAt: "2026-01-31T00:00:00Z", now });
  assert.equal(timing.outcomeState, "terminal");
  const item = presentOwnedCtaQueue([row({ due: "2027-01-04T12:00:00Z" })], now).queue[0];
  assert.equal(item.outcome_deadline, "2027-01-04T12:00:00.000Z");
});

test("the existing exact timestamp boundary is consistent between queue and renewal brief", () => {
  const deadline = now.toISOString();
  assert.equal(firstContactSlaState({ priority: "P0", status: "New", deadline, now }), "overdue");
  assert.equal(renewalCtaDeadlineStatus({ priority: "P0", status: "New", action_deadline: deadline }, now), "Overdue");
});

test("priority stays first; within a priority the active missed commitment ranks first", () => {
  const queue = presentOwnedCtaQueue([
    row({ id: "invented-p1", title: "P1: Invented adoption", due: "2026-10-01T00:00:00Z" }),
    row({ id: "invented-p0-new", created: "2026-11-08T12:00:00Z" }),
    row({ id: "invented-p0-planned", status: "Planned", due: "2026-11-01T00:00:00Z" }),
  ], now).queue;
  assert.deepEqual(queue.map((item) => [item.priority, item.cta_status]), [["P0", "Planned"], ["P0", "New"], ["P1", "New"]]);
});

test("source-side capping recognizes any leading priority title before limiting the queue", () => {
  const sql = buildOwnedCtaQueueSql();
  assert.match(sql, /REGEXP_LIKE\(cta.NAME, '\^\[\[:space:\]\]\*P0/);
  assert.equal(sql.includes("LIKE 'P0: NON-MONTHLY RENEWAL%'"), false);
  assert.ok(sql.indexOf("REGEXP_LIKE") < sql.indexOf("LIMIT 101"));
  assert.match(sql, /cta.DUE_DATE AS cta_due_at/);
});

test("Planned follow-up requires verified outreach history and uses the actual outcome due date", () => {
  const item = presentOwnedCtaQueue([row({ status: "Planned" })], now).queue[0];
  assert.equal(item.planned_follow_up.cadence_anchor, "first_actual_outreach");
  assert.equal(item.planned_follow_up.first_outreach_timestamp_required, true);
  assert.equal(item.planned_follow_up.complete_before, item.outcome_deadline);
  assert.equal(item.planned_follow_up.interval_days, null);
  assert.equal(item.planned_follow_up.calendar_invite_action, "verify_invite_history");
});

test("a P0 day-8 invitation satisfies unghosting and no second invite is planned", () => {
  const guidance = ctaUnghostingGuidance("P0", { calendarInviteSent: true, outcomeDueAt: "2026-11-20T12:00:00Z" });
  assert.equal(guidance.maximum_calendar_invites, 1);
  assert.equal(guidance.p0_day_8_invite_counts_as_unghosting_invite, true);
  assert.equal(guidance.calendar_invite_action, "reuse_existing_invite");
  assert.ok(!guidance.steps.some((step) => /calendar_invite|verify_invite/.test(step)));
  assert.ok(guidance.steps.includes("manager_intervention"));
});

test("unghosting has no fixed intervals, needs invite history, and preserves the P0-only manager step", () => {
  for (const [priority, trigger] of [["P0", 8], ["P1", 10]]) {
    const unknown = ctaUnghostingGuidance(priority);
    assert.equal(unknown.start_after_initial_outreach_days, trigger);
    assert.equal(unknown.interval_days, null);
    assert.equal(unknown.complete_before, null);
    assert.equal(unknown.calendar_invite_action, "verify_invite_history");
    assert.ok(!unknown.steps.includes("one_calendar_invite_with_personalized_one_pager"));
    const unsent = ctaUnghostingGuidance(priority, { calendarInviteSent: false });
    assert.equal(unsent.steps.filter((step) => step === "one_calendar_invite_with_personalized_one_pager").length, 1);
    assert.equal(unsent.steps.includes("manager_intervention"), priority === "P0");
  }
});

test("partner unghosting preserves its two distinct routes without adding a direct calendar invitation", () => {
  const unresponsive = ctaUnghostingGuidance("P0", { partnerScenario: "partner_unresponsive" });
  assert.deepEqual(unresponsive.steps, ["ae_partner_warm_introduction", "manager_intervention"]);
  const approved = ctaUnghostingGuidance("P1", { partnerScenario: "partner_approved_customer_silent" });
  assert.ok(approved.steps.includes("partner_contact_validation_and_warm_introduction"));
  assert.ok(!approved.steps.includes("manager_intervention"));
});

test("renewal sequence guidance states each clock and its unghosting completion rule", () => {
  const p0 = getRenewalSequenceGuidance("P0");
  assert.deepEqual(p0.sequence_days, [1, 3, 6, 8]);
  assert.equal(p0.action_window_applies_only_to_status, "New");
  assert.equal(p0.cadence_anchor, "first_actual_outreach");
  assert.equal(p0.unghosting.completion_deadline_source, "CTA due date");
  assert.equal(p0.unghosting.communication_actions_require_csm_authorization, true);
  assert.deepEqual(getRenewalSequenceGuidance("P1").sequence_days, [1, 3, 6, 10]);
});


test("unknown status cannot be presented as a confirmed overdue outcome", () => {
  assert.equal(outcomeDeadlineState({ status: null, dueAt: "2026-01-01T00:00:00Z", now }), "status_missing");
});
