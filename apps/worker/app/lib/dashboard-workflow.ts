import {auditStatement} from './audit-log';
import {DashboardError,dashboardJson,tenantDashboardApi,tenantFilter} from './tenant-dashboard-api';
type Context=Awaited<ReturnType<typeof tenantDashboardApi>>;
type Workflow={Id:string;TenantId:string;InitiatorEmail:string;Title:string|null;Status:string;CreatedAt:string;UpdatedAt:string;CompletedAt:string|null;CompletedBy:string|null};
export function workflowSelection(context:Context,request:Request,alias='w'){
  const query=new URL(request.url).searchParams;
  const ids=[...(query.get('tenantIds')||'').split(','),query.get('tenantId')||''];
  return tenantFilter(context.scope,ids,`${alias}.TenantId`);
}
export function workflowPage(request:Request){
  const query=new URL(request.url).searchParams;
  const integer=(key:string,fallback:number,max:number)=>{const raw=query.get(key);if(raw===null)return fallback;const n=Number(raw);if(!Number.isSafeInteger(n)||n<0||n>max)throw new DashboardError(400,'Invalid pagination');return n;};
  return {limit:Math.max(1,integer('limit',50,200)),offset:integer('offset',0,1000000)};
}
export async function workflowRecord(context:Context,id:string){
  const filter=tenantFilter(context.scope,[],'TenantId');
  const workflow=await context.db.prepare(`SELECT * FROM Workflows WHERE Id=? AND ${filter.sql}`).bind(id,...filter.values).first<Workflow>();
  if(!workflow)throw new DashboardError(404,'Workflow not found');
  return workflow;
}
const summary=`w.*,t.Name AS TenantName,
 (SELECT tu.RoleId FROM TenantUsers tu WHERE tu.Email=w.InitiatorEmail AND tu.TenantId=w.TenantId) AS initiatorRole,
 COALESCE((SELECT h.EventType FROM WorkflowHistory h WHERE h.WorkflowId=w.Id AND h.TenantId=w.TenantId ORDER BY h.rowid DESC LIMIT 1),CASE WHEN w.Status='active' THEN 'created' ELSE w.Status END) AS EventType,
 COALESCE((SELECT h.EventTimestamp FROM WorkflowHistory h WHERE h.WorkflowId=w.Id AND h.TenantId=w.TenantId ORDER BY h.rowid DESC LIMIT 1),w.UpdatedAt) AS EventTimestamp,
 (SELECT h.EventPerformedBy FROM WorkflowHistory h WHERE h.WorkflowId=w.Id AND h.TenantId=w.TenantId ORDER BY h.rowid DESC LIMIT 1) AS EventPerformedBy,
 (SELECT COUNT(*) FROM WorkflowMessages m WHERE m.WorkflowId=w.Id) AS messageCount,
 (SELECT COUNT(*) FROM WorkflowParticipants p WHERE p.WorkflowId=w.Id) AS participantCount,
 (SELECT MAX(CreatedAt) FROM WorkflowMessages m WHERE m.WorkflowId=w.Id) AS lastActivity`;
export async function workflowList(context:Context,request:Request,history=false){
  const filter=workflowSelection(context,request),{limit,offset}=workflowPage(request);
  const status=new URL(request.url).searchParams.get('status');
  const conditions=[filter.sql],values:unknown[]=[...filter.values];
  if(status==='active')conditions.push("w.Status IN ('active','reactivated')");
  else if(status&&status!=='all'){conditions.push('w.Status=?');values.push(status);}
  else conditions.push(history?"w.Status IN ('completed','terminated','deleted')":"w.Status!='deleted'");
  const where=conditions.join(' AND ');
  const total=await context.db.prepare(`SELECT COUNT(*) AS total FROM Workflows w WHERE ${where}`).bind(...values).first<{total:number}>();
  const rows=await context.db.prepare(`SELECT ${summary} FROM Workflows w LEFT JOIN Tenants t ON t.Id=w.TenantId WHERE ${where} ORDER BY w.UpdatedAt DESC,w.Id LIMIT ? OFFSET ?`).bind(...values,limit,offset).all<Workflow>();
  return dashboardJson({success:true,workflows:rows.results,total:total?.total||0});
}
export async function workflowDetails(context:Context,id:string){
  const workflow=await workflowRecord(context,id);
  const tenant=await context.db.prepare('SELECT Name FROM Tenants WHERE Id=?').bind(workflow.TenantId).first<{Name:string}>();
  const participants=(await context.db.prepare("SELECT ParticipantEmail AS email,Role AS role,JoinedAt AS joinedAt,'active' AS status FROM WorkflowParticipants WHERE WorkflowId=? ORDER BY JoinedAt").bind(id).all()).results;
  const messages=(await context.db.prepare(`SELECT m.Id AS id,m.SenderEmail AS senderEmail,m.Content AS content,m.CreatedAt AS timestamp,m.MessageType AS messageType,
    (SELECT p.Role FROM WorkflowParticipants p WHERE p.WorkflowId=m.WorkflowId AND p.ParticipantEmail=m.SenderEmail) AS senderRole
    FROM WorkflowMessages m WHERE WorkflowId=? ORDER BY CreatedAt DESC,Id DESC LIMIT 50`).bind(id).all()).results.reverse();
  const count=await context.db.prepare('SELECT COUNT(*) AS total FROM WorkflowMessages WHERE WorkflowId=?').bind(id).first<{total:number}>();
  return dashboardJson({success:true,workflow:{...workflow,TenantName:tenant?.Name,completedAt:workflow.CompletedAt,participants,messages,messageCount:count?.total||0,participantCount:participants.length}});
}
/** Updates and their history snapshot commit together. No remote Worker or identity supplied by the client. */
export async function changeWorkflow(context:Context,id:string,action:string,permanent=false){
  const workflow=await workflowRecord(context,id);
  if(permanent){
    if(context.scope.kind!=='system')throw new DashboardError(403,'Only system administrators can permanently delete workflows');
    if(workflow.Status!=='deleted')throw new DashboardError(409,'Move the workflow to deleted history first');
    await context.db.batch([
      ...['WorkflowMessages','WorkflowParticipants','WorkflowInvitations'].map(table=>context.db.prepare(`DELETE FROM ${table} WHERE WorkflowId=? AND EXISTS(SELECT 1 FROM Workflows WHERE Id=? AND TenantId=? AND Status='deleted')`).bind(id,id,workflow.TenantId)),
      context.db.prepare("DELETE FROM Workflows WHERE Id=? AND TenantId=? AND Status='deleted'").bind(id,workflow.TenantId),auditStatement(context.db,{actor:context.email,tenant:workflow.TenantId,category:'workflow_operations',action:'workflow_permanently_deleted',access:'delete',target:id},true)]);return;
  }
  const transitions:Record<string,{from:string[];to:string;event:string}>={
    terminate:{from:['active','reactivated'],to:'terminated',event:'terminated'},
    reactivate:{from:['terminated','completed'],to:'active',event:'reactivated'},
    delete:{from:['active','reactivated','terminated','completed'],to:'deleted',event:'deleted'},
  };
  const transition=transitions[action];
  if(!transition)throw new DashboardError(400,'Supported actions are terminate, reactivate and delete');
  if(!transition.from.includes(workflow.Status))throw new DashboardError(409,'The action is not valid for the current workflow status');
  const now=new Date().toISOString(),eventId=crypto.randomUUID();
  // Insert only for the status we read, then apply that exact snapshot. A concurrent
  // change produces no event or update, rather than overwriting another action.
  const result=await context.db.batch([
    context.db.prepare(`INSERT INTO WorkflowHistory(Id,WorkflowId,TenantId,InitiatorEmail,Title,Status,CreatedAt,UpdatedAt,CompletedAt,CompletedBy,DeletedAt,DeletedBy,EventType,EventTimestamp,EventPerformedBy)
      SELECT ?,Id,TenantId,InitiatorEmail,COALESCE(Title,''),?,CreatedAt,?,${action==='reactivate'?'NULL,NULL':'CompletedAt,CompletedBy'},?,?,?, ?,?
      FROM Workflows WHERE Id=? AND TenantId=? AND Status=? AND UpdatedAt=?`)
      .bind(eventId,transition.to,now,action==='delete'?now:null,action==='delete'?context.email:null,transition.event,now,context.email,id,workflow.TenantId,workflow.Status,workflow.UpdatedAt),
    context.db.prepare(`UPDATE Workflows SET Status=?,UpdatedAt=?,CompletedAt=${action==='reactivate'?'NULL':'CompletedAt'},CompletedBy=${action==='reactivate'?'NULL':'CompletedBy'}
      WHERE Id=? AND EXISTS(SELECT 1 FROM WorkflowHistory WHERE Id=?)`).bind(transition.to,now,id,eventId),
    auditStatement(context.db,{actor:context.email,tenant:workflow.TenantId,category:'workflow_operations',action:`workflow_${transition.event}`,target:id,details:{previous:workflow.Status,next:transition.to}},true),
  ]);
  if(!result[0].meta.changes)throw new DashboardError(409,'Workflow changed; reload and try again');
}
export async function workflowBulk(context:Context,request:Request,deleteOnly=false){
  const body=await request.json().catch(()=>null) as {action?:string;workflowIds?:string[]}|null;
  const ids=body?.workflowIds;
  if(!Array.isArray(ids)||!ids.length||ids.length>100||ids.some(id=>typeof id!=='string'||!id)||new Set(ids).size!==ids.length)throw new DashboardError(400,'Choose between 1 and 100 distinct workflows');
  if(deleteOnly&&context.scope.kind!=='system')throw new DashboardError(403,'Only system administrators can permanently delete workflows');
  const action=deleteOnly?'delete':body?.action;
  if(!action||!['terminate','reactivate','delete'].includes(action))throw new DashboardError(400,'Unsupported workflow action');
  // Verify every selected record before changing any, so a forged cross-tenant
  // selection never causes a partial action on the caller's own records.
  for(const id of ids)await workflowRecord(context,id);
  const successful:string[]=[],failed:{id:string;error:string}[]=[];
  for(const id of ids){try{await changeWorkflow(context,id,action,deleteOnly);successful.push(id);}catch(error){failed.push({id,error:error instanceof DashboardError?error.message:'Operation failed'});}}
  return dashboardJson({success:true,processedCount:successful.length,failedCount:failed.length,totalCount:ids.length,errors:failed.map(r=>r.error),results:{successful,failed},message:`Updated ${successful.length} workflows.`});
}
