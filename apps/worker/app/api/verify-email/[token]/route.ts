import {getCloudflareContext} from '@opennextjs/cloudflare';
import {verifySubscription} from '@/lib/subscription-email';
import {dashboardResponse,dashboardJson} from '@/lib/tenant-dashboard-api';
export async function GET(request:Request,{params}:{params:Promise<{token:string}>}){return dashboardResponse(async()=>{
 const {env}=await getCloudflareContext({async:true}),{token}=await params;
 return dashboardJson(await verifySubscription(request,env,token));
});}
export const POST=GET;
