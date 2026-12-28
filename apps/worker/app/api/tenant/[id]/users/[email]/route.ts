import {dashboardResponse,dashboardJson,tenantDashboardApi,tenantFilter,DashboardError} from '@/lib/tenant-dashboard-api';
import { NextResponse } from 'next/server';
import { checkAccess } from "@/lib/access-control";
import { auth } from '@/auth';
import { isSystemAdmin } from '@/lib/access';
import { getDB } from '@/lib/request-context';


interface UpdateRoleRequest {
  RoleId: string;
}

type Params = Promise<{ id: string; email: string }>

// PUT /api/tenant/[id]/users/[email] - Update user role
export async function PUT(request:Request,{params}:{params:Params}){return dashboardResponse(async()=>{
 const {id,email}=await params,{db,scope}=await tenantDashboardApi(request);tenantFilter(scope,[id]);
 const body=await request.json().catch(()=>null) as {RoleId?:string}|null;
 if(!body||typeof body.RoleId!=='string')throw new DashboardError(400,'Role required');
 const current=await db.prepare('SELECT RoleId FROM TenantUsers WHERE TenantId=? AND Email=?').bind(id,email).first<{RoleId:string}>();
 if(!current)throw new DashboardError(404,'Tenant member not found');
 const roles=await db.prepare('SELECT RoleId FROM UserRoles WHERE TenantId=? AND Email=?').bind(id,email).all<{RoleId:string}>();
 const {PUT:update}=await import('@/api/dashboard/tenant-roles/route');
 return update(new Request(request.url,{method:'PUT',headers:request.headers,body:JSON.stringify({tenantId:id,email,baseRoleId:body.RoleId,roles:roles.results.map(r=>r.RoleId).filter(r=>!['admin','tenant'].includes(r))})}));
});}

// DELETE /api/tenant/[id]/users/[email] - Remove user from tenant
export async function DELETE(request:Request,{params}:{params:Params}){return dashboardResponse(async()=>{
 const {db,scope,email:actor}=await tenantDashboardApi(request),{id,email}=await params;tenantFilter(scope,[id]);
 const member=await db.prepare('SELECT RoleId FROM TenantUsers WHERE TenantId=? AND Email=?').bind(id,email).first<{RoleId:string}>();
 if(!member)throw new DashboardError(404,'Tenant member not found');
 const administrative=await db.prepare("SELECT 1 FROM UserRoles WHERE TenantId=? AND Email=? AND RoleId IN ('admin','tenant')").bind(id,email).first();
 if(scope.kind!=='system'&&(['admin','tenant'].includes(member.RoleId)||administrative||await db.prepare("SELECT 1 FROM Credentials WHERE Email=? AND Role IN ('admin','tenant')").bind(email).first()))throw new DashboardError(403,'Administrative memberships can only be removed by a system administrator');
 await db.batch([db.prepare('DELETE FROM UserRoles WHERE TenantId=? AND Email=?').bind(id,email),db.prepare('DELETE FROM TenantUsers WHERE TenantId=? AND Email=?').bind(id,email),db.prepare('INSERT INTO SystemLogs(LogType,UserEmail,TenantId,ActivityType,AccessType,TargetId) VALUES(?,?,?,?,?,?)').bind('user_management',actor,id,'remove_tenant_member','delete',email)]);
 return dashboardJson({success:true});
});}
