// Exercise the actual manual route and cron entry using SQLite in memory.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFile} from 'node:fs/promises';
import {build} from 'esbuild';
const monorepo=process.cwd().includes('/logosophe/');
const schema=await readFile(monorepo?'../../packages/database/migrations/001-initial-schema.sql':'migrations/001-initial-schema.sql','utf8');
const sql=new DatabaseSync(':memory:');
for(const table of ['SystemLogs','SystemSettings'])sql.exec(schema.match(new RegExp('CREATE TABLE IF NOT EXISTS "'+table+'" \\([\\s\\S]*?\\);'))[0]);
function statement(query,args=[]){return{bind(...v){return statement(query,v);},async first(){return sql.prepare(query).get(...args)??null;},async all(){return{results:sql.prepare(query).all(...args)};},async run(){const r=sql.prepare(query).run(...args);return{success:true,meta:{changes:Number(r.changes)}};}};}
const db={prepare:q=>statement(q),async batch(statements){sql.exec('BEGIN');try{const results=[];for(const s of statements)results.push(await s.run());sql.exec('COMMIT');return results;}catch(e){sql.exec('ROLLBACK');throw e;}}};
globalThis.retentionFixture={db,email:'root@example.test',admin:true};
const bundle=await build({stdin:{contents:`export {POST} from './app/api/logs/archive-now/route.ts';export {runLogRetention,retentionCutoffs} from './app/lib/log-retention.ts';export {default as worker} from './worker.js';`,resolveDir:process.cwd()},bundle:true,write:false,platform:'node',format:'esm',logLevel:'silent',plugins:[{name:'no-environment',setup(b){
 b.onResolve({filter:/^(\.\/\.open-next\/worker\.js|@\/auth|@\/lib\/access|@\/lib\/request-context)$/},a=>({path:a.path,namespace:'fixture'}));
 b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:a.path==='@/auth'?"export const auth=async()=>{const f=globalThis.retentionFixture;return f.email?{user:{email:f.email}}:null;}":a.path==='@/lib/access'?'export const isSystemAdmin=async()=>globalThis.retentionFixture.admin;':a.path==='@/lib/request-context'?'export const getDB=async()=>globalThis.retentionFixture.db;':'export default {fetch(){throw Error("No network allowed")}};'}));
}}]});
const app=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const f=globalThis.retentionFixture,now=Date.now();
function reset(){sql.exec("DELETE FROM SystemLogs;DELETE FROM SystemSettings;INSERT INTO SystemSettings(Key,Value,UpdatedBy) VALUES('log_retention_days','90','root'),('log_hard_delete_delay','7','root'),('log_archive_enabled','true','root')");}
function entry(id,age,archived=0){sql.prepare('INSERT INTO SystemLogs(Id,LogType,Timestamp,IsDeleted) VALUES(?,?,?,?)').run(id,'activity',new Date(now-age*86400000).toISOString(),archived);}
const count=()=>sql.prepare('SELECT COUNT(*) n FROM SystemLogs').get().n;
try{
 reset();f.email=null;assert.equal((await app.POST()).status,401);f.email='tenant@example.test';f.admin=false;assert.equal((await app.POST()).status,403);assert.equal(count(),0);f.email='root@example.test';f.admin=true;
 entry(1,1);let result=await (await app.POST()).json();assert.equal(result.processed,0);assert.match(result.message,/No logs are old enough/);assert.equal(sql.prepare('SELECT IsDeleted FROM SystemLogs WHERE Id=1').get().IsDeleted,0);
 reset();entry(1,91);entry(2,98,1);entry(3,1);
 result=await app.runLogRetention(db,'root@example.test',{manual:true,now});
 assert.equal(result.archiveResult.archived,1);assert.equal(result.hardDeleteResult.deleted,1);assert.equal(result.processed,2);assert.equal(sql.prepare('SELECT IsDeleted FROM SystemLogs WHERE Id=1').get().IsDeleted,1);assert.equal(sql.prepare('SELECT Id FROM SystemLogs WHERE Id=2').get(),undefined);assert.equal(sql.prepare('SELECT IsDeleted FROM SystemLogs WHERE Id=3').get().IsDeleted,0);
 assert.equal(sql.prepare("SELECT COUNT(*) n FROM SystemLogs WHERE ActivityType='manual_log_archive' AND UserEmail='root@example.test'").get().n,1);
 reset();entry(1,91);await app.worker.scheduled({}, {DB:db},{});assert.equal(sql.prepare('SELECT IsDeleted FROM SystemLogs WHERE Id=1').get().IsDeleted,1,'cron must preserve the seven-day purge delay');
 reset();entry(1,91);sql.exec("UPDATE SystemSettings SET Value='false' WHERE Key='log_archive_enabled'");let response=await app.POST();assert.equal(response.status,409);assert.equal((await response.json()).success,false);assert.equal(count(),1);
 reset();entry(1,91);sql.exec("CREATE TRIGGER reject_retention_audit BEFORE INSERT ON SystemLogs BEGIN SELECT RAISE(ABORT,'fixture audit failure'); END");
 const error=console.error;try{console.error=()=>{};response=await app.POST();}finally{console.error=error;}
 assert.equal(response.status,500);assert.equal((await response.json()).success,false);assert.equal(sql.prepare('SELECT IsDeleted FROM SystemLogs WHERE Id=1').get().IsDeleted,0);sql.exec('DROP TRIGGER reject_retention_audit');
 assert.throws(()=>app.retentionCutoffs(0,7));assert.throws(()=>app.retentionCutoffs(90,NaN));
 const exact=app.retentionCutoffs(90,7,now);assert.equal(new Date(exact.archive).getTime()-new Date(exact.purge).getTime(),7*86400000);
 console.log('PASS: zero-eligible feedback; archive/purge counts; scheduled/manual policy parity; disabled/error status; authorization; full rollback on audit failure; UTC retention cutoffs. In-memory SQLite only.');
}finally{sql.close();delete globalThis.retentionFixture;}
