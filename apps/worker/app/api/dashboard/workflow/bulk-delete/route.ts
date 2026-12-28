import {dashboardResponse,tenantDashboardApi} from '@/lib/tenant-dashboard-api';
import {workflowBulk} from '@/lib/dashboard-workflow';
export async function POST(request:Request){return dashboardResponse(async()=>{const context=await tenantDashboardApi(request,true);return workflowBulk(context,request,true);});}
