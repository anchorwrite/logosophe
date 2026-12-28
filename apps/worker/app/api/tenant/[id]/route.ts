import {dashboardResponse,dashboardJson,tenantDashboardApi,tenantFilter,DashboardError} from '@/lib/tenant-dashboard-api';
import { NextRequest, NextResponse } from 'next/server';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { checkAccess } from "@/lib/access-control";
import { auth } from '@/auth';
import { isSystemAdmin } from '@/lib/access';
import { getDB } from '@/lib/request-context';
import { v4 as uuidv4 } from 'uuid';
import { NormalizedLogging, extractRequestContext } from '@/lib/normalized-logging';


interface TenantUpdateRequest {
  name: string;
  description?: string;
}

type Params = Promise<{ id: string }>;

// GET /api/tenant/[id] - Get tenant details
export async function GET(request:Request,{params}:{params:Params}){return dashboardResponse(async()=>{
 const {db,scope}=await tenantDashboardApi(request),{id}=await params;tenantFilter(scope,[id]);
 const tenant=await db.prepare('SELECT * FROM Tenants WHERE Id=?').bind(id).first();if(!tenant)throw new DashboardError(404,'Tenant not found');return dashboardJson(tenant);
});}

// PUT /api/tenant/[id] - Update tenant
export async function PUT(request:Request,{params}:{params:Params}){return dashboardResponse(async()=>{
 const {db,scope,email}=await tenantDashboardApi(request),{id}=await params;
 tenantFilter(scope,[id]);
 const body=await request.json().catch(()=>null) as TenantUpdateRequest|null;
 if(!body||typeof body.name!=='string'||!body.name.trim()||body.name.length>200||(body.description!==undefined&&(typeof body.description!=='string'||body.description.length>5000)))throw new DashboardError(400,'A tenant name and valid description are required');
 const tenant=await db.prepare('SELECT Id FROM Tenants WHERE Id=?').bind(id).first();if(!tenant)throw new DashboardError(404,'Tenant not found');
 await db.batch([
  db.prepare('UPDATE Tenants SET Name=?,Description=?,UpdatedAt=CURRENT_TIMESTAMP WHERE Id=?').bind(body.name.trim(),body.description||null,id),
  db.prepare('INSERT INTO SystemLogs(LogType,UserEmail,TenantId,ActivityType,AccessType,TargetId) VALUES(?,?,?,?,?,?)').bind('tenant_management',email,id,'update_tenant','write',id),
 ]);
 return dashboardJson({success:true});
});}

// DELETE /api/tenant/[id] - Delete tenant
export async function DELETE(
  request: NextRequest,
  { params }: { params: Params }
) {
  const session = await auth();
  if (!session?.user?.email) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { env } = await getCloudflareContext({async: true});
  if (!await isSystemAdmin(session.user.email, env.DB)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  try {
    const { id } = await params;

    // Check if tenant exists
    const tenant = await env.DB.prepare(`
      SELECT Id, Name FROM Tenants WHERE Id = ?
    `).bind(id).first() as { Id: string; Name: string } | null;

    if (!tenant) {
      return NextResponse.json({ error: 'Tenant not found' }, { status: 404 });
    }

    // Delete related records first to handle foreign key constraints
    // Delete from TenantResources
    await env.DB.prepare(`
      DELETE FROM TenantResources WHERE TenantId = ?
    `).bind(id).run();

    // Delete from TenantUsers
    await env.DB.prepare(`
      DELETE FROM TenantUsers WHERE TenantId = ?
    `).bind(id).run();

    // Delete from UserRoles (if it has TenantId column)
    await env.DB.prepare(`
      DELETE FROM UserRoles WHERE TenantId = ?
    `).bind(id).run();

    // Delete from MediaAccess
    await env.DB.prepare(`
      DELETE FROM MediaAccess WHERE TenantId = ?
    `).bind(id).run();

    // Delete from MediaShareLinks
    await env.DB.prepare(`
      DELETE FROM MediaShareLinks WHERE TenantId = ?
    `).bind(id).run();

    // Note: SystemLogs are intentionally NOT deleted to preserve audit trail
    // SystemLogs records with TenantId will remain for historical purposes

    // Finally delete the tenant
    await env.DB.prepare(`
      DELETE FROM Tenants WHERE Id = ?
    `).bind(id).run();

    // Log the activity using NormalizedLogging
    const normalizedLogging = new NormalizedLogging(env.DB);
    const { ipAddress, userAgent } = extractRequestContext(request);
    await normalizedLogging.logUserManagement({
      userEmail: session.user.email,
      tenantId: 'system',
      activityType: 'delete_tenant',
      accessType: 'admin',
      targetId: id,
      targetName: tenant.Name,
      ipAddress,
      userAgent,
      metadata: {
        email: session.user.email,
        tenantId: id,
        tenantName: tenant.Name,
        provider: 'credentials',
        userId: session.user.id
      }
    });

    return NextResponse.json({ success: true }, { status: 200 });
  } catch (error) {
    console.error('Error deleting tenant:', error);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
} 