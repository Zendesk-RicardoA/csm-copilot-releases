// An existing test reader with one account that is visible to the source role
// but outside the invented operator's Gainsight book.
import { createHash } from 'node:crypto';
import { PersistentSnowflakeSession as Contacts } from './contact-priority-session.mjs';
import { PersistentSnowflakeSession as Base } from './meeting-synthetic-session.mjs';

export const accountId = '001000000000000AAA';
export const accountName = 'Invented Orchard';
export const sourceUser = 'invented.named@example.invalid';
export const ctaId = 'invented-moved-cta';

export class PersistentSnowflakeSession extends Base {
  async query(sql, options = {}) {
    if (sql.includes('current_contact_snapshot')) {
      if (!sql.includes("CRM_ACCOUNT_ID = '" + accountId + "'")) throw Error('Wrong invented account');
      return new Contacts().query(sql, options);
    }
    if (sql.includes('account_requested_ctas')) return [{
      CTA_NAME:'P1: Guide Adoption', CTA_ID:'invented-first', ACCOUNT_ID:accountId,
      CTA_STATUS:'New', CTA_STATUS_IS_OPEN:true, CTA_OWNED:true,
      CTA_CREATED_AT:'2026-03-01', CTA_DUE_AT:'2026-03-04',
    }];
    if (sql.includes('named_meeting_prep_matches')) {
      const digest = createHash('sha256').update('account:' + accountId).digest('hex');
      const scoped = sql.includes("'" + digest + "'") || sql.includes("'" + accountName + "'");
      return [
        { ROW_TYPE: 'scope', CURRENT_USER: sourceUser, CURRENT_ROLE: 'PUBLIC', CURRENT_WAREHOUSE: 'INVENTED_WH' },
        ...(scoped ? [{ ROW_TYPE: 'account', ACCOUNT_ID: accountId, ACCOUNT_NAME: accountName, BILLING_COUNTRY: 'Exampleland' }] : []),
      ];
    }
    if (sql.includes('best_accounts') || sql.includes("SHA2(CONCAT('account:'")) {
      return [{ ROW_TYPE: 'scope', SCOPE_COUNT: 0, ACCOUNT_MATCH_COUNT: 0 }];
    }
    if (sql.includes('owned_open_ctas')) {
      return [
        { ROW_TYPE: 'scope', SCOPE_COUNT: 1 },
        { ROW_TYPE: 'cta', CTA_ID: ctaId, ACCOUNT_ID: accountId, ACCOUNT_NAME: accountName,
          CTA_NAME: 'Invented queue review', CTA_STATUS: 'In Progress', CTA_STATUS_IS_OPEN: true,
          CTA_CREATED_AT: '2026-09-20T10:00:00Z', CTA_DUE_AT: '2026-10-10T10:00:00Z',
          CTA_DISPOSITION: 'ownership_alert' },
      ];
    }
    if (sql.includes('GAINSIGHT_CALL_TO_ACTION_BCV')) {
      return [{ CTA_TITLE: 'Invented queue review', CTA_STATUS: 'In Progress', CREATED_AT: '2026-09-20', DUE_AT: '2026-10-10' }];
    }
    return super.query(sql);
  }
}

export async function resolve(specifier, context, nextResolve) {
  if (specifier.endsWith('persistent-snowflake-session.mjs')) return { url: import.meta.url, shortCircuit: true };
  return nextResolve(specifier, context);
}
