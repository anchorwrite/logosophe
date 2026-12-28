import {dashboardResponse} from '@/lib/tenant-dashboard-api';
import {workflowSettings} from '@/lib/dashboard-workflow-settings';
export async function POST(request:Request){return dashboardResponse(()=>workflowSettings(request,true));}
