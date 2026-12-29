// Daily Focus sees a small, transient work-signal digest, not the full CTA queue.
// The governed queue reader still owns book/CTA scoping and its 25-second deadline.
import { firstDue, firstContactLabel, outcomeLabel } from "./journey-a-cta-queue.mjs";

const MAX_SIGNALS = 10;

// Return only an allowlisted task family. Never expose the source title.
function taskLabel(item) {
  const title = item.cta_title || "";
  const prefix = item.priority ? item.priority + " " : "";
  if (/^\s*P[0-4]\s*:\s*(?:Non-Monthly\s+)?Renewal\b/i.test(title)) return prefix + "renewal CTA";
  if (/\bassessment\b/i.test(title)) return prefix + "assessment CTA";
  if (/\badoption\b/i.test(title)) return prefix + "adoption CTA";
  return prefix ? prefix + "CTA" : "Open CTA";
}

export function presentDailyFocusWorkSignals(queue) {
  const items = queue.queue.slice(0, MAX_SIGNALS).map((item) => ({
    workItemId: item.work_item_ref,
    reason: `${taskLabel(item)} for ${item.account_display_name} · First contact — ${firstContactLabel(item)} · Outcome — ${outcomeLabel(item)}`,
    firstContactAt: item.action_deadline ?? null,
    outcomeAt: item.cta_due_at ?? null,
    dueAt: firstDue(item.action_deadline, item.cta_due_at),
    ctaDisposition: "queue",
  }));
  const omitted = Math.max(0, queue.queue.length - items.length);
  return {
    status: "ready",
    work_signals: items,
    returned_signals: items.length,
    omitted_signals: omitted,
    source_limit_reached: queue.source_limit_reached,
    source_gap_codes: queue.source_limit_reached ? ["WORK_SIGNALS_SOURCE_LIMIT_REACHED"] : [],
    warning: [
      queue.source_limit_reached ? "The governed CTA source reached its limit. This view is incomplete." : null,
      omitted ? `${omitted} more work signals were returned but not shown in this daily digest.` : null,
    ].filter(Boolean).join(" ") || null,
    read_at: queue.read_at,
    read_deadline_seconds: queue.read_deadline_seconds,
    next_action: "Review the daily focus, then confirm a route before opening an outreach case or full CTA queue.",
  };
}
