import {getCloudflareContext} from '@opennextjs/cloudflare';
import {deliverPublicForm} from '@/lib/form-mail';
export async function POST(request:Request){
  const {env}=await getCloudflareContext({async:true});
  return deliverPublicForm(request,env,'tenant_application');
}
