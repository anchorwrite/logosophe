import {auth} from '@/auth';
import {getDB} from '@/lib/request-context';
import {isSystemAdmin} from '@/lib/access';
import {runLogRetention} from '@/lib/log-retention';
export async function POST(){
  const session=await auth();
  if(!session?.user?.email)return Response.json({success:false,message:'Sign in required.'},{status:401});
  const db=await getDB();
  if(!await isSystemAdmin(session.user.email,db))return Response.json({success:false,message:'System administrator required.'},{status:403});
  try{
    const result=await runLogRetention(db,session.user.email,{manual:true});
    return Response.json(result,{status:result.disabled?409:200,headers:{'Cache-Control':'no-store'}});
  }catch(error){
    console.error('Manual audit retention did not finish');
    return Response.json({success:false,message:'Log archiving did not finish. Refresh and try again.'},{status:500});
  }
}
