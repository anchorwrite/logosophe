'use client';
import {useEffect,useState} from 'react';
import {Box,Button,Card,Checkbox,Flex,Heading,Select,Text} from '@radix-ui/themes';
type Member={Email:string;Name:string;BaseRoleId:string;AdditionalRoles:string[]};
type Role={Id:string;Name:string};
type Result={error?:string;tenants:{Id:string;Name:string}[];members:Member[];roles:Role[]};
function MemberRoles({member,roles,tenantId}:{member:Member;roles:Role[];tenantId:string}){
  const [base,setBase]=useState(member.BaseRoleId),[selected,setSelected]=useState(member.AdditionalRoles.filter(id=>roles.some(r=>r.Id===id)));
  const [busy,setBusy]=useState(false),[message,setMessage]=useState('');
  const baseEditable=roles.some(r=>r.Id===member.BaseRoleId);
  async function save(){setBusy(true);setMessage('');try{
    const response=await fetch('/api/dashboard/tenant-roles',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({tenantId,email:member.Email,baseRoleId:base,roles:selected})});
    const data=await response.json() as Result;if(!response.ok)throw Error(data.error||'Save failed');setMessage('Roles saved.');
  }catch(error){setMessage(error instanceof Error?error.message:'Save failed');}finally{setBusy(false);}}
  return <Card><Flex direction="column" gap="3"><Text weight="bold">{member.Name} — {member.Email}</Text>
    <Text>Membership role</Text><Select.Root value={base} onValueChange={setBase} disabled={!baseEditable||busy}><Select.Trigger aria-label={`Membership role for ${member.Email}`}/><Select.Content>
      {!baseEditable&&<Select.Item value={base}>{base} (protected)</Select.Item>}{roles.map(r=><Select.Item key={r.Id} value={r.Id}>{r.Name}</Select.Item>)}</Select.Content></Select.Root>
    <Text>Additional tenant roles</Text><Flex gap="3" wrap="wrap">{roles.map(r=><Text as="label" key={r.Id}><Checkbox disabled={busy} checked={selected.includes(r.Id)} onCheckedChange={checked=>setSelected(old=>checked?[...old,r.Id]:old.filter(id=>id!==r.Id))}/> {r.Name}</Text>)}</Flex>
    <Button onClick={save} disabled={busy}>Save roles</Button><Text role="status">{message}</Text></Flex></Card>;
}
export function TenantRolesClient(){
  const [tenants,setTenants]=useState<{Id:string;Name:string}[]>([]),[tenantId,setTenantId]=useState('');
  const [members,setMembers]=useState<Member[]>([]),[roles,setRoles]=useState<Role[]>([]),[error,setError]=useState(''),[loading,setLoading]=useState(true);
  useEffect(()=>{const c=new AbortController();fetch('/api/dashboard/tenant-roles',{signal:c.signal}).then(async r=>{const d=await r.json() as Result;if(!r.ok)throw Error(d.error||'Request failed');setTenants(d.tenants);setTenantId(d.tenants[0]?.Id||'');}).catch(e=>{if(e.name!=='AbortError')setError(e.message);}).finally(()=>{if(!c.signal.aborted)setLoading(false);});return()=>c.abort();},[]);
  useEffect(()=>{if(!tenantId)return;const c=new AbortController();setMembers([]);setError('');setLoading(true);
    fetch(`/api/dashboard/tenant-roles?tenantId=${encodeURIComponent(tenantId)}`,{signal:c.signal}).then(async r=>{const d=await r.json() as Result;if(!r.ok)throw Error(d.error||'Request failed');setMembers(d.members);setRoles(d.roles);}).catch(e=>{if(e.name!=='AbortError')setError(e.message);}).finally(()=>{if(!c.signal.aborted)setLoading(false);});return()=>c.abort();},[tenantId]);
  return <Box py="5"><Flex direction="column" gap="4"><Heading>Tenant user roles</Heading><Text>Assign roles to existing tenant members. These assignments do not change subscriptions. Administrative authority and shared permissions remain system administrator controls.</Text>
    <Select.Root value={tenantId} onValueChange={setTenantId}><Select.Trigger placeholder="Choose tenant" aria-label="Tenant"/><Select.Content>{tenants.map(t=><Select.Item key={t.Id} value={t.Id}>{t.Name} ({t.Id})</Select.Item>)}</Select.Content></Select.Root>
    {error&&<Text color="red" role="alert">{error}</Text>}{loading?<Text>Loading…</Text>:members.length===0?<Text>No members in this tenant.</Text>:members.map(m=><MemberRoles key={`${tenantId}:${m.Email}`} member={m} roles={roles} tenantId={tenantId}/>)}</Flex></Box>;
}
