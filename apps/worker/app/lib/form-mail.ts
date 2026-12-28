import {recordAudit} from './audit-log';
export type FormKind='contact'|'tenant_application';
type FormData={name:string;email:string;subject:string;message:string;organization?:string;purpose?:string};
type FormEnvironment={DB:D1Database;AUTH_RESEND_KEY?:string;EMAIL_FROM_ADDRESS?:string;EMAIL_TO_ADDRESS?:string};
const escapeHTML=(value:string)=>value.replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]!));
const json=(body:unknown,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
export function parseForm(kind:FormKind,input:unknown):FormData {
  if(!input||typeof input!=='object'||Array.isArray(input))throw Error('invalid_form');
  const source=input as Record<string,unknown>;
  const field=(key:string,max:number)=>{const value=source[key];if(typeof value!=='string'||!value.trim()||value.length>max)throw Error('invalid_form');return value.trim();};
  const name=field('name',120),email=field('email',254),message=field('message',10000);
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw Error('invalid_form');
  if(kind==='tenant_application')return {name,email,message,subject:'New Tenant Application Submission',organization:field('organization',200),purpose:field('purpose',1000)};
  const subject=field('subject',200);if(/[\r\n\0]/.test(subject))throw Error('invalid_form');
  return {name,email,message,subject:subject.startsWith('New Contact Form Submission: ')?subject:`New Contact Form Submission: ${subject}`};
}
/** Public forms are anonymous submissions, not verified account identities.
 * Delivery uses the app's existing Resend key and a configured fixed inbox.
 * The old worker's submission history is neither read nor migrated. */
export async function deliverPublicForm(request:Request,env:FormEnvironment,kind:FormKind){
  let data:FormData;
  try{
    if(Number(request.headers.get('content-length'))>20000)return json({error:'Form is too large.'},413);
    const raw=await request.text();if(raw.length>20000)return json({error:'Form is too large.'},413);
    data=parseForm(kind,JSON.parse(raw));
  }catch{return json({error:'Check the required form fields and their length.'},400);}
  const key=env.AUTH_RESEND_KEY||process.env.AUTH_RESEND_KEY;
  const from=env.EMAIL_FROM_ADDRESS||'info@logosophe.com',to=env.EMAIL_TO_ADDRESS||'logosophe@icloud.com';
  if(!key||/[\r\n\0]/.test(from+to))return json({error:'Email service is not configured.'},503);
  const text=kind==='tenant_application'
    ?`Name: ${data.name}\nEmail: ${data.email}\nOrganization: ${data.organization}\nPurpose: ${data.purpose}\n\nAdditional Details:\n${data.message}`
    :`Name: ${data.name}\nEmail: ${data.email}\nSubject: ${data.subject}\n\nMessage:\n${data.message}`;
  try{
    // Manual redirects work with the deployed compatibility date and never forward the API key.
    const response=await fetch('https://api.resend.com/emails',{method:'POST',redirect:'manual',headers:{Authorization:`Bearer ${key}`,'Content-Type':'application/json'},body:JSON.stringify({from,to,subject:data.subject,html:escapeHTML(text).replace(/\n/g,'<br>'),text})});
    if(!response.ok){console.error('Public form email delivery was rejected',{status:response.status});return json({error:'Your message could not be sent. Please try again later.'},502);}
  }catch{console.error('Public form email delivery could not finish');return json({error:'Your message could not be sent. Please try again later.'},502);}
  try{await recordAudit(env.DB,{actor:'anonymous',action:kind==='contact'?'public_contact_submitted':'public_tenant_application_submitted',target:crypto.randomUUID(),details:{fields:kind==='contact'?['name','email','subject','message']:['name','email','organization','purpose','message']}});}
  catch{console.error('Public form action audit could not be recorded');}
  return json({message:kind==='contact'?'Message sent successfully':'Application submitted successfully'});
}
