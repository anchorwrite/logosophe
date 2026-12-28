import {auditedMutation} from '@/lib/audit-log';
import { NextRequest } from 'next/server';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { checkAccess } from '@/lib/access-control';


type Params = Promise<{ id: string }>

export async function DELETE(
  request: NextRequest,
  { params }: { params: Params }
) {
  try {
    const access = await checkAccess({
      requireAuth: true,
      allowedRoles: ['admin', 'tenant', 'editor', 'author']
    });

    if (!access.hasAccess || !access.email) {
      return new Response('Unauthorized', { status: 401 });
    }

    const { env } = await getCloudflareContext({async: true});
    const db = env.DB;
    const { id: linkId } = await params;

    // Verify the user owns this share link
    const link = await db.prepare(`
      SELECT TenantId FROM MediaShareLinks
      WHERE Id = ? AND CreatedBy = ?
    `).bind(linkId, access.email).first<{TenantId:string|null}>();

    if (!link) {
      return new Response('Share link not found or access denied', { status: 404 });
    }

    // Delete the share link
    await auditedMutation(db,db.prepare(`
      DELETE FROM MediaShareLinks 
      WHERE Id = ? AND CreatedBy = ?
    `).bind(linkId, access.email),{actor:access.email,tenant:link.TenantId,category:'media_operations',action:'media_share_link_revoked',access:'delete',target:linkId});

    return new Response(null, { status: 204 });
  } catch (error) {
    console.error('Error deleting share link:', error);
    return new Response('Internal server error', { status: 500 });
  }
} 