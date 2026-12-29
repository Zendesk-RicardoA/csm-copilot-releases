import fs from 'node:fs';
import { PersistentSnowflakeSession as Base } from './contact-priority-session.mjs';

export class PersistentSnowflakeSession extends Base {
  async query(sql, options) {
    // Invented test counter only. Never record SQL, contacts or result values.
    const trace = process.env.CSM_INVENTED_RECIPIENT_QUERY_TRACE;
    fs.appendFileSync(trace, 'query\n');
    const holdSupportingEvidence = trace + '.hold-supporting-evidence';
    if (options?.timeoutMs === 120_000 && sql.includes('bounded_accounts AS') && fs.existsSync(holdSupportingEvidence)) {
      this.meetingScopeVerified = true;
      return super.query(sql, { ...options, timeoutMs: 25_000 });
    }
    const supportingEvidence = this.meetingScopeVerified || sql.includes('native_contact_details');
    while (supportingEvidence && fs.existsSync(holdSupportingEvidence)) {
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    return super.query(sql, options);
  }
}
export async function resolve(specifier, context, nextResolve) {
  if (specifier.endsWith('persistent-snowflake-session.mjs')) return { url: import.meta.url, shortCircuit: true };
  return nextResolve(specifier, context);
}
