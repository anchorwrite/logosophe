import {auth} from '@/auth';
import {getDB} from '@/lib/request-context';
import {dashboardAccess} from '@/lib/dashboard-access';
import {tenantContentIds} from '@/lib/tenant-content-access';
import {workflowDetails} from '@/lib/dashboard-workflow';
import {dashboardResponse,dashboardJson,DashboardError} from '@/lib/tenant-dashboard-api';
export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){return dashboardResponse(async()=>{
 const session=await auth();if(!session?.user?.email)throw new DashboardError(401,'Unauthorized');
 const db=await getDB(),email=session.user.email,{id}=await params,admin=await dashboardAccess(db,email);
 const scope=admin.kind==='system'?admin:{kind:'tenant' as const,tenantIds:await tenantContentIds(db,email)};
 const stored=await db.prepare('SELECT TenantId FROM Workflows WHERE Id=?').bind(id).first<{TenantId:string}>();
 if(!stored){
  const snapshot=await db.prepare('SELECT * FROM WorkflowHistory WHERE WorkflowId=? ORDER BY EventTimestamp DESC LIMIT 1').bind(id).first<{TenantId:string}>();
  if(!snapshot||admin.kind!=='system'&&!admin.tenantIds.includes(snapshot.TenantId))throw new DashboardError(404,'Workflow not found');
  return dashboardJson({success:true,workflow:snapshot});
 }
 if(admin.kind!=='system'&&!admin.tenantIds.includes(stored.TenantId)&&!await db.prepare('SELECT 1 FROM WorkflowParticipants WHERE WorkflowId=? AND ParticipantEmail=?').bind(id,email).first())throw new DashboardError(403,'Workflow participation required');
 return workflowDetails({db,email,scope},id);
});}
