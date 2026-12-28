import {getCloudflareContext} from '@opennextjs/cloudflare';
import { auth } from '@/auth';
import { getDB } from './request-context';
import { dashboardAccess, type DashboardAccess } from './dashboard-access';
import { sameOriginRequest } from './same-origin';

export class DashboardError extends Error {
  constructor(readonly status:number,message:string){super(message);}
}
export const dashboardJson=(value:unknown,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store'}});
export async function dashboardWriteOrigin(request:Request){
  if(sameOriginRequest(request,process.env.AUTH_URL,process.env.APP_BASE_URL))return true;
  const {env}=await getCloudflareContext({async:true});
  const origins=env as unknown as {AUTH_URL?:string;APP_BASE_URL?:string};
  return sameOriginRequest(request,origins.AUTH_URL,origins.APP_BASE_URL);
}
export async function tenantDashboardApi(request:Request,systemOnly=false) {
  const session=await auth();
  if(!session?.user?.email) throw new DashboardError(401,'Unauthorized');
  const db=await getDB();
  const scope=await dashboardAccess(db,session.user.email);
  if(scope.kind==='none'||(systemOnly&&scope.kind!=='system')) throw new DashboardError(403,'Forbidden');
  if(!['GET','HEAD'].includes(request.method)&&!await dashboardWriteOrigin(request))
    throw new DashboardError(403,'Same-origin request required.');
  return {db,scope,email:session.user.email};
}
export function tenantFilter(scope:DashboardAccess,requested:string[]=[],column='TenantId') {
  const ids=[...new Set(requested.filter(id=>id&&id!=='all'))];
  if(scope.kind==='none'||(scope.kind==='tenant'&&(!scope.tenantIds.length||ids.some(id=>!scope.tenantIds.includes(id)))))
    throw new DashboardError(403,'Access denied to tenant');
  const allowed=ids.length?ids:scope.kind==='tenant'?scope.tenantIds:[];
  return {sql:allowed.length?`${column} IN (${allowed.map(()=>'?').join(',')})`:'1=1',values:allowed};
}
export async function dashboardResponse(work:()=>Promise<Response>) {
  try{return await work();}catch(error){
    if(error instanceof DashboardError)return dashboardJson({error:error.message},error.status);
    console.error('Tenant dashboard operation failed',error);
    return dashboardJson({error:'Dashboard operation unavailable'},500);
  }
}
