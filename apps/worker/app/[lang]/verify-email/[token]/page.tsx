import VerifyEmailClient, {type VerificationCopy} from './VerifyEmailClient';
import {loadTranslation} from '@/lib/translation-loader';
import {isValidLanguageCode} from '@/lib/languages';

export default async function VerifyEmailPage({params}:{params:Promise<{lang:string;token:string}>}){
 const {lang,token}=await params;
 const language=isValidLanguageCode(lang)?lang:'en';
 const dictionary=await loadTranslation(language);
 return <VerifyEmailClient token={token} language={language} copy={dictionary.verifyEmail as VerificationCopy}/>;
}
