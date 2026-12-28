// Provider is mocked; no email, secrets or live database are accessed.
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const audits=[];
globalThis.formFixture={DB:{prepare(){return{bind(...args){return{async run(){audits.push(args);}}}};}},AUTH_RESEND_KEY:'fixture-only',EMAIL_FROM_ADDRESS:'from@example.test',EMAIL_TO_ADDRESS:'fixed-inbox@example.test'};
const bundle=await build({stdin:{contents:`export * as contact from './app/api/contact/route.ts';export * as tenant from './app/api/tenant-application/route.ts';`,resolveDir:process.cwd()},bundle:true,write:false,platform:'node',format:'esm',logLevel:'silent',plugins:[{name:'fixture',setup(b){b.onResolve({filter:/^@opennextjs\/cloudflare$/},()=>({path:'context',namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const getCloudflareContext=async()=>({env:globalThis.formFixture});'}));}}]});
const app=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const calls=[];let providerStatus=200,providerThrows=false;const originalFetch=globalThis.fetch,originalError=console.error;
globalThis.fetch=async(url,options)=>{assert.equal(url,'https://api.resend.com/emails');assert.equal(options.redirect,'manual','Workers must accept request options without forwarding credentials on redirects');if(providerThrows)throw new TypeError('fixture network failure');calls.push({url,...options});return Response.json({}, {status:providerStatus});};
const request=body=>new Request('https://local-dev.example.test/api/contact',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
try{
 const body={name:'<script>private name</script>',email:'sender@example.test',subject:'A question',message:'Private message <img src=x onerror=bad()>',to:'forged@example.test'};
 assert.equal((await app.contact.POST(request(body))).status,200);let sent=JSON.parse(calls[0].body);assert.equal(sent.to,'fixed-inbox@example.test');assert.match(sent.html,/&lt;script&gt;/);assert.ok(!sent.html.includes('<script>'));assert.ok(sent.text.includes('sender@example.test'));
 assert.equal(audits.length,1);assert.equal(audits[0][1],'anonymous');assert.ok(!JSON.stringify(audits).includes('Private message'));assert.ok(!JSON.stringify(audits).includes('sender@example.test'));
 assert.equal((await app.tenant.POST(request({name:'Person',email:'person@example.test',organization:'Organization',purpose:'Research',message:'Please contact me'}))).status,200);assert.equal(JSON.parse(calls[1].body).subject,'New Tenant Application Submission');
 const before=calls.length;assert.equal((await app.contact.POST(request({...body,subject:'bad\r\nheader'}))).status,400);assert.equal((await app.contact.POST(request({...body,message:'x'.repeat(10001)}))).status,400);assert.equal(calls.length,before);
 console.error=()=>{};
 for(const status of [301,302,303,307,308,401,403,429,503]){providerStatus=status;assert.equal((await app.contact.POST(request(body))).status,502);assert.equal((await app.tenant.POST(request({name:'Person',email:'person@example.test',organization:'Organization',purpose:'Research',message:'Details'}))).status,502);}
 providerThrows=true;assert.equal((await app.contact.POST(request(body))).status,502);console.error=originalError;assert.equal(audits.length,2,'no completion audit after redirect, rejection or network failure');
 console.log('PASS: both form routes send via the main app provider only; fixed recipients; bounded input; escaped HTML; anonymous non-content audit; Worker-compatible manual redirect handling; redirects, rejection and network failure return 502 without success audits. No email or live services.');
}finally{globalThis.fetch=originalFetch;console.error=originalError;delete globalThis.formFixture;}
