import crypto from "node:crypto";
import { ctaPriorityFrom, ctaWorkTiming, ctaUnghostingGuidance, FIRST_CONTACT_SLA_DAYS } from "./cta-work-policy.mjs";
import { spawnSync } from "node:child_process";

import { BetaError } from "./core.mjs";
import { safeSnowflakeReadDiagnostics } from "./source-read-diagnostics.mjs";
import { createTemporarySnowflakeConfig } from "./credential-bridges.mjs";

const MAX_ROWS = 100;
const LAST_DATE = "9999-12-31T23:59:59.999Z";
const READ_TIMEOUT_MS = 25_000;

const POLICIES = {
  P0: { motion: "renewal_readiness", sequenceDays: [1, 3, 6, 8] },
  P1: { motion: "renewal_recovery", sequenceDays: [1, 3, 6, 10] },
  P2: { motion: "adoption_focused", sequenceDays: [1, 3, 6, 10, 12] },
  P3: { motion: "expansion_focused", sequenceDays: [1, 4, 8, 12] },
};

function isOpenCta(row) {
  return field(row, "CTA_STATUS_IS_OPEN") === true;
}

function field(row, name) {
  return row[name] ?? row[name.toLowerCase()] ?? null;
}

function opaqueRef(prefix, value) {
  return crypto.createHash("sha256").update(`${prefix}:${value}`).digest("hex");
}

function asDate(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  const result = new Date(value);
  return Number.isNaN(result.getTime()) ? null : result;
}

function iso(value) {
  const parsed = asDate(value);
  return parsed ? parsed.toISOString() : null;
}

function renewalPriorityFrom(title) {
  const matched = typeof title === "string" ? /^\s*(P[0-4])\s*:\s*Non-Monthly Renewal\b(.*)$/i.exec(title) : null;
  if (!matched) return { priority: null, partner: false };
  return { priority: matched[1].toUpperCase(), partner: /\(\s*Partner\s*\)\s*$/i.test(matched[2]) };
}

function interpretPriorityCta(title, createdAt, now, status, dueAt) {
  const renewal = renewalPriorityFrom(title);
  const priority = ctaPriorityFrom(title);
  const policy = renewal.priority ? POLICIES[priority] : null;
  const timing = ctaWorkTiming({priority, status, createdAt, dueAt, now});
  if (renewal.priority && !policy) timing.warnings.push("RENEWAL_PRIORITY_POLICY_NOT_DEFINED");
  return {
    priority, partner: renewal.partner, motion: policy?.motion ?? null,
    sequenceDays: policy?.sequenceDays ?? [], ...timing,
  };
}

export function interpretRenewalCta(title, createdAt, now = new Date(), status = "New") {
  if (!renewalPriorityFrom(title).priority) return {
    priority: null, partner: false, motion: null, actionDeadline: null,
    actionState: "not_priority_cta", sequenceDays: [], warnings: [],
  };
  const result = interpretPriorityCta(title, createdAt, now, status, null);
  const { priority, partner, motion, actionDeadline, actionState, sequenceDays } = result;
  return { priority, partner, motion, actionDeadline, actionState, sequenceDays,
    warnings: result.warnings.filter(code => code !== "CTA_OUTCOME_DUE_DATE_MISSING")
      .map(code => code === "PRIORITY_CTA_CREATED_AT_MISSING" ? "RENEWAL_PRIORITY_CREATED_AT_MISSING" : code) };
}

function priorityRank(priority) {
  return priority ? Number(priority.slice(1)) : 5;
}

// Both dates have already been normalized to UTC ISO timestamps.
export function firstDue(firstContact, outcome) {
  if (!firstContact) return outcome ?? null;
  return outcome && outcome < firstContact ? outcome : firstContact;
}

function displayDate(value) {
  // Queue dates are normalized once. Avoid reparsing these when formatting.
  if (typeof value === "string" && value.endsWith("Z") && value.length === 24) return value.slice(0, 10);
  const parsed = asDate(value);
  return parsed ? parsed.toISOString().slice(0, 10) : "—";
}

export function firstContactLabel(item) {
  if (item.action_deadline) {
    return displayDate(item.action_deadline) + (item.action_state === "overdue" ? " (overdue)" : " (upcoming)");
  }
  if (item.warnings?.includes("RENEWAL_PRIORITY_POLICY_NOT_DEFINED")) return "No action rule";
  return ({
    not_applicable: "Not applicable", status_missing: "Status missing",
    missing_created_at: "Creation date missing",
  })[item.action_state] || "No action deadline";
}

export function outcomeLabel(item) {
  if (!item.cta_due_at) return "Due date missing";
  if (item.outcome_state === "terminal") return displayDate(item.cta_due_at) + " (closed)";
  if (item.outcome_state === "status_missing") return displayDate(item.cta_due_at) + " (status missing)";
  return displayDate(item.cta_due_at) + (item.outcome_state === "overdue" ? " (overdue)" : " (upcoming)");
}

function markdownCell(value) {
  return String(value ?? "—").replaceAll("|", "\\|").replace(/\r?\n/g, " ");
}

/**
 * Produces the exact complete, bounded queue display for a general CTA request.
 * Keeping this presentation in the source layer prevents a caller from replacing
 * later priority groups with a prose summary or a newest-items preview.
 */
export function renderOwnedCtaQueue(items) {
  const groups = [
    ["P0", "P0"],
    ["P1", "P1"],
    ["P2", "P2"],
    ["P3", "P3"],
    ["P4", "P4"],
    ["Other open CTAs", null],
  ];
  const lines = [];
  for (const [heading, priority] of groups) {
    const rows = items.filter((item) => item.priority === priority);
    if (rows.length === 0) continue;
    lines.push(`### ${heading}`);
    lines.push("| Priority | Account | CTA | Status | Created | First-contact SLA | Outcome due |");
    lines.push("| --- | --- | --- | --- | --- | --- | --- |");
    for (const item of rows) {
      lines.push(`| ${markdownCell(item.priority || "Other")} | ${markdownCell(item.account_display_name)} | ${markdownCell(item.cta_title)} | ${markdownCell(item.cta_status)} | ${displayDate(item.created_at)} | ${firstContactLabel(item).replace("(overdue)", "(Overdue)").replace("(upcoming)", "(Within SLA)")} | ${outcomeLabel(item).replace("(overdue)", "(Outcome overdue)").replace("(upcoming)", "(Outcome pending)")} |`);
    }
  }
  return lines.join("\n").trim();
}

export function presentOwnedCtaQueue(rows, now = new Date()) {
  return buildQueue(rows, now);
}

function buildQueue(rows, now, selections = null) {
  const queue = [];
  const ownershipAlerts = [];
  for (const row of rows) {
    if (!isOpenCta(row)) continue;
    const ctaId = field(row, "CTA_ID");
    const accountId = field(row, "ACCOUNT_ID");
    const title = field(row, "CTA_NAME");
    const status = field(row, "CTA_STATUS");
    if (typeof ctaId !== "string" || typeof accountId !== "string" || typeof title !== "string" || typeof status !== "string") {
      throw new BetaError("CTA_QUEUE_RESPONSE_INVALID", "The CTA queue response was missing a required field.");
    }
    const policy = interpretPriorityCta(title, field(row, "CTA_CREATED_AT"), now, status, field(row, "CTA_DUE_AT"));
    const item = {
      work_item_ref: opaqueRef("cta", ctaId),
      account_ref: opaqueRef("account", accountId),
      account_display_name: field(row, "ACCOUNT_NAME") || "Unnamed account",
      cta_title: title,
      cta_status: status,
      created_at: iso(field(row, "CTA_CREATED_AT")),
      cta_due_at: policy.outcomeDeadline,
      outcome_deadline: policy.outcomeDeadline,
      planned_follow_up: status.trim().toLowerCase() === "planned"
        ? ctaUnghostingGuidance(policy.priority, { outcomeDueAt: policy.outcomeDeadline }) : null,
      outcome_state: policy.outcomeState,
      next_deadline: firstDue(policy.actionDeadline, policy.outcomeDeadline),
      priority: policy.priority,
      renewal_motion: policy.motion,
      partner_renewal: policy.partner,
      action_deadline: policy.actionDeadline,
      action_state: policy.actionState,
      sequence_days: policy.sequenceDays,
      warnings: policy.warnings,
    };
    const disposition = field(row, "CTA_DISPOSITION");
    if (selections) selections.push({ row, item, accountId, ctaId, disposition });
    if (disposition === "queue") {
      item.why_this_is_here = "You own this open CTA and the account is in your current book.";
      queue.push(item);
    } else if (disposition === "ownership_alert") {
      ownershipAlerts.push({
        ...item,
        warning: "You still own this open CTA, but the account is no longer in your book.",
      });
    } else {
      throw new BetaError("CTA_QUEUE_RESPONSE_INVALID", "The CTA queue response had an unknown ownership state.");
    }
  }
  queue.sort((left, right) => (
    priorityRank(left.priority) - priorityRank(right.priority)
    || (left.next_deadline ?? LAST_DATE).localeCompare(right.next_deadline ?? LAST_DATE)
    || left.work_item_ref.localeCompare(right.work_item_ref)
  ));
  const capped = rows.filter(row => field(row, "ROW_TYPE") !== "scope").length > MAX_ROWS;
  queue.forEach((item, index) => { item.priority_rank = index + 1; });
  return {
    queue,
    ownership_alerts: ownershipAlerts,
    source_limit_reached: capped,
    source_limit_warning: capped
      ? "More than 100 open owned CTAs matched. The queue is limited to the highest-priority 101 items; narrow the request before making a decision beyond those items."
      : null,
  };
}

// Bind the normalized references from this read only. Never hash a row twice,
// bind an excluded row, or let a duplicate reference select a different account.
function queueWithSelections(rows, now, dailyFocus = false) {
  const selections = [];
  const queue = buildQueue(rows, now, selections);
  const outreach = new Map(), meetingPrep = new Map(), seen = new Set();
  for (const {row, item, accountId, ctaId, disposition} of selections) {
    const ref = item.work_item_ref;
    if (seen.has(ref)) {
      outreach.delete(ref);
      meetingPrep.delete(ref);
      continue;
    }
    seen.add(ref);
    const selection = {
      accountId, ctaId, accountName: field(row, "ACCOUNT_NAME") || "Selected account",
      ownerId: field(row, "CTA_OWNER_ID") || null,
    };
    if (!dailyFocus) selection.monitorLink = field(row, "CTA_MONITOR_LINK");
    if (disposition === "queue") outreach.set(ref, selection);
    if (!dailyFocus && /^001[A-Za-z0-9]{12}(?:[A-Za-z0-9]{3})?$/.test(accountId)) {
      meetingPrep.set(ref, { ...selection, ctaDisposition: disposition, item });
    }
  }
  // The host retains these bindings in separate, expiring workflow state.
  Object.defineProperties(queue, {
    runtimeSelectionByWorkItem: { value: outreach, enumerable: false },
    runtimeMeetingPrepSelectionByWorkItem: { value: meetingPrep, enumerable: false },
  });
  return queue;
}

export function buildOwnedCtaScopeSql() {
  return `
SELECT COUNT(*) AS scope_count
FROM CLEANSED.GAINSIGHT.GAINSIGHT_USER_BCV
WHERE LOWER(EMAIL) = LOWER(CURRENT_USER())
`.trim();
}

export function buildOwnedCtaQueueSql(selection = null) {
  let selectedFilter = "";
  if (selection) {
    const { accountId, ctaId } = selection;
    if (!/^001[A-Za-z0-9]{12}(?:[A-Za-z0-9]{3})?$/.test(accountId || "")
      || !/^[A-Za-z0-9_-]{1,120}$/.test(ctaId || "")) {
      throw new BetaError("MEETING_PREP_CTA_SELECTION_REQUIRED", "Use the exact CTA selection returned by the owned queue.");
    }
    selectedFilter = "\n    AND company.SFDC_ACCOUNT_ID = '" + accountId + "' AND cta.GSID = '" + ctaId + "'";
  }
  return `
WITH authenticated_csm AS (
  SELECT GSID
  FROM CLEANSED.GAINSIGHT.GAINSIGHT_USER_BCV
  WHERE LOWER(EMAIL) = LOWER(CURRENT_USER())
), scope AS (
  SELECT COUNT(*) AS scope_count FROM authenticated_csm
), owned_open_ctas AS (
  SELECT
    cta.GSID AS cta_id,
    cta.OWNER_ID AS cta_owner_id,
    company.SFDC_ACCOUNT_ID AS account_id,
    company.NAME AS account_name,
    cta.NAME AS cta_name,
    cta.CREATED_DATE AS cta_created_at,
    cta.DUE_DATE AS cta_due_at,
    cta.MONITOR_LINK_GC AS cta_monitor_link,
    status_pl.NAME AS cta_status,
    status_pl.IS_OPEN_STATUS AS cta_status_is_open,
    CASE WHEN company.SUCCESS_OWNER_C_GC = authenticated_csm.GSID THEN 'queue' ELSE 'ownership_alert' END AS cta_disposition
  FROM CLEANSED.GAINSIGHT.GAINSIGHT_CALL_TO_ACTION_BCV AS cta
  JOIN authenticated_csm ON cta.OWNER_ID = authenticated_csm.GSID
  CROSS JOIN scope
  JOIN CLEANSED.GAINSIGHT.GAINSIGHT_COMPANY_BCV AS company ON cta.COMPANY_ID = company.GSID
  JOIN CLEANSED.GAINSIGHT.GAINSIGHT_DA_PICKLIST_BCV AS status_pl
    ON cta.STATUS_ID = status_pl.GSID
    AND status_pl.CATEGORY = 'CTA_STATUS'
    AND status_pl.VALID_TO_TIMESTAMP >= '9999-01-01'::TIMESTAMP
  WHERE cta.VALID_TO_TIMESTAMP >= '9999-01-01'::TIMESTAMP
    AND scope.scope_count = 1
    AND status_pl.IS_OPEN_STATUS = TRUE${selectedFilter}
  ORDER BY
    CASE
      WHEN REGEXP_LIKE(cta.NAME, '^[[:space:]]*P0[[:space:]]*:.*', 'i') THEN 0
      WHEN REGEXP_LIKE(cta.NAME, '^[[:space:]]*P1[[:space:]]*:.*', 'i') THEN 1
      WHEN REGEXP_LIKE(cta.NAME, '^[[:space:]]*P2[[:space:]]*:.*', 'i') THEN 2
      WHEN REGEXP_LIKE(cta.NAME, '^[[:space:]]*P3[[:space:]]*:.*', 'i') THEN 3
      WHEN REGEXP_LIKE(cta.NAME, '^[[:space:]]*P4[[:space:]]*:.*', 'i') THEN 4
      ELSE 5
    END,
    LEAST_IGNORE_NULLS(cta.DUE_DATE::TIMESTAMP_NTZ, CASE WHEN LOWER(TRIM(status_pl.NAME)) = 'new' THEN CASE
      WHEN REGEXP_LIKE(cta.NAME, '^[[:space:]]*P0[[:space:]]*:.*', 'i') THEN DATEADD(day, ${FIRST_CONTACT_SLA_DAYS.P0}, cta.CREATED_DATE)
      WHEN REGEXP_LIKE(cta.NAME, '^[[:space:]]*P1[[:space:]]*:.*', 'i') THEN DATEADD(day, ${FIRST_CONTACT_SLA_DAYS.P1}, cta.CREATED_DATE)
    END END) ASC NULLS LAST,
    cta.GSID
  LIMIT ${selection ? 2 : MAX_ROWS + 1}
)
SELECT 'scope' AS row_type, scope.scope_count,
  NULL::STRING AS cta_id, NULL::STRING AS cta_owner_id, NULL::STRING AS account_id, NULL::STRING AS account_name,
  NULL::STRING AS cta_name, NULL::TIMESTAMP_NTZ AS cta_created_at,
  NULL::TIMESTAMP_NTZ AS cta_due_at, NULL::STRING AS cta_monitor_link,
  NULL::STRING AS cta_status, NULL::BOOLEAN AS cta_status_is_open,
  NULL::STRING AS cta_disposition
FROM scope
UNION ALL
SELECT 'cta' AS row_type, 1 AS scope_count,
  cta.cta_id, cta.cta_owner_id, cta.account_id, cta.account_name, cta.cta_name, cta.cta_created_at, cta.cta_due_at,
  cta.cta_monitor_link, cta.cta_status, cta.cta_status_is_open, cta.cta_disposition
FROM owned_open_ctas AS cta
`.trim();
}

export async function readOwnedMeetingPrepCtaWithSession({ session, selection, now = new Date() }) {
  if (!selection) throw new BetaError("MEETING_PREP_CTA_SELECTION_REQUIRED", "Use the exact CTA selection returned by the owned queue.");
  const rows = await session.query(buildOwnedCtaQueueSql(selection), { timeoutMs: READ_TIMEOUT_MS });
  const scope = rows?.find(row => field(row, "ROW_TYPE") === "scope");
  const matches = rows?.filter(row => field(row, "ROW_TYPE") === "cta") || [];
  const [match] = matches;
  if (!scope || Number(field(scope, "SCOPE_COUNT")) !== 1 || matches.length !== 1 || !isOpenCta(match)
    || field(match, "CTA_ID") !== selection.ctaId || field(match, "ACCOUNT_ID") !== selection.accountId) {
    throw new BetaError("MEETING_PREP_CTA_SCOPE_CHANGED", "The selected CTA is no longer uniquely open under your ownership for this account.");
  }
  const queue = presentOwnedCtaQueue(rows, now);
  const item = queue.queue[0] || queue.ownership_alerts[0];
  return {
    priority: item.priority, title: item.cta_title, status: item.cta_status,
    created_at: item.created_at, due_at: item.cta_due_at,
    action_deadline: item.cta_status === "New" ? item.action_deadline : null,
    urgency: item.cta_status === "New" ? item.action_state : "Not applicable",
    monitor_link: field(match, "CTA_MONITOR_LINK"),
    disposition: field(match, "CTA_DISPOSITION"),
  };
}

function parseRows(stdout) {
  try {
    const parsed = JSON.parse(stdout);
    if (Array.isArray(parsed)) return parsed;
    if (Array.isArray(parsed?.data)) return parsed.data;
    if (Array.isArray(parsed?.rows)) return parsed.rows;
  } catch (_error) {
    // The public error below deliberately does not echo a source response.
  }
  throw new BetaError("CTA_QUEUE_RESPONSE_INVALID", "The CTA queue response could not be read safely.");
}

export function readOwnedCtaQueue({ connectionName = "zdp-global", runner = spawnSync, now = new Date() } = {}) {
  // The Snowflake CLI receives a temporary copy of the user's connection
  // settings with file logs disabled. It is cleared after every read attempt.
  const temporary = createTemporarySnowflakeConfig();
  try {
    const result = runner(
      "snow",
      ["--config-file", temporary.configPath, "sql", "-c", connectionName, "-q", buildOwnedCtaQueueSql(), "--format", "json"],
      { encoding: "utf8", timeout: READ_TIMEOUT_MS, env: temporary.env },
    );
    if (result.error?.code === "ETIMEDOUT") {
      throw new BetaError("CTA_QUEUE_READ_TIMEOUT", "The CTA queue did not return within 25 seconds. Nothing was saved. Try again.");
    }
    if (result.error || result.status !== 0) {
      throw new BetaError("CTA_QUEUE_READ_FAILED", "The CTA queue could not be read. Check the existing Snowflake connection and try again.");
    }
    const ctaRows = parseRows(result.stdout);
    const scope = ctaRows.find((row) => field(row, "ROW_TYPE") === "scope");
    if (!scope || Number(field(scope, "SCOPE_COUNT")) !== 1) {
      throw new BetaError("CTA_QUEUE_SCOPE_UNAVAILABLE", "The signed-in Snowflake user does not map to one CSM profile, so no CTA queue was shown.");
    }
    const queue = queueWithSelections(ctaRows, now);
    queue.display_table = renderOwnedCtaQueue(queue.queue);
    queue.read_deadline_seconds = READ_TIMEOUT_MS / 1000;
    queue.source = "Gainsight CTA queue and current account ownership";
    queue.read_at = now.toISOString();
    return queue;
  } finally {
    temporary.cleanup();
  }
}

/** Uses the one temporary authenticated session created for the active case. */
export async function readOwnedCtaQueueWithSession({ session, now = new Date(), dailyFocus = false } = {}) {
  const startedAt = Date.now();
  let workerStart = null;
  let ctaRows;
  try {
    ctaRows = await session.query(buildOwnedCtaQueueSql(), {
      timeoutMs: READ_TIMEOUT_MS,
      onStarted: (event) => { workerStart = event; },
    });
    const scope = ctaRows.find((row) => field(row, "ROW_TYPE") === "scope");
    if (!scope || Number(field(scope, "SCOPE_COUNT")) !== 1) {
      throw new BetaError("CTA_QUEUE_SCOPE_UNAVAILABLE", "The signed-in Snowflake user does not map to one CSM profile, so no CTA queue was shown.");
    }
  } catch (error) {
    const diagnostic = {
      failed_stage: "owned_cta_scope_and_rows",
      elapsed_ms: Date.now() - startedAt,
      statement_started: workerStart != null || error?.details?.statement_started === true,
      worker_queue_wait_ms: workerStart?.queue_wait_ms ?? null,
      ...safeSnowflakeReadDiagnostics(error),
    };
    if (error instanceof BetaError && error.code === "SNOWFLAKE_SESSION_TIMEOUT") {
      throw new BetaError("CTA_QUEUE_READ_TIMEOUT", "The CTA queue did not return within 25 seconds. Nothing was saved. Try again.", diagnostic);
    }
    if (error instanceof BetaError && ["SNOWFLAKE_SESSION_START_TIMEOUT", "SNOWFLAKE_SIGN_IN_REQUIRED"].includes(error.code)) {
      throw new BetaError("SNOWFLAKE_SIGN_IN_REQUIRED", "Snowflake/ZDP did not start this read. Complete browser sign-in, then try again.", diagnostic);
    }
    if (error instanceof BetaError && error.code === "CTA_QUEUE_SCOPE_UNAVAILABLE") throw error;
    throw new BetaError("CTA_QUEUE_READ_FAILED", "The CTA queue could not be read. Check the existing Snowflake connection and try again.", diagnostic);
  }
  const queue = queueWithSelections(ctaRows, now, dailyFocus);
  if (!dailyFocus) queue.display_table = renderOwnedCtaQueue(queue.queue);
  queue.read_deadline_seconds = READ_TIMEOUT_MS / 1000;
  queue.source = "Gainsight CTA queue and current account ownership";
  queue.read_at = now.toISOString();
  queue.source_durations_ms = { gainsight_cta_queue: Date.now() - startedAt, worker_queue_wait_ms: workerStart?.queue_wait_ms ?? null };
  return queue;
}

export const CTA_QUEUE_READ_TIMEOUT_MS = READ_TIMEOUT_MS;
