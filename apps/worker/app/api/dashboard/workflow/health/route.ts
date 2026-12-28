import {dashboardResponse,dashboardJson,tenantDashboardApi} from '@/lib/tenant-dashboard-api';
export async function GET(request:Request){return dashboardResponse(async()=>{
  const {db}=await tenantDashboardApi(request,true),start=Date.now();
  await db.prepare('SELECT 1').first();
  const responseTime=Date.now()-start;
  const counts=await db.prepare(`SELECT COUNT(*) AS total,COUNT(CASE WHEN Status='completed' THEN 1 END) AS completed,
    AVG(CASE WHEN Status='completed' THEN (julianday(CompletedAt)-julianday(CreatedAt))*1440 END) AS duration,
    COUNT(CASE WHEN julianday(CreatedAt)>=julianday('now','-1 hour') THEN 1 END) AS recent FROM Workflows`).first<{total:number;completed:number;duration:number;recent:number}>();
  const messages=await db.prepare("SELECT COUNT(*) AS count FROM WorkflowMessages WHERE julianday(CreatedAt)>=julianday('now','-1 hour')").first<{count:number}>();
  const pending=await db.prepare("SELECT COUNT(*) AS count FROM WorkflowInvitations WHERE Status='pending'").first<{count:number}>();
  return dashboardJson({success:true,health:{databaseStatus:responseTime>5000?'error':responseTime>1000?'warning':'healthy',workerStatus:'healthy',averageResponseTime:responseTime,
    storageUsage:null,activeConnections:null,errorRate:null,uptime:null,lastBackup:null,pendingWorkflows:pending?.count||0,stuckWorkflows:null,systemAlerts:[],
    performanceMetrics:{workflowsPerHour:counts?.recent||0,messagesPerHour:messages?.count||0,averageWorkflowDuration:counts?.duration||0,completionRate:counts?.total?100*counts.completed/counts.total:0}}});
});}
