import { requireDashboardAccess } from '@/lib/dashboard-guard';
import { RolesClient } from './RolesClient';
import { TenantRolesClient } from './TenantRolesClient';
export default async function RolesPage(){
  const {scope}=await requireDashboardAccess();
  return <>{scope.kind==='system'&&<RolesClient/>}<TenantRolesClient/></>;
}
