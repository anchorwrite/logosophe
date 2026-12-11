// Real dashboard routes and erasure helpers against isolated SQLite; no live accounts or services.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {build} from 'esbuild';
import {readFile,writeFile,mkdir,mkdtemp,rm} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {join} from 'node:path';
const native=false;
const app='app';
const sqlite=new DatabaseSync(':memory:');
if(native) sqlite.exec(await readFile('current_schema.sql','utf8'));
else {
 let base=await readFile('../../packages/database/migrations/001-initial-schema.sql','utf8');
 base=base.replace('FOREIGN KEY (MediaId) REFERENCES MediaFiles(Id),\n    FOREIGN KEY (PublisherId) REFERENCES TenantUsers(Email)','FOREIGN KEY (MediaId) REFERENCES MediaFiles(Id)');
 sqlite.exec(base);
 const auth=await readFile('../../packages/database/migrations/014-better-auth-tables-production.sql','utf8');
 sqlite.exec(auth.slice(0,auth.indexOf('INSERT OR IGNORE INTO "user"')));
 sqlite.exec('DROP TABLE Preferences; CREATE TABLE Preferences(Email TEXT PRIMARY KEY,Theme TEXT,Language TEXT,CurrentProvider TEXT,UpdatedAt TEXT); ALTER TABLE Subscribers ADD COLUMN VerificationToken TEXT; ALTER TABLE Subscribers ADD COLUMN VerificationExpires TEXT;');
 sqlite.exec(await readFile('../../packages/database/migrations/009-subscriber-pages-schema.sql','utf8'));
}
sqlite.exec('PRAGMA foreign_keys=ON;');
function database(sql) {
 const statement=(query,values=[])=>({bind(...args){return statement(query,args);},async first(){return sql.prepare(query).get(...values)??null;},async all(){return {results:sql.prepare(query).all(...values)};},async run(){const q=sql.prepare(query);if(q.columns().length)return {success:true,results:q.all(...values),meta:{changes:0}};const r=q.run(...values);return {success:true,results:[],meta:{changes:Number(r.changes),last_row_id:Number(r.lastInsertRowid)}};}});
 return {prepare:query=>statement(query),async batch(queries){sql.exec('BEGIN');try{const r=[];for(const q of queries)r.push(await q.run());sql.exec('COMMIT');return r;}catch(error){sql.exec('ROLLBACK');throw error;}}};
}
const deletedKeys=[],agentCalls=[];
const namespace={idFromName:name=>name,get:name=>({eraseAccountStory:async()=>{agentCalls.push(name);}})};
globalThis.managementEnv={DB:database(sqlite),INTERNAL_SERVICE_TOKEN:'fixture-token',MEDIA_BUCKET:{list:async()=>({objects:[],truncated:false}),delete:async keys=>deletedKeys.push(...keys)},VECTORIZE_INDEX:{deleteByIds:async()=>{}},
 StoryNarratorAgent:namespace,StoryCommunicationManagerAgent:namespace,StoryMainCharacterAgent:namespace,StoryContextMCPServer:namespace,StoryCharacterAgentFresh:namespace};
const admin={user:{id:'admin',email:'admin@example.invalid',role:'admin'}};
globalThis.managementSession=admin;
await mkdir('.wrangler',{recursive:true});
const directory=await mkdtemp(join(process.cwd(),'.wrangler','subscriber-management-regression-'));
function columns(table){return sqlite.prepare(`PRAGMA table_info("${table}")`).all().map(r=>r.name);}
function insert(table,row){const entries=Object.entries(row).filter(([key])=>columns(table).includes(key));sqlite.prepare(`INSERT INTO "${table}"(${entries.map(([key])=>`"${key}"`).join(',')}) VALUES(${entries.map(()=>'?').join(',')})`).run(...entries.map(([,value])=>value));}
const count=(table,column,email)=>sqlite.prepare(`SELECT COUNT(*) n FROM "${table}" WHERE "${column}"=?`).get(email).n;
const identityId=email=>'fixture-id-'+email;
function user(email,{role='subscriber',verified=true,identity=true}={}){
 insert('Subscribers',{Email:email,Name:'Fixture',Active:1,EmailVerified:verified?'2026-01-01':null,Banned:0});
 if(identity){insert('user',{id:identityId(email),email,name:'Fixture',role,createdAt:'2026-01-01',updatedAt:'2026-01-01'});insert('session',{id:identityId(email),userId:identityId(email),token:'fixture-'+email,expiresAt:'2099-01-01'});}
 insert('TenantUsers',{TenantId:'default',Email:email,RoleId:role==='author'?'author':'user'});
 insert('UserRoles',{TenantId:'default',Email:email,RoleId:verified?'subscriber':'user'});
 insert('Preferences',{Email:email,Language:'fr',Theme:'light'});
 insert('verification',{id:email,identifier:'opaque-'+email,value:JSON.stringify({email}),expiresAt:'2099-01-01'});
}
try{
 for(const [Id,Name] of [['default','Default'],['other','Other']])insert('Tenants',{Id,Name});
 for(const Id of ['user','subscriber','author','tenant','admin'])sqlite.prepare('INSERT OR IGNORE INTO Roles(Id,Name) VALUES(?,?)').run(Id,Id);
 insert('Credentials',{Email:admin.user.email,Password:'fixture-only',Role:'admin'});insert('Credentials',{Email:'tenant@example.invalid',Password:'fixture-only',Role:'tenant'});
 const entry=`export {POST as subscribers} from './${app}/api/subscribers/route';export {POST as add} from './${app}/api/dashboard/subscriber-add/route';export {POST as removeUser} from './${app}/api/user-management/[email]/delete/route';export {GET as members} from './${app}/api/${native?'dashboard/tenants':'tenant'}/[id]/users/route';`;
 const bundle=await build({stdin:{contents:entry,resolveDir:process.cwd()},bundle:true,write:false,platform:'node',format:'cjs',external:['next/server'],logLevel:'silent',plugins:[{name:'fixture-bindings',setup(b){
 b.onResolve({filter:/^@opennextjs\/cloudflare$/},()=>({path:'context',namespace:'fixture'}));
 b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export async function getCloudflareContext(){return {env:globalThis.managementEnv};}',loader:'js'}));
 b.onLoad({filter:/\/(?:src|app)\/auth\.ts$/},()=>({contents:'export async function auth(){return globalThis.managementSession;}',loader:'js'}));
 b.onLoad({filter:/\/lib\/request-context\.ts$/},()=>({contents:'export const getDB=async()=>globalThis.managementEnv.DB;export const getRequestContext=async()=>({env:globalThis.managementEnv});',loader:'js'}));
 b.onLoad({filter:/\/lib\/access-control\.ts$/},()=>({contents:'export const checkAccess=async()=>({hasAccess:!!globalThis.managementSession,email:globalThis.managementSession?.user.email,role:globalThis.managementSession?.user.role});',loader:'js'}));
 }}]});
 const path=join(directory,'routes.cjs');await writeFile(path,bundle.outputFiles[0].text);const api=createRequire(import.meta.url)(path);
 const request=body=>new Request('https://example.invalid/api/subscribers',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 const remove=email=>api.removeUser(new Request('https://example.invalid/api/user-management/'+encodeURIComponent(email)+'/delete',{method:'POST'}),{params:Promise.resolve({email})});
 const state=email=>sqlite.prepare('SELECT * FROM Subscribers WHERE Email=?').get(email);
 const invited='invited@example.invalid';
 const invitation={op:'add',Id:invited,Name:'Invitation',Provider:'google',Active:true,Banned:false,Post:false,Moderate:false,Track:false,TenantIds:['default'],Joined:'2026-01-01',CreatedAt:'2026-01-01'};
 insert('TenantUsers',{TenantId:'other',Email:invited,RoleId:'author'});insert('UserRoles',{TenantId:'other',Email:invited,RoleId:'author'});
 assert.equal((await api.add(request(invitation))).status,200);
 assert.equal(state(invited).EmailVerified,null,'Admin Add must not silently verify an address');
 assert.equal(count('UserRoles','Email',invited),2,'Existing author role and new basic membership survive');
 assert.equal(sqlite.prepare("SELECT 1 FROM UserRoles WHERE Email=? AND RoleId='subscriber'").get(invited),undefined);
 assert.equal((await api.add(request({...invitation,TenantIds:[]}))).status,409);
 assert.equal(count('TenantUsers','Email',invited),2);
 const memberResponse=await api.members(new Request('https://example.invalid/api/tenant/default/users'),{params:Promise.resolve({id:'default'})});
 assert.equal(memberResponse.status,200);
 const memberData=await memberResponse.json();assert.ok((native?memberData.users:memberData.results).some(row=>(row.email??row.Email)===invited),'Invitation membership must appear before sign-in');
 const legacyMember='legacy-member@example.invalid';
 insert('Subscribers',{Email:legacyMember,Name:'Legacy member',Active:1});
 insert('TenantUsers',{TenantId:'default',Email:legacyMember,RoleId:'author'});
 const legacyMembers=await (await api.members(new Request('https://example.invalid/api/tenant/default/users'),{params:Promise.resolve({id:'default'})})).json();
 const legacyRow=(native?legacyMembers.users:legacyMembers.results).find(row=>(row.email??row.Email)===legacyMember);
 assert.ok(legacyRow,'Membership must survive a missing UserRoles entry or sign-in account');
 assert.equal(legacyRow.tenantRole??legacyRow.RoleId,'author');
 user('owner@example.invalid',{role:'author'});const owner='owner@example.invalid';
 assert.equal((await api.subscribers(request({op:'update',updateId:owner,Name:'Changed'}))).status,200);
 assert.equal(state(owner).Name,'Changed');assert.equal(count('TenantUsers','Email',owner),1);
 for(const body of [{Email:'changed@example.invalid'},{EmailVerified:'2026-01-01'},{VerificationToken:'fake'},{Unknown:true}])assert.equal((await api.subscribers(request({op:'update',updateId:owner,...body}))).status,400);
 assert.equal((await api.subscribers(request({op:'update',updateId:owner,Active:0}))).status,200);
 assert.equal(sqlite.prepare('SELECT role FROM user WHERE email=?').get(owner).role,'author');
 assert.equal(sqlite.prepare("SELECT 1 FROM UserRoles WHERE Email=? AND RoleId='subscriber'").get(owner),undefined);
 assert.equal((await api.subscribers(request({op:'update',updateId:owner,Active:true}))).status,200);
 assert.ok(sqlite.prepare("SELECT 1 FROM UserRoles WHERE Email=? AND RoleId='subscriber'").get(owner));
 assert.equal((await api.subscribers(request({op:'delete',Id:owner}))).status,200);
 assert.equal(state(owner).Active,0);assert.equal(state(owner).EmailVerified,null);
 assert.equal(sqlite.prepare('SELECT role FROM user WHERE email=?').get(owner).role,'author');
 assert.equal(count('session','userId',identityId(owner)),1);
 const hard='hard@example.invalid';user(hard);user('other@example.invalid');
 if(!columns('GPSTracking').length)sqlite.exec('CREATE TABLE GPSTracking(user_id TEXT,latitude REAL,longitude REAL,timestamp TEXT)');
 insert('GPSTracking',{user_id:hard,latitude:1,longitude:2,timestamp:'2026-01-01'});
 insert('MediaFiles',{FileName:'fixture',OriginalName:'fixture',FileSize:1,ContentType:'text/plain',MimeType:'text/plain',MediaType:'document',R2Key:'fixture/hard',TenantId:'default',UploadedBy:hard});
 insert('Workflows',{Id:'owned-workflow',TenantId:'default',InitiatorEmail:hard,Title:'Fixture',Status:'active',CreatedAt:'2026-01-01',UpdatedAt:'2026-01-01'});
 insert('WorkflowHistory',{Id:'owned-history',WorkflowId:'owned-workflow',TenantId:'default',InitiatorEmail:hard,Title:'Fixture',Status:'active',CreatedAt:'2026-01-01',UpdatedAt:'2026-01-01',EventType:'created',EventTimestamp:'2026-01-01',EventPerformedBy:hard});
 insert('SubscriberHandles',{SubscriberEmail:hard,Handle:'hard-fixture',DisplayName:'Fixture'});
 const handleId=sqlite.prepare('SELECT Id FROM SubscriberHandles WHERE SubscriberEmail=?').get(hard).Id;
 insert('SubscriberBlogPosts',{HandleId:handleId,Title:'Fixture post',Content:'Private fixture content'});
 insert('MediaFiles',{FileName:'shared',OriginalName:'shared',FileSize:1,ContentType:'text/plain',MimeType:'text/plain',MediaType:'document',R2Key:'fixture/shared',TenantId:'default',UploadedBy:hard});
 insert('MediaFiles',{FileName:'shared',OriginalName:'shared',FileSize:1,ContentType:'text/plain',MimeType:'text/plain',MediaType:'document',R2Key:'fixture/shared',TenantId:'default',UploadedBy:'other@example.invalid'});
 if(native)insert('Stories',{Id:'private-story',TenantId:'default',Title:'Retain on unsubscribe',CreatedBy:hard});
 assert.equal((await api.subscribers(request({op:'hardDelete',Id:hard}))).status,200);
 assert.equal(state(hard),undefined);assert.equal(count('GPSTracking','user_id',hard),0);assert.equal(count('MediaFiles','UploadedBy',hard),0);
 assert.equal(count('WorkflowHistory','InitiatorEmail',hard),0);assert.equal(count('Workflows','InitiatorEmail',hard),0);assert.equal(count('SubscriberHandles','SubscriberEmail',hard),0);
 assert.equal(deletedKeys.includes('fixture/shared'),false,'A shared storage object must survive');
 assert.ok(deletedKeys.includes('fixture/hard'));assert.equal(count('session','userId',identityId(hard)),1);assert.equal(count('Preferences','Email',hard),1);assert.equal(count('verification','id',hard),1);
 assert.equal(sqlite.prepare('SELECT role FROM user WHERE email=?').get(hard).role,'user');
 if(native)assert.equal(count('Stories','Id','private-story'),1,'Subscription removal must not erase private story state');
 globalThis.managementSession={user:{email:'tenant@example.invalid',role:'tenant'}};
 assert.equal((await remove(invited)).status,403,'Tenant administrators cannot erase global accounts');
 globalThis.managementSession=null;assert.equal((await remove(invited)).status,401);
 globalThis.managementSession=admin;
 assert.equal((await remove('tenant@example.invalid')).status,400);
 assert.equal((await remove('unknown@example.invalid')).status,404);
 assert.equal((await remove(invited)).status,200);assert.equal(state(invited),undefined);assert.equal(count('TenantUsers','Email',invited),0);
 assert.equal((await remove(hard)).status,200);assert.equal(count('user','email',hard),0);assert.equal(count('session','userId',identityId(hard)),0);assert.equal(count('verification','id',hard),0);
 if(native){assert.equal(count('Stories','Id','private-story'),0);assert.ok(agentCalls.length>=4,'Full account deletion must keep native agent cleanup');}
 assert.equal(count('user','email','other@example.invalid'),1);assert.equal(count('session','userId',identityId('other@example.invalid')),1);
 const rollback='rollback@example.invalid';user(rollback);
 sqlite.exec(`CREATE TRIGGER reject_subscriber_delete BEFORE DELETE ON Subscribers WHEN OLD.Email='rollback@example.invalid' BEGIN SELECT RAISE(ABORT,'fixture rollback'); END;`);
 assert.equal((await api.subscribers(request({op:'hardDelete',Id:rollback}))).status,500);
 assert.ok(state(rollback));assert.equal(count('TenantUsers','Email',rollback),1);assert.equal(count('session','userId',identityId(rollback)),1);
 sqlite.exec('DROP TRIGGER reject_subscriber_delete');
 sqlite.exec(`CREATE TRIGGER reject_role_reconcile BEFORE DELETE ON UserRoles WHEN OLD.Email='rollback@example.invalid' BEGIN SELECT RAISE(ABORT,'fixture rollback'); END;`);
 assert.equal((await api.subscribers(request({op:'update',updateId:rollback,Active:false}))).status,500);
 assert.equal(state(rollback).Active,1,'Role failure must roll back subscriber changes');
 sqlite.exec('DROP TRIGGER reject_role_reconcile');
 console.log('PASS: subscriber cleanup covers history and handle content; database failures roll back subscriber data and roles.');
 console.log('PASS: dashboard invitations/duplicates, membership preselection, safe updates/reactivation, role preservation, subscriber-only erasure, missing-auth account deletion, global-admin authorization, unrelated records, and '+(native?'native/story erasure retained':'web-only erasure without mobile dependencies')+'.');
}finally{sqlite.close();await rm(directory,{recursive:true,force:true});delete globalThis.managementEnv;delete globalThis.managementSession;}
