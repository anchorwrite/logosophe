import { dashboardResponse,dashboardJson,tenantDashboardApi,tenantFilter,DashboardError } from '@/lib/tenant-dashboard-api';
import { TENANT_ASSIGNABLE_ROLE_VALUES } from '@/lib/roles';

export async function GET(request:Request){return dashboardResponse(async()=>{
  const {db,scope,email:actor}=await tenantDashboardApi(request);
  const id=new URL(request.url).searchParams.get('tenantId');
  const filter=tenantFilter(scope,id?[id]:[],'t.Id');
  const tenants=(await db.prepare(`SELECT t.Id,t.Name FROM Tenants t WHERE ${filter.sql} ORDER BY t.Name`).bind(...filter.values).all()).results;
  if(!id)return dashboardJson({tenants});
  const members=(await db.prepare(`SELECT tu.Email,tu.RoleId AS BaseRoleId,COALESCE(s.Name,u.name,tu.Email) AS Name,
    COALESCE((SELECT json_group_array(ur.RoleId) FROM UserRoles ur WHERE ur.TenantId=tu.TenantId AND ur.Email=tu.Email),'[]') AS AdditionalRoles
    FROM TenantUsers tu LEFT JOIN Subscribers s ON s.Email=tu.Email LEFT JOIN "user" u ON u.email=tu.Email
    WHERE tu.TenantId=? ORDER BY tu.Email`).bind(id).all<{Email:string;BaseRoleId:string;Name:string;AdditionalRoles:string}>()).results;
  const roles=(await db.prepare('SELECT Id,Name FROM Roles ORDER BY Name').all<{Id:string;Name:string}>()).results;
  return dashboardJson({tenants,members:members.map(m=>({...m,AdditionalRoles:JSON.parse(m.AdditionalRoles)})),roles:roles.filter(r=>TENANT_ASSIGNABLE_ROLE_VALUES.includes(r.Id))});
});}
export async function PUT(request:Request){return dashboardResponse(async()=>{
  const {db,scope,email:actor}=await tenantDashboardApi(request);
  const body=await request.json().catch(()=>null) as {tenantId?:string;email?:string;baseRoleId?:string;roles?:string[]}|null;
  if(!body||typeof body.tenantId!=='string'||typeof body.email!=='string'||typeof body.baseRoleId!=='string'||!Array.isArray(body.roles)||body.roles.length>30||body.roles.some(r=>typeof r!=='string'))throw new DashboardError(400,'Invalid role assignment');
  tenantFilter(scope,[body.tenantId]);
  const member=await db.prepare('SELECT RoleId FROM TenantUsers WHERE TenantId=? AND Email=?').bind(body.tenantId,body.email).first<{RoleId:string}>();
  if(!member)throw new DashboardError(404,'Tenant member not found');
  const allowed=TENANT_ASSIGNABLE_ROLE_VALUES;
  // Administrative authority and custom role grants are managed separately by system administrators.
  if((!allowed.includes(member.RoleId)&&body.baseRoleId!==member.RoleId)||(!allowed.includes(body.baseRoleId)&&body.baseRoleId!==member.RoleId)||body.roles.some(r=>!allowed.includes(r)))throw new DashboardError(403,'Administrative roles cannot be changed here');
  const requested=[...new Set([body.baseRoleId,...body.roles])];
  const known=await db.prepare(`SELECT Id FROM Roles WHERE Id IN (${requested.map(()=>'?').join(',')})`).bind(...requested).all();
  if(known.results.length!==requested.length)throw new DashboardError(400,'Unknown role');
  const deletable=allowed.map(()=>'?').join(',');
  await db.batch([
    db.prepare('UPDATE TenantUsers SET RoleId=? WHERE TenantId=? AND Email=? AND RoleId=?').bind(body.baseRoleId,body.tenantId,body.email,member.RoleId),
    db.prepare(`DELETE FROM UserRoles WHERE TenantId=? AND Email=? AND RoleId IN (${deletable})`).bind(body.tenantId,body.email,...allowed),
    db.prepare('INSERT INTO SystemLogs(LogType,UserEmail,TenantId,ActivityType,AccessType,TargetId,Metadata) VALUES(?,?,?,?,?,?,?)').bind('user_management', actor,body.tenantId,'tenant_roles_updated','write',body.email,JSON.stringify({baseRoleId:body.baseRoleId,roles:body.roles})),
    ...[...new Set(body.roles)].map(role=>db.prepare('INSERT INTO UserRoles(TenantId,Email,RoleId) VALUES(?,?,?) ON CONFLICT DO NOTHING').bind(body.tenantId,body.email,role)),
  ]);
  return dashboardJson({success:true});
});}
