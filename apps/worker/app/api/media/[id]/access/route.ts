import {auditStatement} from '@/lib/audit-log';
import { NextRequest, NextResponse } from 'next/server';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { checkAccess } from '@/lib/access-control';
import { isSystemAdmin, isTenantAdminFor } from '@/lib/access';
import { NormalizedLogging, extractRequestContext } from '@/lib/normalized-logging';


type Params = Promise<{ id: string }>

interface AccessRequest {
  tenants: string[];
}

interface TenantUser {
  TenantId: string;
  RoleId: string;
}

interface MediaFile {
  FileName: string;
}

export async function GET(
  request: NextRequest,
  { params }: { params: Params }
) {
  try {
    const access = await checkAccess({
      requireAuth: true,
    });

    if (!access.hasAccess || !access.email) {
      return new NextResponse('Unauthorized', { status: 401 });
    }

    const { env } = await getCloudflareContext({async: true});
    const db = env.DB;
    const { id: mediaId } = await params;

    // Get current tenant access
    const accessList = await db.prepare(`
      SELECT TenantId 
      FROM MediaAccess 
      WHERE MediaId = ?
    `).bind(mediaId).all();

    return NextResponse.json(accessList.results);
  } catch (error) {
    console.error('Error fetching tenant access:', error);
    return new NextResponse('Internal server error', { status: 500 });
  }
}

export async function PUT(request: NextRequest,{params}:{params:Params}) {
  try {
    const access=await checkAccess({requireAuth:true});
    if(!access.hasAccess||!access.email)return new NextResponse('Unauthorized',{status:401});
    const {env}=await getCloudflareContext({async:true}),db=env.DB,{id:mediaId}=await params;
    const body=await request.json() as {tenants?:unknown};
    if(!Array.isArray(body.tenants)||body.tenants.length>100||body.tenants.some(t=>typeof t!=='string'))return new NextResponse('Invalid tenants',{status:400});
    const system=await isSystemAdmin(access.email,db);
    const memberships=system
      ? await db.prepare("SELECT Id AS TenantId,'admin' AS RoleId FROM Tenants").all<TenantUser>()
      : await db.prepare('SELECT TenantId,RoleId FROM TenantUsers WHERE Email=?').bind(access.email).all<TenantUser>();
    const roles=new Map(memberships.results.map(r=>[r.TenantId,r.RoleId]));
    const tenants=[...new Set(body.tenants as string[])];
    if(tenants.some(t=>!roles.has(t)))return new NextResponse('Tenant access denied',{status:403});
    const media=await db.prepare('SELECT Id,UploadedBy FROM MediaFiles WHERE Id=?').bind(mediaId).first<{Id:string;UploadedBy:string}>();
    if(!media)return new NextResponse('Media not found',{status:404});
    const existing=(await db.prepare('SELECT DISTINCT TenantId FROM MediaAccess WHERE MediaId=?').bind(mediaId).all<{TenantId:string}>()).results.map(r=>r.TenantId);
    if(!system&&media.UploadedBy!==access.email){
      const authority=await Promise.all(existing.map(tenant=>isTenantAdminFor(access.email!,tenant)));
      if(!existing.length||authority.some(allowed=>!allowed))return new NextResponse('Only the owner or administrators of all sharing tenants can change access',{status:403});
    }
    const previous=existing.filter(t=>roles.has(t));
    if(!system&&!roles.size)return new NextResponse('Tenant access denied',{status:403});
    const affected=[...new Set([...previous,...tenants])];
    await db.batch([
      // Preserve assignments outside the actor's permitted tenants.
      db.prepare('DELETE FROM MediaAccess WHERE MediaId=? AND TenantId IN (SELECT value FROM json_each(?))').bind(mediaId,JSON.stringify([...roles.keys()])),
      ...tenants.map(tenant=>db.prepare("INSERT INTO MediaAccess(MediaId,TenantId,RoleId,AccessType,GrantedBy) VALUES(?,?,?,'view',?)").bind(mediaId,tenant,roles.get(tenant)!,access.email)),
      ...affected.map(tenant=>auditStatement(db,{actor:access.email!,tenant,category:'media_operations',action:'media_tenant_access_saved',target:mediaId,details:{previous:previous.includes(tenant)?'assigned':'unassigned',next:tenants.includes(tenant)?'assigned':'unassigned'}})),
    ]);
    return new NextResponse('Access updated successfully');
  } catch(error){console.error('Error updating tenant access:',error);return new NextResponse('Internal Server Error',{status:500});}
}
