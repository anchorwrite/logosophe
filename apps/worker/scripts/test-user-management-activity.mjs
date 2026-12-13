// Execute real dashboard SQL with isolated accounts. Never touches live sessions or links.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {build} from 'esbuild';
import {writeFile,mkdir,mkdtemp,rm} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {join} from 'node:path';
const app='app';
const native=false;
const sqlite=new DatabaseSync(':memory:');
sqlite.exec(`CREATE TABLE user(id TEXT PRIMARY KEY,email TEXT UNIQUE,name TEXT,emailVerified INTEGER,image TEXT,banned INTEGER DEFAULT 0);
 CREATE TABLE account(id TEXT PRIMARY KEY,userId TEXT,providerId TEXT,updatedAt TEXT);
 CREATE TABLE session(id TEXT PRIMARY KEY,userId TEXT,token TEXT,createdAt TEXT,expiresAt TEXT);
 CREATE TABLE TestSessions(Id INTEGER PRIMARY KEY,SessionToken TEXT,TestUserEmail TEXT,LastAccessed TEXT);
 CREATE TABLE Subscribers(Email TEXT PRIMARY KEY,Active INTEGER,EmailVerified TEXT,Banned INTEGER DEFAULT 0);
 CREATE TABLE TenantUsers(Email TEXT,TenantId TEXT,RoleId TEXT,PRIMARY KEY(Email,TenantId));
 CREATE TABLE Credentials(Email TEXT PRIMARY KEY,Role TEXT);
 CREATE TABLE Tenants(Id TEXT PRIMARY KEY,Name TEXT);
 CREATE TABLE UserRoles(Email TEXT,TenantId TEXT,RoleId TEXT);
 CREATE TABLE Roles(Id TEXT PRIMARY KEY,Name TEXT);
 CREATE TABLE SystemLogs(Id INTEGER PRIMARY KEY,Timestamp TEXT,UserEmail TEXT,ActivityType TEXT,IsDeleted INTEGER DEFAULT 0,TenantId TEXT,TargetId TEXT);
 INSERT INTO Tenants VALUES('a','Tenant A'),('b','Tenant B');INSERT INTO Roles VALUES('user','User'),('author','Author');
 INSERT INTO Credentials VALUES('admin@example.invalid','admin'),('tenant@example.invalid','tenant'),('regular@example.invalid','user');
 INSERT INTO TenantUsers VALUES('tenant@example.invalid','a','tenant');`);
if(native) sqlite.exec('CREATE TABLE MobileSessions(email TEXT,created_at TEXT,expires_at TEXT,TestSessionId INTEGER);');
function statement(sql,args=[]) {return {bind(...v){return statement(sql,v);},async first(){return sqlite.prepare(sql).get(...args)??null;},async all(){return {results:sqlite.prepare(sql).all(...args)};}};}
const db={prepare:sql=>statement(sql)};
globalThis.activityTestEnv={DB:db};globalThis.activityTestSession={user:{id:'admin',email:'admin@example.invalid'}};
const at=minutes=>new Date(Date.now()+minutes*60000).toISOString();
let nextId=1;
function user(id,tenant='a') {const email=id+'@example.invalid';sqlite.prepare('INSERT INTO user(id,email,name,emailVerified) VALUES(?,?,?,1)').run(id,email,id);sqlite.prepare('INSERT INTO TenantUsers VALUES(?,?,?)').run(email,tenant,'user');sqlite.prepare('INSERT INTO account VALUES(?,?,?,?)').run(id,id,'google',at(-500));return email;}
function session(id,userId,created,expires){sqlite.prepare('INSERT INTO session VALUES(?,?,?,?,?)').run(id,userId,id+'-token',created,expires);}
function log(email,type,time,{deleted=0,tenant=null,target=null}={}){sqlite.prepare('INSERT INTO SystemLogs VALUES(?,?,?,?,?,?,?)').run(nextId++,time,email,type,deleted,tenant,target);}
const stale=user('stale');session('old-1','stale',at(-13000),at(20000));session('old-2','stale',at(-12000),at(22000));session('expired','stale',at(-8000),at(-1));session('bad-date','stale',at(-9000),'invalid-date');
log(stale,'signin',at(-11900));log(stale,'signout',at(-2));
if(native){sqlite.prepare('INSERT INTO MobileSessions VALUES(?,?,?,NULL)').run(stale,at(-12000),at(20000));sqlite.prepare('INSERT INTO MobileSessions VALUES(?,?,?,NULL)').run(stale,at(-9000),at(-1));}
// Multiple tenants/providers/roles must not multiply session counts.
sqlite.prepare("INSERT INTO TenantUsers VALUES(?,'b','author')").run(stale);sqlite.prepare("INSERT INTO UserRoles VALUES(?,'a','user'),(?,'b','author')").run(stale,stale);sqlite.prepare("INSERT INTO account VALUES('second-provider','stale','apple',?)").run(at(-1000));
const active=user('active');sqlite.prepare('INSERT INTO Subscribers(Email,Active,EmailVerified) VALUES(?,1,?)').run(active,at(-500));session('fresh','active',at(-5),at(9000));log(active,'signin',at(-5));log(active,'read_story',at(-1),{tenant:'a'});log(active,'signin',at(9999));log(active,'signin',at(-0.2),{deleted:1});log(active,'broken','invalid-date');
const out=user('logged-out');log(out,'signin',at(-300));log(out,'signout',at(-1));
const untouched=user('untouched');log('admin@example.invalid','user_update',at(-0.1),{target:untouched});
const invited=user('invited'); // An auth row alone does not prove a login.
const grant=user('reviewer-unused');session('grant','reviewer-unused',at(-4),at(40000));sqlite.prepare('INSERT INTO TestSessions VALUES(1,?,?,NULL)').run('grant-token',grant);
const used=user('reviewer-used');session('used-grant','reviewer-used',at(-600),at(40000));sqlite.prepare('INSERT INTO TestSessions VALUES(2,?,?,?)').run('used-grant-token',used,at(-90));session('reviewer-browser','reviewer-used',at(-80),at(40000));
const other=user('other-tenant','b');session('other-browser','other-tenant',at(-10),at(1000));
// Activity outside a tenant administrator's scope must not be exposed.
log(stale,'tenant_a_action',at(-10),{tenant:'a'});log(stale,'tenant_b_action',at(-0.5),{tenant:'b'});
const blocked=user('blocked');sqlite.prepare('UPDATE user SET banned=1 WHERE email=?').run(blocked);
if(native){const mobile=user('mobile-only');sqlite.prepare('INSERT INTO MobileSessions VALUES(?,?,?,NULL)').run(mobile,at(-60),at(20000));const revoked=user('revoked-link');session('expired-grant','revoked-link',at(-600),at(-1));sqlite.prepare('INSERT INTO TestSessions VALUES(3,?,?,NULL)').run('expired-grant-token',revoked);sqlite.prepare('INSERT INTO MobileSessions VALUES(?,?,?,3)').run(revoked,at(-10),at(5000));}
const beforeSessions=JSON.stringify(sqlite.prepare('SELECT * FROM session ORDER BY id').all());const beforeLinks=JSON.stringify(sqlite.prepare('SELECT * FROM TestSessions ORDER BY Id').all());
await mkdir('.wrangler',{recursive:true});const dir=await mkdtemp(join(process.cwd(),'.wrangler','session-activity-test-'));
try{
 const result=await build({stdin:{contents:`export {GET} from './${app}/api/user-management/route';`,resolveDir:process.cwd()},bundle:true,write:false,platform:'node',format:'cjs',external:['next/server'],logLevel:'silent',plugins:[{name:'isolated-auth',setup(b){
  b.onResolve({filter:/^@opennextjs\/cloudflare$/},()=>({path:'context',namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export async function getCloudflareContext(){return {env:globalThis.activityTestEnv}}',loader:'js'}));
  b.onLoad({filter:/\/(app|src)\/auth\.ts$/},()=>({contents:'export async function auth(){return globalThis.activityTestSession}',loader:'js'}));
  b.onLoad({filter:/\/lib\/access\.ts$/},()=>({contents:"export async function isSystemAdmin(email){return email==='admin@example.invalid'};export async function isTenantAdminFor(){return false}",loader:'js'}));
  b.onLoad({filter:/\/normalized-logging\.ts$/},()=>({contents:'export class NormalizedLogging{async logAuthentication(){}}',loader:'js'}));
 }}]});
 const path=join(dir,'route.cjs');await writeFile(path,result.outputFiles[0].text);const {GET}=createRequire(import.meta.url)(path);
 const request=async query=>{const response=await GET(new Request('https://example.invalid/api/user-management?'+new URLSearchParams({limit:'100',...query})));if(response.status!==200)return {response};return {response,data:await response.json()};};
 const all=await request();assert.equal(all.response.status,200);assert.match(all.response.headers.get('cache-control'),/no-store/);
 const byEmail=email=>all.data.users.find(x=>x.email===email);
 assert.equal(byEmail(stale).webSessionCount,2);assert.equal(byEmail(stale).mobileSessionCount,native?1:0);assert.equal(byEmail(stale).sessionCount,native?3:2);
 assert.equal(byEmail(out).sessionCount,0);assert.equal(byEmail(out).hasSignedIn,true);assert.equal(byEmail(out).hasRecentActivity,true,'Sign-out is recent logged activity, not presence');
 assert.equal(byEmail(untouched).lastActivity,null,'An admin action targeting a user is not activity by that user');
 assert.equal(byEmail(invited).hasSignedIn,false);assert.equal(byEmail(invited).lastLogin,null);
 assert.equal(byEmail(grant).webSessionCount,0,'An unused reviewer link is not a signed-in browser');assert.equal(byEmail(grant).lastLogin,null,'Grant creation is not a login');
 assert.equal(byEmail(used).webSessionCount,1,'Only the separate browser session is counted; a link grant is not a session');
 assert.ok(Date.parse(byEmail(used).lastLogin)<Date.now(),'Reviewer expiry must not become Last Login');
 assert.ok(Math.abs(Date.parse(byEmail(active).lastLogin)-Date.parse(at(-5)))<10000,'Last Login uses actual login, not expiry/future/deleted logs');
 assert.equal(byEmail(active).lastActivityType,'read_story');
 assert.equal(byEmail(blocked).isBlocked,true);
 if(native){assert.equal(byEmail('mobile-only@example.invalid').sessionCount,1);assert.ok(byEmail('mobile-only@example.invalid').lastLogin);assert.equal(byEmail('revoked-link@example.invalid').mobileSessionCount,0);}
 // Sort nulls last, compare chronological timestamps and verify both directions.
 for(const order of ['asc','desc']){
  const result=await request({sortBy:'lastLogin',sortOrder:order});assert.equal(result.response.status,200);
  const dates=result.data.users.map(x=>x.lastLogin&&Date.parse(x.lastLogin));let sawNull=false,last=null;
  for(const date of dates){if(date===null){sawNull=true;continue;}assert.equal(sawNull,false);if(last!==null)assert.ok(order==='asc'?date>=last:date<=last);last=date;}
 }
 for(const sortBy of ['lastActivity','sessionCount','provider'])assert.equal((await request({sortBy,sortOrder:'desc'})).response.status,200);
 for(const status of ['active','inactive','blocked']){const result=await request({status});assert.equal(result.data.pagination.total,result.data.users.length);assert.ok(result.data.users.every(u=>status==='active'?u.sessionCount>0:status==='inactive'?u.sessionCount===0:u.isBlocked));}
 const searched=await request({search:'stale'});assert.equal(searched.data.users.length,1);assert.equal(searched.data.pagination.total,1);
 const authors=await request({role:'Author',status:'active'});assert.equal(authors.data.users.length,1);assert.equal(authors.data.users[0].email,stale);assert.equal(authors.data.pagination.total,1);
 const subscribers=await request({subscriberStatus:'subscribers'});assert.equal(subscribers.data.users.length,1);assert.equal(subscribers.data.users[0].email,active);assert.equal(subscribers.data.pagination.total,1);
 const nonsubscribers=await request({subscriberStatus:'non-subscribers'});assert.equal(nonsubscribers.data.pagination.total,nonsubscribers.data.users.length);assert.ok(!nonsubscribers.data.users.some(u=>u.email===active));
 const never=await request({signedInStatus:'never-signed-in'});assert.ok(never.data.users.some(u=>u.email===invited));assert.equal(never.data.pagination.total,never.data.users.length);
 const page=await request({limit:2,page:2});assert.equal(page.data.users.length,2);assert.equal(page.data.pagination.total,all.data.pagination.total);
 const invalid=await request({sortBy:'email; DROP TABLE user',sortOrder:'bad',page:'NaN',limit:'-10'});assert.equal(invalid.response.status,200);assert.equal(invalid.data.pagination.page,1);assert.equal(invalid.data.pagination.limit,20);
 globalThis.activityTestSession=null;assert.equal((await request()).response.status,401);
 globalThis.activityTestSession={user:{email:'regular@example.invalid'}};assert.equal((await request()).response.status,403);
 globalThis.activityTestSession={user:{email:'tenant@example.invalid'}};const scoped=await request();assert.equal(scoped.response.status,200);assert.equal(scoped.data.users.some(u=>u.email===other),false);assert.equal(scoped.data.users.find(u=>u.email===stale).lastActivityType,'signout','Tenant B log is not visible to tenant A admin');
 assert.equal(beforeSessions,JSON.stringify(sqlite.prepare('SELECT * FROM session ORDER BY id').all()));assert.equal(beforeLinks,JSON.stringify(sqlite.prepare('SELECT * FROM TestSessions ORDER BY Id').all()));
 console.log(`PASS: ${native?'web/mobile':'web-only'} counts, old sessions, actor-based/scoped activity, reviewer access unchanged, real login sorting, filters/pagination and authorization.`);
}finally{sqlite.close();delete globalThis.activityTestEnv;delete globalThis.activityTestSession;await rm(dir,{recursive:true,force:true});}
