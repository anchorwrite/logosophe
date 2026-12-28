import {dashboardResponse,tenantDashboardApi} from '@/lib/tenant-dashboard-api';
import {workflowList} from '@/lib/dashboard-workflow';
export async function GET(request:Request){return dashboardResponse(async()=>{const context=await tenantDashboardApi(request);return workflowList(context,request,true);});}
