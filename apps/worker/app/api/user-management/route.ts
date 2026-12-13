import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/auth';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { isSystemAdmin, isTenantAdminFor } from '@/lib/access';
import { userManagementSessionSql } from '@/lib/user-management-sessions';
import { NormalizedLogging } from '@/lib/normalized-logging';


interface UserInfo {
  email: string;
  name: string | null;
  provider: string;
  isSubscriber: boolean;
  hasSignedIn: boolean; // NEW: Whether user has ever signed in
  tenants: Array<{
    id: string;
    name: string;
    role: string;
  }>;
  roles: string[];
  hasActiveSession: boolean;
  lastLogin: string | null;
  webSessionCount: number;
  mobileSessionCount: number;
  sessionCount: number;
  lastActivity: string | null;
  lastActivityType: string | null;
  hasRecentActivity: boolean;
  sessionDuration?: number;
  isBlocked: boolean;
  emailVerified: string | null;
  image: string | null;
}

interface QueryParams {
  page?: number;
  limit?: number;
  search?: string;
  tenantId?: string;
  status?: 'active' | 'inactive' | 'blocked';
  role?: string;
  subscriberStatus?: 'all' | 'subscribers' | 'non-subscribers';
  signedInStatus?: 'all' | 'signed-in' | 'never-signed-in';
  sortBy?: 'email' | 'name' | 'lastLogin' | 'lastActivity' | 'sessionCount' | 'provider';
  sortOrder?: 'asc' | 'desc';
}

export async function GET(request: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user?.email) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { env } = await getCloudflareContext({async: true});
    const db = env.DB;
    const normalizedLogging = new NormalizedLogging(db);

    // Check if user is system admin or tenant admin
    const isAdmin = await isSystemAdmin(session.user.email, db);
    const credential = !isAdmin ? await db.prepare('SELECT Role FROM Credentials WHERE Email=?')
      .bind(session.user.email).first<{Role:string}>() : null;
    const isTenantAdmin = credential?.Role === 'tenant';

    if (!isAdmin && !isTenantAdmin) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    // Get query parameters
    const { searchParams } = new URL(request.url);
    const params: QueryParams = {
      page: parseInt(searchParams.get('page') || '1'),
      limit: parseInt(searchParams.get('limit') || '20'),
      search: searchParams.get('search') || undefined,
      tenantId: searchParams.get('tenantId') || undefined,
      status: searchParams.get('status') as 'active' | 'inactive' | 'blocked' || undefined,
      role: searchParams.get('role') || undefined,
      subscriberStatus: searchParams.get('subscriberStatus') as 'all' | 'subscribers' | 'non-subscribers' || 'all',
      signedInStatus: searchParams.get('signedInStatus') as 'all' | 'signed-in' | 'never-signed-in' || 'all',
      sortBy: searchParams.get('sortBy') as 'email' | 'name' | 'lastLogin' | 'lastActivity' | 'sessionCount' | 'provider' || 'email',
      sortOrder: searchParams.get('sortOrder') as 'asc' | 'desc' || 'asc'
    };

    const allowedSorts = ['email','name','lastLogin','lastActivity','sessionCount','provider'];
    if (!allowedSorts.includes(params.sortBy || '')) params.sortBy = 'email';
    params.sortOrder = params.sortOrder === 'desc' ? 'desc' : 'asc';
    params.page = Number.isInteger(params.page) && params.page! > 0 ? params.page : 1;
    params.limit = Number.isInteger(params.limit) && params.limit! > 0 ? Math.min(params.limit!,100) : 20;

    const {webSessionCount,mobileSessionCount,sessionCount,hasActiveSession,lastLogin,lastActivity,lastActivityType,hasSignedIn}
      = userManagementSessionSql(false,isTenantAdmin);
    const asOf = new Date();

    // Build the base query - use UNION to combine users from TenantUsers and Credentials tables
    // Uses BA tables ("user", "account", "session") not legacy Auth.js tables (users, accounts, sessions)
    let query = `
      WITH activity_tenants AS (SELECT value AS TenantId FROM json_each(?))
      SELECT
        COALESCE(u.email, user_email) as email,
        u.name,
        u.emailVerified,
        u.image,
        COALESCE(a.providerId,
          CASE
            WHEN COALESCE(u.email, user_email) LIKE '%@logosophe.test' THEN 'Test'
            WHEN c.Email IS NOT NULL THEN 'Credentials'
            ELSE 'unknown'
          END
        ) as provider,
        ${lastLogin} as lastLogin,
        ${webSessionCount} as webSessionCount,
        ${mobileSessionCount} as mobileSessionCount,
        ${sessionCount} as sessionCount,
        ${lastActivity} as lastActivity,
        ${lastActivityType} as lastActivityType,
        ${hasActiveSession} as hasActiveSession,
        CASE WHEN COALESCE(sub.Banned,0) <> 0 OR COALESCE(u.banned,0) <> 0 THEN 1 ELSE 0 END as isBlocked,
        CASE WHEN sub.Email IS NOT NULL AND sub.Active = TRUE AND sub.EmailVerified IS NOT NULL THEN 1 ELSE 0 END as isSubscriber,
        ${hasSignedIn} as hasSignedIn,
        GROUP_CONCAT(DISTINCT t.Id) as tenantIds,
        GROUP_CONCAT(DISTINCT COALESCE(t.Name, t.Id)) as tenantNames,
        GROUP_CONCAT(DISTINCT r.Name) as roleNames
      FROM (
        SELECT tu.Email as user_email, tu.TenantId
        FROM TenantUsers tu
        UNION
        SELECT c.Email as user_email, NULL as TenantId
        FROM Credentials c
        WHERE c.Email NOT IN (SELECT Email FROM TenantUsers)
        UNION
        SELECT u.email as user_email, NULL as TenantId
        FROM "user" u
        WHERE u.email NOT IN (SELECT Email FROM TenantUsers)
        AND u.email NOT IN (SELECT Email FROM Credentials)
      ) combined_users
      LEFT JOIN "user" u ON combined_users.user_email = u.email
      LEFT JOIN "account" a ON u.id = a.userId
      LEFT JOIN Subscribers sub ON combined_users.user_email = sub.Email
      LEFT JOIN Tenants t ON combined_users.TenantId = t.Id
      LEFT JOIN UserRoles ur ON combined_users.user_email = ur.Email
      LEFT JOIN Roles r ON ur.RoleId = r.Id
      LEFT JOIN Credentials c ON combined_users.user_email = c.Email
    `;

    const whereConditions: string[] = [];
    const bindParams: any[] = [];
    let activityTenantIds: string[] = [];

    // Add search filter
    if (params.search) {
      whereConditions.push('(COALESCE(u.email, user_email) LIKE ? OR u.name LIKE ?)');
      bindParams.push(`%${params.search}%`, `%${params.search}%`);
    }

    // Add tenant filter for tenant admins
    if (isTenantAdmin) {
      // Get tenants that this tenant admin manages
      const userTenants = await db.prepare(`
        SELECT TenantId FROM TenantUsers WHERE Email = ?
      `).bind(session.user.email).all() as { results: Array<{ TenantId: string }> };
      
      const tenantIds = userTenants.results.map(t => t.TenantId);
      activityTenantIds = tenantIds;
      if (tenantIds.length > 0) {
        whereConditions.push(`(combined_users.TenantId IN (${tenantIds.map(() => '?').join(',')}))`);
        bindParams.push(...tenantIds);
      } else {
        // If tenant admin has no tenants, return empty result
        return NextResponse.json({
          users: [],
          pagination: {
            page: params.page,
            limit: params.limit,
            total: 0,
            totalPages: 0
          }
        });
      }
    }

    // Add specific tenant filter
    if (params.tenantId) {
      whereConditions.push('combined_users.TenantId = ?');
      bindParams.push(params.tenantId);
    }

    // Add status filter
    if (params.status === 'active') {
      whereConditions.push(hasActiveSession);
    } else if (params.status === 'inactive') {
      whereConditions.push(`NOT ${hasActiveSession}`);
    } else if (params.status === 'blocked') {
      whereConditions.push('(COALESCE(sub.Banned,0) <> 0 OR COALESCE(u.banned,0) <> 0)');
    }

    // Add subscriber status filter
    if (params.subscriberStatus === 'subscribers') {
      whereConditions.push('sub.Email IS NOT NULL AND sub.Active = TRUE AND sub.EmailVerified IS NOT NULL');
    } else if (params.subscriberStatus === 'non-subscribers') {
      whereConditions.push('(sub.Email IS NULL OR sub.Active = FALSE OR sub.EmailVerified IS NULL)');
    }

    // Add signed-in status filter
    if (params.signedInStatus === 'signed-in') {
      whereConditions.push(hasSignedIn);
    } else if (params.signedInStatus === 'never-signed-in') {
      whereConditions.push(`NOT ${hasSignedIn}`);
    }

    // Add role filter
    if (params.role) {
      whereConditions.push('r.Name = ?');
      bindParams.push(params.role);
    }

    if (whereConditions.length > 0) {
      query += ' WHERE ' + whereConditions.join(' AND ');
    }

    query += ' GROUP BY COALESCE(u.email, user_email)';

    // Add sorting
    let sortColumn;
    if (params.sortBy === 'lastLogin') {
      sortColumn = `julianday(${lastLogin})`;
    } else if (params.sortBy === 'lastActivity') {
      sortColumn = `julianday(${lastActivity})`;
    } else if (params.sortBy === 'sessionCount') {
      sortColumn = sessionCount;
    } else if (params.sortBy === 'email') {
      sortColumn = 'COALESCE(u.email, user_email)';
    } else if (params.sortBy === 'name') {
      sortColumn = 'u.name';
    } else if (params.sortBy === 'provider') {
      sortColumn = 'COALESCE(a.providerId, CASE WHEN COALESCE(u.email, user_email) LIKE \'%@logosophe.test\' THEN \'Test\' WHEN c.Email IS NOT NULL THEN \'Credentials\' ELSE \'unknown\' END)';
    } else {
      sortColumn = 'COALESCE(u.email, user_email)';
    }
    query += ` ORDER BY (${sortColumn} IS NULL) ASC, ${sortColumn} ${(params.sortOrder || 'asc').toUpperCase()}, COALESCE(u.email,user_email) ASC`;

    // Get total count for pagination
    // Only include joins that are actually referenced by the WHERE conditions
    // (workerd crashes on MAX() of text/datetime columns, so we avoid unnecessary joins)
    const needsSubscriberJoin = params.status === 'blocked' ||
      params.subscriberStatus === 'subscribers' || params.subscriberStatus === 'non-subscribers';
    const needsRoleJoin = !!params.role;

    let countQuery = `
      WITH activity_tenants AS (SELECT value AS TenantId FROM json_each(?))
      SELECT COUNT(DISTINCT COALESCE(u.email, combined_users.user_email)) as count
      FROM (
        SELECT tu.Email as user_email, tu.TenantId
        FROM TenantUsers tu
        UNION
        SELECT c2.Email as user_email, NULL as TenantId
        FROM Credentials c2
        WHERE c2.Email NOT IN (SELECT Email FROM TenantUsers)
        UNION
        SELECT u2.email as user_email, NULL as TenantId
        FROM "user" u2
        WHERE u2.email NOT IN (SELECT Email FROM TenantUsers)
        AND u2.email NOT IN (SELECT Email FROM Credentials)
      ) combined_users
      LEFT JOIN "user" u ON combined_users.user_email = u.email`;

    if (needsSubscriberJoin) {
      countQuery += `
      LEFT JOIN Subscribers sub ON combined_users.user_email = sub.Email`;
    }

    if (needsRoleJoin) {
      countQuery += `
      LEFT JOIN UserRoles ur ON combined_users.user_email = ur.Email
      LEFT JOIN Roles r ON ur.RoleId = r.Id`;
    }

    // Add WHERE conditions to count query
    if (whereConditions.length > 0) {
      countQuery += ' WHERE ' + whereConditions.join(' AND ');
    }
    const finalCountQuery = countQuery;
    
    const countResult = await db.prepare(finalCountQuery).bind(JSON.stringify(activityTenantIds),...bindParams).first() as { count: number };
    const total = countResult.count;

    // Add pagination
    const offset = ((params.page || 1) - 1) * (params.limit || 20);
    query += ` LIMIT ${params.limit || 20} OFFSET ${offset}`;

    // Execute the main query
    const result = await db.prepare(query).bind(JSON.stringify(activityTenantIds),...bindParams).all();

    // Process the results
    const users: UserInfo[] = result.results.map((row: any) => {
      const tenantIds = row.tenantIds ? row.tenantIds.split(',') : [];
      const tenantNames = row.tenantNames ? row.tenantNames.split(',') : [];
      const roleNames = row.roleNames ? row.roleNames.split(',') : [];

      const tenants = tenantIds.map((id: string, index: number) => ({
        id,
        name: tenantNames[index] || id,
        role: 'user' // Default role, could be enhanced to get actual role
      }));

      return {
        email: row.email,
        name: row.name || row.email.split('@')[0], // Use email username as fallback
        provider: row.provider || 'unknown',
        isSubscriber: Boolean(row.isSubscriber),
        hasSignedIn: Boolean(row.hasSignedIn),
        tenants,
        roles: roleNames,
        hasActiveSession: Boolean(row.hasActiveSession),
        lastLogin: row.lastLogin,
        webSessionCount: Number(row.webSessionCount),
        mobileSessionCount: Number(row.mobileSessionCount),
        sessionCount: Number(row.sessionCount),
        lastActivity: row.lastActivity,
        lastActivityType: row.lastActivityType,
        hasRecentActivity: Boolean(row.lastActivity && Date.parse(row.lastActivity) >= asOf.getTime() - 15 * 60 * 1000),
        isBlocked: Boolean(row.isBlocked),
        emailVerified: row.emailVerified != null && Number(row.emailVerified) !== 0 ? String(row.emailVerified) : null,
        image: row.image
      };
    });

    // Log the access
    await normalizedLogging.logAuthentication({
      userEmail: session.user.email,
      userId: session.user.id || session.user.email,
      provider: 'credentials',
      activityType: 'user_management_access',
      accessType: 'auth',
      targetId: session.user.email,
      targetName: `User Management Access (${session.user.email})`,
      ipAddress: request.headers.get('x-forwarded-for') || 'unknown',
      userAgent: request.headers.get('user-agent') || 'unknown',
      metadata: {
        filters: params,
        resultCount: users.length
      }
    });

    return NextResponse.json({
      users,
      asOf: asOf.toISOString(),
      activityWindowMinutes: 15,
      pagination: {
        page: params.page || 1,
        limit: params.limit || 20,
        total,
        totalPages: Math.ceil(total / (params.limit || 20))
      }
    }, {headers:{'Cache-Control':'private, no-store'}});

  } catch (error) {
    console.error('Error in user management API:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
} 