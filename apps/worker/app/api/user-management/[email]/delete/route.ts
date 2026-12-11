import { eraseAccount } from '@/lib/erase-account';
import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/auth';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { isSystemAdmin } from '@/lib/access';
import { NormalizedLogging, extractRequestContext } from '@/lib/normalized-logging';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ email: string }> }
) {
  const { email } = await params;
  try {
    const session = await auth();
    if (!session?.user?.email) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { env } = await getCloudflareContext({async: true});
    const db = env.DB;
    const normalizedLogging = new NormalizedLogging(db);

    if (!await isSystemAdmin(session.user.email,db)) return NextResponse.json({error:'Forbidden'},{status:403});

    // Check if user exists in BA user table
    const user = await db.prepare('SELECT id, email FROM "user" WHERE email = ?')
      .bind(email)
      .first<{ id: string; email: string }>();


    // Check if this is a Credentials provider user (should be handled by AdminUsers)
    const credentialsUser = await db.prepare(
      'SELECT Email FROM Credentials WHERE Email = ?'
    ).bind(email).first() as { Email: string } | null;

    if (credentialsUser) {
      return NextResponse.json({ error: 'Cannot delete Credentials provider users from this endpoint. Use the admin users page instead.' }, { status: 400 });
    }

    if (!user) {
      const listed=await db.prepare(`SELECT Email FROM Subscribers WHERE Email=? UNION SELECT Email FROM TenantUsers WHERE Email=? LIMIT 1`).bind(email,email).first();
      if (!listed) return NextResponse.json({error:'User not found'},{status:404});
    }

    await eraseAccount(env,email);

    // Note: SystemLogs are intentionally NOT deleted to preserve audit trail
    // SystemLogs records will remain for historical purposes

    // Log the action
    const { ipAddress, userAgent } = extractRequestContext(request);
    await normalizedLogging.logUserManagement({
      userEmail: session.user.email,
      tenantId: 'system',
      activityType: 'user_deleted',
      accessType: 'admin',
      targetId: email,
      targetName: `User ${email}`,
      ipAddress,
      userAgent,
      metadata: {
        deletedUserId: user?.id ?? null,
        userProvider: user ? 'oauth' : 'subscriber_or_tenant'
      }
    });

    return NextResponse.json({ 
      success: true, 
      message: `Deleted user ${email}`,
      deletedUserId: user?.id ?? null
    });

  } catch (error) {
    console.error('Error deleting user:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
} 