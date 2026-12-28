import {dashboardResponse,dashboardJson,tenantDashboardApi,tenantFilter} from '@/lib/tenant-dashboard-api';
export async function GET(request:Request){return dashboardResponse(async()=>{
 const {db,scope}=await tenantDashboardApi(request),filter=tenantFilter(scope,[],'m.TenantId');
 const counts=await db.prepare(`SELECT COUNT(DISTINCT m.Id) AS unreadCount FROM Messages m JOIN MessageRecipients mr ON mr.MessageId=m.Id
  WHERE COALESCE(mr.IsRead,0)=0 AND COALESCE(mr.IsDeleted,0)=0 AND COALESCE(m.IsDeleted,0)=0 AND m.MessageType='admin' AND ${filter.sql}`).bind(...filter.values).first<{unreadCount:number}>();
 const recent=await db.prepare(`SELECT DISTINCT m.Id,m.Subject,m.SenderEmail,m.CreatedAt,t.Name AS TenantName FROM Messages m
  JOIN MessageRecipients mr ON mr.MessageId=m.Id LEFT JOIN Tenants t ON t.Id=m.TenantId
  WHERE COALESCE(mr.IsRead,0)=0 AND COALESCE(mr.IsDeleted,0)=0 AND COALESCE(m.IsDeleted,0)=0 AND m.MessageType='admin' AND ${filter.sql} ORDER BY m.CreatedAt DESC LIMIT 5`).bind(...filter.values).all();
 const stats=await db.prepare(`SELECT COUNT(*) AS totalMessages,COUNT(CASE WHEN IsRecalled=1 THEN 1 END) AS recalledMessages,COUNT(CASE WHEN HasAttachments=1 THEN 1 END) AS messagesWithAttachments FROM Messages m WHERE COALESCE(m.IsDeleted,0)=0 AND m.MessageType='admin' AND ${filter.sql}`).bind(...filter.values).first();
 return dashboardJson({unreadCount:counts?.unreadCount||0,recentUnreadMessages:recent.results,accessibleTenants:scope.tenantIds,systemStats:stats,timestamp:new Date().toISOString()});
});}
