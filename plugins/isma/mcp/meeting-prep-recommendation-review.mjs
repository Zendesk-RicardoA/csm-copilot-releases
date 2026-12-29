import { createHash } from "node:crypto";

import { BetaError, RECOMMENDATION_REVIEW_SECTIONS } from "./core.mjs";
import { CALL_FINDING_LABELS } from "./meeting-prep-evidence-review.mjs";

const SCOPES = {
  csm_book: "Current book of business",
  manager_selected_account: "Account verified under the signed-in manager's access",
  named_account: "Named account verified under the signed-in user's access",
};

const STATE_LABELS = {
  checked: "Verified source read",
  measured: "Measured",
  calculated: "Calculated from verified values",
  partially_checked: "Partial coverage",
  not_applicable: "Not applicable",
  no_data: "Source returned no data",
  missing: "Value not returned",
  not_run: "Read did not run",
  unavailable: "Source unavailable",
  timed_out: "Read timed out",
  query_failed: "Read failed",
  not_assessed: "Not checked",
  conflicting: "Conflicting values",
  not_established: "Not established by available evidence",
};

const SETUP_SECTIONS = {
  commercial_footprint: ["Commercial footprint", "Commercial subscriptions"],
  product_footprint: ["Product footprint", "Product and configuration snapshots"],
  adoption_gaps: ["Adoption", "Product adoption snapshots"],
  team_and_setup: ["Team and setup", "Account configuration snapshots"],
  tech_stack: ["Tech stack", "Account configuration snapshots"],
};

const RECOMMENDATION_REF = /^recommendation:[1-9][0-9]{0,2}$/;
const FINDING_REF = /^finding:[1-9][0-9]{0,2}$/;
const METRIC_REF = /^metric:[1-9][0-9]{0,2}$/;
const GROUNDING_REF = /^(?:setup|gap):[1-9][0-9]*$/;

function refArraySchema(pattern, minItems) {
  return { type: "array", minItems, uniqueItems: true, items: { type: "string", pattern: pattern.source } };
}

export const MEETING_PREP_RECOMMENDATION_ROWS_SCHEMA = {
  type: "array",
  minItems: 1,
  maxItems: 50,
  items: {
    type: "object",
    additionalProperties: false,
    required: ["recommendation_ref", "finding_refs", "capability", "rationale"],
    properties: {
      recommendation_ref: { type: "string", pattern: RECOMMENDATION_REF.source },
      finding_refs: refArraySchema(FINDING_REF, 1),
      grounding_refs: refArraySchema(GROUNDING_REF, 1),
      capability: { type: "string", minLength: 1, maxLength: 240 },
      rationale: { type: "string", minLength: 1, maxLength: 900 },
      metric_ref: { type: "string", pattern: METRIC_REF.source },
      measure: { type: "string", minLength: 1, maxLength: 240 },
      baseline_action: { type: "string", minLength: 1, maxLength: 900 },
    },
    oneOf: [
      { required: ["metric_ref"], not: { anyOf: [{ required: ["measure"] }, { required: ["baseline_action"] }] } },
      { required: ["measure", "baseline_action"], not: { required: ["metric_ref"] } },
    ],
  },
};

function invalid(message) {
  throw new BetaError("RECOMMENDATION_REVIEW_INCOMPLETE", message);
}

function words(value) {
  return String(value || "").replaceAll("_", " ")
    .replace(/\b(api|arr|crm|csm|sla|sso|usd)\b/gi, (word) => word.toUpperCase());
}

function state(value) {
  return (Object.hasOwn(STATE_LABELS, value) && STATE_LABELS[value]) || words(value) || "Not checked";
}

function cleanText(value, limit) {
  return typeof value === "string" && value.trim().length && value.length <= limit ? value.trim() : null;
}

function display(value) {
  if (value == null || value === "") return "Not returned";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return String(value);
}

function metricValue(value, unit) {
  if (!Number.isFinite(value)) return "Not returned";
  if (unit === "%" || unit === "percent") return String(value) + "%";
  return [String(value), unit].filter(Boolean).join(" ");
}

const MARKDOWN_ENTITIES = {
  "&": "&amp;", "<": "&lt;", ">": "&gt;", "|": "&#124;", "\\": "&#92;",
  "[": "&#91;", "]": "&#93;", "*": "&#42;", "_": "&#95;", "~": "&#126;",
  "@": "&#64;", "!": "&#33;", chr96: "&#96;",
};

function tableCell(value) {
  return display(value).replace(/[\r\n\u0085\u2028\u2029]+/g, " ")
    .replace(/[&<>|\\[\]*_~@!\x60]/g, (c) => c.charCodeAt(0) === 96 ? MARKDOWN_ENTITIES.chr96 : MARKDOWN_ENTITIES[c])
    .replace(/(https?|ftp):/gi, "$1&#58;")
    .replace(/\bwww\./gi, "www&#46;");
}

function table(id, title, headers, rows) {
  return { id, title, headers, rows };
}

function tableMarkdown({ title, headers, rows, source }) {
  const line = (values) => "| " + values.map(tableCell).join(" | ") + " |";
  return ["### " + title, "", ...(source ? [tableCell(source), ""] : []),
    line(headers), line(headers.map(() => "---")), ...rows.map(line)].join("\n");
}

function callRecords(findings) {
  if (!Array.isArray(findings) || findings.length > 500) {
    throw new BetaError("SELECTED_CALL_FINDINGS_INVALID", "Review the complete paraphrased findings from the selected call.");
  }
  return findings.map((finding, index) => {
    const { category, paraphrase, topic_reference, confidence } = finding || {};
    if (!Object.hasOwn(CALL_FINDING_LABELS, category) || !cleanText(paraphrase, 600) || !cleanText(topic_reference, 120)
      || !["high", "medium", "low"].includes(confidence)) {
      throw new BetaError("SELECTED_CALL_FINDINGS_INVALID", "A selected-call finding lacks its paraphrase, topic or timestamp, or confidence.");
    }
    return { ref: "finding:" + (index + 1), category, paraphrase, topic_reference, confidence };
  });
}

function callTable(records, { linked = null, callAt = null } = {}) {
  const rows = records.map((finding) => {
    const row = [finding.ref, CALL_FINDING_LABELS[finding.category], finding.paraphrase, finding.topic_reference, finding.confidence];
    if (linked) row.push(linked.has(finding.ref) ? "Mapped" : finding.category === "pain_point" ? "Needs review. No recommendation mapped." : "Context");
    return row;
  });
  const headers = ["Reference", "Type", "Finding", "Selected-call topic or timestamp", "Confidence"];
  if (linked) headers.push("Recommendation coverage");
  const title = "Selected-call findings and pain points";
  const result = table("call_pain_points", title, headers,
    rows.length ? rows : [["—", "Evidence gap", "No relevant paraphrased findings were returned.", "Selected call", "—", ...(linked ? ["Needs review"] : [])]]);
  if (cleanText(callAt, 60)) result.source = "Selected call recorded at " + callAt;
  return result;
}

export function buildMeetingPrepSelectedCallDisplay(callFindings, { callAt = null } = {}) {
  const records = callRecords(callFindings);
  const reviewTable = callTable(records, { callAt });
  return { reviewTable, markdown: tableMarkdown(reviewTable), findingCount: records.length };
}

function setupFieldRows(value, label, inheritedState) {
  if (Array.isArray(value)) {
    if (!value.length) return [[label, "No items returned", inheritedState]];
    return value.flatMap((item, index) => setupFieldRows(item, label + " / " + (index + 1), inheritedState));
  }
  if (value && typeof value === "object") {
    const fieldState = value.state || inheritedState;
    const entries = Object.entries(value).filter(([key]) => key !== "state");
    if (!entries.length) return [[label, "No fields returned", fieldState]];
    return entries.flatMap(([key, item]) => setupFieldRows(item, key === "value" && value.state ? label : label + " / " + words(key), fieldState));
  }
  return [[label, display(value), value == null && inheritedState === "checked" ? "missing" : inheritedState]];
}

function setupRecords(sections) {
  const rows = Object.entries(SETUP_SECTIONS).flatMap(([key, [title, source]]) => {
    const { state: coverage, note, facts } = sections[key] || {};
    const fields = Object.entries(facts || {}).filter(([field, value]) => key !== "product_footprint" || field !== "owned"
      || JSON.stringify(value) !== JSON.stringify(sections.commercial_footprint?.facts?.subscriptions));
    const details = fields.flatMap(([field, value]) => setupFieldRows(value, words(field), coverage));
    const sectionRows = [
      ["Coverage", state(coverage), coverage],
      ...details,
      ...(note ? [["Coverage limit", note, coverage]] : []),
    ];
    return sectionRows.map(([field, value, fieldState]) => [title, field, value, source, state(fieldState)]);
  });
  return rows.map((row, i) => ["setup:" + (i + 1), ...row]);
}

function gapRecords(brief, support, records) {
  const gaps = [...new Set(brief.source_gaps || [])].map((gap) => {
    const split = gap.lastIndexOf(":");
    return split > 0 ? [words(gap.slice(0, split)), state(gap.slice(split + 1))] : [words(gap), "Check the source before planning work."];
  });
  if (support.note) gaps.push(["Support metrics", support.note]);
  if (!records.length) gaps.push(["Support metrics", "No verified metric rows were returned. Establish a baseline before setting a target."]);
  return gaps.map((gap, i) => ["gap:" + (i + 1), ...gap]);
}

function uniqueReferences(refs, pattern, records, missingMessage) {
  if (!Array.isArray(refs) || !refs.length || new Set(refs).size !== refs.length
    || refs.some((ref) => typeof ref !== "string" || !pattern.test(ref) || !records.has(ref))) {
    invalid(missingMessage);
  }
  return refs;
}

function hasMeasuredBaseline(metric) {
  return Number.isFinite(metric?.current_value) && metric.evidence_state === "measured"
    && [metric.metric, metric.definition, metric.period, metric.source].every((field) => typeof field === "string" && field.trim());
}

function recommendationRecords(rows, findings, metrics, grounding) {
  if (!Array.isArray(rows) || !rows.length || rows.length > MEETING_PREP_RECOMMENDATION_ROWS_SCHEMA.maxItems) {
    invalid("Provide one structured review row for every recommendation. Include its finding, capability, rationale, and measured baseline or baseline action.");
  }
  const seen = new Set();
  return rows.map((row) => {
    if (!row || typeof row !== "object" || Object.keys(row).some((key) => !Object.hasOwn(MEETING_PREP_RECOMMENDATION_ROWS_SCHEMA.items.properties, key))) {
      invalid("Use the structured recommendation fields from the review tool.");
    }
    const { recommendation_ref: ref, metric_ref: metricRef, measure, baseline_action: baselineAction } = row;
    if (typeof ref !== "string" || !RECOMMENDATION_REF.test(ref) || seen.has(ref)) invalid("Give each recommendation a unique numbered reference.");
    seen.add(ref);
    const findingRefs = uniqueReferences(row.finding_refs, FINDING_REF, findings, "Link each recommendation to the selected-call review by its finding reference.");
    if (!findingRefs.some((findingRef) => ["pain_point", "goal"].includes(findings.get(findingRef).category))) {
      invalid("Link each recommendation to at least one customer pain point or explicit goal from the selected call.");
    }
    const groundingRefs = row.grounding_refs === undefined ? [] : uniqueReferences(row.grounding_refs, GROUNDING_REF, grounding, "Use only the setup or source-gap references in this review.");
    const capability = cleanText(row.capability, 240);
    const rationale = cleanText(row.rationale, 900);
    if (!capability || !rationale) invalid("Explain how each named capability addresses the linked finding.");
    if (Object.hasOwn(row, "metric_ref")) {
      const metric = metrics.get(metricRef);
      if (typeof metricRef !== "string" || !METRIC_REF.test(metricRef) || !hasMeasuredBaseline(metric)
        || Object.hasOwn(row, "measure") || Object.hasOwn(row, "baseline_action")) {
        invalid("Use a verified measured metric reference or name the measure and explain how to establish its baseline.");
      }
      return { ref, findingRefs, groundingRefs, capability, rationale,
        measure: metric.metric, baseline: [metricRef, metricValue(metric.current_value, metric.unit), metric.period].join(" · ") };
    }
    if (!cleanText(measure, 240) || !cleanText(baselineAction, 900)) {
      invalid("When a measured metric is unavailable, name the success measure and specify how to establish its baseline.");
    }
    return { ref, findingRefs, groundingRefs, capability, rationale, measure: measure.trim(), baseline: baselineAction.trim() };
  });
}

function reviewEvidence(brief, callFindings) {
  const sections = brief.sections || {};
  const support = sections.support_operations || {};
  const metrics = new Map((support.facts?.metric_table || []).map((metric, i) => ["metric:" + (i + 1), metric]));
  return {
    metrics,
    findings: callRecords(callFindings),
    setup: setupRecords(sections),
    gaps: gapRecords(brief, support, [...metrics.values()]),
  };
}

export function meetingPrepRecommendationCatalog({ accountIntelligence, callFindings }) {
  const { metrics, findings, setup, gaps } = reviewEvidence(accountIntelligence, callFindings);
  return {
    finding_refs: findings.map(({ ref, category, topic_reference }) => ({ ref, category, topic_reference })),
    metric_refs: [...metrics].map(([ref, metric]) => ({ ref, label: metric.metric, state: metric.evidence_state,
      usable_as_baseline: hasMeasuredBaseline(metric) })),
    grounding_refs: [...setup.map(([ref, area, field]) => ({ ref, label: area + " · " + field })),
      ...gaps.map(([ref, area]) => ({ ref, label: "Gap · " + area }))],
  };
}

function accountScopeRows(brief, scope) {
  const rows = [["Account", brief.account.display_name], ["Scope", SCOPES[scope]], ["Identity", "Verified account identity"]];
  const ctaContext = brief.sections?.cta_context;
  const cta = ctaContext?.facts?.selected_cta;
  if (cta?.title && (ctaContext.state === "checked" || brief.source_states?.selected_cta === "checked")) {
    rows.push(["Selected CTA", cta.title], ["CTA source", "Gainsight selected CTA"]);
    for (const [label, value] of [["CTA status", cta.status], ["CTA priority", cta.priority],
      ["CTA creation time", cta.created_at], ["CTA action deadline", cta.action_deadline],
      ["CTA outcome due", cta.due_at], ["CTA urgency", cta.urgency], ["Account ownership", cta.account_ownership]]) {
      if (value) rows.push([label, words(value)]);
    }
  }
  return rows;
}

/** Construct and validate an ephemeral, deterministic review from bound evidence. */
export function buildMeetingPrepRecommendationReview({ accountIntelligence: brief, accountScope, callFindings, callAt, rows }) {
  if (brief?.contract !== "AccountIntelligenceCoreV1" || brief.account?.identity_state !== "authoritative"
    || !cleanText(brief.account.display_name, 500) || !Object.hasOwn(SCOPES, accountScope)) {
    invalid("Refresh the verified account brief and its account scope before preparing recommendations.");
  }
  const { metrics, findings, setup, gaps } = reviewEvidence(brief, callFindings);
  const findingLookup = new Map(findings.map((item) => [item.ref, item]));
  const grounding = new Map([...setup, ...gaps].map((row) => [row[0], row.slice(1).join(" · ")]));
  const recommendations = recommendationRecords(rows, findingLookup, metrics, grounding);
  const linked = new Set(recommendations.flatMap((row) => row.findingRefs));
  const reviewTables = [
    table("account_identity_scope", "Account and evidence scope", ["Evidence", "Value"], accountScopeRows(brief, accountScope)),
    table("metric_baseline_and_definitions", "Verified metric baselines and definitions",
      ["Reference", "Metric", "Current", "Period", "Year ago", "Year-ago period", "Definition", "Source", "Evidence"],
      metrics.size ? [...metrics].map(([ref, metric]) => [ref, metric.metric, metricValue(metric.current_value, metric.unit), metric.period,
        metricValue(metric.year_ago_value, metric.unit), metric.year_ago_period, metric.definition, metric.source, state(metric.evidence_state)])
        : [["—", "No verified metric rows returned", "—", "—", "—", "—", "—", "—", "See source gaps"]]),
    callTable(findings, { linked, callAt }),
    table("product_configuration_evidence_and_gaps", "Product and configuration evidence",
      ["Reference", "Area", "Evidence", "Observed value or limit", "Source", "Source state"], setup),
    table("source_gaps", "Material gaps and coverage limits", ["Reference", "Area", "Evidence gap or limit"],
      gaps.length ? gaps : [["—", "Account evidence", "No material gap was identified within the recorded scope."]]),
    table("pain_point_capability_metric_mapping", "Recommendations and how to measure them",
      ["Reference", "Pain point or goal and source", "Capability", "How it helps", "Setup evidence or limit", "Success measure", "Baseline or action"],
      recommendations.map(({ ref, findingRefs, groundingRefs, capability, rationale, measure, baseline }) => [
        ref, findingRefs.map((id) => {
          const finding = findingLookup.get(id);
          return [id, CALL_FINDING_LABELS[finding.category], finding.paraphrase, finding.topic_reference].join(" · ");
        }).join(" / "), capability, rationale,
        groundingRefs.length ? groundingRefs.map((id) => id + " · " + grounding.get(id)).join(" / ") : "No setup link cited",
        measure, baseline,
      ])),
  ];
  const markdown = reviewTables.map(tableMarkdown).join("\n\n");
  return {
    sections: [...RECOMMENDATION_REVIEW_SECTIONS],
    recommendationRefs: recommendations.map(({ ref }) => ref),
    reviewTables,
    markdown,
    reviewDigest: createHash("sha256").update(markdown, "utf8").digest("hex"),
  };
}
