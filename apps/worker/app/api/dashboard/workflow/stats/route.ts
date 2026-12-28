import {dashboardResponse,dashboardJson,tenantDashboardApi} from '@/lib/tenant-dashboard-api';
import {workflowSelection} from '@/lib/dashboard-workflow';
export async function GET(request:Request){return dashboardResponse(async()=>{
  const context=await tenantDashboardApi(request),filter=workflowSelection(context,request);
  const stats=await context.db.prepare(`SELECT COUNT(*) AS totalWorkflows,
    COUNT(CASE WHEN w.Status IN ('active','reactivated') THEN 1 END) AS activeWorkflows,
    COUNT(CASE WHEN w.Status='completed' THEN 1 END) AS completedWorkflows,
    COUNT(CASE WHEN w.Status='terminated' THEN 1 END) AS terminatedWorkflows,
    COUNT(CASE WHEN w.Status='completed' AND date(w.CompletedAt)=date('now') THEN 1 END) AS completedToday,
    COUNT(CASE WHEN date(w.CreatedAt)=date('now') THEN 1 END) AS initiatedToday,
    COUNT(CASE WHEN w.Status='terminated' AND date(w.UpdatedAt)=date('now') THEN 1 END) AS terminatedToday,
    COUNT(CASE WHEN w.Status IN ('active','reactivated') AND EXISTS(SELECT 1 FROM WorkflowInvitations i WHERE i.WorkflowId=w.Id AND i.Status='pending') THEN 1 END) AS pendingWorkflows
    FROM Workflows w WHERE ${filter.sql}`).bind(...filter.values).first();
  return dashboardJson({success:true,stats});
});}
