import {auditStatement} from '@/lib/audit-log';
import { subscriberRoleStatements } from '@/lib/subscriber-management';
import { NextResponse } from "next/server";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { auth } from "@/auth";
import { isSystemAdmin } from "@/lib/access";

interface SubscriberAddRequest {
  op: string;
  Id: string;
  Name: string;
  Provider: string;
  Active: boolean;
  Banned: boolean;
  Post: boolean;
  Moderate: boolean;
  Track: boolean;
  Joined: string;
  CreatedAt: string;
  TenantIds: string[];
}

export async function POST(request: Request) {
  try {
    const session = await auth();
    if (!session?.user?.email) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Check if user is admin
    const { env } = await getCloudflareContext({async: true});
    const db = env.DB;
    
    if (!await isSystemAdmin(session.user.email, db)) {
      return NextResponse.json({ error: "Only system admins can add subscribers" }, { status: 403 });
    }

    const body = await request.json() as SubscriberAddRequest;
  

    if (body.op !== 'add') {
      return NextResponse.json({ error: "Invalid operation" }, { status: 400 });
    }

    if (!body.Id || !body.Name || !body.Provider) {
      return NextResponse.json({ error: "Email, Name, and Provider are required" }, { status: 400 });
    }

    // Check if subscriber already exists
    const existingSubscriber = await db.prepare(`
      SELECT Email FROM Subscribers WHERE Email = ?
    `).bind(body.Id).first();

    if (existingSubscriber) return NextResponse.json({error:'Subscriber already exists. Use Subscriber Update.'},{status:409});
    if (body.TenantIds !== undefined && (!Array.isArray(body.TenantIds) || body.TenantIds.some(id=>typeof id!=='string'))) {
      return NextResponse.json({error:'Invalid tenants'},{status:400});
    }
    const allTenants = await db.prepare('SELECT Id FROM Tenants ORDER BY Name ASC').all<{Id:string}>();
    const tenantIds = [...new Set(body.TenantIds ?? [])];
    if (tenantIds.some(id=>!allTenants.results.some(tenant=>tenant.Id===id))) return NextResponse.json({error:'Invalid tenant'},{status:400});
    if (!tenantIds.length && allTenants.results[0]) tenantIds.push(allTenants.results[0].Id);
    await db.batch([
      db.prepare(`INSERT INTO Subscribers(Email,Name,Provider,Active,Banned,Post,Moderate,Track,Joined,CreatedAt,UpdatedAt)
        VALUES(?,?,?,?,?,?,?,?,?,?,?)`).bind(body.Id,body.Name,body.Provider,Number(Boolean(body.Active)),Number(Boolean(body.Banned)),
          Number(Boolean(body.Post)),Number(Boolean(body.Moderate)),Number(Boolean(body.Track)),body.Joined,body.CreatedAt,body.CreatedAt),
      ...tenantIds.flatMap(tenantId=>[
        db.prepare(`INSERT INTO TenantUsers(TenantId,Email,RoleId) VALUES(?,?,'user') ON CONFLICT(TenantId,Email) DO NOTHING`).bind(tenantId,body.Id),
        db.prepare(`INSERT INTO UserRoles(TenantId,Email,RoleId) VALUES(?,?,'user') ON CONFLICT(TenantId,Email,RoleId) DO NOTHING`).bind(tenantId,body.Id),
      ]),
      ...subscriberRoleStatements(db,body.Id),
      auditStatement(db,{actor:session.user.email,category:'user_management',action:'subscriber_created',target:body.Id}),
    ]);

    return NextResponse.json({ 
      success: true, 
      message: "Subscriber added successfully",
      subscriber: {
        Email: body.Id,
        Name: body.Name,
        Provider: body.Provider,
        Active: body.Active,
        Banned: body.Banned,
        Post: body.Post,
        Moderate: body.Moderate,
        Track: body.Track,
        Joined: body.Joined,
        CreatedAt: body.CreatedAt
      }
    });

  } catch (error) {
    console.error('Error adding subscriber:', error);
    return NextResponse.json({ 
      error: "Internal server error",
      details: error instanceof Error ? error.message : 'Unknown error'
    }, { status: 500 });
  }
}
