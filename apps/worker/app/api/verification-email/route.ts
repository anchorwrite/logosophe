import {auth} from '@/auth';
import {getCloudflareContext} from '@opennextjs/cloudflare';
import {isSystemAdmin} from '@/lib/access';
import {sendVerification} from '@/lib/subscription-email';
import {dashboardResponse,dashboardJson,dashboardWriteOrigin,DashboardError} from '@/lib/tenant-dashboard-api';
export async function POST(request:Request){return dashboardResponse(async()=>{
 const session=await auth();if(!session?.user?.email)throw new DashboardError(401,'Unauthorized');
 if(!await dashboardWriteOrigin(request))throw new DashboardError(403,'Same-origin request required');
 const body=await request.json().catch(()=>null) as {email?:unknown}|null;
 if(!body||typeof body.email!=='string'||body.email.length>254)throw new DashboardError(400,'Email required');
 const {env}=await getCloudflareContext({async:true});
 if(body.email!==session.user.email&&!await isSystemAdmin(session.user.email,env.DB))throw new DashboardError(403,'Forbidden');
 return dashboardJson(await sendVerification(request,env,body.email,session.user.email));
});}
