import {auth} from '@/auth';
import {getDB} from '@/lib/request-context';
import {dashboardAccess} from '@/lib/dashboard-access';
import {dashboardResponse,dashboardJson} from '@/lib/tenant-dashboard-api';
export async function GET(){return dashboardResponse(async()=>{
 const session=await auth();if(!session?.user?.email)return dashboardJson({dashboard:false,harbor:false},401);
 const db=await getDB(),scope=await dashboardAccess(db,session.user.email);
 const subscriber=await db.prepare(`SELECT 1 FROM Subscribers s WHERE Email=? AND Active=1 AND EmailVerified IS NOT NULL AND COALESCE(Banned,0)=0
  AND NOT EXISTS(SELECT 1 FROM "user" u WHERE u.email=s.Email AND COALESCE(u.banned,0)<>0)`).bind(session.user.email).first();
 return dashboardJson({dashboard:scope.kind!=='none',harbor:!!subscriber});
});}
