// Desktop transport for the isolated signed-in Apps Script pilot.
import {createHash} from 'node:crypto';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

const requestName='ISMA App Foundry Private Slide Copy Request.json';
const fail=(code,message)=>{throw Object.assign(new Error(message),{code});};
const privateFile=m=>m.shared===false&&m.permissions?.length===1
  &&m.permissions[0].role==='owner'&&m.permissions[0].type==='user';
const digest=value=>createHash('sha256').update(value).digest('hex');
const driveLiteral=value=>"'"+value.replace(/\\/g,"\\\\").replace(/'/g,"\\'")+"'";
const response=result=>{
  if(result?.isError||!result?.structuredContent)fail('PRIVATE_COPIER_DRIVE_UNCONFIRMED','Google did not confirm the private copier request. Check the existing draft before retrying.');
  return result.structuredContent;
};

export function createAppsScriptRequestSubmitter({tools,folderId,wait=delay,attempts=42,onProgress=()=>{}}){
  const metadata=(fileId,fields)=>tools.mcp__codex_apps__google_drive_get_file_metadata({fileId,fields}).then(response);
  const search=async(name,parent)=>{
    const conditions=["trashed = false","'me' in owners","name = "+driveLiteral(name)];
    if(parent)conditions.push(driveLiteral(parent)+" in parents");
    const result=response(await tools.mcp__codex_apps__google_drive_search({
      special_filter_query_str:conditions.join(' and '),best_effort_fetch:false,topn:2,
    }));
    if(!Array.isArray(result.results)||result.next_page_token)
      fail('PRIVATE_COPIER_DRIVE_UNCONFIRMED','The private request or audit could not be identified unambiguously.');
    return result.results;
  };
  return async request=>{
    const folder=await metadata(folderId,'id,mimeType,shared,permissions(type,role)');
    if(folder.id!==folderId||folder.mime_type!=='application/vnd.google-apps.folder'||!privateFile(folder))
      fail('PRIVATE_COPIER_DESTINATION_REQUIRED','Use the approved owner-only Drive folder.');
    if((await search(requestName)).length)
      fail('PRIVATE_COPIER_REQUEST_PENDING','Reconcile the existing copy request before starting another.');
    const directory=await mkdtemp(join(tmpdir(),'isma-copy-'));
    const path=join(directory,requestName);
    let id;
    try{
      await writeFile(path,JSON.stringify(request),{mode:0o600,flag:'wx'});
      const result=response(await tools.mcp__codex_apps__google_drive_upload_file({
        file_uri:path,file_name:requestName,mime_type:'application/json',parent_folder_id:folderId,
      }));
      id=result.id;
      if(!result.success||typeof id!=='string')fail('PRIVATE_COPIER_UPLOAD_UNCONFIRMED','Google did not confirm the copier request. Check Drive before retrying.');
    }finally{await rm(directory,{force:true,recursive:true});}
    const auditName='CSM Copilot Maintained Slide Audit '+digest(request.operationId).slice(0,16)+'.json';
    onProgress({stage:'apps_script_copy_queued'});
    for(let i=0;i<attempts;i++){
      const [requests,audits]=await Promise.all([search(requestName),search(auditName,folderId)]);
      if(requests.length>1||audits.length>1)
        fail('PRIVATE_COPIER_AUDIT_AMBIGUOUS','The copier request or its audit is ambiguous. Check the existing draft.');
      const [active]=requests,[audit]=audits;
      if(active&&active.id!==id)
        fail('PRIVATE_COPIER_REQUEST_CHANGED','The active request is different from the one created for this export.');
      if(!active&&audit?.id){
        const verified=await metadata(audit.id,'id,parents,shared,permissions(type,role)');
        if(verified.id===audit.id&&privateFile(verified)&&verified.parent_ids?.includes(folderId))
          return {consumed:true};
        fail('PRIVATE_COPIER_AUDIT_NOT_PRIVATE','The copy audit could not be verified in the private folder.');
      }
      if(i+1<attempts)await wait(3000);
    }
    fail('PRIVATE_COPIER_STILL_PENDING','Apps Script has not confirmed the copy. Reconcile the same private draft before retrying.');
  };
}
