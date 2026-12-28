// Real route handlers and in-memory SQLite only. No emails or cloud resources.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFile} from 'node:fs/promises';
import {build} from 'esbuild';
const logo=process.cwd().includes('/logosophe/');
const schema=await readFile(logo?'../../packages/database/migrations/001-initial-schema.sql':'migrations/001-initial-schema.sql','utf8');
const workflowSchema=logo?schema:await readFile('scripts/fixtures/workflow-schema.sql','utf8');
const sql=new DatabaseSync(':memory:');
for(const name of ['Tenants','TenantUsers','Credentials','Subscribers','UserRoles','Roles','Permissions','RolePermissions','MediaFiles','MediaAccess','MediaAccessTemplates','MediaShareLinks','SystemLogs','SystemSettings','Workflows','WorkflowHistory','WorkflowParticipants','WorkflowMessages']){
 const source=['Workflows','WorkflowHistory','WorkflowParticipants','WorkflowMessages'].includes(name)?workflowSchema:schema;
 const match=source.match(new RegExp('CREATE TABLE(?: IF NOT EXISTS)? "?'+name+'"? \\([\\s\\S]*?\\);'));assert.ok(match,name);sql.exec(match[0]);
}
sql.exec(`CREATE TABLE "user"(id TEXT PRIMARY KEY,email TEXT,name TEXT,role TEXT,banned INTEGER DEFAULT 0,updatedAt TEXT);
 CREATE TABLE WorkflowInvitations(Id TEXT,WorkflowId TEXT,Status TEXT);
 INSERT INTO SystemSettings(Key,Value,UpdatedBy) VALUES('workflow_enabled','true','root@test');
 INSERT INTO Roles(Id,Name) VALUES('admin','Administrator'),('tenant','Tenant Admin'),('user','User'),('subscriber','Subscriber'),('author','Author'),('editor','Editor'),('reviewer','Reviewer'),('agent','Agent'),('publisher','Publisher');
 INSERT INTO Tenants(Id,Name) VALUES('default','Default'),('one','One'),('two','Two'),('other','Other');
 INSERT INTO Credentials(Email,Password,Role) VALUES('root@test','unused','admin'),('credentials@test','unused','tenant');
 INSERT INTO TenantUsers(TenantId,Email,RoleId) VALUES('one','oauth@test','user'),('other','oauth@test','user'),('one','credentials@test','user'),('one','actor@test','user'),('two','other@test','user');
 INSERT INTO UserRoles(TenantId,Email,RoleId) VALUES('one','oauth@test','tenant'),('one','actor@test','subscriber');
 INSERT INTO Subscribers(Email,Name,Active,EmailVerified) VALUES('actor@test','Actor',1,'2026-01-01');
 INSERT INTO Workflows(Id,TenantId,InitiatorEmail,Title,Status,CreatedAt,UpdatedAt) VALUES('wf','one','actor@test','First','active',datetime('now'),datetime('now')),('private','two','other@test','Private','active',datetime('now'),datetime('now'));
 INSERT INTO WorkflowParticipants(WorkflowId,ParticipantEmail,Role,JoinedAt) VALUES('wf','actor@test','initiator',datetime('now'));
`);
function statement(query,args=[]){return{bind(...values){return statement(query,values)},async first(){return sql.prepare(query).get(...args)??null},async all(){return{results:sql.prepare(query).all(...args)}},async run(){const s=sql.prepare(query);const results=s.columns().length?s.all(...args):[];const changes=s.columns().length?sql.prepare('SELECT changes() n').get().n:Number(s.run(...args).changes);return{success:true,results,meta:{changes,last_row_id:Number(sql.prepare('SELECT last_insert_rowid() n').get().n)}};}}}
const db={prepare:q=>statement(q),async batch(statements){sql.exec('BEGIN');try{const r=[];for(const s of statements)r.push(await s.run());sql.exec('COMMIT');return r;}catch(e){sql.exec('ROLLBACK');throw e;}}};
const fixture=globalThis.followupFixture={email:'actor@test',db};
const routes=['send','roles','tenantRoles','list','bulk','health','analytics','tenants','settings'];
const paths=['workflow/send','dashboard/roles','dashboard/tenant-roles','dashboard/workflow/list','dashboard/workflow/bulk','dashboard/workflow/health','dashboard/workflow/analytics','dashboard/tenants','dashboard/workflow/settings'];
const bundle=await build({stdin:{contents:routes.map((name,i)=>`export * as ${name} from './app/api/${paths[i]}/route';`).join('\n')+`\nexport {dashboardAccess} from './app/lib/dashboard-access';export {tenantContentIds} from './app/lib/tenant-content-access';export {checkAccess} from './app/lib/access-control';export {assertWorkflowMedia} from './app/lib/workflow-media';export * as member from './app/api/tenant/[id]/users/[email]/route';export * as memberRole from './app/api/tenant/[id]/users/[email]/roles/[roleId]/route';export * as subscribers from './app/api/subscribers/route';`,resolveDir:process.cwd()},bundle:true,write:false,format:'esm',platform:'node',logLevel:'silent',plugins:[{name:'fixture',setup(b){const mocks={
 '@/auth':'export const auth=async()=>globalThis.followupFixture.email?{user:{email:globalThis.followupFixture.email,role:"admin"}}:null;',
 '@opennextjs/cloudflare':'export const getCloudflareContext=async()=>({env:{DB:globalThis.followupFixture.db}});',
 'next/headers':'export const headers=async()=>new Headers();',
 'next/navigation':'export const redirect=url=>{throw Error("redirect:"+url)};',
 'cloudflare:sockets':'export const connect=()=>{throw Error("Network forbidden")};',
 'next/server':'export const NextRequest=Request;export const NextResponse=Response;'
};b.onResolve({filter:/.*/},a=>Object.hasOwn(mocks,a.path)?{path:a.path,namespace:'fixture'}:undefined);b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path]}));}}]});
const app=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const req=(path,method='GET',body,origin='https://fixture.test')=>new Request('https://fixture.test/api/'+path,{method,headers:{origin,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
async function json(response,status=200){assert.equal(response.status,status,await response.clone().text());return response.json();}
const originalFetch=globalThis.fetch,originalError=console.error;globalThis.fetch=async()=>{throw Error('Network forbidden');};console.error=(...args)=>{if(!['Tenant dashboard operation failed','[access-management]'].includes(args[0]))originalError(...args)};
try{
 fixture.email=null;await json(await app.list.GET(req('dashboard/workflow/list')),401);
 fixture.email='actor@test';assert.equal((await app.dashboardAccess(db,fixture.email)).kind,'none');await json(await app.list.GET(req('dashboard/workflow/list?userEmail=root@test&isGlobalAdmin=true')),403);
 sql.exec("INSERT INTO Subscribers(Email,Name,Active,EmailVerified) VALUES('other@test','Other',1,'2026-01-01');INSERT INTO MediaFiles(Id,FileName,OriginalName,FileSize,MimeType,R2Key,TenantId,UploadedBy) VALUES(10,'Shared','Shared',1,'text/plain','fixture','two','other@test')");
 await assert.rejects(app.assertWorkflowMedia(db,'actor@test','one',10,false),e=>e.status===403);
 sql.exec("INSERT INTO MediaAccess(MediaId,TenantId,RoleId,AccessType,GrantedBy) VALUES(10,'one','subscriber','view','root@test')");
 await app.assertWorkflowMedia(db,'actor@test','one',10,false);
 await assert.rejects(app.assertWorkflowMedia(db,'plain@test','one',10,false),e=>e.status===403);
 sql.exec("DELETE FROM MediaAccess WHERE MediaId=10");
 sql.exec("UPDATE SystemSettings SET Value='false' WHERE Key='workflow_enabled'");
 await json(await app.send.POST(req('workflow/send','POST',{workflowId:'wf',content:'Disabled'})),409);
 sql.exec("UPDATE SystemSettings SET Value='true' WHERE Key='workflow_enabled'");
 const sent=await json(await app.send.POST(req('workflow/send','POST',{workflowId:'wf',tenantId:'one',senderEmail:'forged@test',content:'Test'})));
 assert.equal(sql.prepare('SELECT SenderEmail FROM WorkflowMessages WHERE Id=?').get(sent.messageId).SenderEmail,'actor@test');
 await json(await app.send.POST(req('workflow/send','POST',{workflowId:'wf',tenantId:'two',content:'Bad tenant'})),403);
 await json(await app.send.POST(req('workflow/send','POST',{workflowId:'wf',content:'Bad origin'},'https://evil.test')),403);
 await json(await app.send.POST(req('workflow/send','POST',{workflowId:'wf',content:'Unowned',mediaFileId:99})),403);
 await json(await app.send.POST(req('workflow/send','POST',{workflowId:'wf',content:'Forged link',shareToken:'unknown'})),403);
 sql.exec("UPDATE Subscribers SET Active=0 WHERE Email='actor@test'");await json(await app.send.POST(req('workflow/send','POST',{workflowId:'wf',content:'Inactive'})),403);sql.exec("UPDATE Subscribers SET Active=1 WHERE Email='actor@test'");
 for(fixture.email of ['credentials@test','oauth@test']){
  assert.deepEqual(await app.dashboardAccess(db,fixture.email),{kind:'tenant',tenantIds:['one']});
  assert.equal((await app.checkAccess({requireAuth:true,allowedRoles:['admin']})).hasAccess,false);
  assert.equal((await app.checkAccess({requireAuth:true,allowedRoles:['admin','tenant']})).hasAccess,true);
  await json(await app.member.DELETE(req('tenant/one/users/credentials@test','DELETE'),{params:Promise.resolve({id:'one',email:'credentials@test'})}),403);
  await json(await app.memberRole.DELETE(req('tenant/one/users/oauth@test/roles/tenant','DELETE'),{params:Promise.resolve({id:'one',email:'oauth@test',roleId:'tenant'})}),403);
  const list=await json(await app.list.GET(req('dashboard/workflow/list?userEmail=root@test&isGlobalAdmin=true')));assert.deepEqual(list.workflows.map(w=>w.Id),['wf']);
  await json(await app.list.GET(req('dashboard/workflow/list?tenantId=two')),403);
  await json(await app.analytics.GET(req('dashboard/workflow/analytics?tenantIds=two')),403);
  const own=await json(await app.analytics.GET(req('dashboard/workflow/analytics?userEmail=root@test')));assert.equal(own.metrics.totalWorkflows,1);
  await json(await app.bulk.POST(req('dashboard/workflow/bulk','POST',{action:'terminate',workflowIds:['wf','private']})),404);assert.equal(sql.prepare("SELECT Status FROM Workflows WHERE Id='wf'").get().Status,'active');
  const tenants=await json(await app.tenants.GET(req('dashboard/tenants')));assert.deepEqual(tenants.tenants.map(t=>t.id),['one']);
  await json(await app.settings.GET(req('dashboard/workflow/settings')),403);
  await json(await app.roles.GET(req('dashboard/roles')),403);
  await json(await app.subscribers.POST(req('subscribers','POST',{op:'select',Id:'actor@test'})));
  await json(await app.subscribers.POST(req('subscribers','POST',{op:'populate',updateId:'other@test'})),403);
  await json(await app.subscribers.GET(req('subscribers?email=other@test')),403);
  await json(await app.tenantRoles.PUT(req('dashboard/tenant-roles','PUT',{tenantId:'one',email:'actor@test',baseRoleId:'admin',roles:[]})),403);
 }
 fixture.email='root@test';const command=body=>app.roles.POST(req('dashboard/roles','POST',body));
 await json(await command({command:'role.update',id:'admin',name:'Changed',description:''}),409);await json(await command({command:'role.delete',id:'admin'}),409);
 await json(await command({command:'role.create',id:'custom',name:'Custom'}));await json(await command({command:'permission.create',resource:'custom',verb:'read',name:'Read'}));await json(await command({command:'grant.create',roleId:'custom',permissionId:'custom.read'}));
 await json(await command({command:'role.delete',id:'custom'}),409);await json(await command({command:'permission.delete',id:'custom.read'}),409);
 await json(await command({command:'grant.delete',roleId:'custom',permissionId:'custom.read'}));
 sql.exec("INSERT INTO TenantUsers(TenantId,Email,RoleId) VALUES('one','referenced@test','custom')");await json(await command({command:'role.delete',id:'custom'}),409);sql.exec("DELETE FROM TenantUsers WHERE Email='referenced@test'");
 await json(await command({command:'role.delete',id:'custom'}));await json(await command({command:'permission.delete',id:'custom.read'}));
 sql.exec("CREATE TRIGGER reject_audit BEFORE INSERT ON SystemLogs BEGIN SELECT RAISE(ABORT,'fixture audit failure'); END");await json(await command({command:'role.create',id:'rollback',name:'Rollback'}),500);assert.equal(sql.prepare("SELECT COUNT(*) n FROM Roles WHERE Id='rollback'").get().n,0);sql.exec('DROP TRIGGER reject_audit');
 const health=await json(await app.health.GET(req('dashboard/workflow/health')));assert.equal(health.health.uptime,null);assert.equal(health.health.lastBackup,null);assert.equal(health.health.performanceMetrics.messagesPerHour,1);
 console.log('PASS: session sender; workflow tenant binding; media/link rejection; subscription-independent admin scope; OAuth/credentials admin parity; tenant-filtered lists/analytics/bulk; protected catalog CRUD and rollback; measured health; no legacy network.');
}finally{globalThis.fetch=originalFetch;console.error=originalError;sql.close();delete globalThis.followupFixture;}
