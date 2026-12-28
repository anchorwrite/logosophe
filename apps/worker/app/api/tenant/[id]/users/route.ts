import {dashboardResponse,dashboardJson,tenantDashboardApi,tenantFilter,DashboardError} from '@/lib/tenant-dashboard-api';
import { TENANT_ASSIGNABLE_ROLE_VALUES } from '@/lib/roles';
import { NextResponse } from 'next/server';
import { auth } from '@/auth';
import { isSystemAdmin, isTenantAdminFor } from '@/lib/access';
import { getDB } from '@/lib/request-context';


interface TenantUserRequest {
  Email?: string;
  email?: string;
  RoleId?: string;
  roleId?: string;
}

type Params = Promise<{ id: string }>

// GET /api/tenant/[id]/users - List tenant users
export async function GET(
  request: Request,
  { params }: { params: Params }
) {
  try {
    const { id } = await params;

    const session=await auth();
    if (!session?.user?.email) return NextResponse.json({error:'Unauthorized'},{status:401});
    const db=await getDB();
    if (!await isTenantAdminFor(session.user.email,id,db)) return NextResponse.json({error:'Forbidden'},{status:403});

    const result = await db.prepare(`
      WITH assignments AS (
        SELECT tu.Email,tu.RoleId FROM TenantUsers tu WHERE tu.TenantId=?
        UNION SELECT ur.Email,ur.RoleId FROM UserRoles ur JOIN TenantUsers tu ON tu.TenantId=ur.TenantId AND tu.Email=ur.Email WHERE ur.TenantId=?
      ) SELECT a.Email,tu.RoleId AS BaseRoleId,COALESCE(s.Name,u.name,a.Email) AS UserName,a.RoleId,r.Name AS RoleName
      FROM assignments a JOIN TenantUsers tu ON tu.Email=a.Email AND tu.TenantId=? LEFT JOIN Subscribers s ON s.Email=a.Email LEFT JOIN "user" u ON u.email=a.Email JOIN Roles r ON r.Id=a.RoleId
      ORDER BY UserName,a.Email
    `).bind(id,id,id).all();

    return NextResponse.json({ results: result.results });
  } catch (error) {
    console.error('Error fetching tenant users:', error);
    return NextResponse.json({ 
      error: "Internal server error",
      message: "An unexpected error occurred while fetching tenant users."
    }, { status: 500 });
  }
}

// POST /api/tenant/[id]/users - Add user to tenant
export async function POST(request:Request,{params}:{params:Params}){return dashboardResponse(async()=>{
  const {db,email,scope}=await tenantDashboardApi(request),{id}=await params;
  tenantFilter(scope,[id]);
  const body=await request.json().catch(()=>null) as TenantUserRequest|null;
  const Email=String(body?.Email??body?.email??'').trim(),RoleId=String(body?.RoleId??body?.roleId??'').trim();
  if(!Email||!RoleId)throw new DashboardError(400,'Email and RoleId are required');
  if(scope.kind!=='system'&&!TENANT_ASSIGNABLE_ROLE_VALUES.includes(RoleId))throw new DashboardError(403,'Forbidden');
  const tenant=await db.prepare('SELECT 1 FROM Tenants WHERE Id=?').bind(id).first();
  const role=await db.prepare('SELECT 1 FROM Roles WHERE Id=?').bind(RoleId).first();
  const account=await db.prepare('SELECT Email FROM Credentials WHERE Email=? UNION SELECT Email FROM Subscribers WHERE Email=? UNION SELECT email AS Email FROM "user" WHERE email=?').bind(Email,Email,Email).first();
  if(!tenant||!role||!account)throw new DashboardError(400,'A valid tenant, existing account and role are required');
  if(scope.kind!=='system'){
    const visible=[...new Set(['default',...scope.tenantIds])];
    const eligible=await db.prepare(`SELECT 1 FROM Subscribers s WHERE s.Email=? AND s.Active=1 AND s.EmailVerified IS NOT NULL AND COALESCE(s.Banned,0)=0
      AND NOT EXISTS(SELECT 1 FROM "user" u WHERE u.email=s.Email AND COALESCE(u.banned,0)<>0)
      AND EXISTS(SELECT 1 FROM TenantUsers tu WHERE tu.Email=s.Email AND tu.TenantId IN (${visible.map(()=>'?').join(',')}))`).bind(Email,...visible).first();
    if(!eligible)throw new DashboardError(403,'Choose a subscriber from the default tenant or a tenant you administer');
  }

  await db.batch([
    db.prepare("INSERT INTO TenantUsers(TenantId,Email,RoleId) VALUES(?,?,'user') ON CONFLICT DO NOTHING").bind(id,Email),
    db.prepare('INSERT INTO UserRoles(TenantId,Email,RoleId) VALUES(?,?,?) ON CONFLICT DO NOTHING').bind(id,Email,RoleId),
    db.prepare('INSERT INTO SystemLogs(LogType,UserEmail,TenantId,ActivityType,AccessType,TargetId,Metadata) VALUES(?,?,?,?,?,?,?)').bind('user_management',email,id,'tenant_role_added','write',Email,JSON.stringify({roleId:RoleId})),
  ]);
  return dashboardJson({success:true,message:'User added to tenant successfully'});
});}
