import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {writeFile,mkdir,mkdtemp,rm} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {join} from 'node:path';
const app='app';
await mkdir('.wrangler',{recursive:true});const dir=await mkdtemp(join(process.cwd(),'.wrangler','session-summary-ui-'));
try{
 const result=await build({stdin:{contents:`import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {Theme} from '@radix-ui/themes';import {ValidSessionSummary,LastLoggedActivity} from './${app}/components/UserSessionSummary';export function sessions(user,includeMobile){return renderToStaticMarkup(<Theme><ValidSessionSummary user={user} includeMobile={includeMobile}/></Theme>)}export function activity(user){return renderToStaticMarkup(<Theme><LastLoggedActivity user={user}/></Theme>)}`,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,jsx:'automatic',platform:'node',format:'cjs',external:['react','react-dom/server','@radix-ui/themes'],logLevel:'silent'});
 const path=join(dir,'ui.cjs');await writeFile(path,result.outputFiles[0].text);const api=createRequire(import.meta.url)(path);
 const plain=html=>html.replace(/<[^>]*>/g,'');
 const fixture={sessionCount:3,webSessionCount:2,mobileSessionCount:1,hasSignedIn:true};
 const withMobile=plain(api.sessions(fixture,true));assert.match(withMobile,/3 valid/);assert.match(withMobile,/Browser: 2/);assert.match(withMobile,/Mobile: 1/);assert.ok(!withMobile.includes('Currently Signed In'));
 const webOnly=plain(api.sessions({...fixture,sessionCount:2},false));assert.match(webOnly,/2 valid/);assert.ok(!webOnly.includes('Mobile'));
 const never=plain(api.sessions({sessionCount:0,webSessionCount:0,mobileSessionCount:0,hasSignedIn:false},false));assert.match(never,/0 valid/);assert.match(never,/Never signed in/);
 const empty=plain(api.activity({lastActivity:null,lastActivityType:null,hasRecentActivity:false}));assert.match(empty,/No logged activity/);assert.ok(!empty.includes('Within 15 minutes'));
 const recent=api.activity({lastActivity:'2026-12-13T14:27:42.535Z',lastActivityType:'signout',hasRecentActivity:true});assert.match(recent,/datetime="2026-12-13T14:27:42.535Z"/i);assert.match(plain(recent),/Within 15 minutes/);assert.match(plain(recent),/Sign out/);
 console.log('PASS: session counts, browser-only presentation, no online claim, never/no-log states, semantic activity time and recent sign-out display.');
}finally{await rm(dir,{recursive:true,force:true});}
