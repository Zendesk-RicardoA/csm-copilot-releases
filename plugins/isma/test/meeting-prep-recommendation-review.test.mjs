import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

import {
  buildMeetingPrepRecommendationReview,
  buildMeetingPrepSelectedCallDisplay,
  meetingPrepRecommendationCatalog,
} from "../mcp/meeting-prep-recommendation-review.mjs";
import { validateSelectedCallFindings } from "../mcp/meeting-prep-selected-call-evidence.mjs";
import { CALL_FINDINGS_SCHEMA, validateCallReviewFindings } from "../mcp/meeting-prep-evidence-review.mjs";

function evidence() {
  return {
    accountScope: "csm_book",
    accountIntelligence: {
      contract: "AccountIntelligenceCoreV1",
      account: { display_name: "Invented Service Cooperative", identity_state: "authoritative" },
      sections: {
        commercial_footprint: {
          state: "checked",
          facts: { subscriptions: [{ offering: "Invented support plan", status: "Active" }] },
        },
        product_footprint: {
          state: "partially_checked",
          facts: {
            observed_use: { guide: "Activated" },
            source_snapshot_dates: { guide: "2026-03-31" },
          },
          note: "The snapshot covers named products only.",
        },
        team_and_setup: { state: "checked", facts: { active_agents: 27 } },
        tech_stack: {
          state: "checked",
          facts: { marketplace_app_names: ["Invented Order Lookup"] },
          note: "Observed in configuration. Successful order retrieval was not measured.",
        },
        support_operations: {
          state: "partially_checked",
          note: "Coverage is limited to human-agent tickets in completed months.",
          facts: {
            metric_table: [
              { metric: "Incorrect first assignments", current_value: 0, year_ago_value: 124,
                unit: "tickets", period: "Month ending 2026-03", year_ago_period: "Month ending 2025-03",
                definition: "Tickets moved to a different group after first assignment.",
                source: "Invented monthly routing snapshot", evidence_state: "measured" },
              { metric: "Order-data retrieval success", current_value: null, unit: "percent", period: "Month ending 2026-03",
                definition: "Share of tested orders with a retrievable order status.", source: "Invented agent task log",
                evidence_state: "missing" },
            ],
          },
        },
      },
      source_gaps: ["Order data:unavailable"],
    },
    callFindings: [
      { category: "pain_point", paraphrase: "Requests occasionally reach the wrong group.",
        topic_reference: "00:08:17", confidence: "high", source_ref_digest: "private reference" },
      { category: "pain_point", paraphrase: "Agents switch tabs to check order status.",
        topic_reference: "Order lookup", confidence: "medium" },
      { category: "constraint", paraphrase: "Weekend staffing is limited.",
        topic_reference: "00:16:42", confidence: "medium" },
      { category: "pain_point", paraphrase: "Archived orders are hard to find.",
        topic_reference: "Archived orders", confidence: "low" },
    ],
    rows: [
      { recommendation_ref: "recommendation:1", finding_refs: ["finding:1", "finding:3"], capability: "Routing rules",
        rationale: "Use known request types to direct tickets to the correct group.", metric_ref: "metric:1" },
      { recommendation_ref: "recommendation:2", finding_refs: ["finding:2"], capability: "Existing order lookup app",
        rationale: "Test which order details agents can retrieve in the workspace.", measure: "Order lookup completion rate",
        baseline_action: "Record the share of representative orders whose status agents can retrieve.",
        grounding_refs: ["gap:1"] },
    ],
  };
}

test("renders all exact baselines, definitions, product evidence, gaps, and one mapped row per recommendation", () => {
  const input = evidence();
  const review = buildMeetingPrepRecommendationReview(input);
  assert.deepEqual(review.reviewTables.map((t) => t.id), [
    "account_identity_scope", "metric_baseline_and_definitions", "call_pain_points",
    "product_configuration_evidence_and_gaps", "source_gaps", "pain_point_capability_metric_mapping",
  ]);
  assert.deepEqual(review.recommendationRefs, ["recommendation:1", "recommendation:2"]);
  assert.match(review.markdown, /Incorrect first assignments \| 0 tickets \| Month ending 2026-03 \| 124 tickets \| Month ending 2025-03/);
  assert.match(review.markdown, /Tickets moved to a different group after first assignment\. \| Invented monthly routing snapshot \| Measured/);
  assert.match(review.markdown, /Order-data retrieval success \| Not returned/);
  assert.match(review.markdown, /2026-03-31/);
  assert.match(review.markdown, /Invented Order Lookup/);
  assert.match(review.markdown, /Coverage is limited to human-agent tickets in completed months/);
  assert.match(review.markdown, /Order data \| Source unavailable/);
  assert.match(review.markdown, /Requests occasionally reach the wrong group\. · 00:08:17/);
  assert.match(review.markdown, /Weekend staffing is limited\. · 00:16:42/);
  assert.match(review.markdown, /Archived orders.+Needs review\. No recommendation mapped/);
  assert.match(review.markdown, /Existing order lookup app.+gap:1 · Order data · Source unavailable.+Order lookup completion rate/);
  assert.doesNotMatch(review.markdown, /private reference/);
  assert.equal(review.reviewTables.at(-1).rows.length, input.rows.length);
});

test("provides the same finding, metric, setup and gap references before and during review", () => {
  const { accountIntelligence, callFindings } = evidence();
  const catalog = meetingPrepRecommendationCatalog({ accountIntelligence, callFindings });
  assert.deepEqual(catalog.finding_refs.map((item) => item.ref), ["finding:1", "finding:2", "finding:3", "finding:4"]);
  assert.deepEqual(catalog.metric_refs.map(({ ref, usable_as_baseline }) => [ref, usable_as_baseline]),
    [["metric:1", true], ["metric:2", false]]);
  assert.ok(catalog.grounding_refs.some((item) => /marketplace app names/.test(item.label)));
  const input = evidence();
  const setupRef = catalog.grounding_refs.find((item) => /marketplace app names/.test(item.label)).ref;
  input.rows[1].grounding_refs.push(setupRef);
  assert.match(buildMeetingPrepRecommendationReview(input).markdown, new RegExp(setupRef + " · Tech stack"));
});

test("submits selected-call findings in source order with reviewable provenance, including an explicit empty result", () => {
  const { callFindings } = evidence();
  const display = buildMeetingPrepSelectedCallDisplay(callFindings);
  assert.equal(display.findingCount, 4);
  assert.deepEqual(display.reviewTable.rows.map((row) => row[0]), ["finding:1", "finding:2", "finding:3", "finding:4"]);
  assert.match(display.markdown, /Order lookup \| medium/);
  assert.doesNotMatch(display.markdown, /private reference/);
  assert.match(buildMeetingPrepSelectedCallDisplay([]).markdown, /No relevant paraphrased findings were returned/);
  assert.throws(() => buildMeetingPrepSelectedCallDisplay([null]), { code: "SELECTED_CALL_FINDINGS_INVALID" });
});

test("requires real structured, linked evidence and an unambiguous measured baseline or baseline action", () => {
  for (const change of [
    (i) => { i.rows = "Review these recommendations."; },
    (i) => { i.rows = [{ summary: "Review these recommendations." }]; },
    (i) => { i.rows[0].finding_refs = ["finding:7"]; },
    (i) => { i.rows[0].finding_refs = ["finding:3"]; },
    (i) => { i.rows[0].finding_refs.push("finding:1"); },
    (i) => { i.rows[1].recommendation_ref = i.rows[0].recommendation_ref; },
    (i) => { i.rows[0].metric_ref = "metric:2"; },
    (i) => { i.rows[0].metric_ref = "metric:7"; },
    (i) => { i.rows[0].measure = "Completion rate"; },
    (i) => { delete i.rows[1].baseline_action; },
    (i) => { i.rows[1].rationale = "   "; },
    (i) => { i.rows[1].grounding_refs = ["setup:9999"]; },
    (i) => { i.accountIntelligence.sections.support_operations.facts.metric_table[0].source = ""; },
    (i) => { i.accountIntelligence.account.identity_state = "provisional"; },
    (i) => { i.accountScope = "unknown"; },
  ]) {
    const input = evidence();
    change(input);
    assert.throws(() => buildMeetingPrepRecommendationReview(input), { code: "RECOMMENDATION_REVIEW_INCOMPLETE" });
  }
});

test("accepts multiple recommendations per finding and distinguishes an explicit goal from a pain point", () => {
  const input = evidence();
  input.callFindings[0].category = "goal";
  input.rows[1].finding_refs.push("finding:1");
  input.accountScope = "manager_selected_account";
  const review = buildMeetingPrepRecommendationReview(input);
  assert.match(review.markdown, /finding:1 · Goal · Requests occasionally reach the wrong group/);
  assert.match(review.markdown, /manager's access/);
  input.accountScope = "named_account";
  assert.match(buildMeetingPrepRecommendationReview(input).markdown, /Named account verified under the signed-in user's access/);
});

test("review digest binds the literal complete table content, not host summaries or property order", () => {
  const input = evidence();
  const review = buildMeetingPrepRecommendationReview(input);
  assert.equal(review.reviewDigest, createHash("sha256").update(review.markdown).digest("hex"));
  const reversed = Object.fromEntries(Object.entries(input.rows[0]).reverse());
  input.rows[0] = reversed;
  assert.equal(buildMeetingPrepRecommendationReview(input).reviewDigest, review.reviewDigest);
  input.accountIntelligence.sections.support_operations.facts.metric_table[0].definition = "Different definition";
  assert.notEqual(buildMeetingPrepRecommendationReview(input).reviewDigest, review.reviewDigest);
});

test("treats markdown, URLs, headings and HTML in every source as literal table data", () => {
  const input = evidence();
  input.callFindings[0].paraphrase = "Keep | all cell values\n## New header";
  input.rows[0].rationale = "![Picture](https://example.test/a) <img src=x> | _bold_";
  input.accountIntelligence.account.display_name = "<b>Firm | Division</b>";
  const review = buildMeetingPrepRecommendationReview(input);
  assert.match(review.markdown, /Keep &#124; all cell values ## New header/);
  assert.match(review.markdown, /&lt;b&gt;Firm &#124; Division&lt;\/b&gt;/);
  assert.match(review.markdown, /&#33;&#91;Picture&#93;\(https&#58;\/\/example\.test\/a\) &lt;img src=x&gt; &#124; &#95;bold&#95;/);
  assert.doesNotMatch(review.markdown, /\n## New header|<img|!\[Picture\]|https:\/\/example/);
  assert.equal(review.markdown.split("\n").filter((line) => line.startsWith("### ")).length, 6);
});

test("projects only verified selected CTA facts and includes selected-call timing without raw references", () => {
  const input = evidence();
  const cta = {
    title: "Invented routing review",
    priority: "P1",
    status: "Open",
    action_deadline: "2026-04-04T10:00:00Z",
    monitor_link: "https://example.test/monitor/private",
  };
  input.accountIntelligence.sections.cta_context = { state: "checked", facts: { selected_cta: cta } };
  input.callAt = "2026-03-24T11:00:00Z";
  const review = buildMeetingPrepRecommendationReview(input);
  assert.match(review.markdown, /Selected CTA \| Invented routing review/);
  assert.match(review.markdown, /CTA source \| Gainsight selected CTA/);
  assert.match(review.markdown, /CTA action deadline \| 2026-04-04T10:00:00Z/);
  assert.match(review.markdown, /Selected call recorded at 2026-03-24T11:00:00Z/);
  assert.doesNotMatch(review.markdown, /monitor\/private/);
  assert.match(buildMeetingPrepSelectedCallDisplay(input.callFindings, { callAt: input.callAt }).markdown, /2026-03-24T11:00:00Z/);
  input.accountIntelligence.sections.cta_context.state = "not_assessed";
  assert.doesNotMatch(buildMeetingPrepRecommendationReview(input).markdown, /Invented routing review/);
});

test("displays all native selected-call finding categories and exact paraphrases", () => {
  const categories = ["goal", "pain_point", "workflow", "product_interest", "decision", "next_step", "constraint", "open_question"];
  const nativeRows = categories.map((category, index) => ({
    CHUNK_INDEX: 0, CHUNK_COUNT: 1, FINDING_INDEX: index, CATEGORY: category,
    PARAPHRASE: "Invented observation " + (index + 1), TOPIC_REFERENCE: "Invented topic " + (index + 1),
    CONFIDENCE: "medium",
  }));
  const findings = validateSelectedCallFindings(nativeRows, 1, "private source digest");
  const display = buildMeetingPrepSelectedCallDisplay(findings);
  assert.equal(display.findingCount, categories.length);
  assert.deepEqual(display.reviewTable.rows.map((row) => row[2]), findings.map((finding) => finding.paraphrase));
  assert.doesNotMatch(display.markdown, /private source digest/);
});

test("every accepted desktop call category renders in the review", () => {
  const findings = validateCallReviewFindings(CALL_FINDINGS_SCHEMA.items.properties.category.enum.map(category => ({
    category,
    paraphrase: "Invented observation for " + category,
    topic_reference: "Invented call topic",
    confidence: "high",
  })));
  const display = buildMeetingPrepSelectedCallDisplay(findings);
  assert.equal(display.findingCount, findings.length);
  assert.match(display.markdown, /\| Proposed action \|/);
  assert.match(display.markdown, /\| Commitment \|/);
  assert.match(display.markdown, /\| Disagreement \|/);
});
