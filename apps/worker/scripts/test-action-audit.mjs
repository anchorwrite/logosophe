// Source handlers + real in-memory SQLite. Never creates a Cloudflare resource.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFile} from 'node:fs/promises';
import {build} from 'esbuild';
const sql=new DatabaseSync(':memory:');
const monorepo=process.cwd().includes('/logosophe/');
const migration=monorepo?'../../packages/database/migrations/001-initial-schema.sql':'migrations/001-initial-schema.sql';
const schema=await readFile(migration,'utf8');
for(const table of ['SystemLogs','SystemSettings','Roles','Permissions','RolePermissions']){
 const match=schema.match(new RegExp('CREATE TABLE IF NOT EXISTS "'+table+'" \\([\\s\\S]*?\\);'));
 assert.ok(match,table);sql.exec(match[0]);
}
sql.exec(`CREATE TABLE TenantUsers(TenantId TEXT,Email TEXT,RoleId TEXT);CREATE TABLE Tenants(Id TEXT PRIMARY KEY,Name TEXT);
 CREATE TABLE UserRoles(TenantId TEXT,Email TEXT,RoleId TEXT);CREATE TABLE MediaFiles(Id TEXT PRIMARY KEY,FileName TEXT,UploadedBy TEXT);
 CREATE TABLE MediaAccess(MediaId TEXT,TenantId TEXT,RoleId TEXT,AccessType TEXT,GrantedBy TEXT);
 CREATE TABLE Workflows(Id TEXT PRIMARY KEY,TenantId TEXT,Status TEXT,CompletedAt TEXT,CompletedBy TEXT,UpdatedAt TEXT,Title TEXT,InitiatorEmail TEXT,CreatedAt TEXT);
 CREATE TABLE Credentials(Email TEXT,Role TEXT);CREATE TABLE MediaAccessTemplates(RoleId TEXT);CREATE TABLE WorkflowHistory(Id TEXT PRIMARY KEY,WorkflowId TEXT,TenantId TEXT,InitiatorEmail TEXT,Title TEXT,Status TEXT,CreatedAt TEXT,UpdatedAt TEXT,CompletedAt TEXT,CompletedBy TEXT,DeletedAt TEXT,DeletedBy TEXT,EventType TEXT,EventTimestamp TEXT,EventPerformedBy TEXT);CREATE TABLE WorkflowMessages(WorkflowId TEXT);CREATE TABLE WorkflowParticipants(WorkflowId TEXT);CREATE TABLE WorkflowInvitations(WorkflowId TEXT);
 INSERT INTO Tenants VALUES('one','One'),('two','Two');INSERT INTO TenantUsers VALUES('one','tenant@example.test','tenant');
 INSERT INTO MediaFiles VALUES('media','private filename','tenant@example.test');INSERT INTO MediaAccess VALUES('media','two','user','view','owner@example.test');`);
function statement(query,args=[]){return {bind(...values){return statement(query,values)},async first(){return sql.prepare(query).get(...args)??null},async all(){return{results:sql.prepare(query).all(...args)}},async run(){
 const prepared=sql.prepare(query);const results=prepared.columns().length?prepared.all(...args):[];
 const changed=prepared.columns().length?sql.prepare('SELECT changes() n').get().n:Number(prepared.run(...args).changes);
 return {success:true,results,meta:{changes:changed,last_row_id:Number(sql.prepare('SELECT last_insert_rowid() n').get().n)}};
}};}
const db={prepare:query=>statement(query),async batch(statements){sql.exec('BEGIN');try{const result=[];for(const s of statements)result.push(await s.run());sql.exec('COMMIT');return result;}catch(error){sql.exec('ROLLBACK');throw error;}}};
globalThis.auditFixture={db,system:true,email:'root@example.test',tenants:['one']};
const source=`export * as catalog from './app/api/dashboard/roles/route.ts';export * as workflow from './app/api/dashboard/workflow/[id]/route.ts';export * as roles from './app/api/roles/route.ts';export * as permissions from './app/api/permissions/route.ts';export * as grants from './app/api/role-permissions/route.ts';export * as logs from './app/api/logs/route.ts';export * as media from './app/api/media/[id]/access/route.ts';export * as settings from './app/api/dashboard/workflow/settings/route.ts';export * as logSettings from './app/api/logs/settings/route.ts';export {auditedMutation,recordAudit} from './app/lib/audit-log.ts';export {SystemLogs} from './app/lib/system-logs.ts';export {logAuthEvent} from './app/lib/logging-utils.ts';export {NormalizedLogging} from './app/lib/normalized-logging.ts';`;
const bundle=await build({stdin:{contents:source,resolveDir:process.cwd()},bundle:true,write:false,format:'esm',platform:'node',logLevel:'silent',plugins:[{name:'fixture',setup(b){
 b.onResolve({filter:/^(@\/auth|@opennextjs\/cloudflare|@\/lib\/access|@\/lib\/access-control|@\/lib\/request-context|@\/lib\/workflow-history|\.\/dashboard-access|\.\/request-context|next\/server)$/},a=>({path:a.path,namespace:'fixture'}));
 b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:a.path==='./dashboard-access'?`export const dashboardAccess=async()=>({kind:globalThis.auditFixture.system?'system':'tenant',tenantIds:globalThis.auditFixture.tenants});`:a.path==='./request-context'?`export const getDB=async()=>globalThis.auditFixture.db;`:a.path==='@/lib/workflow-history'?`export const getWorkflowHistoryLogger=async()=>({logWorkflowPermanentlyDeleted:async()=>{}});`:a.path==='@/auth'?`export const auth=async()=>{const f=globalThis.auditFixture;return f.email?{user:{id:'actor',email:f.email}}:null}`:a.path==='@opennextjs/cloudflare'?`export const getCloudflareContext=async()=>({env:{DB:globalThis.auditFixture.db}})`:a.path==='@/lib/access'?`export const isSystemAdmin=async()=>globalThis.auditFixture.system;export const isTenantAdminFor=async(email,id)=>globalThis.auditFixture.tenants.includes(id);`:a.path==='@/lib/access-control'?`export const checkAccess=async()=>({hasAccess:!!globalThis.auditFixture.email,email:globalThis.auditFixture.email});`:a.path==='@/lib/request-context'?`export const getDB=async()=>globalThis.auditFixture.db;`:`export const NextResponse=Response;export const NextRequest=Request;`}));
}}]});
const app=await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`);
const f=globalThis.auditFixture;
function req(path,method='POST',body){const request=new Request('https://fixture.test/'+path,{method,...(method==='GET'?{}:{headers:{origin:'https://fixture.test','content-type':'application/json'},body:JSON.stringify(body??{})})});Object.defineProperty(request,'nextUrl',{value:new URL(request.url)});return request;}
const count=()=>sql.prepare('SELECT COUNT(*) n FROM SystemLogs').get().n;
const originalFetch=globalThis.fetch;globalThis.fetch=async()=>{throw Error('No network allowed in audit tests');};
const originalError=(...values)=>console.warn(...values.map(value=>value instanceof Error?value.message:value));console.error=originalError;
try{
 f.email=null;assert.equal((await app.catalog.POST(req('api/roles','POST',{command:'role.create',id:'custom',name:'Custom'}))).status,401);
 f.email='tenant@example.test';f.system=false;assert.equal((await app.catalog.POST(req('api/roles','POST',{command:'role.create',id:'custom',name:'Custom'}))).status,403);assert.equal(count(),0);
 f.email='root@example.test';f.system=true;
 assert.equal((await app.catalog.POST(req('api/roles','POST',{command:'role.create',id:'custom',name:'Custom',description:'Never copy this text'}))).status,200);
 const roleLog=sql.prepare('SELECT * FROM SystemLogs').get();assert.equal(roleLog.UserEmail,f.email);assert.equal(roleLog.TargetId,'custom');assert.equal(roleLog.ActivityType,'role.create');assert.ok(!roleLog.Metadata.includes('Never copy'));
 assert.equal((await app.catalog.POST(req('api/permissions','POST',{command:'permission.create',resource:'item',verb:'read',name:'Read'}))).status,200);
 assert.equal((await app.catalog.POST(req('api/role-permissions','POST',{command:'grant.create',roleId:'custom',permissionId:'item.read'}))).status,200);
 assert.equal(JSON.parse(sql.prepare("SELECT Metadata FROM SystemLogs WHERE ActivityType='grant.create'").get().Metadata).permissionId,'item.read');
 assert.equal((await app.catalog.POST(req('api/roles','POST',{command:'role.update',id:'custom',name:'Custom'}))).status,200);assert.equal(sql.prepare("SELECT TargetId FROM SystemLogs WHERE ActivityType='role.update' ORDER BY Id DESC LIMIT 1").get().TargetId,'custom','log exact SQL target rather than an unrelated request field');
 const before=count();await app.auditedMutation(db,db.prepare("UPDATE Roles SET Name='Missing' WHERE Id='missing'"),{actor:f.email,action:'role.update',target:'missing'});assert.equal(count(),before);
 sql.exec("CREATE TRIGGER reject_audit BEFORE INSERT ON SystemLogs BEGIN SELECT RAISE(ABORT,'fixture audit failure'); END");
 console.error=()=>{};assert.equal((await app.catalog.POST(req('api/roles','POST',{command:'role.update',id:'custom',name:'Must roll back'}))).status,500);console.error=originalError;
 assert.equal(sql.prepare("SELECT Name FROM Roles WHERE Id='custom'").get().Name,'Custom');assert.equal(count(),before);sql.exec('DROP TRIGGER reject_audit');
 sql.exec("INSERT INTO Workflows(Id,TenantId,Status,UpdatedAt) VALUES('wf','one','active','2026-12-28')");
 assert.equal((await app.workflow.PUT(req('api/dashboard/workflow/wf','PUT',{action:'terminate'}),{params:Promise.resolve({id:'wf'})})).status,200);
 assert.ok(sql.prepare("SELECT 1 FROM SystemLogs WHERE TargetId='wf' AND UserEmail='root@example.test' AND TenantId='one' AND ActivityType='workflow_terminated'").get());
 sql.exec("UPDATE Workflows SET Status='deleted';INSERT INTO WorkflowMessages VALUES('wf');CREATE TRIGGER reject_workflow_audit BEFORE INSERT ON SystemLogs WHEN NEW.ActivityType='workflow_permanently_deleted' BEGIN SELECT RAISE(ABORT,'fixture audit failure'); END");
 console.error=()=>{};assert.equal((await app.workflow.PUT(req('api/dashboard/workflow/wf','PUT',{action:'hard_delete'}),{params:Promise.resolve({id:'wf'})})).status,500);console.error=originalError;
 assert.ok(sql.prepare("SELECT 1 FROM Workflows WHERE Id='wf'").get());assert.ok(sql.prepare("SELECT 1 FROM WorkflowMessages WHERE WorkflowId='wf'").get(),'parent and child cleanup roll back on audit failure');
 sql.exec('DROP TRIGGER reject_workflow_audit');
 assert.equal((await app.workflow.PUT(req('api/dashboard/workflow/wf','PUT',{action:'hard_delete'}),{params:Promise.resolve({id:'wf'})})).status,200);
 assert.equal(sql.prepare("SELECT COUNT(*) n FROM SystemLogs WHERE TargetId='wf' AND ActivityType='workflow_permanently_deleted'").get().n,1);
 await assert.rejects(app.recordAudit(db,{actor:f.email,action:'unsafe',target:'x',details:{password:'secret'}}));
 await app.logAuthEvent(db,{userEmail:f.email,activityType:'signin',targetId:'actor'});assert.equal(sql.prepare("SELECT LogType FROM SystemLogs WHERE ActivityType='signin'").get().LogType,'authentication');
 console.error=()=>{};await new app.NormalizedLogging(db).safeNormalizedLog(async()=>{throw Error('private operational failure')},'failed',{userEmail:f.email});console.error=originalError;assert.equal(sql.prepare("SELECT COUNT(*) n FROM SystemLogs WHERE ActivityType='logging_failure'").get().n,0);
 f.system=false;f.email='tenant@example.test';assert.equal((await app.logs.GET(req('api/logs','GET'))).status,403);assert.equal((await app.logs.GET(req('api/logs?tenantId=two','GET'))).status,403);
 const mediaBefore=sql.prepare('SELECT * FROM MediaAccess').all();
 f.email='outsider@example.test';assert.equal((await app.media.PUT(req('api/media/media/access','PUT',{tenants:['one']}),{params:Promise.resolve({id:'media'})})).status,403);f.email='tenant@example.test';
 assert.equal((await app.media.PUT(req('api/media/media/access','PUT',{tenants:['one']}),{params:Promise.resolve({id:'media'})})).status,200);
 assert.ok(sql.prepare("SELECT 1 FROM MediaAccess WHERE TenantId='two'").get(),'unrelated tenant assignment preserved');
 assert.ok(sql.prepare("SELECT 1 FROM SystemLogs WHERE TenantId='one' AND UserEmail='tenant@example.test' AND ActivityType='media_tenant_access_saved'").get());
 assert.equal(sql.prepare("SELECT COUNT(*) n FROM SystemLogs WHERE TenantId='two' AND UserEmail='tenant@example.test'").get().n,0);
 assert.equal((await app.settings.POST(req('api/dashboard/workflow/settings','POST',{userEmail:'root@example.test',settings:{workflow_enabled:true,workflow_ssePollingIntervalMs:5000}}))).status,403,'client cannot forge settings actor');
 f.system=true;f.email='root@example.test';
 assert.equal((await app.settings.POST(req('api/dashboard/workflow/settings','POST',{userEmail:'forged@example.test',settings:{workflow_enabled:true,workflow_ssePollingIntervalMs:5000}}))).status,200);
 assert.equal(sql.prepare("SELECT UpdatedBy FROM SystemSettings WHERE Key='workflow_enabled'").get().UpdatedBy,f.email);
 assert.equal(sql.prepare("SELECT UserEmail FROM SystemLogs WHERE ActivityType='workflow_settings_updated'").get().UserEmail,f.email);
 assert.equal((await app.logSettings.PUT(req('api/logs/settings','PUT',{log_retention_days:'100'}))).status,200);
 assert.ok(sql.prepare("SELECT 1 FROM SystemLogs WHERE ActivityType='audit_retention_updated' AND UserEmail='root@example.test'").get());
 sql.exec(`INSERT INTO SystemLogs(LogType,Timestamp,TenantId,ActivityType,Metadata) VALUES('activity','2026-12-27 20:00:00','one','later','{}'),('activity','2026-12-27T09:00:00.000Z','one','earlier','{}')`);
 const result=await new app.SystemLogs(db).queryLogs({tenantId:'one',startDate:'2026-12-27T10:00:00Z',endDate:'2026-12-27T21:00:00Z'});assert.deepEqual(result.logs.map(r=>r.activityType),['later']);
 console.log('PASS: authenticated actors; RBAC actions and denied/stale suppression; audit rollback; metadata privacy; correct log categories; no error audit events; tenant log/media isolation; spoof-resistant settings; retention auditing; mixed timestamp ordering. In-memory SQLite only.');
}finally{console.error=originalError;globalThis.fetch=originalFetch;sql.close();delete globalThis.auditFixture;}
