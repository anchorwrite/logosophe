import {assertWorkflowMedia} from './workflow-media';
import {auth} from '@/auth';
import {getDB} from './request-context';
import {tenantContentIds} from './tenant-content-access';
import {dashboardAccess} from './dashboard-access';
import {dashboardResponse,dashboardJson,DashboardError,dashboardWriteOrigin} from './tenant-dashboard-api';
import {auditStatement} from './audit-log';
export async function sendWorkflowMessage(request:Request){return dashboardResponse(async()=>{
 const session=await auth();if(!session?.user?.email)throw new DashboardError(401,'Unauthorized');
 const email=session.user.email,db=await getDB();
 const enabled=await db.prepare("SELECT Value FROM SystemSettings WHERE Key='workflow_enabled'").first<{Value:string}>();
 if(enabled?.Value!=='true')throw new DashboardError(409,'Workflow system is disabled');
 if(!await dashboardWriteOrigin(request))throw new DashboardError(403,'Same-origin request required');
 const body=await request.json().catch(()=>null) as Record<string,unknown>|null;
 if(!body||typeof body.workflowId!=='string'||!body.workflowId||typeof body.content!=='string'||!body.content.trim()||body.content.length>20000)throw new DashboardError(400,'Workflow and message content required');
 const workflow=await db.prepare('SELECT Id,TenantId,Status FROM Workflows WHERE Id=?').bind(body.workflowId).first<{Id:string;TenantId:string;Status:string}>();
 if(!workflow)throw new DashboardError(404,'Workflow not found');
 if(body.tenantId!==undefined&&body.tenantId!==workflow.TenantId)throw new DashboardError(403,'Tenant does not match workflow');
 if(!(await tenantContentIds(db,email)).includes(workflow.TenantId))throw new DashboardError(403,'Access denied to tenant');
 if(!['active','reactivated'].includes(workflow.Status))throw new DashboardError(409,'Workflow is not active');
 if(!await db.prepare('SELECT 1 FROM WorkflowParticipants WHERE WorkflowId=? AND ParticipantEmail=?').bind(workflow.Id,email).first())throw new DashboardError(403,'Workflow participation required');
 const messageType=body.messageType??'response';
 if(!['request','response','upload','share_link'].includes(messageType as string))throw new DashboardError(400,'Unsupported message type');
 const scope=await dashboardAccess(db,email),manager=scope.kind==='system'||scope.tenantIds.includes(workflow.TenantId);
 let mediaId:number|null=null;
 if(body.mediaFileId!==undefined&&body.mediaFileId!==null){
  if(!Number.isSafeInteger(body.mediaFileId)||Number(body.mediaFileId)<1)throw new DashboardError(400,'Invalid media');mediaId=Number(body.mediaFileId);
  await assertWorkflowMedia(db,email,workflow.TenantId,mediaId,manager);
 }
 let shareToken:string|null=null;
 if(body.shareToken!==undefined&&body.shareToken!==null){
  if(typeof body.shareToken!=='string'||!body.shareToken||body.shareToken.length>256)throw new DashboardError(400,'Invalid share link');
  const share=await db.prepare(`SELECT s.MediaId,s.CreatedBy FROM MediaShareLinks s JOIN MediaFiles m ON m.Id=s.MediaId
   WHERE s.ShareToken=? AND s.TenantId=? AND COALESCE(m.IsDeleted,0)=0
   AND (s.ExpiresAt IS NULL OR julianday(s.ExpiresAt)>julianday('now')) AND (s.MaxAccesses IS NULL OR s.AccessCount<s.MaxAccesses)`).bind(body.shareToken,workflow.TenantId).first<{MediaId:number;CreatedBy:string}>();
  if(!share||(!manager&&share.CreatedBy!==email)||(mediaId!==null&&share.MediaId!==mediaId))throw new DashboardError(403,'Share link unavailable');shareToken=body.shareToken;
 }
 if(messageType==='upload'&&mediaId===null||messageType==='share_link'&&shareToken===null)throw new DashboardError(400,'Attachment required');
 const id=crypto.randomUUID();
 const result=await db.batch([
  db.prepare(`INSERT INTO WorkflowMessages(Id,WorkflowId,SenderEmail,Content,MessageType,MediaFileId,ShareToken,CreatedAt)
   SELECT ?,Id,?,?,?,?,?,? FROM Workflows WHERE Id=? AND TenantId=? AND Status IN ('active','reactivated')
   AND EXISTS(SELECT 1 FROM WorkflowParticipants WHERE WorkflowId=Workflows.Id AND ParticipantEmail=?)`).bind(id,email,body.content.trim(),messageType,mediaId,shareToken,new Date().toISOString(),workflow.Id,workflow.TenantId,email),
  auditStatement(db,{actor:email,tenant:workflow.TenantId,category:'workflow_operations',action:'workflow_message_sent',target:id,details:{sourceId:workflow.Id}},true),
 ]);
 if(!result[0].meta.changes)throw new DashboardError(409,'Workflow changed; reload and try again');
 return dashboardJson({success:true,messageId:id,message:'Message sent successfully'});
});}
