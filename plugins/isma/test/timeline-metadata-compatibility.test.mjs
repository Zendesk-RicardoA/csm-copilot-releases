import test from "node:test";
import assert from "node:assert/strict";
import { AccountTimelineReads } from "../mcp/account-timeline.mjs";
import { availableFields, fieldNames } from "../mcp/renewal-native-gainsight.mjs";

const ownerRef = "invented-owner";
const selection = {accountId: "001FAKE00000001", accountName: "Invented account"};
const companyId = "11111111-2222-4333-8444-555555555555";
const now = () => Date.parse("2026-11-15T12:00:00Z");
const columns = ["fieldName", "label", "dataType", "picklistValues", "lookupVia", "lookupTarget"];
const short = name => [name, name, "STRING"];
const metadata = (object, rows) => ({result:true, data:{[object]:{fields:{_cols:columns,rows}}}});
const company = metadata("company", [short("Gsid"),short("SfdcAccountId"),["Industry","Industry","PICKLIST",[]]]);
const activity = metadata("activity_timeline",[short("Gsid"),["GsCompanyId","Account","LOOKUP",null,"Company","company"],short("ActivityDate"),short("TypeName")]);

function submit(reads, state, request, result) {
  return reads.accept({ownerRef,ref:state.account_timeline_ref,request_ref:request.request_ref,source_status:"ok",result});
}

test("short metadata rows support company verification, Timeline dates and types, and no private fields", () => {
  const reads=new AccountTimelineReads({now});
  const state=reads.start({ownerRef,selection});
  const [a,b]=state.native_requests;
  submit(reads,state,a,{content:[{type:"text",text:JSON.stringify(company)}]});
  const checked=submit(reads,state,b,activity);
  assert.deepEqual(checked.native_requests.map(x=>x.tool),["run_query"]);
  const crosswalk=checked.native_requests[0];
  assert.deepEqual(crosswalk.arguments.query.select,["Gsid","SfdcAccountId"]);
  const next=submit(reads,state,crosswalk,{result:true,data:[{Gsid:companyId,SfdcAccountId:selection.accountId}]});
  const [request]=next.native_requests;
  assert.equal(request.tool,"fetch_timeline_activity_list");
  assert.deepEqual(request.arguments.select,["Gsid","GsCompanyId","ActivityDate","TypeName"]);
  const result=submit(reads,state,request,{result:true,data:{records:[{Gsid:"22222222-2222-4333-8444-555555555555",GsCompanyId:companyId,ActivityDate:"2026-11-11",TypeName:"Call"}]}});
  assert.equal(result.status,"ready");
  assert.deepEqual(result.timeline.rows,[{date:"2026-11-11",type:"Call"}]);
  assert.ok(!JSON.stringify(result).includes(companyId));
});

test("compact aliases and reordered fields accept only a unique, present column", () => {
  const parse=(_cols,rows)=>fieldNames(availableFields({data:{company:{allFields:{_cols,rows}}}},"company"),["Gsid"]);
  assert.deepEqual(parse(["l","f","t"],[["Label","Gsid"]]),["Gsid"]);
  assert.deepEqual(parse(["fieldName","label"],[["Gsid"]]),["Gsid"]);
  assert.equal(parse(["label","fieldName"],[["Gsid"]]),null);
  assert.equal(parse(["fieldName","fieldName"],[["Gsid","Gsid"]]),null);
  assert.equal(parse(["fieldName","f"],[["Gsid","Other"]]),null);
  assert.equal(parse(["fieldName"],[["Gsid","unmapped"]]),null);
  assert.equal(parse(["label"],[["Gsid"]]),null);
});

test("missing required company and activity fields have distinct, safe diagnostics", () => {
  for (const [object,remaining,missing] of [["company",["Gsid"],"SfdcAccountId"],["activity_timeline",["Gsid","GsCompanyId","ActivityDate"],"TypeName"]]) {
    const reads=new AccountTimelineReads({now}), state=reads.start({ownerRef,selection});
    const request=state.native_requests.find(x=>x.arguments.object_name===object);
    const result=submit(reads,state,request,metadata(object,remaining.map(short)));
    assert.equal(result.status,"unavailable");
    assert.ok(result.timeline.reason.includes(missing));
    assert.deepEqual(result.timeline.rows,[]);
  }
});

test("a failed name lookup cannot shadow a later verified selection or be confused with an account switch", async () => {
  const reads=new AccountTimelineReads({now}), scopeKey="one-invented-name";
  const failed=reads.start({ownerRef,scopeKey,readSelection:async()=>null});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(reads.status({ownerRef,ref:failed.account_timeline_ref}).status,"unavailable");
  const fresh=reads.start({ownerRef,scopeKey,selection});
  assert.equal(fresh.native_requests.length,2);
  assert.notEqual(fresh.account_timeline_ref,failed.account_timeline_ref);
  assert.throws(()=>reads.status({ownerRef,ref:failed.account_timeline_ref}),{code:"ACCOUNT_TIMELINE_READ_UNAVAILABLE"});
  assert.throws(()=>reads.start({ownerRef,scopeKey,selection:{...selection,accountId:"001FAKE00000002"}}),{code:"ACCOUNT_TIMELINE_SCOPE_CHANGED"});
});
