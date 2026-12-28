import {isSystemAdmin} from './access';
import {administeredTenantIds} from './tenant-administration';
export async function tenantContentIds(db:D1Database,email:string,administrationOnly=false):Promise<string[]>{
 if(!email)return [];
 if(await isSystemAdmin(email,db))return (await db.prepare('SELECT Id FROM Tenants').all<{Id:string}>()).results.map(t=>t.Id);
 const managed=await administeredTenantIds(db,email);
 if(administrationOnly)return managed;
 const subscriber=await db.prepare(`SELECT 1 FROM Subscribers s WHERE s.Email=? AND s.Active=1 AND s.EmailVerified IS NOT NULL
  AND COALESCE(s.Banned,0)=0 AND NOT EXISTS(SELECT 1 FROM "user" u WHERE u.email=s.Email AND COALESCE(u.banned,0)<>0)`).bind(email).first();
 if(!subscriber)return managed;
 const rows=await db.prepare('SELECT TenantId FROM TenantUsers WHERE Email=?').bind(email).all<{TenantId:string}>();
 return [...new Set([...managed,...rows.results.map(t=>t.TenantId)])];
}
