'use client';

import { useState, useEffect } from 'react';
import type {RetentionResult} from '@/lib/log-retention';
import { 
    Card, 
    Box, 
    Flex, 
    Text, 
    TextField, 
    Button, 
    Select,
    Separator,
    AlertDialog,
    Heading
} from '@radix-ui/themes';
import { 
    GearIcon, 
    DownloadIcon, 
    TrashIcon, 
    ArchiveIcon,
    ClockIcon
} from '@radix-ui/react-icons';

interface LogStats {
    totalLogs: number;
    activeLogs: number;
    archivedLogs: number;
    oldestLog: string | null;
    newestLog: string | null;
}

interface RetentionSettings {
    log_retention_days: string;
    log_archive_enabled: string;
    log_hard_delete_delay: string;
    log_archive_cron_schedule: string;
}

export function LogRetentionManager() {
    const [stats, setStats] = useState<LogStats | null>(null);
    const [settings, setSettings] = useState<RetentionSettings | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const [isUpdating, setIsUpdating] = useState(false);
    const [isArchiving,setIsArchiving]=useState(false);
    const [error, setError] = useState<string | null>(null);
    const [success, setSuccess] = useState<string | null>(null);
    const [showHardDeleteDialog, setShowHardDeleteDialog] = useState(false);

    useEffect(() => {
        fetchData();
    }, []);

    const fetchData = async () => {
        try {
            const [statsResponse, settingsResponse] = await Promise.all([
                fetch('/api/logs/stats',{cache:'no-store'}),
                fetch('/api/logs/settings',{cache:'no-store'})
            ]);

            if (statsResponse.ok) {
                const statsData = await statsResponse.json() as LogStats;
                setStats(statsData);
            }

            if (settingsResponse.ok) {
                const settingsData = await settingsResponse.json() as Partial<RetentionSettings>;
                setSettings({log_retention_days:'90',log_archive_enabled:'true',log_hard_delete_delay:'7',log_archive_cron_schedule:'0 15 * * *',...settingsData});
            }
        } catch (err) {
            setError('Failed to fetch data');
        } finally {
            setIsLoading(false);
        }
    };

    const updateSettings = async () => {
        if (!settings) return;

        setIsUpdating(true);
        setError(null);
        setSuccess(null);

        try {
            const response = await fetch('/api/logs/settings', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(settings)
            });

            if (response.ok) {
                setSuccess('Settings updated successfully');
                setTimeout(() => setSuccess(null), 3000);
            } else {
                throw new Error('Failed to update settings');
            }
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to update settings');
        } finally {
            setIsUpdating(false);
        }
    };

    const exportArchivedLogs = async () => {
        try {
            const response = await fetch('/api/logs/export-archived', {
                method: 'POST'
            });

            if (response.ok) {
                const blob = await response.blob();
                const url = window.URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `archived-logs-${new Date().toISOString().split('T')[0]}.csv`;
                document.body.appendChild(a);
                a.click();
                window.URL.revokeObjectURL(url);
                document.body.removeChild(a);
            } else {
                throw new Error('Failed to export archived logs');
            }
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to export archived logs');
        }
    };

    const hardDeleteArchivedLogs = async () => {
        try {
            const response = await fetch('/api/logs/hard-delete-archived', {
                method: 'POST'
            });

            if (response.ok) {
                const result = await response.json() as { deleted: number; errors: number };
                setSuccess(`Successfully deleted ${result.deleted} archived logs`);
                setShowHardDeleteDialog(false);
                await fetchData();
                window.dispatchEvent(new Event('system-logs-changed'));
                setTimeout(() => setSuccess(null), 5000);
            } else {
                throw new Error('Failed to hard delete archived logs');
            }
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to hard delete archived logs');
        }
    };

    const manualArchive = async () => {
        setIsArchiving(true);setError(null);setSuccess(null);
        try {
            const response=await fetch('/api/logs/archive-now',{method:'POST'});
            const result=await response.json() as Partial<RetentionResult>;
            if(!response.ok||result.success!==true)throw new Error(result.message||'Failed to trigger archive job');
            setSuccess(result.message||`Archived ${result.archiveResult?.archived??0} logs and deleted ${result.hardDeleteResult?.deleted??0} eligible archived logs.`);
            await fetchData();
            window.dispatchEvent(new Event('system-logs-changed'));
        }catch(err){setError(err instanceof Error?err.message:'Failed to trigger archive job');}
        finally{setIsArchiving(false);}
    };

    if (isLoading) {
        return (
            <Card mb="4">
                <Box p="4">
                    <Flex justify="center" align="center">
                        <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-indigo-500"></div>
                    </Flex>
                </Box>
            </Card>
        );
    }

    if (!stats || !settings) {
        return (
            <Card mb="4">
                <Box p="4">
                    <Text color="red">Failed to load retention manager data</Text>
                </Box>
            </Card>
        );
    }

    return (
        <Box mb="6" className="space-y-4">
            {error && (
                <Card>
                    <Box p="4">
                        <Text color="red">{error}</Text>
                    </Box>
                </Card>
            )}

            {success && (
                <Card>
                    <Box p="4">
                        <Text color="green">{success}</Text>
                    </Box>
                </Card>
            )}

            {/* Log Statistics */}
            <Card>
                <Box p="4">
                    <Flex align="center" gap="2" mb="3">
                        <ArchiveIcon />
                        <Heading size="3">Log Statistics</Heading>
                    </Flex>
                    <Flex gap="6" wrap="wrap">
                        <Box>
                            <Text size="2" color="gray" weight="bold">Total Logs:</Text>
                            <Text size="4" weight="bold">{stats.totalLogs.toLocaleString()}</Text>
                        </Box>
                        <Box>
                            <Text size="2" color="gray" weight="bold">Active Logs:</Text>
                            <Text size="4" weight="bold" color="green">{stats.activeLogs.toLocaleString()}</Text>
                        </Box>
                        <Box>
                            <Text size="2" color="gray" weight="bold">Archived Logs:</Text>
                            <Text size="4" weight="bold" color="orange">{stats.archivedLogs.toLocaleString()}</Text>
                        </Box>
                        <Box>
                            <Text size="2" color="gray" weight="bold">Oldest Log:</Text>
                            <Text size="4" weight="bold">
                                {stats.oldestLog ? new Date(stats.oldestLog).toLocaleDateString() : 'N/A'}
                            </Text>
                        </Box>
                        <Box>
                            <Text size="2" color="gray" weight="bold">Newest Log:</Text>
                            <Text size="4" weight="bold">
                                {stats.newestLog ? new Date(stats.newestLog).toLocaleDateString() : 'N/A'}
                            </Text>
                        </Box>
                    </Flex>
                </Box>
            </Card>

            {/* Retention Policy Management */}
            <Card>
                <Box p="4">
                    <Flex align="center" gap="2" mb="3">
                        <GearIcon />
                        <Heading size="3">Retention Policy Management</Heading>
                    </Flex>
                    
                    <Flex gap="4" wrap="wrap" mb="4">
                        <Box>
                            <Text size="2" weight="bold" mb="2">Retention Period (days)</Text>
                            <TextField.Root size="2" style={{ width: '150px' }}>
                                <TextField.Input
                                    type="number"
                                    min="1"
                                    max="3650"
                                    value={settings.log_retention_days}
                                    onChange={(e) => setSettings(prev => prev ? { ...prev, log_retention_days: e.target.value } : null)}
                                />
                            </TextField.Root>
                        </Box>
                        
                        <Box>
                            <Text size="2" weight="bold" mb="2">Archive Enabled</Text>
                            <Select.Root 
                                value={settings.log_archive_enabled} 
                                onValueChange={(value) => setSettings(prev => prev ? { ...prev, log_archive_enabled: value } : null)}
                            >
                                <Select.Trigger style={{ width: '150px', display: 'block' }} />
                                <Select.Content>
                                    <Select.Item value="true">Enabled</Select.Item>
                                    <Select.Item value="false">Disabled</Select.Item>
                                </Select.Content>
                            </Select.Root>
                        </Box>
                        
                        <Box>
                            <Text size="2" weight="bold" mb="2">Hard Delete Delay (days)</Text>
                            <TextField.Root size="2" style={{ width: '150px' }}>
                                <TextField.Input
                                    type="number"
                                    min="1"
                                    max="365"
                                    value={settings.log_hard_delete_delay}
                                    onChange={(e) => setSettings(prev => prev ? { ...prev, log_hard_delete_delay: e.target.value } : null)}
                                />
                            </TextField.Root>
                        </Box>
                    </Flex>
                    
                    <Button 
                        onClick={updateSettings} 
                        disabled={isUpdating}
                        size="2"
                    >
                        {isUpdating ? 'Updating...' : 'Update Settings'}
                    </Button>
                </Box>
            </Card>

            {/* Archive Management */}
            <Card>
                <Box p="4">
                    <Flex align="center" gap="2" mb="3">
                        <ArchiveIcon />
                        <Heading size="3">Archive Management</Heading>
                    </Flex>
                    
                    <Flex gap="3" wrap="wrap">
                        <Button 
                            variant="soft" 
                            onClick={exportArchivedLogs}
                            size="2"
                        >
                            <DownloadIcon />
                            Export Archived Logs (CSV)
                        </Button>
                        
                        <Button 
                            variant="soft" 
                            color="orange"
                            onClick={() => setShowHardDeleteDialog(true)}
                            size="2"
                            disabled={stats.archivedLogs === 0}
                        >
                            <TrashIcon />
                            Hard Delete Archived Logs
                        </Button>

                        <Button 
                            variant="soft" 
                            color="blue"
                            onClick={manualArchive}
                            disabled={isArchiving}
                            size="2"
                        >
                            <ClockIcon />
                            {isArchiving?'Archiving…':'Run Archive Now'}
                        </Button>
                    </Flex>
                    
                    <Text size="2" color="gray" mt="2">
                        Only logs older than {settings.log_retention_days} days are archived. Permanent deletion requires an entry age over {Number(settings.log_retention_days)+Number(settings.log_hard_delete_delay)} days.
                        Export them first if you need to preserve the data.
                    </Text>
                </Box>
            </Card>

            {/* Hard Delete Confirmation Dialog */}
            <AlertDialog.Root open={showHardDeleteDialog} onOpenChange={setShowHardDeleteDialog}>
                <AlertDialog.Content>
                    <AlertDialog.Title>Confirm Hard Deletion</AlertDialog.Title>
                    <AlertDialog.Description>
                        This action will permanently delete {stats.archivedLogs.toLocaleString()} archived logs.
                        This action cannot be undone. Make sure you have exported the data if needed.
                    </AlertDialog.Description>
                    <Flex gap="3" mt="4" justify="end">
                        <AlertDialog.Cancel>
                            <Button variant="soft" color="gray">Cancel</Button>
                        </AlertDialog.Cancel>
                        <AlertDialog.Action>
                            <Button variant="solid" color="red" onClick={hardDeleteArchivedLogs}>
                                Delete Permanently
                            </Button>
                        </AlertDialog.Action>
                    </Flex>
                </AlertDialog.Content>
            </AlertDialog.Root>
        </Box>
    );
}
