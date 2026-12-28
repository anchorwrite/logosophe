import {DashboardError} from './tenant-dashboard-api';
export async function assertWorkflowMedia(db:D1Database,email:string,tenantId:string,id:number,manager:boolean){
  const media=await db.prepare(`SELECT Id,UploadedBy,TenantId FROM MediaFiles WHERE Id=? AND COALESCE(IsDeleted,0)=0`).bind(id).first<{Id:number;UploadedBy:string;TenantId:string}>();
  const assigned=await db.prepare("SELECT 1 FROM MediaAccess WHERE MediaId=? AND TenantId=? AND AccessType IN ('view','download') AND (ExpiresAt IS NULL OR julianday(ExpiresAt)>julianday('now'))").bind(id,tenantId).first();
  if(!media||(media.TenantId!==tenantId&&!assigned))throw new DashboardError(403,'Media unavailable for this tenant');
  if(!manager&&media.UploadedBy!==email&&!await db.prepare(`SELECT 1 FROM MediaAccess a WHERE a.MediaId=? AND a.TenantId=? AND a.AccessType IN ('view','download')
   AND (a.ExpiresAt IS NULL OR julianday(a.ExpiresAt)>julianday('now')) AND (EXISTS(SELECT 1 FROM TenantUsers tu WHERE tu.TenantId=a.TenantId AND tu.Email=? AND tu.RoleId=a.RoleId)
   OR EXISTS(SELECT 1 FROM UserRoles ur JOIN TenantUsers tu ON tu.TenantId=ur.TenantId AND tu.Email=ur.Email WHERE ur.TenantId=a.TenantId AND ur.Email=? AND ur.RoleId=a.RoleId))`).bind(id,tenantId,email,email).first())throw new DashboardError(403,'Media access denied');
}
