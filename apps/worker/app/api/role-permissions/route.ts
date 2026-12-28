import { isSystemAdmin } from '@/lib/access';
import {auditedMutation} from '@/lib/audit-log';
import { auth } from '@/auth';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { NextResponse } from 'next/server';


export async function GET(request: Request) {
  const session = await auth();
  if (!session?.user?.email) {
    return new NextResponse('Unauthorized', { status: 401 });
  }

  const { env } = await getCloudflareContext({async: true});
  const db = env.DB;
  const { searchParams } = new URL(request.url);
  const operation = searchParams.get('operation') || 'select';

  try {
    switch (operation) {
      case 'select': {
        const result = await db.prepare(`
          SELECT rp.*, r.Name as RoleName, p.Name as PermissionName
          FROM RolePermissions rp
          JOIN Roles r ON rp.RoleId = r.Id
          JOIN Permissions p ON rp.PermissionId = p.Id
          ORDER BY r.Name, p.Name ASC
        `).all();
        return NextResponse.json(result);
      }
      default:
        return new NextResponse('Invalid operation', { status: 400 });
    }
  } catch (error) {
    console.error('Error in role permissions API:', error);
    return new NextResponse('Internal Server Error', { status: 500 });
  }
}

// Mutations are validated and audited through the access-management API.
export async function POST(){return Response.json({error:'Use the Roles & Permissions dashboard.'},{status:405,headers:{Allow:'GET'}});}
