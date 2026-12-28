import {administeredTenantIds} from '@/lib/tenant-administration';
import {beginSubscription} from '@/lib/subscription-email';
import {dashboardWriteOrigin,DashboardError} from '@/lib/tenant-dashboard-api';
import {auditStatement,recordAudit} from '@/lib/audit-log';
import { subscriberRoleStatements } from '@/lib/subscriber-management';
import { eraseSubscriber } from '@/lib/erase-account';
import { NextResponse } from "next/server";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { auth } from "@/auth";
import { isSystemAdmin } from "@/lib/access";


async function canReadSubscriber(db:D1Database,actor:string,target:string){
 if(actor===target||await isSystemAdmin(actor,db))return true;
 const ids=await administeredTenantIds(db,actor);if(!ids.length)return false;
 return !!await db.prepare('SELECT 1 FROM TenantUsers WHERE Email=? AND TenantId IN (SELECT value FROM json_each(?))').bind(target,JSON.stringify(ids)).first();
}

interface SubscriberRow {
  Id: string;
  Email: string;
  Name?: string;
  Provider?: string;
  EmailVerified?: boolean;
  Joined?: string;
  Signin?: string;
  Left?: string;
  Active?: boolean;
  Banned?: boolean;
  Post?: boolean;
  Moderate?: boolean;
  Track?: boolean;
  CreatedAt?: string;
  UpdatedAt?: string;
}

interface Subscriber {
  op?: string;
  Id?: string;
  email?: string;
  Email?: string;
  field?: string;
  value?: any;
  updateId?: string;
  provider?: string;
}

export async function POST(request: Request) {
  try {
    const session = await auth();
    if (!session?.user?.email) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json() as Subscriber;
    const { env } = await getCloudflareContext({async: true});
    const db = env.DB;

    switch(body.op) {
      case 'select': {
        if (body.Id === '*') {
          // Check if user is admin or tenant admin
          const isGlobalAdmin = await isSystemAdmin(session.user.email, db);
          const managedTenantIds=isGlobalAdmin?[]:await administeredTenantIds(db,session.user.email);
          const isTenantAdmin=managedTenantIds.length>0;

          if (!isGlobalAdmin && !isTenantAdmin) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
          }

          try {
            if (isGlobalAdmin) {
              // Global admin can see all subscribers
              const results = await db.prepare(`
                SELECT 
                  Email as Id,
                  Email,
                  Name,
                  Provider,
                  EmailVerified,
                  Joined,
                  Signin,
                  Left,
                  Active,
                  Banned,
                  Post,
                  Moderate,
                  Track,
                  CreatedAt,
                  UpdatedAt
                FROM Subscribers 
                ORDER BY CreatedAt DESC
              `).all<SubscriberRow>();
              return NextResponse.json({ success: true, results: results.results || [] });
            } else {
              // Tenant admin can only see subscribers from their tenant(s)
              const userTenants = await db.prepare(`
                SELECT Id AS TenantId FROM Tenants WHERE Id IN (SELECT value FROM json_each(?))
              `).bind(JSON.stringify(managedTenantIds)).all();
              
              if (!userTenants.results || userTenants.results.length === 0) {
                return NextResponse.json({ error: "No tenant access found" }, { status: 403 });
              }
              
              const tenantIds = userTenants.results.map(t => t.TenantId);
              const placeholders = tenantIds.map(() => '?').join(',');
              
              const results = await db.prepare(`
                SELECT 
                  s.Email as Id,
                  s.Email,
                  s.Name,
                  s.Provider,
                  s.EmailVerified,
                  s.Joined,
                  s.Signin,
                  s.Left,
                  s.Active,
                  s.Banned,
                  s.Post,
                  s.Moderate,
                  s.Track,
                  s.CreatedAt,
                  s.UpdatedAt
                FROM Subscribers s
                INNER JOIN TenantUsers tu ON s.Email = tu.Email
                WHERE tu.TenantId IN (${placeholders})
                ORDER BY s.CreatedAt DESC
              `).bind(...tenantIds).all<SubscriberRow>();
              return NextResponse.json({ success: true, results: results.results || [] });
            }
          } catch (error) {
            console.error('Error fetching subscribers:', error);
            return NextResponse.json({ error: "Error fetching subscribers" }, { status: 500 });
          }
        } else {
          const identifier=body.Id||body.email||body.Email;
          if(typeof identifier!=='string'||!await canReadSubscriber(db,session.user.email,identifier))return NextResponse.json({error:'Forbidden'},{status:403});
          try {
            const subscriber = await db.prepare(`
              SELECT 
                Email as Id,
                Email,
                Name,
                Provider,
                EmailVerified,
                Joined,
                Signin,
                Left,
                Active,
                Banned,
                Post,
                Moderate,
                Track,
                CreatedAt,
                UpdatedAt
              FROM Subscribers 
              WHERE Email = ? AND Active = TRUE
            `).bind(identifier).first<SubscriberRow>();
            return NextResponse.json({ success: true, results: subscriber ? [subscriber] : [] });
          } catch (error) {
            console.error('Error fetching subscriber:', error);
            return NextResponse.json({ error: "Error fetching subscriber" }, { status: 500 });
          }
        }
      }

      case 'populate': {
        if(typeof body.updateId!=='string'||!await canReadSubscriber(db,session.user.email,body.updateId))return NextResponse.json({error:'Forbidden'},{status:403});
        try {
          const subscriber = await db.prepare(`
            SELECT 
              Email as Id,
              Email,
              Name,
              EmailVerified,
              Joined,
              Signin,
              Left,
              Active,
              Banned,
              Post,
              Moderate,
              Track,
              CreatedAt,
              UpdatedAt
            FROM Subscribers 
            WHERE Email = ?
          `).bind(body.updateId).first();
          
          if (subscriber) {
            return NextResponse.json({ results: [subscriber] });
          } else {
            return NextResponse.json({ error: 'Record not found' }, { status: 404 });
          }
        } catch (error) {
          console.error('Error fetching subscriber:', error);
          return NextResponse.json({ error: 'Error fetching record' }, { status: 500 });
        }
      }

      case 'insert': {
        if(!await dashboardWriteOrigin(request))return NextResponse.json({error:'Same-origin request required'},{status:403});
        if(typeof body.Id!=='string'||(body.Id!==session.user.email&&!await isSystemAdmin(session.user.email,db)))return NextResponse.json({error:'Forbidden'},{status:403});
        await beginSubscription(request,env,body.Id,session.user.name||'',typeof body.provider==='string'?body.provider:'OAuth',session.user.email);
        return NextResponse.json({success:true,message:'Subscription pending verification'});
      }

      case 'update': {
        // Only admins can update subscriber records
        if (!await isSystemAdmin(session.user.email, db)) {
          return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        if (!body.updateId) {
          return NextResponse.json({ error: "Missing updateId" }, { status: 400 });
        }

        const editable = ['Name','Provider','Active','Banned','Post','Moderate','Track'];
        if (body.Email !== undefined && body.Email !== body.updateId) return NextResponse.json({error:'Email cannot be changed'},{status:400});
        const entries = Object.entries(body).filter(([key])=>!['op','updateId','Email'].includes(key));
        if (!entries.length || entries.some(([key,value])=>!editable.includes(key) ||
          (['Active','Banned','Post','Moderate','Track'].includes(key)
            ? typeof value!=='boolean' && value!==0 && value!==1 : typeof value!=='string'))) {
          return NextResponse.json({error:'Invalid subscriber fields'},{status:400});
        }
        const exists = await db.prepare('SELECT 1 FROM Subscribers WHERE Email=?').bind(body.updateId).first();
        if (!exists) return NextResponse.json({error:'Subscriber not found'},{status:404});
        await db.batch([
          db.prepare(`UPDATE Subscribers SET ${entries.map(([key])=>`"${key}"=?`).join(',')},UpdatedAt=CURRENT_TIMESTAMP WHERE Email=?`)
            .bind(...entries.map(([,value])=>typeof value==='boolean'?Number(value):value),body.updateId),
          auditStatement(db,{actor:session.user.email,category:'user_management',action:'subscriber_updated',target:body.updateId!,details:{fields:Object.keys(body).filter(k=>!['op','updateId'].includes(k))}},true),
          ...subscriberRoleStatements(db,body.updateId),
        ]);

        return NextResponse.json("Record updated successfully");
      }

      case 'delete': {
        if (!body.Id) {
          return NextResponse.json({ error: "Missing subscriber ID" }, { status: 400 });
        }

        // Check if user is admin or deleting their own email
        const isUserAdmin = await isSystemAdmin(session.user.email, db);
        if (!isUserAdmin && body.Id !== session.user.email) {
          return NextResponse.json({ error: "Only system admins can delete other users' emails" }, { status: 401 });
        }

        // Retain the identity and basic memberships; revoke only subscription capability.
        await db.batch([
          db.prepare(`UPDATE Subscribers SET Active=0,Left=CURRENT_TIMESTAMP,EmailVerified=NULL,
            VerificationToken=NULL,VerificationExpires=NULL,UpdatedAt=CURRENT_TIMESTAMP WHERE Email=?`).bind(body.Id),
          auditStatement(db,{actor:session.user.email,category:'user_management',action:'subscriber_deactivated',target:body.Id!},true),
          ...subscriberRoleStatements(db,body.Id),
        ]);

        return NextResponse.json("Record deleted successfully");
      }

      case 'hardDelete': {
        if (!body.Id) {
          return NextResponse.json({ error: "Missing subscriber ID" }, { status: 400 });
        }

        const email = body.Id;
        const isGlobalAdmin = await isSystemAdmin(session.user.email, db);
        
        if (!isGlobalAdmin) {
          // Check if user is a tenant admin
          const isTenantAdmin = await db.prepare(`
            SELECT 1 FROM Credentials WHERE Email = ? AND Role = 'tenant'
          `).bind(session.user.email).first();

          if (!isTenantAdmin) {
            return NextResponse.json({ error: "Only system admins and tenant admins can perform hard deletes" }, { status: 401 });
          }

          // For tenant admins, check if the target user is in multiple tenants
          const targetUserTenants = await db.prepare(`
            SELECT TenantId FROM TenantUsers WHERE Email = ?
          `).bind(email).all();

          if (!targetUserTenants.results || targetUserTenants.results.length === 0) {
            return NextResponse.json({ error: "User not found in any tenant" }, { status: 404 });
          }

          // If user is in multiple tenants, only system admins can delete them
          if (targetUserTenants.results.length > 1) {
            return NextResponse.json({ 
              error: "Cannot delete user who is in multiple tenants. Only system admins can perform this operation." 
            }, { status: 403 });
          }

          // Check if the tenant admin has access to the tenant where the user exists
          const userTenantId = targetUserTenants.results[0].TenantId;
          const tenantAdminAccess = await db.prepare(`
            SELECT 1 FROM TenantUsers 
            WHERE Email = ? AND TenantId = ? AND RoleId = 'tenant'
          `).bind(session.user.email, userTenantId).first();

          if (!tenantAdminAccess) {
            return NextResponse.json({ 
              error: "You can only delete users from tenants you have admin access to" 
            }, { status: 403 });
          }
        }

        try {
          await eraseSubscriber(env as any,email);

          return NextResponse.json("Subscriber and all associated records hard deleted successfully");
        } catch (error) {
          console.error('Error during hard delete:', error);
          return NextResponse.json({ 
            error: "Failed to hard delete subscriber. Some records may have been deleted. Check logs for details." 
          }, { status: 500 });
        }
      }

      default:
        console.log('Invalid operation:', body.op);
        return NextResponse.json({ error: "Invalid operation" }, { status: 400 });
    }
  } catch (error) {
    if(error instanceof DashboardError)return NextResponse.json({error:error.message},{status:error.status});
    console.error('Subscriber operation error:', error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function GET(request: Request) {
  try {
    const session = await auth();
    if (!session?.user?.email) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { env } = await getCloudflareContext({async: true});
    const db = env.DB;
    const url = new URL(request.url);
    const email = url.searchParams.get('email');

    // If email is provided, return specific subscriber (including inactive ones for admin purposes)
    if (email) {
      if(!await canReadSubscriber(db,session.user.email,email))return NextResponse.json({error:'Forbidden'},{status:403});
      const subscriber = await db.prepare(
        'SELECT * FROM Subscribers WHERE Email = ?'
      ).bind(email).first();

      return NextResponse.json(subscriber || { error: "Not found" });
    }

    // If no email provided, check if user is admin or tenant admin
    const isGlobalAdmin = await isSystemAdmin(session.user.email, db);
    const managedTenantIds=isGlobalAdmin?[]:await administeredTenantIds(db,session.user.email);
    const isTenantAdmin=managedTenantIds.length>0;

    if (!isGlobalAdmin && !isTenantAdmin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    if (isGlobalAdmin) {
      // Global admin can see all subscribers
      const subscribers = await db.prepare(
        'SELECT * FROM Subscribers ORDER BY CreatedAt DESC'
      ).all();
      return NextResponse.json(subscribers.results || []);
    } else {
      // Tenant admin can only see subscribers from their tenant(s)
      const userTenants = await db.prepare(`
        SELECT Id AS TenantId FROM Tenants WHERE Id IN (SELECT value FROM json_each(?))
              `).bind(JSON.stringify(managedTenantIds)).all();
      
      if (!userTenants.results || userTenants.results.length === 0) {
        return NextResponse.json({ error: "No tenant access found" }, { status: 403 });
      }
      
      const tenantIds = userTenants.results.map(t => t.TenantId);
      const placeholders = tenantIds.map(() => '?').join(',');
      
      const subscribers = await db.prepare(`
        SELECT s.* FROM Subscribers s
        INNER JOIN TenantUsers tu ON s.Email = tu.Email
        WHERE tu.TenantId IN (${placeholders})
        ORDER BY s.CreatedAt DESC
      `).bind(...tenantIds).all();
      
      return NextResponse.json(subscribers.results || []);
    }
  } catch (error) {
    if(error instanceof DashboardError)return NextResponse.json({error:error.message},{status:error.status});
    console.error('Subscriber fetch error:', error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
} 