import {dashboardResponse,dashboardJson,tenantDashboardApi,tenantFilter} from '@/lib/tenant-dashboard-api';
import { NextRequest, NextResponse } from 'next/server';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { checkAccess } from '@/lib/access-control';
import { auth } from '@/auth';
import { v4 as uuidv4 } from 'uuid';
import { getRequestContext as getRequestContextLib } from '@/lib/request-context';
import { isSystemAdmin } from '@/lib/access';
import { NormalizedLogging, extractRequestContext } from '@/lib/normalized-logging';


interface TenantCreateRequest {
  id: string;
  name: string;
  description?: string;
}

export async function GET(request:Request){return dashboardResponse(async()=>{
 const {db,scope}=await tenantDashboardApi(request),filter=tenantFilter(scope,[],'t.Id');
 const result=await db.prepare(`SELECT t.* FROM Tenants t WHERE ${filter.sql} ORDER BY t.Name`).bind(...filter.values).all();
 return dashboardJson({results:result.results});
});}

export async function POST(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.email) {
    return new NextResponse('Unauthorized', { status: 401 });
  }

  const { env } = await getCloudflareContext({async: true});
  if (!await isSystemAdmin(session.user.email, env.DB)) {
    return new NextResponse('Forbidden', { status: 403 });
  }

  try {
    const { id, name, description } = await request.json() as TenantCreateRequest;

    if (!id || !name) {
      return new NextResponse('Id and name are required', { status: 400 });
    }

    // Check if tenant with this ID already exists
    const existingTenant = await env.DB.prepare(`
      SELECT Id FROM Tenants WHERE Id = ?
    `).bind(id).first();

    if (existingTenant) {
      return new NextResponse('A tenant with this ID already exists', { status: 409 });
    }

    // Create tenant with provided ID
    const result = await env.DB.prepare(`
      INSERT INTO Tenants (Id, Name, Description, CreatedAt, UpdatedAt)
      VALUES (?, ?, ?, datetime('now'), datetime('now'))
      RETURNING Id
    `)
    .bind(id, name, description)
    .first();

    if (!result?.Id) {
      throw new Error('Failed to create tenant');
    }

    // Log the activity using NormalizedLogging
    const normalizedLogging = new NormalizedLogging(env.DB);
    const { ipAddress, userAgent } = extractRequestContext(request);
    await normalizedLogging.logUserManagement({
      userEmail: session.user.email,
      tenantId: 'system',
      activityType: 'create_tenant',
      accessType: 'admin',
      targetId: id,
      targetName: name,
      ipAddress,
      userAgent,
      metadata: {
        email: session.user.email,
        tenantId: id,
        tenantName: name,
        provider: 'credentials',
        userId: session.user.id
      }
    });

    return new NextResponse(JSON.stringify({ id: result.Id }), {
      status: 201,
      headers: { 'Content-Type': 'application/json' }
    });
  } catch (error) {
    console.error('Error creating tenant:', error);
    return new NextResponse('Internal Server Error', { status: 500 });
  }
} 