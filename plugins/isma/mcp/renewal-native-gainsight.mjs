import { randomUUID } from "node:crypto";

import { BetaError } from "./core.mjs";

const DELIVERY_BUDGET_MS = 25_000;
export const GAINSIGHT_RESULT_TTL_MS = 15 * 60_000;
const TIMELINE_LOOKBACK_MS = 90 * 24 * 60 * 60_000;
const TIMELINE_DISPLAY_LIMIT = 10;
const TIMELINE_TYPES = new Set([
  "Call", "Email", "Gong Meeting", "Meeting", "Milestone", "Note", "Scaled Engagement", "Task", "Update",
]);
const GSID = /^[A-Za-z0-9-]{36}$/;
const SFDC_ID = /^001[A-Za-z0-9]{12}(?:[A-Za-z0-9]{3})?$/;
const NATIVE_FAILURES = {
  unavailable: "The Gainsight read was unavailable.",
  sign_in_required: "Gainsight requires sign-in.",
  not_authorized: "Gainsight access was unavailable for this read.",
  timed_out: "The Gainsight read timed out.",
  not_started: "The Gainsight read could not start.",
};
const SCOPE_MISMATCH = "Gainsight did not verify the selected renewal scope.";
function metadataGap(object, fields, required) {
  // Report only our fixed schema requirements, never raw provider fields or records.
  const missing = required.filter(name => !fields?.has(name.toLowerCase()));
  return "Could not verify Gainsight " + object + " metadata for " + missing.join(", ") + ".";
}
const TIMELINE_FIELDS_OUTSIDE_SCOPE = "Gainsight Timeline returned fields outside the allowed date-and-type scope.";
const NOT_READY = "Gainsight is still pending. You can request a Timeline recheck.";

function invalidResult() {
  return new BetaError("RENEWAL_GAINSIGHT_RESULT_INVALID", "Use the actual structured Gainsight tool result.");
}

export function parseNativeResult(value) {
  if (value?.isError === true) return { result: false };
  if (value?.structuredContent) return parseNativeResult(value.structuredContent);
  if (Array.isArray(value?.content)) {
    const blocks = value.content.filter((block) => block?.type === "text");
    if (blocks.length !== 1 || typeof blocks[0].text !== "string") throw invalidResult();
    let data;
    try {
      data = JSON.parse(blocks[0].text);
    } catch {
      throw invalidResult();
    }
    return parseNativeResult(data);
  }
  if (!value || typeof value !== "object" || typeof value.result !== "boolean") throw invalidResult();
  return value;
}

function unpackMetadataFields(table) {
  if (Array.isArray(table)) return table;
  if (!Array.isArray(table?._cols) || !Array.isArray(table.rows)) return [];
  // Gainsight elides trailing optional metadata cells for non-lookup fields.
  // Read only a declared, unambiguous name column. Never guess from a label.
  const indexes = table._cols.flatMap((name, index) => name === "fieldName" || name === "f" ? [index] : []);
  if (indexes.length !== 1) return [];
  const [fieldColumn] = indexes;
  return table.rows.filter((row) => Array.isArray(row) && fieldColumn < row.length && row.length <= table._cols.length)
    .map((row) => ({ fieldName: row[fieldColumn] }));
}

export function availableFields(result, objectName) {
  const metadata = result.data?.[objectName];
  if (!metadata) return null;
  const fields = new Map();
  for (const field of [...unpackMetadataFields(metadata.fields), ...unpackMetadataFields(metadata.allFields)]) {
    const name = field?.fieldName ?? field?.f;
    if (typeof name === "string" && /^[A-Za-z][A-Za-z0-9_]*$/.test(name)) {
      fields.set(name.toLowerCase(), name);
    }
  }
  return fields;
}

export function fieldNames(fields, names) {
  if (!fields) return null;
  const actual = names.map((name) => fields.get(name.toLowerCase()));
  return actual.every(Boolean) ? actual : null;
}

export function recordsOf(result) {
  const records = Array.isArray(result.data) ? result.data : result.data?.records;
  if (!Array.isArray(records) || records.some((row) => !row || typeof row !== "object" || Array.isArray(row))) {
    throw invalidResult();
  }
  return records;
}

export function wasLimited(result, count) {
  return [result.count, result.recordCount, result.totalCount, result.total_count, result.pagination?.total_records]
    .some((total) => Number.isInteger(total) && total > count)
    || Boolean(result.next_page_token || result.nextPageToken || result.has_more || result.truncated
      || result.pagination?.has_more || result.pagination?.next_page_token)
    || /(?:limit(?:ed)?|truncat|capped|top\s+\d+|showing\s+\d+|semantic (?:narrow|rank))/i.test(result.note ?? "");
}

function enqueue(pilot, step, tool, args) {
  const request = { request_ref: randomUUID(), provider: "gainsight", tool, arguments: args };
  pilot.requests.set(request.request_ref, { step, request });
}

function enqueueMetadata(pilot, objectName) {
  enqueue(pilot, objectName, "get_object_metadata", { object_name: objectName });
}

function markUnavailable(pilot, step, state, reason) {
  if (step === "company" || step === "company_crosswalk") {
    pilot.companyUnavailable = true;
    pilot.timeline = { state, reason, rows: [] };
    if (pilot.cta.state !== "not_requested") pilot.cta = { state, reason, fields: [] };
  } else if (step === "activity_timeline" || step === "timeline") {
    pilot.timeline = { state, reason, rows: [] };
  } else {
    pilot.cta = { state, reason, fields: [] };
  }
}

function enqueueCompany(pilot, fields) {
  const required = ["Gsid", "SfdcAccountId"];
  const names = fieldNames(fields, required);
  if (!names) {
    markUnavailable(pilot, "company", "unavailable", metadataGap("company", fields, required));
    return;
  }
  const [gsid, sfdc] = names;
  pilot.companyFields = { gsid, sfdc };
  enqueue(pilot, "company_crosswalk", "run_query", {
    query: {
      object_name: "company",
      select: names,
      where: [{ name: sfdc, operator: "EQ", value: [pilot.accountId], alias: "A" }],
      where_filter_expression: "A",
      limit: 2,
    },
  });
}

function enqueueDependentReads(pilot, now) {
  if (!pilot.companyId || now >= pilot.expiresAt) return;
  if (pilot.timelineFields && pilot.timeline.state === "pending" && !pilot.timelineRequested) {
    const [company, date, type, id] = pilot.timelineFields;
    const timeRange = [pilot.from, pilot.through];
    enqueue(pilot, "timeline", "fetch_timeline_activity_list", {
      contextual_user_query: "Recent Timeline activity for the selected account",
      select: [id, company, date, type],
      where: {
        conditions: [
          { fieldName: company, operator: "EQ", value: [pilot.companyId], alias: "A" },
          { fieldName: date, operator: "BTW", value: timeRange, alias: "B" },
        ],
        expression: "A AND B",
      },
    });
    pilot.timelineRequested = true;
  }
  if (pilot.ctaFields && pilot.cta.state === "pending" && !pilot.ctaRequested && !pilot.timelineOnly) {
    const [id, title] = pilot.ctaFields;
    enqueue(pilot, "cta", "fetch_cta_list", {
      select: [title],
      where: {
        conditions: [{ fieldName: id, operator: "EQ", value: [pilot.ctaId], alias: "A" }],
        expression: "A",
      },
    });
    pilot.ctaRequested = true;
  }
}

function timelineDay(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z)?$/.test(value)) return null;
  const instant = Date.parse(value);
  const day = value.slice(0, 10);
  return Number.isFinite(instant) && new Date(instant).toISOString().slice(0, 10) === day ? day : null;
}

function timelineResult(pilot, result, now) {
  const records = recordsOf(result);
  const allowedFields = new Set(pilot.timelineFields);
  const [company, date, type, id] = pilot.timelineFields;
  if (records.some((row) => Object.keys(row).some((key) => !allowedFields.has(key)))) {
    return { state: "unavailable", reason: TIMELINE_FIELDS_OUTSIDE_SCOPE, rows: [] };
  }
  if (records.some((row) => row[company] !== pilot.companyId)) {
    return { state: "unavailable", reason: SCOPE_MISMATCH, rows: [] };
  }
  const valid = records.filter((row) => {
    const day = timelineDay(row[date]);
    return GSID.test(row[id] ?? "") && day && day >= pilot.from && day <= pilot.through
      && typeof row[type] === "string" && Boolean(row[type].trim());
  });
  const distinct = new Map(valid.map((row) => [row[id], row]));
  const rows = [...distinct.values()].sort((first, second) => Date.parse(second[date]) - Date.parse(first[date]))
    .slice(0, TIMELINE_DISPLAY_LIMIT)
    .map((row) => ({
      date: row[date].slice(0, 10),
      type: TIMELINE_TYPES.has(row[type]) ? row[type] : "Other recorded activity",
    }));
  const limited = wasLimited(result, records.length) || distinct.size > TIMELINE_DISPLAY_LIMIT;
  const partial = limited || valid.length !== records.length || distinct.size !== valid.length;
  return {
    state: partial ? "partial" : rows.length ? "ready" : "empty",
    rows,
    ...(partial ? { reason: limited
      ? "Gainsight Timeline results are limited. Additional activity may exist."
      : "Some Gainsight activities could not be verified and were omitted." } : {}),
    ...(now >= pilot.deliveryDeadline ? { late: true } : {}),
  };
}

function compareField(field, previous, current) {
  return {
    field,
    state: previous == null || current == null ? "missing" : previous === current ? "match" : "different",
  };
}

function normalizeText(value) {
  return typeof value === "string" && value.trim() ? value.trim().replace(/\s+/g, " ").toLowerCase() : null;
}

function compareDueDate(previous, current) {
  const field = "outcome_due_date";
  if (typeof previous !== "string" || typeof current !== "string") return compareField(field, null, null);
  const previousDate = Date.parse(previous);
  const currentDate = Date.parse(current);
  if (!Number.isFinite(previousDate) || !Number.isFinite(currentDate)) return compareField(field, null, null);
  if (/^\d{4}-\d{2}-\d{2}$/.test(previous) || /^\d{4}-\d{2}-\d{2}$/.test(current)) {
    return {
      ...compareField(field, new Date(previousDate).toISOString().slice(0, 10), new Date(currentDate).toISOString().slice(0, 10)),
      precision: "calendar_date",
    };
  }
  return compareField(field, previousDate, currentDate);
}

function ctaResult(pilot, result, now) {
  const records = recordsOf(result);
  const [id, title, company, owner, closed, due] = pilot.ctaFields;
  if (records.length !== 1 || wasLimited(result, records.length) || records[0][id] !== pilot.ctaId
      || records[0][company] !== pilot.companyId) {
    return { state: "unavailable", reason: SCOPE_MISMATCH, fields: [] };
  }
  const row = records[0];
  const baseline = pilot.baseline;
  const priority = normalizeText(row[title])?.match(/^p[0-4]\b/)?.[0] ?? null;
  const fields = [
    compareField("title", normalizeText(baseline.title), normalizeText(row[title])),
    compareField("status", normalizeText(baseline.status), normalizeText(row["StatusId__gr.Name"] ?? row.StatusId__gr?.Name)),
    compareField("priority", normalizeText(baseline.priority), priority),
    compareField("open", baseline.isOpen ?? true, typeof row[closed] === "boolean" ? !row[closed] : null),
    compareField("owner", GSID.test(baseline.ownerId ?? "") ? baseline.ownerId : null,
      GSID.test(row[owner] ?? "") ? row[owner] : null),
    compareDueDate(baseline.dueAt, row[due]),
  ];
  return {
    state: fields.some((entry) => entry.state === "different") ? "different"
      : fields.some((entry) => entry.state === "missing") ? "partial" : "match",
    fields,
    ...(Number.isFinite(Date.parse(baseline.asOf)) ? { baseline_as_of: new Date(baseline.asOf).toISOString() } : {}),
    observed_at: new Date(now).toISOString(),
    ...(now >= pilot.deliveryDeadline ? { late: true } : {}),
  };
}

function compatibleSalesforceId(first, second) {
  if (!SFDC_ID.test(first ?? "") || !SFDC_ID.test(second ?? "")) return false;
  if (first.length === second.length) return first === second;
  const [short, long] = first.length === 15 ? [first, second] : [second, first];
  if (!long.startsWith(short)) return false;
  // Salesforce appends a case mask for each five-character group of the short ID.
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ012345";
  let suffix = "";
  for (let offset = 0; offset < short.length; offset += 5) {
    let mask = 0;
    for (let index = 0; index < 5; index += 1) {
      if (/[A-Z]/.test(short[offset + index])) mask |= 1 << index;
    }
    suffix += alphabet[mask];
  }
  return long === short + suffix;
}

function applyResult(pilot, step, result, now) {
  if (step === "company") {
    enqueueCompany(pilot, availableFields(result, step));
  } else if (step === "company_crosswalk") {
    const rows = recordsOf(result);
    const { gsid, sfdc } = pilot.companyFields;
    if (rows.length !== 1 || wasLimited(result, rows.length) || !GSID.test(rows[0][gsid] ?? "")
        || !compatibleSalesforceId(rows[0][sfdc], pilot.accountId)) {
      markUnavailable(pilot, step, "unavailable", SCOPE_MISMATCH);
    } else {
      pilot.companyId = rows[0][gsid];
    }
  } else if (step === "activity_timeline") {
    const fields = availableFields(result, step);
    const required = ["GsCompanyId", "ActivityDate", "TypeName", "Gsid"];
    pilot.timelineFields = fieldNames(fields, required);
    if (!pilot.timelineFields) markUnavailable(pilot, step, "unavailable", metadataGap("Timeline", fields, required));
  } else if (step === "call_to_action") {
    const fields = availableFields(result, step);
    const required = fieldNames(fields, ["Gsid", "Name", "CompanyId"]);
    if (required) {
      pilot.ctaFields = [...required, fields.get("ownerid"), fields.get("isclosed"), fields.get("duedate")];
    } else {
      markUnavailable(pilot, step, "unavailable", metadataGap("CTA", fields, ["Gsid", "Name", "CompanyId"]));
    }
  } else if (step === "timeline") {
    pilot.timeline = timelineResult(pilot, result, now);
  } else {
    pilot.cta = ctaResult(pilot, result, now);
  }
  enqueueDependentReads(pilot, now);
}

export function createRenewalGainsightPilot({ accountId, ctaId, accountName, baseline = {}, timelineOnly = false, startedAt = Date.now() }) {
  const start = new Date(startedAt).getTime();
  const ctaRequired = !timelineOnly || ctaId != null;
  if (!SFDC_ID.test(accountId ?? "") || (ctaRequired && !GSID.test(ctaId ?? ""))
      || !normalizeText(accountName) || !Number.isFinite(start) || typeof timelineOnly !== "boolean") {
    throw new BetaError("RENEWAL_GAINSIGHT_SCOPE_INVALID", timelineOnly
      ? "Gainsight Timeline requires the exact verified account."
      : "Gainsight enrichment requires the exact selected renewal account and CTA.");
  }
  const pilot = {
    accountId, ctaId, accountName, timelineOnly,
    baseline: {
      title: baseline.title, status: baseline.status, priority: baseline.priority,
      dueAt: baseline.dueAt, ownerId: baseline.ownerId, asOf: baseline.asOf, isOpen: baseline.isOpen,
    },
    deliveryDeadline: start + DELIVERY_BUDGET_MS,
    expiresAt: start + GAINSIGHT_RESULT_TTL_MS,
    from: new Date(start - TIMELINE_LOOKBACK_MS).toISOString().slice(0, 10),
    through: new Date(start).toISOString().slice(0, 10),
    requests: new Map(),
    accepted: new Set(),
    timeline: { state: "pending", rows: [] },
    cta: { state: timelineOnly ? "not_requested" : "pending", fields: [] },
  };
  enqueueMetadata(pilot, "company");
  enqueueMetadata(pilot, "activity_timeline");
  if (!timelineOnly) enqueueMetadata(pilot, "call_to_action");
  return pilot;
}

function isTimelineStep(step) {
  return ["company", "company_crosswalk", "activity_timeline", "timeline"].includes(step);
}

export function renewalGainsightPilotStatus(pilot, now = Date.now()) {
  const projected = (value) => now >= pilot.deliveryDeadline && value.state === "pending"
    ? { ...value, late: true, reason: NOT_READY }
    : value;
  const nativeRequests = now < pilot.expiresAt && !pilot.companyUnavailable
    ? [...pilot.requests.values()].filter(({ step }) => !pilot.timelineOnly || isTimelineStep(step))
      .map(({ request }) => request)
    : [];
  return structuredClone({
    native_requests: nativeRequests,
    timeline: projected(pilot.timeline),
    cta_comparison: projected(pilot.cta),
  });
}

export function acceptRenewalGainsightResult(pilot, { request_ref, source_status, result }, now = Date.now()) {
  if (now >= pilot.expiresAt || pilot.accepted.has(request_ref) || !pilot.requests.has(request_ref)) {
    throw new BetaError("RENEWAL_GAINSIGHT_RECEIPT_INVALID", "Use a current, unused Gainsight request for this renewal.");
  }
  const { step } = pilot.requests.get(request_ref);
  if (source_status === "ok") {
    const response = parseNativeResult(result);
    if (response.result) {
      if (!pilot.companyUnavailable) applyResult(pilot, step, response, now);
    } else if (!pilot.companyUnavailable) {
      markUnavailable(pilot, step, "unavailable", NATIVE_FAILURES.unavailable);
    }
  } else if (Object.hasOwn(NATIVE_FAILURES, source_status)) {
    if (!pilot.companyUnavailable) {
      markUnavailable(pilot, step, source_status === "timed_out" ? "timed_out" : "unavailable", NATIVE_FAILURES[source_status]);
    }
  } else {
    throw invalidResult();
  }
  pilot.requests.delete(request_ref);
  pilot.accepted.add(request_ref);
  return renewalGainsightPilotStatus(pilot, now);
}

export function recheckRenewalGainsightTimeline(pilot, now = Date.now()) {
  if (now >= pilot.expiresAt) {
    throw new BetaError("RENEWAL_GAINSIGHT_RECEIPT_INVALID", "Use the current renewal before checking Gainsight Timeline.");
  }
  if (["ready", "empty", "partial"].includes(pilot.timeline.state)) {
    return { ...renewalGainsightPilotStatus(pilot, now), native_requests: [] };
  }
  pilot.timelineOnly = true;
  if (pilot.timeline.state === "pending") return renewalGainsightPilotStatus(pilot, now);

  for (const [ref, request] of pilot.requests) {
    if (isTimelineStep(request.step)) pilot.requests.delete(ref);
  }
  pilot.companyUnavailable = false;
  pilot.timeline = { state: "pending", rows: [] };
  pilot.timelineRequested = false;
  if (!pilot.companyId) enqueueMetadata(pilot, "company");
  if (!pilot.timelineFields) enqueueMetadata(pilot, "activity_timeline");
  enqueueDependentReads(pilot, now);
  return renewalGainsightPilotStatus(pilot, now);
}
