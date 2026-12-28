import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";

import {
  RENEWAL_CONVERSATION_REVIEW_GATES,
  authorizeRenewalDraft,
} from "../mcp/renewal-conversation-brief.mjs";

const now = new Date("2026-11-09T12:00:00Z");
const digest = (slides) => crypto.createHash("sha256").update(JSON.stringify(slides)).digest("hex");

function readyReview() {
  const customerSlides = [
    { role: "progress", title: "Invented measured progress" },
    { role: "opportunities", title: "Invented supported opportunity" },
    { role: "focus", title: "Invented proposed focus" },
  ];
  const caseRecord = {
    case_id: "case:invented-renewal", revision: 4,
    renewal_conversation: {
      evidence_state: "review_ready", deck_content_revision: 4,
      deck_content_digest: digest(customerSlides), approvals: [],
    },
  };
  const run = { caseId: caseRecord.case_id, revision: 4, state: "review_ready",
    evidence: { checked: true }, deckContent: { customer_slides: customerSlides } };
  return { caseRecord, run, revision: 4, privateDraftAuthorized: true,
    reviewedContentApproved: true, reviewedContentDigest: digest(customerSlides), now };
}

const codeIs = (code) => (error) => error.code === code;

test("one explicit approve-and-create decision records all reviews for the exact preview", () => {
  const input = readyReview();
  const original = structuredClone(input.caseRecord);
  const result = authorizeRenewalDraft(input);
  assert.deepEqual(result.renewal_conversation.approvals.map((approval) => approval.gate), RENEWAL_CONVERSATION_REVIEW_GATES);
  for (const approval of result.renewal_conversation.approvals) {
    assert.equal(approval.revision, 4);
    assert.equal(approval.content_digest, input.reviewedContentDigest);
    assert.equal(approval.approval_scope, "combined_review_and_private_draft");
  }
  assert.equal(result.renewal_conversation.private_draft_authorization.content_digest, input.reviewedContentDigest);
  assert.deepEqual(input.caseRecord, original);
  assert.equal(JSON.stringify(result).includes("Invented measured progress"), false);
});

test("creation intent alone or a generic continuation cannot silently approve unseen content", () => {
  const input = readyReview();
  for (const reviewedContentApproved of [undefined, false, "true"]) {
    assert.throws(() => authorizeRenewalDraft({ ...input, reviewedContentApproved }), codeIs("REVIEW_INCOMPLETE"));
  }
  assert.deepEqual(input.caseRecord.renewal_conversation.approvals, []);
});

test("content approval still needs explicit private creation authorization", () => {
  assert.throws(() => authorizeRenewalDraft({ ...readyReview(), privateDraftAuthorized: false }), codeIs("DRAFT_NOT_AUTHORIZED"));
});

test("a combined decision rejects missing, wrong or changed preview digests without recording approval", () => {
  for (const reviewedContentDigest of [undefined, "0".repeat(64)]) {
    const input = readyReview();
    assert.throws(() => authorizeRenewalDraft({ ...input, reviewedContentDigest }), codeIs("RENEWAL_CONTENT_RECEIPT_MISMATCH"));
    assert.deepEqual(input.caseRecord.renewal_conversation.approvals, []);
  }
  const changed = readyReview();
  changed.run.deckContent.customer_slides[0].title = "Different wording";
  assert.throws(() => authorizeRenewalDraft(changed), codeIs("RENEWAL_CONTENT_RECEIPT_MISMATCH"));
});

test("approval cannot cross account runs or revisions, expired evidence, or pending rendering", () => {
  assert.throws(() => authorizeRenewalDraft({ ...readyReview(), revision: 3 }), codeIs("STALE_CASE_REVISION"));
  assert.throws(() => authorizeRenewalDraft({ ...readyReview(), run: null }), codeIs("RENEWAL_REVIEW_RUN_EXPIRED"));
  for (const patch of [{ caseId: "case:other-invented" }, { revision: 3 }]) {
    const input = readyReview(); Object.assign(input.run, patch);
    assert.throws(() => authorizeRenewalDraft(input), codeIs("RENEWAL_REVIEW_RUN_EXPIRED"));
  }
  for (const patch of [{ evidence: null }, { state: "collecting" }, { state: "draft_action_pending" }]) {
    const input = readyReview(); Object.assign(input.run, patch);
    assert.throws(() => authorizeRenewalDraft(input), codeIs("RENEWAL_EVIDENCE_DECISION_REQUIRED"));
  }
});

test("the legacy separately reviewed path remains available without another content approval", () => {
  const input = readyReview();
  input.caseRecord.renewal_conversation.approvals = RENEWAL_CONVERSATION_REVIEW_GATES.map((gate) => ({ gate, revision: 4 }));
  const result = authorizeRenewalDraft({ ...input, reviewedContentApproved: false, reviewedContentDigest: undefined });
  assert.equal(result.renewal_conversation.approvals.length, 4);
  input.caseRecord.renewal_conversation.approvals[3].revision = 3;
  assert.throws(() => authorizeRenewalDraft({ ...input, reviewedContentApproved: false }), codeIs("REVIEW_INCOMPLETE"));
});

test("repeating a decision preserves existing review records and authorization receipt", () => {
  const input = readyReview();
  const first = authorizeRenewalDraft(input);
  const second = authorizeRenewalDraft({ ...input, caseRecord: first, now: new Date("2026-11-09T13:00:00Z") });
  assert.deepEqual(second.renewal_conversation, first.renewal_conversation);
});

