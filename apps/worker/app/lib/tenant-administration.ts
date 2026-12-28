export const tenantAdministrationPredicate = `(tu.RoleId IN ('admin','tenant') OR EXISTS(
 SELECT 1 FROM UserRoles ur WHERE ur.Email=tu.Email AND ur.TenantId=tu.TenantId AND ur.RoleId IN ('admin','tenant')) OR EXISTS(
 SELECT 1 FROM Credentials c WHERE c.Email=tu.Email AND c.Role='tenant'))`;
export async function administeredTenantIds(db:D1Database,email:string):Promise<string[]> {
 if(!email)return [];
 const rows=await db.prepare(`SELECT DISTINCT tu.TenantId FROM TenantUsers tu JOIN Tenants t ON t.Id=tu.TenantId
 WHERE tu.Email=? AND ${tenantAdministrationPredicate} ORDER BY tu.TenantId`).bind(email).all<{TenantId:string}>();
 return rows.results.map(r=>r.TenantId);
}
