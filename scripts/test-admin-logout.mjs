import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {build} from 'esbuild';
import {readFile,writeFile,mkdir,mkdtemp,rm} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {join} from 'node:path';
const app="apps/worker/app", mobile=false, migration="packages/database/migrations/managed/0040_test_browser_sessions.sql";
const sqlite=new DatabaseSync(':memory:');
sqlite.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE user(id TEXT PRIMARY KEY,email TEXT UNIQUE,banned INTEGER DEFAULT 0);
 CREATE TABLE TestSessions(Id INTEGER PRIMARY KEY,SessionToken TEXT UNIQUE,TestUserEmail TEXT,LastAccessed TEXT);
 CREATE TABLE session(id TEXT PRIMARY KEY,userId TEXT REFERENCES user(id),token TEXT UNIQUE,expiresAt TEXT,createdAt TEXT,updatedAt TEXT${migration?'':',TestSessionId INTEGER REFERENCES TestSessions(Id) ON DELETE CASCADE'});
 CREATE TABLE SystemLogs(LogType TEXT,Timestamp TEXT,UserEmail TEXT,Provider TEXT,ActivityType TEXT,AccessType TEXT);
 ${mobile?'CREATE TABLE MobileSessions(token TEXT,email TEXT,TestSessionId INTEGER); CREATE TABLE MobileOAuthPKCE(pending_id TEXT,email TEXT,TestSessionId INTEGER);':''}
 INSERT INTO user VALUES('reviewer','reviewer@example.test',0),('other','other@example.test',0);
 INSERT INTO TestSessions VALUES(1,'existing-reviewer-url','reviewer@example.test',NULL);
 INSERT INTO session(id,userId,token,expiresAt) VALUES('grant','reviewer','existing-reviewer-url','9999-12-31T00:00:00.000Z'),('other','other','other-session','2099-01-01');
`);
if(migration){const sql=await readFile(migration,'utf8');sqlite.exec(sql);sqlite.exec(sql);}
function statement(sql,args=[]){return {bind(...values){return statement(sql,values)},async first(){return sqlite.prepare(sql).get(...args)??null},async run(){const r=sqlite.prepare(sql).run(...args);return{meta:{changes:Number(r.changes)}}}}};
const db={prepare:sql=>statement(sql),async batch(statements){sqlite.exec('BEGIN');try{const r=[];for(const s of statements)r.push(await s.run());sqlite.exec('COMMIT');return r}catch(e){sqlite.exec('ROLLBACK');throw e}}};
await mkdir('.wrangler',{recursive:true});const dir=await mkdtemp(join(process.cwd(),'.wrangler','logout-links-'));
try{
 const bundled=await build({entryPoints:[`${app}/lib/test-session-access.ts`],bundle:true,write:false,platform:'node',format:'cjs',logLevel:'silent'});
 const path=join(dir,'helper.cjs');await writeFile(path,bundled.outputFiles[0].text);const api=createRequire(import.meta.url)(path);
 const guard=api.testLinkAuthGuard(db);
 const context=(token,path)=>({path,context:{authCookies:{sessionToken:{name:'session'}},secret:'test-secret'},getSignedCookie:async()=>token,error:(status,body)=>Object.assign(new Error(body.message),{status})});
 const rejected=await guard(context('existing-reviewer-url','/get-session'));
 assert.equal(rejected.context.headers.get('cookie'),'','A legacy grant cookie must be removed from session lookups');
 assert.equal((await guard(context('existing-reviewer-url','/list-sessions'))).context.headers.get('cookie'),'');
 assert.equal((await guard(context('existing-reviewer-url','/sign-in/social'))).context.headers.get('cookie'),'','Legacy cookies must not prevent a fresh sign-in');
 assert.equal(await guard(context('normal-session','/get-session')),undefined);
 assert.equal(await guard(context('existing-reviewer-url','/sign-out')),undefined,'Sign-out must clear the cookie without destroying the grant');
 const grantBefore=sqlite.prepare('SELECT * FROM session WHERE id=\'grant\'').get();
 const first=await api.createTestBrowserSession(db,'existing-reviewer-url');
 const second=await api.createTestBrowserSession(db,'existing-reviewer-url');
 assert.ok(first&&second);assert.notEqual(first.token,second.token);assert.notEqual(first.token,'existing-reviewer-url');
 assert.ok(Date.parse(first.expiresAt)<=Date.now()+30*86400000);
 assert.equal(await api.isTestLinkToken(db,'existing-reviewer-url'),true);
 assert.equal(await api.isTestLinkToken(db,first.token),false);
 if(mobile)sqlite.exec(`INSERT INTO MobileSessions VALUES('native','reviewer@example.test',1),('other-native','other@example.test',NULL); INSERT INTO MobileOAuthPKCE VALUES('pending','reviewer@example.test',1),('pending-by-link',NULL,1),('other-pending','other@example.test',NULL);`);
 const count=await api.logoutUser(db,'reviewer@example.test','reviewer');assert.equal(count,mobile?3:2);
 assert.deepEqual(sqlite.prepare('SELECT * FROM session WHERE id=\'grant\'').get(),grantBefore);
 assert.equal(sqlite.prepare('SELECT count(*) AS n FROM session WHERE token=?').get(first.token).n,0);
 assert.equal(sqlite.prepare('SELECT count(*) AS n FROM session WHERE token=?').get(second.token).n,0);
 assert.equal(sqlite.prepare('SELECT count(*) AS n FROM session WHERE token=\'other-session\'').get().n,1);
 if(mobile){assert.equal(sqlite.prepare('SELECT count(*) AS n FROM MobileSessions WHERE email=\'reviewer@example.test\'').get().n,0);assert.equal(sqlite.prepare('SELECT count(*) AS n FROM MobileOAuthPKCE WHERE TestSessionId=1').get().n,0);assert.equal(sqlite.prepare('SELECT count(*) AS n FROM MobileSessions').get().n,1);assert.equal(sqlite.prepare('SELECT count(*) AS n FROM MobileOAuthPKCE').get().n,1);}
 assert.equal(await api.logoutUser(db,'reviewer@example.test','reviewer'),0,'Repeated Logout preserves the grant and has nothing left to revoke');
 const reopened=await api.createTestBrowserSession(db,'existing-reviewer-url');assert.ok(reopened);
 // Explicit Test Users revocation still invalidates sessions created from the grant.
 sqlite.exec('DELETE FROM TestSessions WHERE Id=1');
 assert.equal(sqlite.prepare('SELECT count(*) AS n FROM session WHERE token=?').get(reopened.token).n,0);
 assert.equal(await api.createTestBrowserSession(db,'existing-reviewer-url'),null);
 sqlite.exec(`INSERT INTO TestSessions VALUES(2,'expired','reviewer@example.test',NULL),(3,'banned','reviewer@example.test',NULL);
 INSERT INTO session(id,userId,token,expiresAt) VALUES('expired','reviewer','expired','2020-01-01'),('banned','reviewer','banned','2099-01-01');`);
 assert.equal(await api.createTestBrowserSession(db,'expired'),null);
 sqlite.exec("UPDATE user SET banned=1 WHERE id='reviewer'");assert.equal(await api.createTestBrowserSession(db,'banned'),null);
 const ordinary=await api.logoutUser(db,'other@example.test','other');assert.equal(ordinary,mobile?2:1);
 assert.equal(sqlite.prepare('SELECT count(*) AS n FROM session WHERE userId=\'other\'').get().n,0);
 // Revoke a link between the initial lookup and session creation: no session can escape.
 sqlite.exec("UPDATE user SET banned=0 WHERE id='reviewer'; INSERT INTO TestSessions VALUES(4,'race','reviewer@example.test',NULL); INSERT INTO session(id,userId,token,expiresAt) VALUES('race','reviewer','race','2099-01-01');");
 const racing={...db,async batch(statements){sqlite.exec('DELETE FROM TestSessions WHERE Id=4');return db.batch(statements)}};
 assert.equal(await api.createTestBrowserSession(racing,'race'),null);
 assert.deepEqual(sqlite.prepare('PRAGMA foreign_key_check').all(),[]);
 console.log('PASS: admin logout ends browser/mobile sessions and pending exchanges, preserves existing link and other users, allows link reuse, rejects expired/banned access and retains explicit revocation.');
}finally{sqlite.close();await rm(dir,{recursive:true,force:true});}
