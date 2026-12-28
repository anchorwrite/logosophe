'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Badge, Box, Button, Card, Dialog, Flex, Heading, Select, Table, Tabs, Text, TextArea, TextField } from '@radix-ui/themes';
import type { AccessCatalog, AccessPermission, AccessRole } from '@/lib/access-management-types';

type Edit = { kind:'role'|'permission'; existing?:AccessRole|AccessPermission };
type Removal = { command:'role.delete'|'permission.delete'; id:string; label:string } | { command:'grant.delete'; roleId:string; permissionId:string; label:string };
const totalReferences = (role:AccessRole) => Object.values(role.References).reduce((sum,count)=>sum+count,0);

export function RolesClient() {
  const [catalog,setCatalog]=useState<AccessCatalog|null>(null);
  const [loading,setLoading]=useState(true), [saving,setSaving]=useState(false);
  const [error,setError]=useState(''), [notice,setNotice]=useState('');
  const [edit,setEdit]=useState<Edit|null>(null), [removal,setRemoval]=useState<Removal|null>(null);
  const [roleId,setRoleId]=useState(''), [permissionId,setPermissionId]=useState('');
  const savingRef=useRef(false);
  const load=useCallback(async(signal?:AbortSignal)=>{
    setLoading(true);
    try {
      const response=await fetch('/api/dashboard/roles',{cache:'no-store',signal});
      const data=await response.json() as AccessCatalog&{error?:string};
      if (!response.ok) throw new Error(data.error||'Failed to load access management.');
      if (!signal?.aborted) {
        setCatalog(data);
        setRoleId(current=>data.roles.some(role=>role.Id===current)?current:'');
        setPermissionId(current=>data.permissions.some(permission=>permission.Id===current)?current:'');
      }
    } catch(error) {
      if (!signal?.aborted) setError(error instanceof Error?error.message:'Failed to load access management.');
    } finally { if (!signal?.aborted) setLoading(false); }
  },[]);
  useEffect(()=>{const controller=new AbortController();void load(controller.signal);return()=>controller.abort();},[load]);

  const save=async(body:Record<string,string>)=>{
    if (savingRef.current) return;
    savingRef.current=true;setSaving(true);setError('');setNotice('');
    try {
      const response=await fetch('/api/dashboard/roles',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
      const data=await response.json() as {error?:string};
      if (!response.ok) throw new Error(data.error||'The change could not be saved.');
      setEdit(null);setRemoval(null);setPermissionId('');setNotice('Access management changes saved.');
      await load();
    } catch(error) { setError(error instanceof Error?error.message:'The change could not be saved.'); }
    finally { savingRef.current=false;setSaving(false); }
  };
  const openEdit=(next:Edit)=>{setError('');setNotice('');setEdit(next);};
  const openRemoval=(next:Removal)=>{setError('');setNotice('');setRemoval(next);};
  const submitEdit=(event:FormEvent<HTMLFormElement>)=>{
    event.preventDefault();if (!edit) return;
    const fields=new FormData(event.currentTarget);
    const body:Record<string,string>={command:`${edit.kind}.${edit.existing?'update':'create'}`,name:String(fields.get('name')??''),description:String(fields.get('description')??'')};
    if (edit.existing) body.id=edit.existing.Id;
    else if (edit.kind==='role') body.id=String(fields.get('id')??'');
    else {body.resource=String(fields.get('resource')??'');body.verb=String(fields.get('verb')??'');}
    void save(body);
  };
  const confirmRemoval=()=>{
    if (!removal) return;
    if (removal.command==='grant.delete') void save({command:removal.command,roleId:removal.roleId,permissionId:removal.permissionId});
    else void save({command:removal.command,id:removal.id});
  };
  const blocked=loading||saving;
  const availablePermissions=catalog?.permissions.filter(p=>!catalog.grants.some(g=>g.RoleId===roleId&&g.PermissionId===p.Id))??[];

  return <Flex direction="column" gap="4">
    <Heading size="6">Roles &amp; Permissions</Heading>
    <Text color="gray">Manage account roles, the permission catalog and role grants. Story participant roles and paid language or speech allowances are separate. Subscribers do not need the legacy account-level player role to play stories.</Text>
    <Text size="2" color="gray">Permissions are used by GPS and some other features that check a resource and action. Many pages instead check roles, tenant membership or story ownership. Administrators bypass the permission lookup. Adding a permission does not create a feature or override those checks.</Text>
    {error&&!edit&&!removal&&<Text role="alert" color="red">{error}</Text>}
    {notice&&<Text role="status" color="green">{notice}</Text>}
    <Flex justify="end"><Button variant="soft" disabled={blocked} onClick={()=>{setError('');void load();}}>Refresh</Button></Flex>
    {!catalog?<Text>{loading?'Loading roles and permissions…':'Access management could not be loaded.'}</Text>:<Tabs.Root defaultValue="roles">
      <Tabs.List><Tabs.Trigger value="roles">Roles</Tabs.Trigger><Tabs.Trigger value="permissions">Permissions</Tabs.Trigger><Tabs.Trigger value="grants">Role grants</Tabs.Trigger></Tabs.List>
      <Tabs.Content value="roles"><Card mt="4">
        <Flex justify="between" align="center" mb="3"><Heading size="4">Roles</Heading><Button disabled={blocked} onClick={()=>openEdit({kind:'role'})}>Create role</Button></Flex>
        <Text as="p" size="2" color="gray" mb="3">Role IDs are permanent. Built-in role names are protected because the app depends on them; their descriptions can be edited. Remove grants and reassign users or media rules before deleting a custom role.</Text>
        <Table.Root><Table.Header><Table.Row><Table.ColumnHeaderCell>Role</Table.ColumnHeaderCell><Table.ColumnHeaderCell>Description</Table.ColumnHeaderCell><Table.ColumnHeaderCell>References</Table.ColumnHeaderCell><Table.ColumnHeaderCell>Actions</Table.ColumnHeaderCell></Table.Row></Table.Header><Table.Body>
          {catalog.roles.map(role=><Table.Row key={role.Id}><Table.Cell><Text weight="bold">{role.Name}</Text><Text as="div" size="1" color="gray">{role.Id}</Text>{role.BuiltIn&&<Badge color="gray">Built-in</Badge>}</Table.Cell><Table.Cell>{role.Description||'—'}</Table.Cell><Table.Cell>{Object.entries(role.References).filter(([,count])=>count>0).map(([label,count])=><Text as="div" key={label} size="2">{label}: {count}</Text>)}{totalReferences(role)===0&&'None'}</Table.Cell><Table.Cell><Flex gap="2" wrap="wrap"><Button variant="soft" disabled={blocked} aria-label={`Edit role ${role.Name}`} onClick={()=>openEdit({kind:'role',existing:role})}>Edit</Button><Button color="red" variant="soft" disabled={blocked||role.BuiltIn||totalReferences(role)>0} aria-label={`Delete role ${role.Name}`} onClick={()=>openRemoval({command:'role.delete',id:role.Id,label:`role “${role.Name}”`})}>Delete</Button></Flex></Table.Cell></Table.Row>)}
        </Table.Body></Table.Root>
      </Card></Tabs.Content>
      <Tabs.Content value="permissions"><Card mt="4">
        <Flex justify="between" align="center" mb="3"><Heading size="4">Permissions</Heading><Button disabled={blocked} onClick={()=>openEdit({kind:'permission'})}>Create permission</Button></Flex>
        <Text as="p" size="2" color="gray" mb="3">Permission IDs are derived from resource.action. That identity stays fixed; names and descriptions can be edited. Remove role grants before deleting a permission.</Text>
        <Table.Root><Table.Header><Table.Row><Table.ColumnHeaderCell>Permission</Table.ColumnHeaderCell><Table.ColumnHeaderCell>Resource / action</Table.ColumnHeaderCell><Table.ColumnHeaderCell>Description</Table.ColumnHeaderCell><Table.ColumnHeaderCell>Grants</Table.ColumnHeaderCell><Table.ColumnHeaderCell>Actions</Table.ColumnHeaderCell></Table.Row></Table.Header><Table.Body>
          {catalog.permissions.map(permission=><Table.Row key={permission.Id}><Table.Cell>{permission.Name}<Text as="div" size="1" color="gray">{permission.Id}</Text></Table.Cell><Table.Cell>{permission.Resource} / {permission.Action}</Table.Cell><Table.Cell>{permission.Description||'—'}</Table.Cell><Table.Cell>{permission.Grants}</Table.Cell><Table.Cell><Flex gap="2"><Button variant="soft" disabled={blocked} aria-label={`Edit permission ${permission.Name}`} onClick={()=>openEdit({kind:'permission',existing:permission})}>Edit</Button><Button variant="soft" color="red" disabled={blocked||permission.Grants>0} aria-label={`Delete permission ${permission.Name}`} onClick={()=>openRemoval({command:'permission.delete',id:permission.Id,label:`permission “${permission.Name}”`})}>Delete</Button></Flex></Table.Cell></Table.Row>)}
        </Table.Body></Table.Root>
      </Card></Tabs.Content>
      <Tabs.Content value="grants"><Card mt="4">
        <Heading size="4" mb="3">Role grants</Heading>
        <Text as="p" size="2" color="gray" mb="3">Choose existing records to grant a permission. Changing a grant affects users assigned that role. User and tenant assignments are managed on their own pages.</Text>
        <form onSubmit={event=>{event.preventDefault();if(roleId&&permissionId)void save({command:'grant.create',roleId,permissionId});}}>
          <Flex gap="3" wrap="wrap" align="end" mb="4">
            <Box><Text as="div" size="2" mb="1">Role</Text><Select.Root value={roleId} disabled={blocked} onValueChange={value=>{setRoleId(value);setPermissionId('');}}><Select.Trigger aria-label="Grant role" placeholder="Choose a role"/><Select.Content>{catalog.roles.map(r=><Select.Item key={r.Id} value={r.Id}>{r.Name} ({r.Id})</Select.Item>)}</Select.Content></Select.Root></Box>
            <Box><Text as="div" size="2" mb="1">Permission</Text><Select.Root value={permissionId} disabled={blocked||!roleId} onValueChange={setPermissionId}><Select.Trigger aria-label="Grant permission" placeholder="Choose a permission"/><Select.Content>{availablePermissions.map(p=><Select.Item key={p.Id} value={p.Id}>{p.Name} ({p.Id})</Select.Item>)}</Select.Content></Select.Root></Box>
            <Button type="submit" disabled={blocked||!roleId||!permissionId}>Add grant</Button>
          </Flex>
        </form>
        <Table.Root><Table.Header><Table.Row><Table.ColumnHeaderCell>Role</Table.ColumnHeaderCell><Table.ColumnHeaderCell>Permission</Table.ColumnHeaderCell><Table.ColumnHeaderCell>Actions</Table.ColumnHeaderCell></Table.Row></Table.Header><Table.Body>
          {catalog.grants.map(grant=><Table.Row key={`${grant.RoleId}/${grant.PermissionId}`}><Table.Cell>{grant.RoleName||`Missing role: ${grant.RoleId}`}<Text as="div" size="1" color="gray">{grant.RoleId}</Text></Table.Cell><Table.Cell>{grant.PermissionName||`Missing permission: ${grant.PermissionId}`}<Text as="div" size="1" color="gray">{grant.PermissionId}</Text></Table.Cell><Table.Cell><Button color="red" variant="soft" disabled={blocked} aria-label={`Remove grant ${grant.RoleId} ${grant.PermissionId}`} onClick={()=>openRemoval({command:'grant.delete',roleId:grant.RoleId,permissionId:grant.PermissionId,label:`grant of “${grant.PermissionName||grant.PermissionId}” to “${grant.RoleName||grant.RoleId}”`})}>Remove grant</Button></Table.Cell></Table.Row>)}
          {catalog.grants.length===0&&<Table.Row><Table.Cell colSpan={3}>No permission grants.</Table.Cell></Table.Row>}
        </Table.Body></Table.Root>
      </Card></Tabs.Content>
    </Tabs.Root>}
    <Dialog.Root open={!!edit} onOpenChange={open=>{if(!open&&!saving)setEdit(null);}}><Dialog.Content style={{maxWidth:"520px"}}>
      <Dialog.Title>{edit?.existing?'Edit':'Create'} {edit?.kind}</Dialog.Title>
      <Dialog.Description mb="4">{edit?.existing?'IDs and permission resource/action pairs cannot be changed.':'Use lowercase identifiers. Save explicitly to apply changes.'}</Dialog.Description>
      {error&&edit&&<Text as="p" role="alert" color="red" mb="3">{error}</Text>}
      {edit&&<form key={`${edit.kind}/${edit.existing?.Id??'new'}`} onSubmit={submitEdit}><Flex direction="column" gap="3">
        {edit.existing?<Text size="2">ID: {edit.existing.Id}</Text>:edit.kind==='role'?<label><Text as="div">ID</Text><TextField.Root><TextField.Input name="id" required maxLength={64} pattern="[a-z][a-z0-9_-]*" disabled={saving}/></TextField.Root></label>:<>
          <label><Text as="div">Resource</Text><TextField.Root><TextField.Input name="resource" required maxLength={64} pattern="[a-z][a-z0-9_-]*" disabled={saving}/></TextField.Root></label>
          <label><Text as="div">Action</Text><TextField.Root><TextField.Input name="verb" required maxLength={64} pattern="[a-z][a-z0-9_-]*" disabled={saving}/></TextField.Root></label>
        </>}
        <label><Text as="div">Name</Text><TextField.Root><TextField.Input name="name" required maxLength={120} defaultValue={edit.existing?.Name??''} readOnly={edit.kind==='role'&&!!(edit.existing as AccessRole|undefined)?.BuiltIn} disabled={saving}/></TextField.Root></label>
        <label><Text as="div">Description</Text><TextArea name="description" maxLength={1000} defaultValue={edit.existing?.Description??''} disabled={saving}/></label>
        <Flex justify="end" gap="3"><Button type="button" variant="soft" disabled={saving} onClick={()=>setEdit(null)}>Cancel</Button><Button type="submit" disabled={saving}>Save</Button></Flex>
      </Flex></form>}
    </Dialog.Content></Dialog.Root>
    <Dialog.Root open={!!removal} onOpenChange={open=>{if(!open&&!saving)setRemoval(null);}}><Dialog.Content style={{maxWidth:"520px"}}>
      <Dialog.Title>Confirm removal</Dialog.Title><Dialog.Description mb="4">Remove {removal?.label}? Referenced roles and permissions cannot be deleted. Removing a grant changes access for users with that role.</Dialog.Description>
      {error&&removal&&<Text as="p" role="alert" color="red" mb="3">{error}</Text>}
      <Flex justify="end" gap="3"><Button variant="soft" disabled={saving} onClick={()=>setRemoval(null)}>Cancel</Button><Button color="red" disabled={saving} onClick={confirmRemoval}>Confirm removal</Button></Flex>
    </Dialog.Content></Dialog.Root>
  </Flex>;
}
