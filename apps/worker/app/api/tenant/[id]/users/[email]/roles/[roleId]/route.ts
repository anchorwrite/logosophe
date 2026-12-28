import {dashboardResponse,dashboardJson,tenantDashboardApi,tenantFilter,DashboardError} from '@/lib/tenant-dashboard-api';
import {TENANT_ASSIGNABLE_ROLE_VALUES} from '@/lib/roles';
import {auditedMutation} from '@/lib/audit-log';
type Params=Promise<{id:string;email:string;roleId:string}>;
export async function DELETE(request:Request,{params}:{params:Params}){return dashboardResponse(async()=>{
 const {db,scope,email:actor}=await tenantDashboardApi(request),{id,email,roleId}=await params;tenantFilter(scope,[id]);
 if(scope.kind!=='system'&&!TENANT_ASSIGNABLE_ROLE_VALUES.includes(roleId))throw new DashboardError(403,'Administrative roles can only be changed by a system administrator');
 if(!await db.prepare('SELECT 1 FROM TenantUsers WHERE TenantId=? AND Email=?').bind(id,email).first())throw new DashboardError(404,'Tenant member not found');
 const result=await auditedMutation(db,db.prepare('DELETE FROM UserRoles WHERE TenantId=? AND Email=? AND RoleId=?').bind(id,email,roleId),
  {actor,tenant:id,category:'access_control',action:'tenant_role_removed',access:'delete',target:email,details:{roleId}});
 if(!result.meta.changes)throw new DashboardError(404,'Role assignment not found');
 return dashboardJson({success:true,message:'User role removed successfully'});
});}
