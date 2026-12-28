import { auth } from '@/auth';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { isSystemAdmin } from '@/lib/access';
import { handleAccessManagement } from '@/lib/access-management';
async function handle(request: Request) {
  try {
    const { env } = await getCloudflareContext({async:true});
    const session = await auth();
    return await handleAccessManagement(request, {
      db:env.DB, actorEmail:session?.user?.email ?? '',
      origins:[(env as unknown as {AUTH_URL?:string}).AUTH_URL,(env as unknown as {APP_BASE_URL?:string}).APP_BASE_URL,process.env.AUTH_URL,process.env.APP_BASE_URL],
      authorize:async()=>{
        if (!session?.user?.email) return 'unauthenticated';
        return await isSystemAdmin(session.user.email,env.DB)?'admin':'forbidden';
      },
    });
  } catch {
    return Response.json({error:'Access management is unavailable.'},{status:503,headers:{'Cache-Control':'no-store'}});
  }
}
export const GET=handle;
export const POST=handle;
