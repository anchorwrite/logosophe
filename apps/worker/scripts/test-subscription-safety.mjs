import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFile} from 'node:fs/promises';
import {build} from 'esbuild';
const sql=new DatabaseSync(':memory:'),schema=await readFile('../../packages/database/migrations/001-initial-schema.sql','utf8');
for(const name of ['Credentials','Subscribers','TenantUsers','Tenants','UserRoles','Roles','SystemLogs'])sql.exec(schema.match(new RegExp('CREATE TABLE IF NOT EXISTS "'+name+'" \\([\\s\\S]*?\\);'))[0]);
sql.exec(`ALTER TABLE Subscribers ADD COLUMN VerificationToken TEXT;ALTER TABLE Subscribers ADD COLUMN VerificationExpires TEXT;
 CREATE TABLE "user"(id TEXT,email TEXT,name TEXT,role TEXT,banned INTEGER DEFAULT 0,updatedAt TEXT);
 INSERT INTO Roles(Id,Name) VALUES('user','User'),('admin','Administrator'),('author','Author'),('subscriber','Subscriber');
 INSERT INTO Tenants(Id,Name) VALUES('default','Default'),('one','One');
 INSERT INTO Subscribers(Email,Name,Active,EmailVerified) VALUES('unrelated@example.test','Unrelated',1,'2026-01-01');
 INSERT INTO "user"(id,email,name,role) VALUES('one','person@example.test','<b>Person</b>','admin');
 INSERT INTO TenantUsers(TenantId,Email,RoleId) VALUES('one','person@example.test','author');
`);sql.exec(await readFile('../../packages/database/migrations/managed/0041_subscription_email_state.sql','utf8'));sql.exec('PRAGMA foreign_keys=ON');
function stmt(query,args=[]){return{bind(...values){return stmt(query,values)},async first(){return sql.prepare(query).get(...args)??null},async all(){const s=sql.prepare(query),rows=s.all(...args);return{results:rows,meta:{changes:sql.prepare('SELECT changes() n').get().n}}},async run(){const s=sql.prepare(query);const results=s.columns().length?s.all(...args):[];const changes=s.columns().length?sql.prepare('SELECT changes() n').get().n:Number(s.run(...args).changes);return{results,meta:{changes}}}};}
const db={prepare:q=>stmt(q),async batch(statements){sql.exec('BEGIN');try{const result=[];for(const s of statements)result.push(await s.run());sql.exec('COMMIT');return result;}catch(e){sql.exec('ROLLBACK');throw e;}}};
const f=globalThis.subscriptionFixture={db,email:'person@example.test'};
const mocks={
 '@/auth':'export const auth=async()=>globalThis.subscriptionFixture.email?{user:{email:globalThis.subscriptionFixture.email}}:null;',
 '@opennextjs/cloudflare':'export const getCloudflareContext=async()=>({env:{DB:globalThis.subscriptionFixture.db,AUTH_RESEND_KEY:"fixture"}});',
 './translation-loader':`export const loadTranslation=async lang=>({emails:{verification:{subject:'Verify '+lang,greeting:'Hello {{name}}',body:'Verify',signature:'Team',verification_link:'Link',expiration_notice:'Soon',ignore_notice:'Ignore'},welcome:{subject:'Welcome '+lang,greeting:'Hello {{name}}',body:'Welcome',signature:'Team',welcome_message:'Welcome',verification_success:'Verified',explore_harbor_title:'Harbor',explore_harbor_items:[],email_preferences_title:'Preferences',email_preferences_description:'',email_preferences_items:[],getting_started_title:'Start',getting_started_items:['https://www.logosophe.com/harbor'],support_message:'Support',welcome_aboard:'Welcome'}}});`,
 'next/server':'export const NextResponse=Response;export const NextRequest=Request;',
 'next/headers':'export const headers=async()=>new Headers();',
 'next/navigation':'export const redirect=()=>{};'
};
const bundle=await build({stdin:{contents:`export * from './app/lib/subscription-email';export * as verification from './app/api/verification-email/route';export * as consume from './app/api/verify-email/[token]/route';export * from './app/lib/email-origin';`,resolveDir:process.cwd()},bundle:true,write:false,platform:'node',format:'esm',logLevel:'silent',plugins:[{name:'fixture',setup(b){b.onResolve({filter:/.*/},a=>Object.hasOwn(mocks,a.path)?{path:a.path,namespace:'fixture'}:undefined);b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path]}));}}]});
const app=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const request=(path='verification-email',lang='es',body={email:'person@example.test'})=>new Request('https://local-dev.logosophe.com/api/'+path,{method:'POST',headers:{origin:'https://local-dev.logosophe.com','content-language':lang,'content-type':'application/json',host:'evil.example'},body:JSON.stringify(body)});
const env={DB:db,AUTH_RESEND_KEY:'fixture',AUTH_URL:'https://www.logosophe.com'};
const originalFetch=globalThis.fetch,originalError=console.error,calls=[];let rejectProvider=false;console.error=()=>{};
globalThis.fetch=async(url,options)=>{assert.equal(url,'https://api.resend.com/emails');assert.equal(options.redirect,'manual');calls.push(JSON.parse(options.body));return Response.json({}, {status:rejectProvider?403:200});};
async function json(response,status){assert.equal(response.status,status,await response.clone().text());return response.json();}
try{
 f.email=null;await json(await app.verification.POST(request()),401);f.email='person@example.test';await json(await app.verification.POST(request('verification-email','es',{email:'someone-else@example.test'})),403);
 const invalid=await json(await app.consume.GET(new Request('https://local-dev.logosophe.com/api/verify-email/bad'),{params:Promise.resolve({token:'never-issued'})}),400);assert.ok(!JSON.stringify(invalid).includes('unrelated@example.test'));assert.equal(calls.length,0);
 await app.beginSubscription(request(),env,f.email,'<b>Person</b>','Google',f.email);
 await app.sendVerification(request(),env,f.email,f.email);assert.equal(calls.length,1);assert.equal(calls[0].subject,'Verify es');assert.match(calls[0].text,/https:\/\/local-dev\.logosophe\.com\/es\/verify-email\//);assert.ok(!calls[0].text.includes('evil.example'));
 const proof=sql.prepare('SELECT VerificationToken FROM Subscribers WHERE Email=?').get(f.email).VerificationToken;
 await assert.rejects(app.sendVerification(request('verification-email','en'),env,f.email,f.email),e=>e.status===429);assert.equal(sql.prepare('SELECT VerificationToken FROM Subscribers WHERE Email=?').get(f.email).VerificationToken,proof);
 const verified=await app.verifySubscription(new Request('https://local-dev.logosophe.com/api/verify-email/'+proof),env,proof);assert.equal(verified.language,'es');assert.equal(calls[1].subject,'Welcome es');assert.match(calls[1].text,/https:\/\/local-dev\.logosophe\.com\/es\/harbor/);assert.ok(!calls[1].text.includes('https://www.logosophe.com/harbor'));
 assert.equal(sql.prepare('SELECT role FROM "user" WHERE email=?').get(f.email).role,'admin');assert.equal(sql.prepare('SELECT RoleId FROM TenantUsers WHERE TenantId=\'one\' AND Email=?').get(f.email).RoleId,'author');
 assert.equal(sql.prepare("SELECT COUNT(*) n FROM UserRoles WHERE Email=? AND RoleId='subscriber'").get(f.email).n,2);
 const before=sql.prepare('SELECT COUNT(*) n FROM UserRoles').get().n;await assert.rejects(app.verifySubscription(request(),env,proof),e=>e.status===400);assert.equal(calls.length,2);assert.equal(sql.prepare('SELECT COUNT(*) n FROM UserRoles').get().n,before);
 for(const lang of ['en','es','fr','de','nl']){
  const email=lang+'@example.test';await app.beginSubscription(request('verification-email',lang),env,email,lang,'Google',email);await app.sendVerification(request('verification-email',lang),env,email,email);const token=sql.prepare('SELECT VerificationToken FROM Subscribers WHERE Email=?').get(email).VerificationToken;
  const result=await app.verifySubscription(request('verify-email/'+token,'en'),env,token);assert.equal(result.language,lang);assert.match(calls.at(-1).text,new RegExp('/'+lang+'/harbor'));
 }
 sql.exec("INSERT INTO Subscribers(Email,VerificationToken,VerificationExpires) VALUES('expired@example.test','expired-proof','2000-01-01')");
 await assert.rejects(app.verifySubscription(request(),env,'expired-proof'),e=>e.status===400);
 const blocked='blocked@example.test';sql.prepare('INSERT INTO Subscribers(Email,Banned,VerificationToken,VerificationExpires) VALUES(?,1,?,?)').run(blocked,'blocked-proof','2099-01-01');await assert.rejects(app.beginSubscription(request(),env,blocked,'Blocked','Google',blocked),e=>e.status===403);await assert.rejects(app.verifySubscription(request(),env,'blocked-proof'),e=>e.status===400);
 const rollback='rollback@example.test';await app.beginSubscription(request(),env,rollback,'Rollback','Google',rollback);await app.sendVerification(request(),env,rollback,rollback);const token=sql.prepare('SELECT VerificationToken FROM Subscribers WHERE Email=?').get(rollback).VerificationToken;
 sql.exec("CREATE TRIGGER reject_audit BEFORE INSERT ON SystemLogs WHEN NEW.ActivityType='subscriber_activated' BEGIN SELECT RAISE(ABORT,'fixture failure'); END");await assert.rejects(app.verifySubscription(request(),env,token));assert.equal(sql.prepare('SELECT Active FROM Subscribers WHERE Email=?').get(rollback).Active,0);assert.equal(sql.prepare('SELECT COUNT(*) n FROM UserRoles WHERE Email=?').get(rollback).n,0);sql.exec('DROP TRIGGER reject_audit');
 rejectProvider=true;await assert.rejects(app.sendVerification(request(),env,rollback,rollback),e=>e.status===429);sql.prepare('UPDATE SubscriberEmailState SET VerificationSentAt=NULL WHERE Email=?').run(rollback);await assert.rejects(app.sendVerification(request(),env,rollback,rollback),e=>e.status===502);assert.equal(sql.prepare('SELECT VerificationSentAt FROM SubscriberEmailState WHERE Email=?').get(rollback).VerificationSentAt,null);
 const audit=JSON.stringify(sql.prepare('SELECT Metadata FROM SystemLogs').all());assert.ok(!audit.includes(proof));assert.ok(!audit.includes('AUTH_RESEND_KEY'));
 console.log('PASS: no unrelated-account disclosure; authenticated self/admin resend; expiry/block/replay guards; atomic activation rollback; privileged roles/memberships preserved; shared proof and resend cooldown; captured origin/language across all five languages; welcome once; mocked Resend failures; no network or live database.');
}finally{globalThis.fetch=originalFetch;console.error=originalError;sql.close();delete globalThis.subscriptionFixture;}
