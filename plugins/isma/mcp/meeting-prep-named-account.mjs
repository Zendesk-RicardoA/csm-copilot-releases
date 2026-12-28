// Resolve one account under the signed-in user's existing read-only source role.
import { createHash } from 'node:crypto';
import { BetaError } from './core.mjs';
import { parseSnowflakeProbe } from './credential-bridges.mjs';

export const NAMED_MEETING_PREP_SCOPE = 'named_account';
const ACCOUNT_ID = /^001[A-Za-z0-9]{12}(?:[A-Za-z0-9]{3})?$/;
const DIGEST = /^[a-f0-9]{64}$/;
const MATCH_LIMIT = 10;
const field = (row, key) => row?.[key] ?? row?.[key.toLowerCase()] ?? null;
const literal = value => "'" + value.replaceAll('\\', '\\\\').replaceAll("'", "''") + "'";

export function meetingPrepAccountName(value) {
  if (typeof value !== 'string' || value.length > 160 || /[\u0000-\u001f]/.test(value) || !value.trim()) {
    throw new BetaError('INVALID_ACCOUNT_NAME', 'Provide an account name or Salesforce account ID of up to 160 characters.');
  }
  return value.trim();
}

export function buildNamedMeetingPrepAccountSql({ accountName = null, accountRefDigest = null, authority } = {}) {
  const { identitySubject, connectionName, approvedReadOnlyRoles } = authority || {};
  if (!DIGEST.test(identitySubject || '') || typeof connectionName !== 'string' || !connectionName
    || !Array.isArray(approvedReadOnlyRoles) || !approvedReadOnlyRoles.length
    || approvedReadOnlyRoles.some(role => typeof role !== 'string' || !role.trim())) {
    throw new BetaError('MEETING_PREP_SOURCE_IDENTITY_REQUIRED', 'Verify the signed-in company connection before searching for the account.');
  }
  if (Boolean(accountName) === Boolean(accountRefDigest)) {
    throw new BetaError('MEETING_PREP_ACCOUNT_SCOPE_REQUIRED', 'Use one account name or the account reference from the current case.');
  }
  if (accountRefDigest && !DIGEST.test(accountRefDigest)) {
    throw new BetaError('MEETING_PREP_ACCOUNT_DIGEST_INVALID', 'The meeting-prep case has no valid account reference.');
  }
  const exactRef = accountRefDigest
    ? "LOWER(SHA2(CONCAT('account:', account.ID), 256)) = " + literal(accountRefDigest)
    : null;
  const name = exactRef ? null : "UPPER(" + literal(meetingPrepAccountName(accountName)) + ")";
  const matching = exactRef ? [
    "SELECT account.ID AS account_id, account.NAME AS account_name, account.BILLING_COUNTRY AS billing_country, 0 AS match_rank",
    "FROM CLEANSED.SALESFORCE.SALESFORCE_ACCOUNT_BCV AS account",
    "WHERE " + exactRef,
  ].join('\n') : [
    "SELECT account.ID AS account_id, account.NAME AS account_name, account.BILLING_COUNTRY AS billing_country,",
    "  CASE WHEN UPPER(account.ID) = " + name + " THEN 0",
    "       WHEN UPPER(TRIM(account.NAME)) = " + name + " THEN 1",
    "       WHEN CONTAINS(UPPER(TRIM(account.NAME)), " + name + ") THEN 3 ELSE 5 END AS match_rank",
    "FROM CLEANSED.SALESFORCE.SALESFORCE_ACCOUNT_BCV AS account",
    "UNION ALL",
    "SELECT account.ID AS account_id, account.NAME AS account_name, account.BILLING_COUNTRY AS billing_country,",
    "  CASE WHEN UPPER(TRIM(company.NAME)) = " + name + " THEN 2",
    "       WHEN CONTAINS(UPPER(TRIM(company.NAME)), " + name + ") THEN 4 ELSE 5 END AS match_rank",
    "FROM CLEANSED.SALESFORCE.SALESFORCE_ACCOUNT_BCV AS account",
    "JOIN CLEANSED.GAINSIGHT.GAINSIGHT_COMPANY_BCV AS company ON company.SFDC_ACCOUNT_ID = account.ID",
  ].join('\n');

  return [
    "WITH named_meeting_prep_matches AS (", matching,
    "), best_rank AS (",
    "  SELECT MIN(match_rank) AS match_rank FROM named_meeting_prep_matches WHERE match_rank < 5",
    "), candidates AS (",
    "  SELECT DISTINCT matched.account_id, matched.account_name, matched.billing_country",
    "  FROM named_meeting_prep_matches AS matched",
    "  JOIN best_rank AS best ON matched.match_rank = best.match_rank",
    "  WHERE LOWER(SHA2(CONCAT(" + literal(connectionName) + ", ':', CURRENT_USER()), 256)) = " + literal(identitySubject),
    "    AND UPPER(CURRENT_ROLE()) IN (" + approvedReadOnlyRoles.map(role => literal(role.toUpperCase())).join(', ') + ")",
    "  ORDER BY matched.account_name, matched.billing_country, matched.account_id",
    "  LIMIT " + (MATCH_LIMIT + 1),
    ")",
    "SELECT 'scope' AS row_type, CURRENT_USER() AS current_user, CURRENT_ROLE() AS current_role,",
    "  CURRENT_WAREHOUSE() AS current_warehouse, NULL::STRING AS account_id,",
    "  NULL::STRING AS account_name, NULL::STRING AS billing_country",
    "UNION ALL",
    "SELECT 'account' AS row_type, NULL, NULL, NULL, account_id, account_name, billing_country FROM candidates",
    "ORDER BY row_type DESC, account_name, billing_country, account_id",
  ].join('\n');
}

export async function readSourceNamedMeetingPrepAccount({
  session, accountName, accountRefDigest, authority, timeoutMs,
}) {
  const sql = buildNamedMeetingPrepAccountSql({ accountName, accountRefDigest, authority });
  const rows = await session.query(sql, { timeoutMs });
  const scopes = Array.isArray(rows) ? rows.filter(row => field(row, 'ROW_TYPE') === 'scope') : [];
  if (scopes.length !== 1) {
    throw new BetaError('MEETING_PREP_SOURCE_IDENTITY_REQUIRED', 'The source did not return one verified company identity.');
  }
  const probe = parseSnowflakeProbe(JSON.stringify(scopes), authority);
  if (probe.identity.subject !== authority.identitySubject) {
    throw new BetaError('MEETING_PREP_SOURCE_IDENTITY_MISMATCH', 'The signed-in account changed. Verify your company connection before continuing.');
  }
  if (!probe.snowflake.read_only_verified) {
    throw new BetaError('MEETING_PREP_READ_ONLY_ROLE_REQUIRED', 'The current source role is not approved for read-only account lookup.');
  }
  const accounts = new Map();
  for (const row of rows.filter(item => field(item, 'ROW_TYPE') === 'account')) {
    const accountId = field(row, 'ACCOUNT_ID');
    const accountName = field(row, 'ACCOUNT_NAME');
    const billingCountry = field(row, 'BILLING_COUNTRY');
    const original = accounts.get(accountId);
    if (!ACCOUNT_ID.test(accountId || '') || typeof accountName !== 'string' || !accountName.trim()
      || original && (original.accountName !== accountName || original.billingCountry !== billingCountry)) {
      throw new BetaError('MEETING_PREP_ACCOUNT_IDENTITY_UNRESOLVED', 'The account source returned missing or conflicting identities.');
    }
    accounts.set(accountId, { accountId, accountName, billingCountry });
  }
  if (accountRefDigest) {
    const selected = [...accounts.values()][0];
    const actualDigest = selected && createHash('sha256').update('account:' + selected.accountId).digest('hex');
    if (accounts.size !== 1 || actualDigest !== accountRefDigest) {
      return { status: 'account_not_found', next_action: 'The exact account from this case is no longer available under the current source permissions.' };
    }
  }
  if (!accounts.size) return { status: 'account_not_found', next_action: 'No matching account was returned under the current source permissions. Check the name.' };
  if (accounts.size > 1) {
    const matches = [...accounts.values()].slice(0, MATCH_LIMIT);
    return {
      status: 'account_selection_required',
      accounts: matches.map(account => ({ account_display_name: account.accountName, billing_country: account.billingCountry })),
      source_limit_reached: accounts.size > MATCH_LIMIT,
      next_action: 'Use the exact account name to refine the match. If listed names remain indistinguishable, use the Salesforce account ID.',
    };
  }
  const { accountId, accountName: selectedName } = [...accounts.values()][0];
  return { status: 'selected', accountId, accountName: selectedName, account_scope: NAMED_MEETING_PREP_SCOPE };
}
