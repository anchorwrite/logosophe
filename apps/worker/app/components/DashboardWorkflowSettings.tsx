'use client';
import {useEffect,useState} from 'react';
import {Card,Flex,Heading,Text,Switch,TextField,Button,AlertDialog} from '@radix-ui/themes';
type Settings={workflow_enabled:boolean;workflow_ssePollingIntervalMs:number};
export function DashboardWorkflowSettings(_props:{userEmail:string;isGlobalAdmin:boolean}){
 const [settings,setSettings]=useState<Settings|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 async function request(method='GET',reset=false){setBusy(true);setMessage('');try{
  const response=await fetch(`/api/dashboard/workflow/settings${reset?'/reset':''}`,{method,headers:method==='GET'?undefined:{'Content-Type':'application/json'},body:method==='GET'?undefined:JSON.stringify({settings})});
  const data=await response.json() as {error?:string;config:{settings:Settings}};if(!response.ok)throw Error(data.error||'Settings unavailable');setSettings(data.config.settings);if(method!=='GET')setMessage('Settings saved.');
 }catch(error){setMessage(error instanceof Error?error.message:'Settings unavailable');}finally{setBusy(false);}}
 useEffect(()=>{void request();},[]);
 return <Card><Flex direction="column" gap="4"><Heading>Workflow Settings</Heading><Text>System-wide controls supported by the local Logosophe workflow service.</Text>
 {settings&&<><Text as="label"><Switch checked={settings.workflow_enabled} disabled={busy} onCheckedChange={enabled=>setSettings({...settings,workflow_enabled:enabled})}/> Enable workflows</Text>
 <Text as="label">Event polling interval (milliseconds)<TextField.Root><TextField.Input type="number" min="1000" max="60000" disabled={busy} value={String(settings.workflow_ssePollingIntervalMs)} onChange={event=>setSettings({...settings,workflow_ssePollingIntervalMs:Number(event.target.value)})}/></TextField.Root></Text>
 <Button disabled={busy} onClick={()=>request('POST')}>Save settings</Button>
 <AlertDialog.Root><AlertDialog.Trigger><Button color="red" variant="soft" disabled={busy}>Reset settings</Button></AlertDialog.Trigger><AlertDialog.Content><AlertDialog.Title>Reset workflow settings?</AlertDialog.Title><AlertDialog.Description>This disables workflows and restores the 5-second polling interval. Existing workflow records are retained.</AlertDialog.Description><Flex gap="3" mt="4"><AlertDialog.Cancel><Button variant="soft">Cancel</Button></AlertDialog.Cancel><AlertDialog.Action><Button color="red" onClick={()=>request('POST',true)}>Reset</Button></AlertDialog.Action></Flex></AlertDialog.Content></AlertDialog.Root></>}
 <Text role="status">{message}</Text></Flex></Card>;
}
