'use client';
import {useEffect,useState} from 'react';
import {Card,Box,Text,Heading,Flex,Button,Badge} from '@radix-ui/themes';
type Health={databaseStatus:'healthy'|'warning'|'error';workerStatus:string;averageResponseTime:number;pendingWorkflows:number;performanceMetrics:{workflowsPerHour:number;messagesPerHour:number;averageWorkflowDuration:number;completionRate:number}};
export function DashboardWorkflowHealth(_props:{userEmail:string;isGlobalAdmin:boolean}){
 const [health,setHealth]=useState<Health|null>(null),[error,setError]=useState(''),[loading,setLoading]=useState(false);
 async function load(){setLoading(true);setError('');try{const response=await fetch('/api/dashboard/workflow/health');const data=await response.json() as {health:Health;error?:string};if(!response.ok)throw Error(data.error||'Health check failed');setHealth(data.health);}catch(error){setError(error instanceof Error?error.message:'Health check failed');}finally{setLoading(false);}}
 useEffect(()=>{void load();},[]);
 return <Card><Box p="4"><Flex direction="column" gap="4"><Heading>Workflow System Health</Heading><Text>Checks this Logosophe Worker and its database.</Text><Button onClick={load} disabled={loading}>{loading?'Checking…':'Refresh'}</Button>
 {error&&<Text color="red" role="alert">{error}</Text>}{health&&<><Badge color={health.databaseStatus==='healthy'?'green':'amber'}>Database: {health.databaseStatus}</Badge><Text>Database response: {health.averageResponseTime} ms</Text><Text>Pending invitations: {health.pendingWorkflows}</Text><Text>Workflows created in the last hour: {health.performanceMetrics.workflowsPerHour}</Text><Text>Messages in the last hour: {health.performanceMetrics.messagesPerHour}</Text><Text>Completion rate: {health.performanceMetrics.completionRate.toFixed(1)}%</Text><Text>Average completion time: {health.performanceMetrics.averageWorkflowDuration.toFixed(1)} minutes</Text></>}
 <Text color="gray">Storage utilization, connection counts, uptime, backup status and error rate are not measured here. Use Cloudflare monitoring for those metrics.</Text></Flex></Box></Card>;
}
