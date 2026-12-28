import {dashboardResponse,dashboardJson,tenantDashboardApi,tenantFilter} from '@/lib/tenant-dashboard-api';
export async function GET(request:Request){return dashboardResponse(async()=>{
 const {db,scope}=await tenantDashboardApi(request),filter=tenantFilter(scope,[],'t.Id');
 const tenants=await db.prepare(`SELECT t.Id AS id,t.Name AS name FROM Tenants t WHERE ${filter.sql} ORDER BY t.Name`).bind(...filter.values).all();
 return dashboardJson({success:true,tenants:tenants.results});
});}
