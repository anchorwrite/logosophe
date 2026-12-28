// No live accounts or API calls. Optional browser checks use an existing Playwright install.
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {resolve} from 'node:path';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import {createServer} from 'node:http';
const root=resolve(import.meta.dirname,'..');
const args=process.argv.slice(2),languages=['en','es','fr','de','nl'];
async function run(){
 const paths=await build({absWorkingDir:root,stdin:{contents:"export {languagePath} from './app/lib/language-preference';",resolveDir:root},bundle:true,write:false,platform:'node',format:'esm'});
 const {languagePath}=await import('data:text/javascript;base64,'+Buffer.from(paths.outputFiles[0].text).toString('base64'));
 for(const language of languages){
  assert.equal(languagePath('/en/harbor/?view=mine#notes',language),`/${language}/harbor/?view=mine#notes`);
  for(const path of ['/dashboard','/api/user/preferences','/signin','/share/example','/english/test'])assert.equal(languagePath(path,language),path);
 }
 console.log('PASS: all five language routes preserve page/query/fragment and leave non-translated routes unchanged.');
 if(!args.length)return;
 if(args.length!==2||args[0]!=='--browser')throw Error('Use [--browser /path/to/project-with-playwright]');
 const plugin={name:'preferences-fixtures',setup(b){
  b.onResolve({filter:/^(next\/navigation|@\/lib\/auth-client|@\/translation)$/},({path})=>({path,namespace:'fixture'}));
  b.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({resolveDir:root,contents:path==='next/navigation'?`export function useRouter(){return window.fixtureRouter;}`:path==='@/translation'?`export default {changeLanguage(language){document.documentElement.lang=language;return Promise.resolve();}};`:`export const authClient={useSession(){return window.fixtureSession;}};`}));
 }};
 const result=await build({absWorkingDir:root,stdin:{resolveDir:root,loader:'tsx',contents:`
 import React from 'react';import {createRoot} from 'react-dom/client';import {ThemeProvider,useTheme} from './app/lib/theme-context';
 window.fixtureRequests=[];window.fixtureNavigations=[];
 window.fixtureSession={isPending:false,data:window.fixtureAnonymous?null:{user:{email:'test@example.test'}}};
 window.fixtureRouter={replace(path){window.fixtureNavigations.push(path);history.replaceState(null,'',path);}};
 window.fetch=async (url,options={})=>{window.fixtureRequests.push({url,method:options.method||'GET',body:options.body});
 if(options.method==='PUT'){Object.assign(window.fixturePreferences,JSON.parse(options.body));return Response.json(window.fixturePreferences);}
 const data={...window.fixturePreferences};await new Promise(r=>setTimeout(r,window.fixtureDelay||10));return Response.json(data);};
 function Harness(){const p=useTheme();return <><output>{p.isLoading?'loading':p.language}</output><button onClick={()=>p.setTheme('dark')}>theme</button>{['en','es','fr','de','nl'].map(lang=><button key={lang} onClick={()=>p.setLanguage(lang)}>{lang}</button>)}</>;}
 createRoot(document.getElementById('root')).render(<React.StrictMode><ThemeProvider><Harness/></ThemeProvider></React.StrictMode>);`},bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',define:{'process.env.NODE_ENV':'"development"'},plugins:[plugin]});
 const server=createServer((request,response)=>{
  if(request.url==='/app.js'){response.setHeader('Content-Type','application/javascript');response.end(result.outputFiles[0].text);return;}
  response.setHeader('Content-Type','text/html; charset=utf-8');response.end('<!doctype html><html><body><div id="root"></div><script src="/app.js"></script></body></html>');
 });
 const requireBrowser=createRequire(resolve(args[1],'package.json'));
 const runtime=await import(pathToFileURL(requireBrowser.resolve('@playwright/test')).href);
 const {chromium,expect}=runtime.default??runtime;let browser;
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 try{
  browser=await chromium.launch({headless:true});
  for(const language of languages){
   const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
   await page.addInitScript(({language})=>{
    window.fixturePreferences={theme:'light',language,isPersistent:true,email:'test@example.test',provider:'google'};
    localStorage.setItem('logosophe-theme','dark');localStorage.setItem('logosophe-language','en');
   },{language});
   await page.goto(`http://127.0.0.1:${server.address().port}/en/harbor/?view=mine#notes`);
   await expect(page.locator('output')).toHaveText(language);
   await expect(page).toHaveURL(new RegExp(`/${language}/harbor/\\?view=mine#notes$`));
   assert.equal(await page.evaluate(()=>window.fixtureRequests.filter(r=>r.method==='PUT').length),0,'Loading must never overwrite saved preferences');
   await page.getByRole('button',{name:'theme',exact:true}).click();
   const themeWrite=await page.evaluate(()=>JSON.parse(window.fixtureRequests.find(r=>r.method==='PUT').body));
   assert.deepEqual(themeWrite,{theme:'dark'});
   const next=language==='es'?'fr':'es';await page.getByRole('button',{name:next,exact:true}).click();
   await expect(page).toHaveURL(new RegExp(`/${next}/harbor/\\?view=mine#notes$`));
   assert.equal(await page.evaluate(()=>window.fixturePreferences.language),next);
   // Remount with the saved API value and an old URL, as after sign-in or refresh.
   await page.evaluate(()=>{sessionStorage.setItem('saved-language',window.fixturePreferences.language);});
   await page.addInitScript(()=>{window.fixturePreferences.language=sessionStorage.getItem('saved-language')||window.fixturePreferences.language;});
   await page.reload();await expect(page.locator('output')).toHaveText(next);
   assert.deepEqual(errors,[]);await page.close();
  }
  for(const anonymous of [false,true]){
   const page=await browser.newPage();
   await page.addInitScript(({anonymous})=>{window.fixtureAnonymous=anonymous;window.fixtureDelay=200;window.fixturePreferences={theme:'light',language:'en',isPersistent:true,email:'test@example.test'};},{anonymous});
   await page.goto(`http://127.0.0.1:${server.address().port}/en/harbor/?tab=profile#settings`);
   await page.getByRole('button',{name:'es',exact:true}).click();
   await page.waitForTimeout(250);await expect(page.locator('output')).toHaveText('es');
   await expect(page).toHaveURL(/\/es\/harbor\/\?tab=profile#settings$/);
   assert.equal(await page.evaluate(()=>localStorage.getItem('logosophe-language')),'es');
   if(anonymous)assert.equal(await page.evaluate(()=>window.fixtureRequests.length),0);
   await page.close();
  }
  for(const path of ['/es/harbor/?from=email#notes','/dashboard','/en/verify-email/fixture-proof']){
   const page=await browser.newPage();
   await page.addInitScript(({anonymous})=>{window.fixtureAnonymous=anonymous;window.fixturePreferences={theme:'light',language:'es',isPersistent:true,email:'test@example.test'};localStorage.setItem('logosophe-language','en');},{anonymous:path.startsWith('/es/')});
   await page.goto(`http://127.0.0.1:${server.address().port}${path}`);
   await expect(page.locator('output')).toHaveText('es');
   assert.ok(page.url().endsWith(path),'Explicit anonymous language, dashboard and one-use proof routes must not be redirected');
   await page.close();
  }
  console.log('PASS: actual preferences provider in development Strict Mode restores all five account languages despite stale storage; no startup writes; selection saves and survives reload; theme-only updates preserve language; anonymous selection and late-response protection work; explicit anonymous language and one-use verification routes are preserved. Mocked APIs only.');
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
}
run().catch(e=>{console.error(e.message);process.exitCode=1;});
