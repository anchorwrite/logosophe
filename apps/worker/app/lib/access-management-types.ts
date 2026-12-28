export type AccessRole = { Id: string; Name: string; Description: string | null; BuiltIn: boolean; References: Record<string, number> };
export type AccessPermission = { Id: string; Name: string; Description: string | null; Resource: string; Action: string; Grants: number };
export type AccessGrant = { RoleId: string; PermissionId: string; RoleName: string | null; PermissionName: string | null };
export type AccessCatalog = { roles: AccessRole[]; permissions: AccessPermission[]; grants: AccessGrant[] };
