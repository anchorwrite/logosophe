import { auth } from '@/auth';
import { redirect } from 'next/navigation';
import { getDB } from './request-context';
import { dashboardAccess } from './dashboard-access';

export async function requireDashboardAccess(systemOnly=false) {
  const session=await auth();
  if (!session?.user?.email) redirect('/signin');
  const db=await getDB();
  const scope=await dashboardAccess(db,session.user.email);
  if (scope.kind==='none') redirect('/en/harbor');
  if (systemOnly&&scope.kind!=='system') redirect('/dashboard');
  return {db,scope,session};
}
