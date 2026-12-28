// Single-account work only. This lookup never adds an item to an owned queue.
import { createHash } from 'node:crypto';
import { BetaError } from './core.mjs';
import { ctaPriorityFrom, ctaWorkTiming } from './cta-work-policy.mjs';

export const CTA_REQUEST = {
  type: 'object', additionalProperties: false,
  description: 'Only when the CSM requested work on a CTA for this account. Use {} for its open CTA, a title fragment or priority to narrow, or a returned work_item_ref to disambiguate. Never silently substitute a generic brief.',
  properties: {
    title: { type: 'string', minLength: 1, maxLength: 160 },
    priority: { type: 'string', enum: ['P0','P1','P2','P3','P4'] },
    work_item_ref: { type: 'string', pattern: '^[a-f0-9]{64}$' },
  },
};
export const OUTSIDE_BOOK = {
  type: 'boolean', default: false,
  description: 'True for a specific request to work outside the assigned book, including coverage, an escalation or an unassigned account. Flag scope. Never grants source access or changes the book.',
};
export const OUTSIDE_NOTE = 'This account is outside your verified book or its assignment could not be confirmed. Using your existing access for this account only.';
const field = (row, key) => row?.[key] ?? row?.[key.toLowerCase()];
const ref = value => createHash('sha256').update('cta:' + value).digest('hex');
const limit = 25;

export async function readRequestedCta({session, accountId, request, now = new Date()}) {
  if (!/^001[A-Za-z0-9]{12}(?:[A-Za-z0-9]{3})?$/.test(accountId || '')) {
    throw new BetaError('ACCOUNT_CTA_MISMATCH', 'Verify the exact account before looking up its tasks.');
  }
  if (!request || typeof request !== 'object' || Array.isArray(request)
      || Object.keys(request).some(k => !Object.hasOwn(CTA_REQUEST.properties, k))
      || request.title !== undefined && (typeof request.title !== 'string' || !request.title.trim()
        || request.title.length > 160 || /[\u0000-\u001f]/.test(request.title))
      || request.priority !== undefined && !CTA_REQUEST.properties.priority.enum.includes(request.priority)
      || request.work_item_ref !== undefined && (typeof request.work_item_ref !== 'string' || !/^[a-f0-9]{64}$/.test(request.work_item_ref))) {
    throw new BetaError('INVALID_CTA_REQUEST', 'Use a task title, priority or the exact returned choice.');
  }
  const title = request.title?.trim().toLowerCase();
  const filter = [];
  if (title) filter.push("CONTAINS(LOWER(t.NAME), '" + title.replaceAll('\\', '\\\\').replaceAll("'", "''") + "')");
  if (request.priority) filter.push("REGEXP_LIKE(t.NAME, '^[[:space:]]*" + request.priority + "[[:space:]]*:.*', 'i')");
  if (request.work_item_ref) filter.push("LOWER(SHA2(CONCAT('cta:', t.GSID), 256)) = '" + request.work_item_ref + "'");
  const rows = await session.query(`WITH account_requested_ctas AS (
    SELECT company.SFDC_ACCOUNT_ID AS account_id, t.GSID AS cta_id, t.NAME AS cta_name,
      s.NAME AS cta_status, s.IS_OPEN_STATUS AS cta_status_is_open, t.CREATED_DATE AS cta_created_at,
      t.DUE_DATE AS cta_due_at, t.MONITOR_LINK_GC AS cta_monitor_link,
      COALESCE(t.OWNER_ID = me.operator_id, FALSE) AS cta_owned
    FROM CLEANSED.GAINSIGHT.GAINSIGHT_CALL_TO_ACTION_BCV t
    JOIN CLEANSED.GAINSIGHT.GAINSIGHT_COMPANY_BCV company ON t.COMPANY_ID = company.GSID
    JOIN CLEANSED.GAINSIGHT.GAINSIGHT_DA_PICKLIST_BCV s ON t.STATUS_ID = s.GSID
    CROSS JOIN (SELECT IFF(COUNT(DISTINCT GSID) = 1, MIN(GSID), NULL) AS operator_id
      FROM CLEANSED.GAINSIGHT.GAINSIGHT_USER_BCV
      WHERE LOWER(EMAIL) = LOWER(CURRENT_USER()) AND VALID_TO_TIMESTAMP >= '9999-01-01'::TIMESTAMP) me
    WHERE company.SFDC_ACCOUNT_ID = '${accountId}' AND s.CATEGORY = 'CTA_STATUS' AND s.IS_OPEN_STATUS = TRUE
      AND company.VALID_TO_TIMESTAMP >= '9999-01-01'::TIMESTAMP
      AND t.VALID_TO_TIMESTAMP >= '9999-01-01'::TIMESTAMP AND s.VALID_TO_TIMESTAMP >= '9999-01-01'::TIMESTAMP
      ${filter.map(f => 'AND ' + f).join('\n      ')}
  ) SELECT * FROM account_requested_ctas ORDER BY cta_due_at NULLS LAST, cta_id LIMIT ${limit+1}`, {timeoutMs: 25000});
  if (!Array.isArray(rows)) throw new BetaError('ACCOUNT_CTA_UNAVAILABLE', 'The open task lookup did not return a usable result.');
  const seen = new Set(), matches = [];
  for (const row of rows) {
    const id = field(row,'CTA_ID'), name = field(row,'CTA_NAME'), status = field(row,'CTA_STATUS');
    if (field(row,'ACCOUNT_ID') !== accountId || field(row,'CTA_STATUS_IS_OPEN') !== true
        || typeof id !== 'string' || !id.trim() || typeof name !== 'string' || !name.trim()
        || typeof status !== 'string' || !status.trim() || /^(completed|closed\b)/i.test(status.trim())) {
      throw new BetaError('ACCOUNT_CTA_MISMATCH','The task could not be verified as open on this account.');
    }
    const key = ref(id), priority = ctaPriorityFrom(name);
    if (seen.has(key)) throw new BetaError('ACCOUNT_CTA_AMBIGUOUS','The source returned duplicate task references. Verify the task before continuing.');
    seen.add(key);
    if (request.work_item_ref && request.work_item_ref !== key || request.priority && priority !== request.priority
        || title && !name.toLowerCase().includes(title)) continue;
    const createdAt = field(row,'CTA_CREATED_AT') || null;
    const timing = ctaWorkTiming({priority,status,createdAt,dueAt:field(row,'CTA_DUE_AT'),now});
    matches.push({work_item_ref:key, selectedCta:{title:name, status, priority, created_at:createdAt,
      action_deadline:timing.actionDeadline, due_at:timing.outcomeDeadline,
      monitor_link:field(row,'CTA_MONITOR_LINK') || null,
      ownership_note:field(row,'CTA_OWNED') === true ? 'You own this task.' : 'Task ownership is not verified as yours.'}});
  }
  const capped = rows.length > limit;
  const exact = title ? matches.filter(m => m.selectedCta.title.trim().toLowerCase() === title) : [];
  if (!capped && exact.length === 1) return {status:'selected',...exact[0]};
  if (!capped && matches.length === 1) return {status:'selected',...matches[0]};
  return {
    status: matches.length || capped ? 'cta_selection_required' : 'cta_not_found',
    source_limit_reached:capped,
    ctas:matches.slice(0,limit).map(({work_item_ref,selectedCta:{title,status,priority,due_at,created_at,ownership_note}}) =>
      ({work_item_ref,title,status,priority,due_at,created_at,ownership_note})),
    next_action:capped ? 'More than 25 open tasks matched. Narrow the title or choose a listed task.'
      : matches.length ? 'Show the choices and ask which task to use. Repeat the same account request with its work_item_ref in cta_request.'
      : 'No matching open task was verified for this account. Check the task name or priority. Do not substitute a generic brief.',
  };
}
