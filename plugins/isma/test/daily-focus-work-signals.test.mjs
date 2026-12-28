import assert from "node:assert/strict";
import test from "node:test";
import { presentOwnedCtaQueue, readOwnedCtaQueueWithSession } from "../mcp/journey-a-cta-queue.mjs";
import { presentDailyFocusWorkSignals } from "../mcp/daily-focus-work-signals.mjs";

test("daily work digest is bounded, warns on source cap, and omits raw CTA details", () => {
  const queue = {
    queue: Array.from({ length: 12 }, (_, index) => ({
      work_item_ref: `opaque-${index}`,
      priority: index === 0 ? "P0" : null,
      account_display_name: `Invented Account ${index}`,
      cta_title: "P0: Non-Monthly Renewal — Sensitive invented CTA title never returned",
      action_deadline: null,
      cta_due_at: null,
    })),
    source_limit_reached: true,
    read_at: "2026-09-25T10:00:00Z",
    read_deadline_seconds: 25,
  };
  const result = presentDailyFocusWorkSignals(queue);
  assert.equal(result.work_signals.length, 10);
  assert.equal(result.omitted_signals, 2);
  assert.deepEqual(result.source_gap_codes, ["WORK_SIGNALS_SOURCE_LIMIT_REACHED"]);
  assert.match(result.work_signals[0].reason, /P0 renewal CTA/);
  assert.match(result.warning, /2 more/);
  assert.doesNotMatch(JSON.stringify(result), /Sensitive invented CTA title/);
});

const now = new Date("2026-03-05T10:00:00Z");
const at = day => "2026-03-" + day + "T10:00:00.000Z";
const row = (title, overrides = {}) => ({
  CTA_NAME: title, CTA_CREATED_AT: at("01"), CTA_DUE_AT: at("04"), CTA_STATUS: "New",
  CTA_ID: "invented-task", ACCOUNT_ID: "invented-book", ACCOUNT_NAME: "Example",
  CTA_STATUS_IS_OPEN: true, CTA_DISPOSITION: "queue", ...overrides,
});
const digest = (...rows) => presentDailyFocusWorkSignals(presentOwnedCtaQueue(rows, now));

test("an earlier outcome remains overdue while first contact is still upcoming", () => {
  const [signal] = digest(row("P1: Copilot Adoption — private detail")).work_signals;
  assert.equal(signal.dueAt, at("04"));
  assert.equal(signal.firstContactAt, at("15"));
  assert.equal(signal.outcomeAt, at("04"));
  assert.match(signal.reason, /^P1 adoption CTA/);
  assert.match(signal.reason, /outcome.*2026-03-04.*overdue/i);
  assert.match(signal.reason, /first contact.*2026-03-15/i);
  assert.doesNotMatch(JSON.stringify(signal), /private detail|renewal|invented-task|invented-book/i);
});

test("task family requires positive evidence even when a priority has a renewal playbook", () => {
  for (const [title, expected] of [
    ["P0: Knowledge Health Assessment", "P0 assessment CTA"],
    ["p4 : Non-Monthly Renewal (Partner)", "P4 renewal CTA"],
    ["P1: Review renewal notes", "P1 CTA"],
    ["P1: Renewal", "P1 renewal CTA"],
    ["Other", "Open CTA"],
  ]) assert.ok(digest(row(title)).work_signals[0].reason.startsWith(expected));
});

test("first contact applies only to New P0/P1. Keep missing and equal dates explicit", () => {
  for (const status of ["Planned", "In Progress", "Waiting"]) {
    const [item] = digest(row("P0: Adoption", { CTA_STATUS: status, CTA_DUE_AT: at("20") })).work_signals;
    assert.equal(item.firstContactAt, null);
    assert.equal(item.dueAt, at("20"));
  }
  const [tie] = digest(row("P0: Adoption", { CTA_DUE_AT: at("08") })).work_signals;
  assert.equal(tie.dueAt, at("08"));
  assert.equal(tie.firstContactAt, tie.outcomeAt);
  const [missing] = digest(row("P1: Adoption", { CTA_CREATED_AT: null, CTA_DUE_AT: "invalid" })).work_signals;
  assert.equal(missing.dueAt, null);
  assert.match(missing.reason, /first contact.*missing/i);
  assert.match(missing.reason, /outcome.*missing/i);
});

test("rank by priority, then earliest valid deadline before limiting the digest", () => {
  const future = Array.from({length: 10}, (_, i) => row("P1: Adoption", { CTA_ID: "task-"+i, CTA_DUE_AT: at("20") }));
  const r = digest(...future, row("P1: Assessment", { CTA_ID: "urgent", CTA_CREATED_AT: at("02") }),
    row("P0: Adoption", {CTA_ID: "first", CTA_DUE_AT: at("23")}));
  assert.equal(r.omitted_signals, 2);
  assert.match(r.work_signals[0].reason, /^P0/);
  assert.match(r.work_signals[1].reason, /^P1 assessment/);
  assert.equal(r.work_signals[1].dueAt, at("04"));
});

test("daily mode saves the full table build, keeps the same ordered work and one query", async () => {
  let reads = 0;
  const session = { async query() {
    reads++;
    return [{ ROW_TYPE: "scope", SCOPE_COUNT: 1 }, row("P1: Adoption")];
  }};
  const daily = await readOwnedCtaQueueWithSession({ session, now, dailyFocus: true });
  assert.equal(reads, 1);
  assert.equal(daily.display_table, undefined);
  const full = await readOwnedCtaQueueWithSession({ session, now });
  assert.deepEqual(daily.queue, full.queue);
  assert.match(full.display_table, /2026-03-15.*2026-03-04.*overdue/i);
  assert.ok(daily.runtimeSelectionByWorkItem.has(daily.queue[0].work_item_ref));
  assert.equal(daily.runtimeMeetingPrepSelectionByWorkItem.size, 0);
  assert.doesNotMatch(JSON.stringify(daily), /invented-task|invented-book/);
});

test("a duplicate work reference cannot select a different account", async () => {
  const session = { async query() {
    return [{ ROW_TYPE: "scope", SCOPE_COUNT: 1 }, row("P0: Adoption"),
      row("P0: Adoption", {ACCOUNT_ID: "another-invented-account"})];
  }};
  for (const dailyFocus of [false, true]) {
    const result = await readOwnedCtaQueueWithSession({ session, now, dailyFocus });
    assert.equal(result.runtimeSelectionByWorkItem.size, 0);
    assert.equal(result.runtimeMeetingPrepSelectionByWorkItem.size, 0);
  }
});
