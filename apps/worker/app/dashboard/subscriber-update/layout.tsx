import {requireDashboardAccess} from '@/lib/dashboard-guard';
export default async function Layout({children}:{children:React.ReactNode}){await requireDashboardAccess(true);return <>{children}</>;}
