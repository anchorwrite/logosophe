// SSR checks by default; optional real-browser hydration with an existing
// Playwright installation: node scripts/test-verification-page.mjs --browser /path/to/project
// All API responses are mocked. No email, account mutation or dev server.
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createServer} from 'node:http';
const root=resolve(import.meta.dirname,'..'),args=process.argv.slice(2);
const languages=['en','es','fr','de','nl'];
const plugin={name:'fixture-link',setup(b){b.onResolve({filter:/^next\/link$/},()=>({path:'link',namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},()=>({resolveDir:root,contents:`import React from 'react';export default function Link({children,...props}){return React.createElement('a',props,children);}`}));}};
const options={absWorkingDir:root,bundle:true,write:false,jsx:'automatic',logLevel:'silent',define:{'process.env.NODE_ENV':'"development"'},plugins:[plugin]};
async function run(){
 if(args.length&&!(args.length===2&&args[0]==='--browser'))throw Error('Use [--browser /path/to/project-with-playwright]');
 const node=await build({...options,stdin:{contents:`import React from 'react';import {renderToString} from 'react-dom/server';import {Theme} from '@radix-ui/themes';import Page from './app/[lang]/verify-email/[token]/page';import {requestVerification} from './app/[lang]/verify-email/[token]/VerifyEmailClient';export {requestVerification};export async function render(language,token){const element=await Page({params:Promise.resolve({lang:language,token})});return {props:element.props,html:renderToString(<React.StrictMode><Theme>{element}</Theme></React.StrictMode>)};}`,resolveDir:root,loader:'tsx'},platform:'node',format:'esm',banner:{js:`import {createRequire as fixtureRequire} from 'node:module';const require=fixtureRequire(${JSON.stringify(resolve(root,'package.json'))});`}});
 const serverModule=await import('data:text/javascript;base64,'+Buffer.from(node.outputFiles[0].text).toString('base64'));
 const rendered=new Map(),originalFetch=globalThis.fetch;
 try{
  let serverFetches=0;globalThis.fetch=async()=>{serverFetches++;throw Error('SSR must not consume proof');};
  for(const language of languages){
   const page=await serverModule.render(language,'fixture-token');rendered.set(language,page);
   const dictionary=JSON.parse(await readFile(resolve(root,`app/locales/${language}/translation.json`),'utf8'));
   for(const key of ['verifying','pleaseWait','successMessage','failedMessage','networkError','invalidToken'])assert.equal(page.props.copy[key],dictionary.verifyEmail[key]);
   assert.ok(page.html.includes(page.props.copy.verifying.replace(/&/g,'&amp;')));assert.ok(page.html.includes(page.props.copy.pleaseWait));
   if(language!=='en')assert.ok(!page.html.includes('Verifying Email...'));
  }
  assert.equal(serverFetches,0);
  globalThis.fetch=async()=>Response.json({success:false,error:'invalid_or_expired_token',message:'Verification failed',email:'unrelated@example.test'},{status:400});
  assert.deepEqual(await serverModule.requestVerification('fixture/token'),{success:false,error:'invalid_or_expired_token'});
  globalThis.fetch=async()=>{throw Error('Private network error');};assert.deepEqual(await serverModule.requestVerification('fixture'),{success:false,error:'network_error'});
 }finally{globalThis.fetch=originalFetch;}
 console.log('PASS: route-language SSR copy in all five languages; no proof consumed during SSR; invalid and network errors expose no raw backend message or unrelated email.');
 if(!args.length)return;
 const requireBrowser=createRequire(resolve(args[1],'package.json'));
 const browserRuntime=await import(pathToFileURL(requireBrowser.resolve('@playwright/test')).href);
 const {chromium,expect}=browserRuntime.default??browserRuntime;
 const browserBundle=await build({...options,stdin:{contents:`import React from 'react';import {hydrateRoot} from 'react-dom/client';import {Theme} from '@radix-ui/themes';import Client from './app/[lang]/verify-email/[token]/VerifyEmailClient';
 window.verificationRequests=[];window.hydrationErrors=[];
 window.fetch=async url=>{window.verificationRequests.push(url);await new Promise(r=>setTimeout(r,80));if(window.fixtureMode==='network')throw Error('fixture network failure');
 if(window.fixtureMode==='invalid'||window.verificationRequests.length>1)return Response.json({error:'invalid_or_expired_token',message:'Verification failed',email:'unrelated@example.test'},{status:400});
 if(window.fixtureMode==='error')return Response.json({error:'private_backend_error',message:'Internal Server Error'},{status:500});
 return Response.json({success:true,message:'Email verified successfully!',email:'fixture@example.test',verifiedAt:'2026-12-28T12:00:00Z'});};
 hydrateRoot(document.getElementById('root'),<React.StrictMode><Theme><Client {...window.fixtureProps}/></Theme></React.StrictMode>,{onRecoverableError:error=>window.hydrationErrors.push(error.message)});`,resolveDir:root,loader:'tsx'},platform:'browser',format:'iife'});
 const requireApp=createRequire(resolve(root,'package.json')),css=await readFile(requireApp.resolve('@radix-ui/themes/styles.css'),'utf8');
 const server=createServer((request,response)=>{
  const url=new URL(request.url,'http://fixture.test');
  if(url.pathname==='/app.js'){response.setHeader('Content-Type','application/javascript');response.end(browserBundle.outputFiles[0].text);return;}
  if(url.pathname==='/theme.css'){response.setHeader('Content-Type','text/css');response.end(css);return;}
  const page=rendered.get(url.searchParams.get('lang'));if(!page){response.statusCode=404;response.end();return;}
  const props=JSON.stringify(page.props).replace(/</g,'\\u003c'),mode=JSON.stringify(url.searchParams.get('mode'));
  response.setHeader('Content-Type','text/html; charset=utf-8');response.end(`<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/theme.css"></head><body><div id="root">${page.html}</div><script>window.fixtureProps=${props};window.fixtureMode=${mode};</script><script src="/app.js"></script></body></html>`);
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
 try{
  browser=await chromium.launch({headless:true});const page=await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  for(const language of languages)for(const mode of ['success','invalid','network','error']){
   const copy=rendered.get(language).props.copy;
   await page.goto(`http://127.0.0.1:${server.address().port}/?lang=${language}&mode=${mode}`);
   await expect(page.getByRole('heading',{name:mode==='success'?copy.success:copy.failed,exact:true})).toBeVisible();
   const message=mode==='success'?copy.successMessage:mode==='invalid'?copy.invalidToken:mode==='network'?copy.networkError:copy.failedMessage;
   await expect(page.getByText(message,{exact:true})).toHaveCount(1);
   assert.deepEqual(await page.evaluate(()=>window.hydrationErrors),[]);
   assert.equal(await page.evaluate(()=>window.verificationRequests.length),1,'Strict Mode must not consume a proof twice');
   await expect(page.getByRole('link',{name:copy.goHome,exact:true})).toHaveAttribute('href',`/${language}`);
   if(mode==='success')await expect(page.getByRole('link',{name:copy.goToHarbor,exact:true})).toHaveAttribute('href',`/${language}/harbor`);
   else await expect(page.getByRole('link',{name:copy.goToHarbor,exact:true})).toHaveCount(0);
   assert.ok(!(await page.textContent('body')).includes('unrelated@example.test'));
  }
  assert.deepEqual(errors,[]);console.log('PASS: real SSR hydration with development Strict Mode in five languages; one API request per mount; localized success/invalid/network/server errors shown once; locale-preserving links. Mocked API only.');
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
}
run().catch(error=>{console.error(error instanceof Error?error.message:String(error));process.exitCode=1;});
