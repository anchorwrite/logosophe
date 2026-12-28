import {publicEmailOrigin,trustedEmailOrigin} from './email-origin';
import {isValidLanguageCode,type SupportedLanguageCode} from './languages';
import {getEmailTemplate,detectLanguageFromHeaders,renderVerificationEmail,renderWelcomeEmail} from './email-templates';
import {loadTranslation} from './translation-loader';
import {recordAudit,auditStatement} from './audit-log';
import {DashboardError} from './tenant-dashboard-api';
import {subscriberRoleStatements} from './subscriber-management';
export type SubscriptionEnv={DB:D1Database;AUTH_RESEND_KEY?:string;AUTH_URL?:string;APP_BASE_URL?:string;EMAIL_FROM_ADDRESS?:string};
const notBlocked=`COALESCE(Banned,0)=0 AND NOT EXISTS(SELECT 1 FROM "user" u WHERE u.email=Subscribers.Email AND COALESCE(u.banned,0)<>0)`;
export function subscriptionLanguage(request:Request):SupportedLanguageCode{
 const explicit=request.headers.get('content-language');if(explicit&&isValidLanguageCode(explicit))return explicit;
 const ref=request.headers.get('referer');if(ref){try{const value=new URL(ref).pathname.split('/')[1];if(isValidLanguageCode(value))return value;}catch{}}
 return detectLanguageFromHeaders(request.headers.get('accept-language'));
}
const escape=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
async function send(env:SubscriptionEnv,email:string,content:{subject:string;html:string;text:string}){
 const key=env.AUTH_RESEND_KEY||process.env.AUTH_RESEND_KEY;if(!key)throw new DashboardError(503,'Email service unavailable');
 const response=await fetch('https://api.resend.com/emails',{method:'POST',redirect:'manual',headers:{Authorization:`Bearer ${key}`,'Content-Type':'application/json'},body:JSON.stringify({from:env.EMAIL_FROM_ADDRESS||'info@logosophe.com',to:email,...content})});
 if(!response.ok){console.error('Subscription email rejected',{status:response.status});throw new DashboardError(502,'Email delivery failed');}
}
export async function beginSubscription(request:Request,env:SubscriptionEnv,email:string,name:string,provider:string,actor:string){
 if(!email||email.length>254||!/^\S+@\S+\.\S+$/.test(email)||name.length>120)throw new DashboardError(400,'Invalid subscriber');
 const db=env.DB;
 if(await db.prepare(`SELECT 1 FROM Subscribers WHERE Email=? AND COALESCE(Banned,0)<>0 UNION SELECT 1 FROM "user" WHERE email=? AND COALESCE(banned,0)<>0`).bind(email,email).first())throw new DashboardError(403,'Account is blocked');
 const current=await db.prepare('SELECT Active,EmailVerified FROM Subscribers WHERE Email=?').bind(email).first<{Active:number;EmailVerified:string|null}>();
 if(current?.Active&&current.EmailVerified)throw new DashboardError(409,'Already subscribed');
 const origin=publicEmailOrigin(request,env),language=subscriptionLanguage(request);
 await db.batch([
  db.prepare(`INSERT INTO Subscribers(Email,Name,Provider,Active,Joined) VALUES(?,?,?,0,CURRENT_TIMESTAMP)
   ON CONFLICT(Email) DO UPDATE SET Name=COALESCE(Subscribers.Name,excluded.Name),Active=0,EmailVerified=NULL,UpdatedAt=CURRENT_TIMESTAMP
   WHERE COALESCE(Subscribers.Banned,0)=0 AND (COALESCE(Subscribers.Active,0)=0 OR Subscribers.EmailVerified IS NULL)`).bind(email,name,provider),
  auditStatement(db,{actor,category:'user_management',action:'subscriber_enrollment_started',target:email},true),
  db.prepare(`INSERT INTO SubscriberEmailState(Email,Language,Origin) VALUES(?,?,?)
   ON CONFLICT(Email) DO UPDATE SET Language=excluded.Language,Origin=excluded.Origin,WelcomeState='pending',ActivationClaim=NULL
   WHERE SubscriberEmailState.ActivationClaim IS NOT NULL`).bind(email,language,origin),
  ...subscriberRoleStatements(db,email),
 ]);
}
export async function sendVerification(request:Request,env:SubscriptionEnv,email:string,actor:string){
 const db=env.DB,subscriber=await db.prepare(`SELECT Name,EmailVerified FROM Subscribers WHERE Email=? AND ${notBlocked}`).bind(email).first<{Name:string|null;EmailVerified:string|null}>();
 if(!subscriber)throw new DashboardError(403,'Account unavailable');if(subscriber.EmailVerified)return {success:true,alreadyVerified:true};
 const now=new Date().toISOString(),language=subscriptionLanguage(request),origin=publicEmailOrigin(request,env);
 await db.prepare(`INSERT INTO SubscriberEmailState(Email,Language,Origin) VALUES(?,?,?) ON CONFLICT(Email) DO NOTHING`).bind(email,language,origin).run();
 const claim=await db.prepare(`UPDATE SubscriberEmailState SET VerificationSentAt=? WHERE Email=? AND (VerificationSentAt IS NULL OR julianday(VerificationSentAt)<julianday(?)) RETURNING Language,Origin`)
  .bind(now,email,new Date(Date.now()-60000).toISOString()).first<{Language:SupportedLanguageCode;Origin:string}>();
 if(!claim)throw new DashboardError(429,'Please wait before requesting another verification email');
 try{
  const proof=await db.prepare(`UPDATE Subscribers SET VerificationToken=CASE WHEN VerificationToken IS NOT NULL AND julianday(VerificationExpires)>julianday(?) THEN VerificationToken ELSE ? END,
   VerificationExpires=CASE WHEN VerificationToken IS NOT NULL AND julianday(VerificationExpires)>julianday(?) THEN VerificationExpires ELSE ? END,UpdatedAt=CURRENT_TIMESTAMP
   WHERE Email=? AND EmailVerified IS NULL AND ${notBlocked} RETURNING VerificationToken`).bind(now,crypto.randomUUID(),now,new Date(Date.now()+86400000).toISOString(),email).first<{VerificationToken:string}>();
  if(!proof)throw new DashboardError(409,'Account changed; refresh and try again');
  const trusted=trustedEmailOrigin(claim.Origin);if(!trusted)throw new DashboardError(503,'Email origin unavailable');
  const link=new URL(`/${claim.Language}/verify-email/${encodeURIComponent(proof.VerificationToken)}`,trusted).href;
  const template=getEmailTemplate('verification',claim.Language,await loadTranslation(claim.Language));
  await send(env,email,renderVerificationEmail(template,escape(subscriber.Name||email.split('@')[0]),link));
  await recordAudit(db,{actor,category:'user_management',action:'send_verification_email',target:email,details:{language:claim.Language}});
  return {success:true,message:'Verification email sent'};
 }catch(error){await db.prepare('UPDATE SubscriberEmailState SET VerificationSentAt=NULL WHERE Email=? AND VerificationSentAt=?').bind(email,now).run();throw error;}
}
export async function verifySubscription(request:Request,env:SubscriptionEnv,token:string){
 if(!token||token.length>256)throw new DashboardError(400,'invalid_or_expired_token');
 const db=env.DB,subscriber=await db.prepare(`SELECT Email,Name FROM Subscribers WHERE VerificationToken=? AND julianday(VerificationExpires)>julianday('now') AND EmailVerified IS NULL AND ${notBlocked}`).bind(token).first<{Email:string;Name:string|null}>();
 if(!subscriber)throw new DashboardError(400,'invalid_or_expired_token');
 const {Email:email}=subscriber,claim=crypto.randomUUID(),now=new Date().toISOString();
 await db.prepare('INSERT INTO SubscriberEmailState(Email,Language,Origin) VALUES(?,?,?) ON CONFLICT(Email) DO NOTHING').bind(email,subscriptionLanguage(request),publicEmailOrigin(request,env)).run();
 const eligible=`EXISTS(SELECT 1 FROM SubscriberEmailState es JOIN Subscribers s ON s.Email=es.Email WHERE es.Email=? AND es.ActivationClaim=? AND s.Active=1 AND s.EmailVerified IS NOT NULL)`;
 const result=await db.batch([
  db.prepare(`UPDATE Subscribers SET Active=1,EmailVerified=?,UpdatedAt=CURRENT_TIMESTAMP WHERE Email=? AND VerificationToken=? AND julianday(VerificationExpires)>julianday(?) AND EmailVerified IS NULL AND ${notBlocked}`).bind(now,email,token,now),
  db.prepare("UPDATE SubscriberEmailState SET ActivationClaim=?,WelcomeState='pending' WHERE Email=? AND changes()>0").bind(claim,email),
  auditStatement(db,{actor:email,category:'user_management',action:'subscriber_activated',target:email},true),
  db.prepare(`INSERT INTO TenantUsers(TenantId,Email,RoleId) SELECT 'default',?,'user' WHERE ${eligible} ON CONFLICT(TenantId,Email) DO NOTHING`).bind(email,email,claim),
  db.prepare(`UPDATE "user" SET role='subscriber',updatedAt=? WHERE email=? AND COALESCE(role,'user') IN ('user','subscriber') AND ${eligible}`).bind(now,email,email,claim),
  db.prepare(`INSERT INTO UserRoles(TenantId,Email,RoleId) SELECT TenantId,Email,'subscriber' FROM TenantUsers WHERE Email=? AND ${eligible} ON CONFLICT(TenantId,Email,RoleId) DO NOTHING`).bind(email,email,claim),
  db.prepare(`UPDATE Subscribers SET VerificationToken=NULL,VerificationExpires=NULL WHERE Email=? AND VerificationToken=? AND ${eligible}`).bind(email,token,email,claim),
 ]);
 if(!result[0].meta.changes)throw new DashboardError(400,'invalid_or_expired_token');
 const state=await db.prepare(`UPDATE SubscriberEmailState SET WelcomeState='sending' WHERE Email=? AND ActivationClaim=? AND WelcomeState='pending' RETURNING Language,Origin`).bind(email,claim).first<{Language:SupportedLanguageCode;Origin:string}>();
 if(state){
  try{
   const origin=trustedEmailOrigin(state.Origin);if(!origin)throw Error('Invalid captured email origin');
   const url=new URL(`/${state.Language}/harbor`,origin).href;
   const template=getEmailTemplate('welcome',state.Language,await loadTranslation(state.Language));
   const content=renderWelcomeEmail(template,escape(subscriber.Name||email.split('@')[0]));
   const old=/https?:\/\/(?:www\.)?logosophe\.com(?:\/(?:en|es|fr|de|nl))?\/harbor/g;
   content.html=content.html.replace(old,()=>url)+`<p><a href="${url}">${escape(template.explore_harbor_title)}</a></p>`;content.text=content.text.replace(old,()=>url)+'\n\n'+url;
   await send(env,email,content);
   await db.prepare("UPDATE SubscriberEmailState SET WelcomeState='sent' WHERE Email=? AND ActivationClaim=?").bind(email,claim).run();
  }catch{console.error('Subscription activated but welcome delivery failed');await db.prepare("UPDATE SubscriberEmailState SET WelcomeState='failed' WHERE Email=? AND ActivationClaim=?").bind(email,claim).run();}
 }
 return {success:true,message:'Email verified successfully!',email,verifiedAt:now,language:state?.Language||'en'};
}
