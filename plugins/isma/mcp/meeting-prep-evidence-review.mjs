import { BetaError } from "./core.mjs";

export const CALL_FINDING_LABELS = Object.freeze({
  goal: "Goal",
  pain_point: "Pain point",
  workflow: "Workflow",
  product_interest: "Product interest",
  decision: "Decision",
  next_step: "Next step",
  constraint: "Constraint",
  open_question: "Open question",
  proposed_action: "Proposed action",
  commitment: "Commitment",
  disagreement: "Disagreement",
});
const confidence = ["high", "medium", "low"];
const privateText = /(?:https?:\/\/|\b[^\s@]+@[^\s@]+\.[^\s@]+\b|\b\d{9,}\b)/i;

export const CALL_FINDINGS_SCHEMA = {
  type: "array",
  maxItems: 500,
  items: {
    type: "object",
    properties: {
      category: { type: "string", enum: Object.keys(CALL_FINDING_LABELS) },
      paraphrase: { type: "string", minLength: 1, maxLength: 600 },
      topic_reference: { type: "string", minLength: 1, maxLength: 120 },
      confidence: { type: "string", enum: confidence },
    },
    required: ["category", "paraphrase", "topic_reference", "confidence"],
    additionalProperties: false,
  },
};

export function validateCallReviewFindings(rows) {
  const { properties } = CALL_FINDINGS_SCHEMA.items;
  const fields = Object.keys(properties);
  const valid = Array.isArray(rows) && rows.length <= CALL_FINDINGS_SCHEMA.maxItems && rows.every(row =>
    row && Object.keys(row).length === fields.length && fields.every(field => {
      const value = row[field];
      const rule = properties[field];
      return typeof value === "string" && value.trim() && !privateText.test(value) &&
        (rule.enum ? rule.enum.includes(value) : value.length <= rule.maxLength);
    }));
  if (!valid) {
    throw new BetaError("SELECTED_CALL_FINDINGS_INVALID", "Provide the complete paraphrased findings with category, source locator, and confidence.");
  }
  return rows.map(({ category, paraphrase, topic_reference, confidence }) => ({
    category, paraphrase: paraphrase.trim(), topic_reference: topic_reference.trim(), confidence,
  }));
}
