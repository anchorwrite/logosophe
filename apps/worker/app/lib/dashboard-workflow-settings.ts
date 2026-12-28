import {auditStatement} from './audit-log';
import {dashboardJson,DashboardError,tenantDashboardApi} from './tenant-dashboard-api';
const keys=['workflow_enabled','workflow_ssePollingIntervalMs'] as const;
const defaults={workflow_enabled:false,workflow_ssePollingIntervalMs:5000};
export async function workflowSettings(request:Request,reset=false){
 const {db,email}=await tenantDashboardApi(request,true);
 if(request.method!=='GET'){
  const body=reset?{settings:defaults}:await request.json().catch(()=>null) as {settings?:Record<string,unknown>}|null;
  const settings=body?.settings;
  if(!settings||typeof settings!=='object'||Object.keys(settings).some(k=>!keys.includes(k as typeof keys[number]))||typeof settings.workflow_enabled!=='boolean'||!Number.isInteger(settings.workflow_ssePollingIntervalMs)||Number(settings.workflow_ssePollingIntervalMs)<1000||Number(settings.workflow_ssePollingIntervalMs)>60000)
   throw new DashboardError(400,'Use an enabled flag and a polling interval between 1000 and 60000 milliseconds.');
  await db.batch(keys.map(key=>db.prepare(`INSERT INTO SystemSettings(Key,Value,UpdatedAt,UpdatedBy) VALUES(?,?,?,?) ON CONFLICT(Key) DO UPDATE SET Value=excluded.Value,UpdatedAt=excluded.UpdatedAt,UpdatedBy=excluded.UpdatedBy`).bind(key,String(settings[key]),new Date().toISOString(),email)).concat([auditStatement(db,{actor:email,action:reset?'workflow_settings_reset':'workflow_settings_updated',target:'workflow_settings',details:{enabled:settings.workflow_enabled as boolean,next:String(settings.workflow_ssePollingIntervalMs)}})]));
 }
 const rows=(await db.prepare('SELECT Key,Value,UpdatedAt,UpdatedBy FROM SystemSettings WHERE Key IN (?,?) ORDER BY UpdatedAt DESC').bind(...keys).all<{Key:string;Value:string;UpdatedAt:string;UpdatedBy:string}>()).results;
 const value=(key:string)=>rows.find(r=>r.Key===key)?.Value;
 return dashboardJson({success:true,config:{settings:{workflow_enabled:value('workflow_enabled')==='true',workflow_ssePollingIntervalMs:Number(value('workflow_ssePollingIntervalMs')||5000)},lastUpdated:rows[0]?.UpdatedAt||null,updatedBy:rows[0]?.UpdatedBy||null}});
}
