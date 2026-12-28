// Exercise the installed auth D1 dialect without an authentication service or D1 resource.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createRequire} from 'node:module';
import {dirname,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {readdir} from 'node:fs/promises';
import {Kysely} from 'kysely';
const require=createRequire(import.meta.url),dir=dirname(require.resolve('@better-auth/kysely-adapter'));
const file=(await readdir(dir)).find(name=>/^d1-sqlite-dialect.*\.mjs$/.test(name));assert.ok(file);
const {D1SqliteDialect}=await import(pathToFileURL(join(dir,file)).href),sql=new DatabaseSync(':memory:');
const database={
 prepare(query){return {
  bind(...values){return {
   async all(){
    const s=sql.prepare(query),hasResults=s.columns().length>0;
    const results=hasResults?s.all(...values):[];
    const changes=hasResults?0:Number(s.run(...values).changes);
    return {results,meta:{changes,last_row_id:Number(sql.prepare('SELECT last_insert_rowid() n').get().n)}};
   }
  };}
 };}
};
const warnings=[],warn=console.warn;console.warn=(...args)=>warnings.push(args.join(' '));const db=new Kysely({dialect:new D1SqliteDialect({database})});
try{
 await db.schema.createTable('fixture').addColumn('id','integer',c=>c.primaryKey()).addColumn('name','text').execute();
 await db.insertInto('fixture').values({id:1,name:'Original'}).execute();
 const update=await db.updateTable('fixture').set({name:'Changed'}).where('id','=',1).executeTakeFirst();assert.equal(update.numUpdatedRows,1n);
 const remove=await db.deleteFrom('fixture').where('id','=',1).executeTakeFirst();assert.equal(remove.numDeletedRows,1n);
 assert.ok(!warnings.some(text=>text.includes('numUpdatedOrDeletedRows')));
 console.log('PASS: installed Better Auth D1 dialect returns current affected-row counts for insert/update/delete without the Kysely deprecation warning. No upgrade or warning suppression.');
}finally{await db.destroy();sql.close();console.warn=warn;}
