// Actual Yarn startup scripts, fake Wrangler/Next executables, and in-memory SQL.
// Never opens a real local/remote D1 database or starts a development server.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync,mkdtempSync,readdirSync,rmSync,realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve,join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
const root=resolve(import.meta.dirname,'..');
const project=JSON.parse(readFileSync(join(root,'package.json'),'utf8'));
const worker=JSON.parse(readFileSync(join(root,'apps/worker/package.json'),'utf8'));
const config=readFileSync(join(root,'apps/worker/wrangler.jsonc'),'utf8');
const migrations=resolve(root,'apps/worker',config.match(/"migrations_dir":\s*"([^"]+)"/)[1]);
assert.equal(migrations,join(root,'packages/database/migrations/managed'));
const files=readdirSync(migrations).filter(name=>name.endsWith('.sql')).sort();
assert.deepEqual(files,['0040_test_browser_sessions.sql','0041_subscription_email_state.sql']);
assert.ok(readdirSync(join(root,'packages/database/migrations')).includes('015-drop-authjs-tables.sql'),'historical destructive SQL remains outside the automatic migration set');
const sql=new DatabaseSync(':memory:');
try{
 sql.exec(`PRAGMA foreign_keys=ON;CREATE TABLE Subscribers(Email TEXT PRIMARY KEY);CREATE TABLE "session"(token TEXT PRIMARY KEY);
 CREATE TABLE TestSessions(Id INTEGER PRIMARY KEY,SessionToken TEXT);CREATE TABLE ExistingContent(Id TEXT PRIMARY KEY,Body TEXT);
 INSERT INTO Subscribers VALUES('existing@example.test');INSERT INTO ExistingContent VALUES('keep','Existing content');`);
 for(let attempt=0;attempt<2;attempt++)for(const file of files)sql.exec(readFileSync(join(migrations,file),'utf8'));
 assert.equal(sql.prepare('SELECT Body FROM ExistingContent').get().Body,'Existing content');
 assert.equal(sql.prepare('SELECT COUNT(*) n FROM Subscribers').get().n,1);
 assert.equal(sql.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type='trigger' AND name IN ('revoke_test_browser_sessions','revoke_test_grant_browser_sessions')").get().n,2);
 sql.prepare('INSERT INTO SubscriberEmailState(Email,Language,Origin) VALUES(?,?,?)').run('existing@example.test','es','https://local-dev.logosophe.com');
 assert.equal(sql.prepare('SELECT Language FROM SubscriberEmailState').get().Language,'es');
}finally{sql.close();}
const directory=realpathSync(mkdtempSync(join(tmpdir(),'logosophe-dev-startup-')));
try{
 const app=join(directory,'apps/worker'),bin=join(directory,'test-bin'),log=join(directory,'calls.jsonl');mkdirSync(app,{recursive:true});mkdirSync(bin);
 // A dependency-free copy runs the real scripts without Yarn resolving the real
 // Wrangler/Next binaries. No installation or modification in the user's checkout.
 writeFileSync(join(directory,'package.json'),JSON.stringify({name:project.name,private:true,packageManager:project.packageManager,workspaces:['apps/*'],scripts:project.scripts}));
 writeFileSync(join(app,'package.json'),JSON.stringify({name:worker.name,scripts:worker.scripts}));
 writeFileSync(join(directory,'.yarnrc.yml'),'nodeLinker: node-modules\nenableNetwork: false\nenableTelemetry: false\n');
 for(const name of ['wrangler','next'])writeFileSync(join(bin,name),`#!/usr/bin/env node
 const fs=require('node:fs'),args=process.argv.slice(2);
 fs.appendFileSync(process.env.DEV_MIGRATION_TEST_LOG,JSON.stringify({tool:${JSON.stringify(name)},cwd:process.cwd(),args})+'\\n');
 if(${JSON.stringify(name)}==='wrangler'){
  if(!args.includes('--local')||args.includes('--remote'))process.exit(23);
  if(process.env.DEV_MIGRATION_TEST_FAIL==='1')process.exit(17);
  console.log('Local pending migration check complete.');
 }
 `,{mode:0o755});
 const env={...process.env,PATH:bin+':'+process.env.PATH,YARN_ENABLE_NETWORK:'0',YARN_ENABLE_TELEMETRY:'0',YARN_ENABLE_IMMUTABLE_INSTALLS:'0',DEV_MIGRATION_TEST_LOG:log,CI:'true'};
 const install=spawnSync('yarn',['install','--mode=skip-build'],{cwd:directory,env,encoding:'utf8'});assert.equal(install.status,0,install.stderr||install.stdout);
 const run=(cwd,args,fail=false)=>{
  writeFileSync(log,'');const result=spawnSync('yarn',args,{cwd,env:{...env,DEV_MIGRATION_TEST_FAIL:fail?'1':'0'},encoding:'utf8'});
  const calls=readFileSync(log,'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);return {...result,calls};
 };
 for(const [cwd,args] of [[directory,['dev']],[directory,['workspace','worker','dev']],[app,['dev']],[directory,['dev','--hostname','127.0.0.1']]]){
  const result=run(cwd,args);assert.equal(result.status,0,result.stderr||result.stdout);assert.deepEqual(result.calls.map(call=>call.tool),['wrangler','next']);
  assert.equal(result.calls[0].cwd,app);assert.deepEqual(result.calls[0].args,['d1','migrations','apply','logosophe','--local','--config','wrangler.jsonc']);
  assert.equal(result.calls[1].cwd,app);assert.deepEqual(result.calls[1].args.slice(0,3),['dev','-p','3001']);
  if(args.includes('--hostname'))assert.deepEqual(result.calls[1].args.slice(3),['--hostname','127.0.0.1']);
 }
 for(const cwd of [directory,app]){
  const result=run(cwd,['dev'],true);assert.notEqual(result.status,0);assert.deepEqual(result.calls.map(c=>c.tool),['wrangler'],'failed migration must prevent Next.js startup');
 }
 for(const name of ['db:migrate','db:migrations:list']){
  const result=run(directory,[name]);assert.equal(result.status,0,result.stderr||result.stdout);assert.equal(result.calls.length,1);assert.equal(result.calls[0].tool,'wrangler');assert.ok(result.calls[0].args.includes('--local'));
  assert.equal(result.calls[0].args[2],name==='db:migrate'?'apply':'list');
 }
 console.log('PASS: root/workspace/worker yarn dev checks only local pending migrations before Next.js; flags forward correctly; failures stop startup; explicit local apply/list; additive SQL adoption is retry-safe and preserves existing data; historical destructive SQL excluded. No D1 resources or dev servers.');
}finally{rmSync(directory,{recursive:true,force:true});}
