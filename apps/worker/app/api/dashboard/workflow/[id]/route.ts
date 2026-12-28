import {dashboardResponse,dashboardJson,tenantDashboardApi,DashboardError} from '@/lib/tenant-dashboard-api';
import {workflowDetails,changeWorkflow} from '@/lib/dashboard-workflow';
type Context={params:Promise<{id:string}>};
export async function GET(request:Request,{params}:Context){return dashboardResponse(async()=>workflowDetails(await tenantDashboardApi(request),(await params).id));}
export async function PUT(request:Request,{params}:Context){return dashboardResponse(async()=>{
  const context=await tenantDashboardApi(request),body=await request.json().catch(()=>null) as {action?:string;permanent?:boolean}|null;
  if(!body||typeof body.action!=='string')throw new DashboardError(400,'Action required');
  await changeWorkflow(context,(await params).id,body.action==='hard_delete'?'delete':body.action,body.action==='hard_delete'||body.permanent===true);return dashboardJson({success:true});
});}
