import { isSystemAdmin } from './access';
import { administeredTenantIds } from './tenant-administration';
export type DashboardAccess={kind:'system'|'tenant'|'none';tenantIds:string[]};

/** Never use session role hints or a role held in an unrelated tenant as global administration. */
export async function dashboardAccess(db:D1Database,email:string):Promise<DashboardAccess> {
  if (!email) return {kind:'none',tenantIds:[]};
  if (await isSystemAdmin(email,db)) return {kind:'system',tenantIds:[]};
  const tenantIds=await administeredTenantIds(db,email);
  return {kind:tenantIds.length?'tenant':'none',tenantIds};
}
