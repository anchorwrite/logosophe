import {dashboardResponse,dashboardJson,tenantDashboardApi} from '@/lib/tenant-dashboard-api';
import {workflowRecord,workflowPage} from '@/lib/dashboard-workflow';
export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){return dashboardResponse(async()=>{
  const context=await tenantDashboardApi(request),{id}=await params;await workflowRecord(context,id);
  const {limit,offset}=workflowPage(request);
  const messages=await context.db.prepare('SELECT * FROM WorkflowMessages WHERE WorkflowId=? ORDER BY CreatedAt,Id LIMIT ? OFFSET ?').bind(id,limit,offset).all();
  const count=await context.db.prepare('SELECT COUNT(*) AS total FROM WorkflowMessages WHERE WorkflowId=?').bind(id).first<{total:number}>();
  return dashboardJson({success:true,messages:messages.results,total:count?.total||0});
});}
