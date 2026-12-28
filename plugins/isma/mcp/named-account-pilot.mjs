import { randomUUID } from "node:crypto";
import { BetaError } from "./core.mjs";
import { meetingPrepAccountName } from "./meeting-prep-named-account.mjs";
import { parseNativeResult, availableFields, fieldNames, recordsOf, wasLimited } from "./renewal-native-gainsight.mjs";

const CRM_ID = /^001[A-Za-z0-9]{12}(?:[A-Za-z0-9]{3})?$/;
const GSID = /^[A-Za-z0-9-]{36}$/;
const READ_WINDOW_MS = 75_000;
const PROOF_WINDOW_MS = 5 * 60_000;
const normalize = value => String(value ?? "").trim().toUpperCase();

export function exactAccountAuthoritySql(name, accountId = null) {
  const exact = meetingPrepAccountName(name).replaceAll("\\", "\\\\").replaceAll("'", "''");
  if (accountId !== null && !CRM_ID.test(accountId)) throw new BetaError("INVALID_ACCOUNT_SELECTION", "Use the Salesforce ID bound to the selected report item.");
  const filter = accountId ? "ID = '" + accountId + "'" : "UPPER(TRIM(NAME)) = UPPER('" + exact + "')";
  return `
WITH authenticated_user AS (
  SELECT GSID FROM CLEANSED.GAINSIGHT.GAINSIGHT_USER_BCV
  WHERE LOWER(EMAIL) = LOWER(CURRENT_USER())
  LIMIT 2
), canonical_account AS (
  SELECT ID, NAME FROM CLEANSED.SALESFORCE.SALESFORCE_ACCOUNT_BCV
  WHERE ${filter}
  LIMIT 2
)
SELECT account.ID AS ACCOUNT_ID, account.NAME AS ACCOUNT_NAME, csm.GSID AS OWNER_ID,
  CURRENT_ROLE() AS ROLE_NAME
FROM canonical_account AS account CROSS JOIN authenticated_user AS csm
LIMIT 2`.trim();
}

function companyRequest(read, field, value) {
  return {
    object_name: "company", select: read.fields,
    where: [{ name: field, operator: "EQ", value: [value], alias: "A" }],
    where_filter_expression: "A", limit: 2,
  };
}

function companyMatch(data, read) {
  const rows = recordsOf(data);
  if (rows.length !== 1 || wasLimited(data, 1)) return null;
  const [company, name, account, owner] = read.fields.map(field => rows[0][field]);
  return GSID.test(company) && CRM_ID.test(account) && GSID.test(owner) && (read.bound ? account === read.bound.accountId : normalize(name) === normalize(read.name))
    ? { company, account, owner } : null;
}

export class NamedAccountPilot {
  #reads = new Map();

  start({ owner, accountName, readAuthority, bound = null }) {
    const name = meetingPrepAccountName(accountName);
    const now = Date.now();
    for (const [ref, read] of this.#reads) {
      if (read.proofUntil <= now) this.#reads.delete(ref);
      else if (read.owner === owner && normalize(read.name) === normalize(name) && !read.failed
        && (bound ? (read.selection?.accountId ?? read.bound?.accountId) === bound.accountId : !read.bound)
        && (read.selection || now < read.readUntil)) {
        return this.#status(read);
      }
    }
    const read = { ref: randomUUID(), name, owner, bound, readUntil: now + READ_WINDOW_MS, proofUntil: now + PROOF_WINDOW_MS };
    this.#reads.set(read.ref, read);
    this.#request(read, "metadata", "get_object_metadata", { object_name: "company" });
    read.authority = Promise.resolve().then(() => readAuthority(name, bound?.accountId ?? null)).catch(() => ({ failure: "authority_unavailable" }));
    return this.#status(read);
  }

  #status(read) {
    if (read.selection && Date.now() < read.proofUntil) {
      return { status: "verified", named_account_ref: read.ref, account_display_name: read.selection.accountName,
        same_salesforce_id: true, same_current_success_owner: true };
    }
    if (read.failed || Date.now() >= read.readUntil) return { status: "use_standard_lookup", reason: read.failure ?? "verification_deadline" };
    return { status: read.request ? "awaiting_gainsight" : "checking_salesforce", named_account_ref: read.ref,
      ...(read.request ? { native_request: read.request } : {}) };
  }

  #request(read, step, tool, args) {
    read.step = step;
    read.request = { request_ref: randomUUID(), provider: "gainsight", tool, arguments: args };
  }

  async accept({ owner, ref, requestRef, result }) {
    const read = this.#reads.get(ref);
    if (!read || read.owner !== owner || read.request?.request_ref !== requestRef || Date.now() >= read.readUntil) {
      throw new BetaError("NAMED_ACCOUNT_REQUEST_UNAVAILABLE", "Use the natural account lookup or the current issued Gainsight request.");
    }
    read.request = null;
    try {
      const data = parseNativeResult(result);
      if (!data.result) throw new Error("gainsight_unavailable");
      if (read.step === "metadata") {
        read.fields = fieldNames(availableFields(data, "company"), ["Gsid", "Name", "SfdcAccountId", "Success_Owner_c__gc"]);
        if (!read.fields) throw new Error("gainsight_fields_unavailable");
        this.#request(read, read.bound ? "bound_id" : "name", "run_query", {
          query: read.bound ? companyRequest(read, read.fields[2], read.bound.accountId) : companyRequest(read, read.fields[1], read.name),
        });
      } else {
        const match = companyMatch(data, read);
        if (!match) throw new Error("gainsight_company_not_unique_or_invalid");
        if (read.step === "name") {
          read.match = match;
          this.#request(read, "crosswalk", "run_query", { query: companyRequest(read, read.fields[2], match.account) });
        } else {
          const authority = await read.authority;
          if (Date.now() >= read.readUntil) throw new Error("verification_deadline");
          if (!authority || authority.failure) throw new Error(authority?.failure ?? "salesforce_exact_match_unavailable");
          if (read.match && (match.company !== read.match.company || match.account !== read.match.account || match.owner !== read.match.owner)) {
            throw new Error("gainsight_crosswalk_changed");
          }
          if (match.account !== authority.accountId || (!read.bound && normalize(authority.accountName) !== normalize(read.name))) {
            throw new Error("salesforce_id_mismatch");
          }
          if (match.owner !== authority.ownerId || (read.bound?.ownerId && match.owner !== read.bound.ownerId)) {
            throw new Error("success_owner_mismatch");
          }
          read.selection = { status: "selected", accountId: match.account, accountName: authority.accountName, account_scope: "csm_book" };
          read.readUntil = 0;
        }
      }
    } catch (error) {
      read.failed = true;
      read.failure = /^[a-z_]+$/.test(error?.message ?? "") ? error.message : "identity_unavailable";
      read.match = null;
    }
    return this.#status(read);
  }

  forSelectedCta({ owner, ref, selection }) {
    const read = this.#reads.get(ref);
    if (!read || read.owner !== owner || !read.selection || Date.now() >= read.proofUntil) return null;
    if (read.selection.accountId !== selection.accountId) {
      throw new BetaError("CROSS_JOURNEY_ACCOUNT_MISMATCH", "This verified account belongs to a different CTA account.");
    }
    return this.selection({ owner, ref, accountName: selection.accountName });
  }

  selection({ owner, ref, accountName }) {
    const read = this.#reads.get(ref);
    if (!read || read.owner !== owner || !read.selection || Date.now() >= read.proofUntil ||
        ![read.name, read.selection.accountName].some(name => normalize(name) === normalize(accountName))) return null;
    return { ...read.selection, expiresAt: read.proofUntil };
  }
}
