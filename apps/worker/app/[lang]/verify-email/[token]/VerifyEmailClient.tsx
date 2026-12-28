"use client";

import {useEffect,useRef,useState} from 'react';
import {Box,Button,Card,Container,Flex,Heading,Text} from '@radix-ui/themes';
import {CheckCircle,Loader,XCircle} from 'lucide-react';
import Link from 'next/link';
import type {SupportedLanguageCode} from '@/lib/languages';

export type VerificationCopy={
 verifying:string;success:string;failed:string;pleaseWait:string;email:string;verifiedAt:string;
 goHome:string;goToHarbor:string;invalidToken:string;successMessage:string;failedMessage:string;networkError:string;
};
type Result={success:boolean;error?:string;email?:string;verifiedAt?:string};
export async function requestVerification(token:string):Promise<Result>{
 try{
  const response=await fetch(`/api/verify-email/${encodeURIComponent(token)}`,{cache:'no-store'});
  const data=await response.json() as {success?:unknown;error?:unknown;email?:unknown;verifiedAt?:unknown};
  if(!response.ok||data.success!==true)return {success:false,error:typeof data.error==='string'?data.error:'verification_failed'};
  return {success:true,...(typeof data.email==='string'?{email:data.email}:{}),
   ...(typeof data.verifiedAt==='string'&&Number.isFinite(Date.parse(data.verifiedAt))?{verifiedAt:data.verifiedAt}:{})};
 }catch{return {success:false,error:'network_error'};}
}

/** The route supplies the same copy for SSR and hydration. Language changes in
 * a shared i18n singleton cannot change this page's initial markup. */
export default function VerifyEmailClient({token,language,copy}:{token:string;language:SupportedLanguageCode;copy:VerificationCopy}){
 const [state,setState]=useState<{loading:boolean;result:Result|null}>({loading:true,result:null});
 const pending=useRef<{token:string;promise:Promise<Result>}|null>(null);
 useEffect(()=>{
  let active=true;setState({loading:true,result:null});
  // Strict Mode repeats effects in development. Reuse the request without
  // allowing the cleaned-up effect to replace the current result.
  if(!pending.current||pending.current.token!==token)pending.current={token,promise:requestVerification(token)};
  void pending.current.promise.then(result=>{if(active)setState({loading:false,result});});
  return()=>{active=false;};
 },[token]);
 const {loading,result}=state;
 const message=result?.success?copy.successMessage:result?.error==='invalid_or_expired_token'?copy.invalidToken:result?.error==='network_error'?copy.networkError:copy.failedMessage;
 return <Box style={{minHeight:'100vh',backgroundColor:'var(--gray-1)'}}><Container size="2" py="8">
  <Card style={{maxWidth:600,margin:'0 auto',padding:'3rem'}}><Flex direction="column" align="center" gap="4" style={{textAlign:'center'}}>
   {loading?<Loader className="animate-spin" size={48}/>:result?.success?<CheckCircle size={48} color="var(--green-9)"/>:<XCircle size={48} color="var(--red-9)"/>}
   <Heading size="6" color={loading?'gray':result?.success?'green':'red'}>{loading?copy.verifying:result?.success?copy.success:copy.failed}</Heading>
   {loading?<Text size="3" color="gray">{copy.pleaseWait}</Text>:result&&<>
    <Text size="3" color="gray" style={{lineHeight:1.6}}>{message}</Text>
    {result.success&&result.email&&<Box style={{backgroundColor:'var(--gray-3)',padding:'1rem',borderRadius:6,border:'1px solid var(--gray-6)'}}>
     <Text size="2" color="gray" weight="medium">{copy.email}: {result.email}</Text>
    </Box>}
    {result.success&&result.verifiedAt&&<Text size="2" color="gray">{copy.verifiedAt}: {new Intl.DateTimeFormat(language,{dateStyle:'medium',timeStyle:'short'}).format(new Date(result.verifiedAt))}</Text>}
    <Flex gap="3" mt="4"><Button asChild variant="solid" color="blue"><Link href={`/${language}`}>{copy.goHome}</Link></Button>
     {result.success&&<Button asChild variant="outline"><Link href={`/${language}/harbor`}>{copy.goToHarbor}</Link></Button>}
    </Flex>
   </>}
  </Flex></Card>
 </Container></Box>;
}
