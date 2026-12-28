// Domain policy only. These functions never read sources, send, schedule, or update a CTA.
const DAY_MS = 24 * 60 * 60 * 1000;
export const FIRST_CONTACT_SLA_DAYS = Object.freeze({ P0: 7, P1: 14 });
export const RENEWAL_SEQUENCE_DAYS = Object.freeze({
  P0: [1, 3, 6, 8], P1: [1, 3, 6, 10], P2: [1, 3, 6, 10, 12], P3: [1, 4, 8, 12],
});

function date(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.valueOf()) ? null : parsed;
}
function statusName(status) { return typeof status === "string" ? status.trim().toLowerCase() : ""; }
function isTerminal(status) { return /^(completed|closed\b)/.test(statusName(status)); }

export function ctaPriorityFrom(title) {
  return typeof title === "string" ? /^\s*(P[0-4])\s*:/i.exec(title)?.[1].toUpperCase() ?? null : null;
}

export function firstContactSlaState({ priority, status, deadline, now = new Date() }) {
  if (!statusName(status)) return "status_missing";
  if (statusName(status) !== "new") return "not_applicable";
  if (!FIRST_CONTACT_SLA_DAYS[priority]) return "no_action_window";
  const target = date(deadline);
  if (!target || Number.isNaN(now.valueOf())) return "missing_deadline";
  return target <= now ? "overdue" : "upcoming";
}

export function outcomeDeadlineState({ status, dueAt, now = new Date() }) {
  if (!statusName(status)) return "status_missing";
  if (isTerminal(status)) return "terminal";
  const target = date(dueAt);
  if (!target || Number.isNaN(now.valueOf())) return "missing_due_date";
  return target <= now ? "overdue" : "upcoming";
}

export function firstContactSlaLabel(state) {
  return ({ overdue: "Overdue", upcoming: "Within SLA", not_applicable: "Not applicable",
    no_action_window: "No SLA rule", missing_created_at: "Creation date missing",
    missing_deadline: "Not established", status_missing: "Status missing" })[state] || "Not established";
}
export function outcomeDeadlineLabel(state) {
  return ({ overdue: "Outcome overdue", upcoming: "Outcome pending", terminal: "Closed",
    missing_due_date: "Due date missing", status_missing: "Status missing" })[state] || "Not established";
}

export function ctaWorkTiming({ priority, status, createdAt, dueAt, now = new Date() }) {
  const created = date(createdAt);
  const windowDays = FIRST_CONTACT_SLA_DAYS[priority];
  const applies = statusName(status) === "new" && Boolean(windowDays);
  const actionDeadline = applies && created ? new Date(created.valueOf() + windowDays * DAY_MS).toISOString() : null;
  const actionState = applies && !created ? "missing_created_at"
    : firstContactSlaState({ priority, status, deadline: actionDeadline, now });
  const outcome = date(dueAt);
  return {
    actionDeadline, actionState,
    outcomeDeadline: outcome?.toISOString() || null,
    outcomeState: outcomeDeadlineState({ status, dueAt, now }),
    warnings: [
      ...(actionState === "missing_created_at" ? ["PRIORITY_CTA_CREATED_AT_MISSING"] : []),
      ...(!outcome && !isTerminal(status) ? ["CTA_OUTCOME_DUE_DATE_MISSING"] : []),
    ],
  };
}

export function ctaUnghostingGuidance(priority, {
  outcomeDueAt = null, calendarInviteSent = null, partnerScenario = "direct",
} = {}) {
  if (!["P0", "P1"].includes(priority)) return { status: "not_applicable", steps: [] };
  const steps = partnerScenario === "partner_unresponsive"
    ? ["ae_partner_warm_introduction"]
    : partnerScenario === "partner_approved_customer_silent"
      ? ["verify_account_team_context", "partner_contact_validation_and_warm_introduction"]
      : ["verify_contacts_usage_support_and_existing_meetings", "call_at_least_two_contacts",
        "leave_voicemail_and_email_if_unanswered", "ae_follow_up_or_join_existing_meeting"];
  if (partnerScenario === "direct") {
    if (calendarInviteSent === false) steps.push("one_calendar_invite_with_personalized_one_pager");
    else if (calendarInviteSent !== true) steps.push("verify_invite_history_before_any_calendar_invite");
  }
  if (priority === "P0") steps.push("manager_intervention");
  return {
    status: "reviewable_guidance", cadence_anchor: "first_actual_outreach",
    first_outreach_timestamp_required: true,
    start_after_initial_outreach_days: priority === "P0" ? 8 : 10,
    interval_days: null, complete_before: date(outcomeDueAt)?.toISOString() || null,
    completion_deadline_source: "CTA due date", missing_due_date_is_source_gap: true,
    maximum_calendar_invites: 1, p0_day_8_invite_counts_as_unghosting_invite: true,
    calendar_invite_action: calendarInviteSent === true ? "reuse_existing_invite"
      : calendarInviteSent === false ? "at_most_one_invite" : "verify_invite_history",
    partner_scenario: partnerScenario,
    pre_work: ["verify_contact_still_employed", "find_alternate_contacts", "check_active_product_usage",
      "review_unresolved_support_escalations", "audit_account_team_engagement", "check_existing_sales_meetings"],
    manager_intervention: priority === "P0" ? { channels: ["email", "phone", "LinkedIn"],
      offer_leadership_meeting: true, keep_csm_involved: true } : null,
    steps,
    meeting_state_rule: "An unanswered invitation remains Planned; an agreed meeting is In Progress.",
    communication_actions_require_csm_authorization: true,
  };
}
