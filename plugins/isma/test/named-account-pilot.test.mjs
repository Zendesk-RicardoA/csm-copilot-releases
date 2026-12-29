import test from "node:test";
import assert from "node:assert/strict";
import { NamedAccountPilot, exactAccountAuthoritySql } from "../mcp/named-account-pilot.mjs";

const fields = ["Gsid", "Name", "SfdcAccountId", "Success_Owner_c__gc"];
const company = { Gsid: "a".repeat(36), Name: "Example North", SfdcAccountId: "001123456789012345", Success_Owner_c__gc: "b".repeat(36) };
const authority = { accountName: company.Name, accountId: company.SfdcAccountId, ownerId: company.Success_Owner_c__gc };

async function verify(pilot, { source = authority, firstRows = [company], finalRows = [company] } = {}) {
  const started = pilot.start({ accountName: company.Name, owner: "owner", readAuthority: async () => source });
  const reply = (state, result) => pilot.accept({
    owner: "owner", ref: started.named_account_ref, requestRef: state.native_request.request_ref, result: { result: true, data: result },
  });
  const named = await reply(started, { company: { fields: fields.map(fieldName => ({ fieldName })) } });
  assert.equal(named.native_request.arguments.query.where[0].name, "Name");
  const crosswalk = await reply(named, firstRows);
  if (!crosswalk.native_request) return { state: crosswalk, ref: started.named_account_ref };
  assert.equal(crosswalk.native_request.arguments.query.where[0].name, "SfdcAccountId");
  return { state: await reply(crosswalk, finalRows), ref: started.named_account_ref };
}

test("reuses only an exact owner-bound account matching both sources", async () => {
  const pilot = new NamedAccountPilot();
  const { state, ref } = await verify(pilot);
  assert.equal(state.status, "verified");
  assert.equal(state.same_salesforce_id && state.same_current_success_owner, true);
  assert.equal(pilot.selection({ owner: "owner", ref, accountName: company.Name }).accountId, company.SfdcAccountId);
  assert.equal(pilot.selection({ owner: "other", ref, accountName: company.Name }), null);
  assert.equal(pilot.selection({ owner: "owner", ref, accountName: "Example" }), null);
});

test("falls back on duplicate matches, missing Salesforce confirmation, or changed ownership", async () => {
  for (const change of [
    { firstRows: [company, company] },
    { finalRows: [company, company] },
    { source: null },
    { source: { ...authority, accountId: "001000000000000000" } },
    { finalRows: [{ ...company, Success_Owner_c__gc: "c".repeat(36) }] },
    { source: { ...authority, ownerId: "c".repeat(36) } },
  ]) {
    const pilot = new NamedAccountPilot();
    const { state, ref } = await verify(pilot, change);
    assert.equal(state.status, "use_standard_lookup");
    assert.equal(pilot.selection({ owner: "owner", ref, accountName: company.Name }), null);
  }
});

test("the Salesforce and owner checks use an exact escaped name and the signed-in user", () => {
  const sql = exactAccountAuthoritySql("Example's North");
  assert.match(sql, /UPPER\('Example''s North'\)/);
  assert.match(sql, /LOWER\(CURRENT_USER\(\)\)/);
});

test("a valid proof cannot open a different renewal CTA account", async () => {
  const pilot = new NamedAccountPilot();
  const { ref } = await verify(pilot);
  const exact = { accountId: authority.accountId, accountName: authority.accountName };
  assert.equal(pilot.forSelectedCta({ owner: "owner", ref, selection: exact }).accountId, authority.accountId);
  assert.throws(() => pilot.forSelectedCta({
    owner: "owner", ref, selection: { ...exact, accountId: "001999999999999999" },
  }), { code: "CROSS_JOURNEY_ACCOUNT_MISMATCH" });
  assert.equal(pilot.forSelectedCta({ owner: "other", ref, selection: exact }), null);
});

test("a Daily Focus selection verifies by its bound ID across different display names", async () => {
  const pilot = new NamedAccountPilot();
  const reportName = "Invented Storefront";
  const bound = { accountId: authority.accountId, ownerId: authority.ownerId };
  let requestedAccount;
  let state = pilot.start({ owner: "owner", accountName: reportName, bound,
    readAuthority: async (name, id) => {
      requestedAccount = { name, id };
      return authority;
    } });
  const ref = state.named_account_ref;
  const submit = result => pilot.accept({ owner: "owner", ref,
    requestRef: state.native_request.request_ref, result: { result: true, data: result } });
  state = await submit({ company: { fields: fields.map(fieldName => ({ fieldName })) } });
  assert.deepEqual(requestedAccount, { name: reportName, id: authority.accountId });
  assert.equal(state.native_request.arguments.query.where[0].name, "SfdcAccountId");
  state = await submit([company]);
  assert.equal(state.status, "verified");
  assert.equal(state.account_display_name, authority.accountName);
  assert.equal(pilot.selection({ owner: "owner", ref, accountName: reportName }).accountId, authority.accountId);
  assert.equal(pilot.selection({ owner: "another owner", ref, accountName: reportName }), null);
  const named = pilot.start({ owner: "owner", accountName: reportName, readAuthority: async () => null });
  assert.equal(named.status, "awaiting_gainsight");
  assert.notEqual(named.named_account_ref, ref);
});
