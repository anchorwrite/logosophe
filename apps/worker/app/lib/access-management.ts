import {auditedMutation} from './audit-log';
import { ALL_ROLE_VALUES } from './roles';
import { sameOriginRequest } from './same-origin';
import type { AccessCatalog, AccessPermission, AccessGrant } from './access-management-types';

type Mutation =
 | {command:'role.create';id:string;name:string;description?:string}
 | {command:'role.update';id:string;name:string;description?:string}
 | {command:'role.delete';id:string}
 | {command:'permission.create';resource:string;verb:string;name:string;description?:string}
 | {command:'permission.update';id:string;name:string;description?:string}
 | {command:'permission.delete';id:string}
 | {command:'grant.create'|'grant.delete';roleId:string;permissionId:string};
function parseMutation(input:unknown):Mutation {
 if(!input||typeof input!=='object'||Array.isArray(input))throw new AccessError(400,'Invalid request.');
 const body={...input} as Record<string,unknown>;
 const fields:Record<string,string[]>={'role.create':['id','name','description'],'role.update':['id','name','description'],'role.delete':['id'],
 'permission.create':['resource','verb','name','description'],'permission.update':['id','name','description'],'permission.delete':['id'],
 'grant.create':['roleId','permissionId'],'grant.delete':['roleId','permissionId']};
 if(typeof body.command!=='string'||!Object.prototype.hasOwnProperty.call(fields,body.command))throw new AccessError(400,'Invalid command.');
 const allowed=fields[body.command];
 if(Object.keys(body).some(k=>k!=='command'&&!allowed.includes(k)))throw new AccessError(400,'Unexpected request field.');
 for(const key of allowed){
  if(key==='description'&&body[key]===undefined)continue;
  if(typeof body[key]!=='string')throw new AccessError(400,'Invalid '+key+'.');
  const value=(body[key] as string).trim(),max=key==='description'?1000:key==='name'?120:160;
  if((!value&&key!=='description')||value.length>max)throw new AccessError(400,'Invalid '+key+'.');body[key]=value;
 }
 const identifiers=body.command==='role.create'?['id']:body.command==='permission.create'?['resource','verb']:[];
 for(const key of identifiers)if(!/^[a-z][a-z0-9_-]{0,63}$/.test(body[key] as string))throw new AccessError(400,'Use a lowercase identifier.');
 return body as Mutation;
}
class AccessError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
const builtIn = (role: string) => (ALL_ROLE_VALUES as readonly string[]).includes(role);
// Include both FK references and application-managed references. Never cascade user access away.
const roleReferences = {
  'additional user roles': ['UserRoles', 'RoleId'],
  'tenant memberships': ['TenantUsers', 'RoleId'],
  'administrative users': ['Credentials', 'Role'],
  'media access rules': ['MediaAccess', 'RoleId'],
  'media access templates': ['MediaAccessTemplates', 'RoleId'],
  'permission grants': ['RolePermissions', 'RoleId'],
} as const;
const noRoleReferences = Object.values(roleReferences).map(([table, column]) =>
  `NOT EXISTS (SELECT 1 FROM ${table} WHERE ${column} = Roles.Id)`
).join(' AND ');

export async function accessCatalog(db: D1Database): Promise<AccessCatalog> {
  // A single batch gives the UI a consistent catalog snapshot.
  const result = await db.batch<Record<string, unknown>>([
    db.prepare(`SELECT r.Id,r.Name,r.Description,${Object.values(roleReferences).map(([table,column],i) =>
      `(SELECT COUNT(*) FROM ${table} WHERE ${column}=r.Id) AS Ref${i}`).join(',')} FROM Roles r ORDER BY r.Name,r.Id`),
    db.prepare(`SELECT p.*, (SELECT COUNT(*) FROM RolePermissions rp WHERE rp.PermissionId=p.Id) AS Grants FROM Permissions p ORDER BY p.Name,p.Id`),
    db.prepare(`SELECT rp.RoleId,rp.PermissionId,r.Name AS RoleName,p.Name AS PermissionName FROM RolePermissions rp
      LEFT JOIN Roles r ON r.Id=rp.RoleId LEFT JOIN Permissions p ON p.Id=rp.PermissionId ORDER BY rp.RoleId,rp.PermissionId`),
  ]);
  return {
    roles: result[0].results.map(row => ({ Id: String(row.Id), Name: String(row.Name), Description: row.Description as string|null,
      BuiltIn: builtIn(String(row.Id)), References: Object.fromEntries(Object.keys(roleReferences).map((key,i)=>[key,Number(row[`Ref${i}`])])) })),
    permissions: result[1].results as unknown as AccessPermission[],
    grants: result[2].results as unknown as AccessGrant[],
  };
}

export async function changeAccess(db: D1Database, input: unknown, actor: string) {
  const body = parseMutation(input);
  const event = {actor, action: body.command, category:'access_control', target:'id' in body ? body.id : 'roleId' in body ? body.roleId : `${body.resource}.${body.verb}`,
    details:{fields:Object.keys(body).filter(k=>k!=='command'), ...('permissionId' in body ? {permissionId:body.permissionId} : {})}};
  switch (body.command) {
    case 'role.create': {
      if (builtIn(body.id)) throw new AccessError(409, 'This identifier is reserved for a built-in role.');
      const result = await auditedMutation(db, db.prepare(`INSERT INTO Roles(Id,Name,Description) SELECT ?,?,?
        WHERE NOT EXISTS (SELECT 1 FROM Roles WHERE Id=? OR lower(trim(Name))=lower(?))`)
        .bind(body.id,body.name,body.description||null,body.id,body.name), event);
      if (!result.meta.changes) throw new AccessError(409,'A role with this ID or name already exists.');
      break;
    }
    case 'role.update': {
      const role = await db.prepare('SELECT Name FROM Roles WHERE Id=?').bind(body.id).first<{Name:string}>();
      if (!role) throw new AccessError(404,'Role not found.');
      if (builtIn(body.id) && body.name !== role.Name) throw new AccessError(409,'Built-in role names cannot be changed. You can edit the description.');
      const result = await auditedMutation(db, db.prepare(`UPDATE Roles SET Name=?,Description=? WHERE Id=?
        AND NOT EXISTS (SELECT 1 FROM Roles other WHERE other.Id!=Roles.Id AND lower(trim(other.Name))=lower(?))`)
        .bind(body.name,body.description||null,body.id,body.name), event);
      if (!result.meta.changes) throw new AccessError(409,'The role changed or that name is already in use. Reload and try again.');
      break;
    }
    case 'role.delete': {
      if (builtIn(body.id)) throw new AccessError(409,'Built-in roles cannot be deleted.');
      const result = await auditedMutation(db, db.prepare(`DELETE FROM Roles WHERE Id=? AND ${noRoleReferences}`).bind(body.id), event);
      if (!result.meta.changes) {
        const catalog = await accessCatalog(db), role = catalog.roles.find(r=>r.Id===body.id);
        if (!role) throw new AccessError(404,'Role not found.');
        const references = Object.entries(role.References).filter(([,count])=>count>0).map(([label,count])=>`${label}: ${count}`).join(', ');
        throw new AccessError(409,`This role is still referenced (${references}). Reassign or remove those references first.`);
      }
      break;
    }
    case 'permission.create': {
      const permissionId = `${body.resource}.${body.verb}`;
      const result = await auditedMutation(db, db.prepare(`INSERT INTO Permissions(Id,Name,Description,Resource,Action) SELECT ?,?,?,?,?
        WHERE NOT EXISTS (SELECT 1 FROM Permissions WHERE Id=? OR (lower(Resource)=? AND lower(Action)=?))`)
        .bind(permissionId,body.name,body.description||null,body.resource,body.verb,permissionId,body.resource,body.verb), event);
      if (!result.meta.changes) throw new AccessError(409,'A permission for this resource and action already exists.');
      break;
    }
    case 'permission.update': {
      const result = await auditedMutation(db, db.prepare('UPDATE Permissions SET Name=?,Description=? WHERE Id=?')
        .bind(body.name,body.description||null,body.id), event);
      if (!result.meta.changes) throw new AccessError(404,'Permission not found.');
      break;
    }
    case 'permission.delete': {
      const result = await auditedMutation(db, db.prepare(`DELETE FROM Permissions WHERE Id=? AND NOT EXISTS
        (SELECT 1 FROM RolePermissions WHERE PermissionId=Permissions.Id)`).bind(body.id), event);
      if (!result.meta.changes) {
        const exists = await db.prepare('SELECT 1 FROM Permissions WHERE Id=?').bind(body.id).first();
        throw new AccessError(exists?409:404,exists?'This permission is granted to roles. Remove those grants first.':'Permission not found.');
      }
      break;
    }
    case 'grant.create': {
      // Validate parents and duplicates within the write itself, including concurrent deletes.
      const result = await auditedMutation(db, db.prepare(`INSERT INTO RolePermissions(RoleId,PermissionId)
        SELECT r.Id,p.Id FROM Roles r CROSS JOIN Permissions p WHERE r.Id=? AND p.Id=?
        AND NOT EXISTS (SELECT 1 FROM RolePermissions WHERE RoleId=r.Id AND PermissionId=p.Id)`)
        .bind(body.roleId,body.permissionId), event);
      if (!result.meta.changes) throw new AccessError(409,'The grant already exists or the selected role or permission no longer exists. Reload and try again.');
      break;
    }
    case 'grant.delete': {
      const result = await auditedMutation(db, db.prepare('DELETE FROM RolePermissions WHERE RoleId=? AND PermissionId=?').bind(body.roleId,body.permissionId), event);
      if (!result.meta.changes) throw new AccessError(404,'Grant not found.');
      break;
    }
  }
}

export async function handleAccessManagement(request: Request, dependencies: {
  db: D1Database; actorEmail: string; authorize: () => Promise<'admin'|'unauthenticated'|'forbidden'>; origins?: (string|undefined)[];
}): Promise<Response> {
  const json = (body: unknown, status=200) => Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
  try {
    const access = await dependencies.authorize();
    if (access !== 'admin') return json({error:access==='unauthenticated'?'Sign in required.':'System administrator access required.'},access==='unauthenticated'?401:403);
    if (request.method==='GET') return json(await accessCatalog(dependencies.db));
    if (request.method!=='POST') return json({error:'Method not allowed.'},405);
    if (!sameOriginRequest(request,...(dependencies.origins??[]))) return json({error:'Same-origin request required.'},403);
    let body: unknown;
    try { body=await request.json(); } catch { return json({error:'Invalid JSON request.'},400); }
    await changeAccess(dependencies.db,body,dependencies.actorEmail);
    return json({success:true});
  } catch (error) {
    if (error instanceof AccessError) return json({error:error.message},error.status);
    console.error('[access-management]',error);
    return json({error:'Access management is unavailable. No further changes were made.'},500);
  }
}
