'use client';

import {ValidSessionSummary,LastLoggedActivity} from './UserSessionSummary';
import { useState, useEffect } from 'react';
import { 
  Box, 
  Button, 
  Card, 
  Flex, 
  Grid, 
  Heading, 
  Text, 
  TextField, 
  Select,
  Table,
  Badge,
  Dialog,
  AlertDialog
} from '@radix-ui/themes';
import { useToast } from '@/components/Toast';
import { ChevronDown, ChevronUp, Search, Filter, LogOut, Shield, ShieldOff, Trash2 } from 'lucide-react';

interface UserInfo {
  email: string;
  name: string | null;
  provider: string;
  isSubscriber: boolean;
  hasSignedIn: boolean; // NEW: Whether user has ever signed in
  tenants: Array<{
    id: string;
    name: string;
    role: string;
  }>;
  roles: string[];
  hasActiveSession: boolean;
  lastLogin: string | null;
  webSessionCount: number;
  mobileSessionCount: number;
  sessionCount: number;
  lastActivity: string | null;
  lastActivityType: string | null;
  hasRecentActivity: boolean;
  sessionDuration?: number;
  isBlocked: boolean;
  emailVerified: string | null;
  image: string | null;
}

interface Pagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

interface UserManagementResponse {
  users: UserInfo[];
  pagination: Pagination;
}

interface Filters {
  search: string;
  tenantId: string;
  status: 'all' | 'active' | 'inactive' | 'blocked';
  role: string;
  subscriberStatus: 'all' | 'subscribers' | 'non-subscribers';
  signedInStatus: 'all' | 'signed-in' | 'never-signed-in';
  sortBy: 'email' | 'name' | 'lastLogin' | 'lastActivity' | 'sessionCount' | 'provider';
  sortOrder: 'asc' | 'desc';
}

export default function UserManagement({canDeleteAccounts=false}:{canDeleteAccounts?:boolean}) {
  const { showToast } = useToast();
  const [users, setUsers] = useState<UserInfo[]>([]);
  const [pagination, setPagination] = useState<Pagination>({
    page: 1,
    limit: 20,
    total: 0,
    totalPages: 0
  });
  const [filters, setFilters] = useState<Filters>({
    search: '',
    tenantId: '',
    status: 'all',
    role: '',
    subscriberStatus: 'all',
    signedInStatus: 'all',
    sortBy: 'email',
    sortOrder: 'asc'
  });
  const [lastRefreshed, setLastRefreshed] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isActionLoading, setIsActionLoading] = useState<string | null>(null);
  const [confirmDialog, setConfirmDialog] = useState<{
    isOpen: boolean;
    action: 'logout' | 'block' | 'unblock' | 'delete';
    user: UserInfo | null;
    hasPublishedContent?: boolean;
    publishedContent?: any[];
  }>({
    isOpen: false,
    action: 'logout',
    user: null
  });

  const fetchUsers = async () => {
    try {
      setIsLoading(true);
      
      const params = new URLSearchParams({
        page: pagination.page.toString(),
        limit: pagination.limit.toString(),
        ...(filters.search && { search: filters.search }),
        ...(filters.tenantId && { tenantId: filters.tenantId }),
        ...(filters.status !== 'all' && { status: filters.status }),
        ...(filters.role && { role: filters.role }),
        ...(filters.subscriberStatus !== 'all' && { subscriberStatus: filters.subscriberStatus }),
        ...(filters.signedInStatus !== 'all' && { signedInStatus: filters.signedInStatus }),
        sortBy: filters.sortBy,
        sortOrder: filters.sortOrder
      });

      const response = await fetch(`/api/user-management?${params}`, {cache: 'no-store'});
      
      if (!response.ok) {
        const errorData = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(errorData.error || `HTTP ${response.status}: Failed to fetch users`);
      }

      const data: UserManagementResponse = await response.json();
      setUsers(data.users);
      setLastRefreshed(new Date().toLocaleTimeString());
      setPagination(data.pagination);
      
      // Show a gentle message if no users found
      if (data.users.length === 0 && (filters.status !== 'all' || filters.subscriberStatus !== 'all' || filters.search)) {
        showToast({
          type: 'info',
          title: 'No Users Found',
          content: 'No users match the current filters. Try adjusting your search criteria.'
        });
      } else if (data.users.length === 0) {
        showToast({
          type: 'info',
          title: 'No Users Found',
          content: 'No users are currently assigned to your tenant(s).'
        });
      }
    } catch (error) {
      console.error('Error fetching users:', error);
      showToast({
        type: 'error',
        title: 'Error Loading Users',
        content: error instanceof Error ? error.message : 'Failed to load users. Please try again.'
      });
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchUsers();
  }, [filters, pagination.page, pagination.limit]);

  const handleFilterChange = (key: keyof Filters, value: string) => {
    setFilters(prev => ({ ...prev, [key]: value }));
    setPagination(prev => ({ ...prev, page: 1 })); // Reset to first page when filters change
  };

  const handleSort = (column: 'email' | 'name' | 'lastLogin' | 'lastActivity' | 'sessionCount' | 'provider') => {
    setFilters(prev => ({
      ...prev,
      sortBy: column,
      sortOrder: prev.sortBy === column && prev.sortOrder === 'asc' ? 'desc' : 'asc'
    }));
  };

  const handleAction = async (action: 'logout' | 'block' | 'unblock' | 'delete', user: UserInfo) => {
    try {
      setIsActionLoading(`${action}-${user.email}`);
      
      const response = await fetch(`/api/user-management/${encodeURIComponent(user.email)}/${action}`, {
        method: 'POST'
      });

      if (!response.ok) {
        const error = await response.json() as { error?: string };
        throw new Error(error.error || `Failed to ${action} user`);
      }

      const result = await response.json() as { message: string };
      
      showToast({
        type: 'success',
        title: 'Success',
        content: result.message
      });

      // Refresh the user list
      fetchUsers();
    } catch (error) {
      console.error(`Error ${action}ing user:`, error);
      showToast({
        type: 'error',
        title: 'Error',
        content: error instanceof Error ? error.message : `Failed to ${action} user`
      });
    } finally {
      setIsActionLoading(null);
      setConfirmDialog({ isOpen: false, action: 'logout', user: null });
    }
  };

  const openConfirmDialog = async (action: 'logout' | 'block' | 'unblock' | 'delete', user: UserInfo) => {
    if (action === 'delete' && !canDeleteAccounts) return;
    if (action === 'delete') {
      // Check for published content before showing delete dialog
      try {
        const response = await fetch(`/api/user-management/${encodeURIComponent(user.email)}/published-content`);
        if (response.ok) {
          const data = await response.json() as { hasPublishedContent: boolean; publishedContent: any[] };
          if (data.hasPublishedContent) {
            // Show warning about published content
            setConfirmDialog({ 
              isOpen: true, 
              action, 
              user,
              hasPublishedContent: true,
              publishedContent: data.publishedContent
            });
            return;
          }
        }
      } catch (error) {
        console.error('Error checking published content:', error);
      }
    }
    
    setConfirmDialog({ isOpen: true, action, user });
  };

  const getSortIcon = (column: 'email' | 'name' | 'lastLogin' | 'lastActivity' | 'sessionCount' | 'provider') => {
    if (filters.sortBy !== column) return null;
    return filters.sortOrder === 'asc' ? <ChevronUp size={16} /> : <ChevronDown size={16} />;
  };

  const formatLastLogin = (lastLogin: string | null) => {
    if (!lastLogin) return 'Never';
    const date = new Date(lastLogin);
    return date.toLocaleString();
  };

  const getStatusBadge = (user: UserInfo) => user.isBlocked
    ? <Badge color="red">Blocked</Badge>
    : <Badge color="gray">Unblocked</Badge>;

  const getSubscriberStatus = (user: UserInfo) => {
    return user.isSubscriber ? (
      <Flex align="center" gap="2">
        <Box style={{ color: 'var(--green-9)' }}>✅</Box>
        <Text size="2" weight="bold" color="green">Subscriber</Text>
      </Flex>
    ) : (
      <Flex align="center" gap="2">
        <Box style={{ color: 'var(--gray-9)' }}>❌</Box>
        <Text size="2" color="gray">Not Subscriber</Text>
      </Flex>
    );
  };


  return (
    <Box>
      <Flex align="center" justify="between" gap="3" mb="3" wrap="wrap">
        <Heading size="6">User Management</Heading>
        <Button variant="soft" onClick={() => void fetchUsers()} disabled={isLoading}>Refresh</Button>
      </Flex>
      <Text as="p" size="2" color="gray" mb="2">
        Valid sessions are unexpired sign-ins, not proof that someone is online. Last activity is the latest available system log, including sign-out; unlogged activity is not shown.
      </Text>
      {lastRefreshed && <Text as="p" size="1" color="gray" mb="4">Last refreshed: {lastRefreshed}</Text>}
      
      {/* Filters */}
      <Card mb="4">
        <Box p="4">
          <Heading size="4" mb="3">Filters</Heading>
                      <Grid columns={{initial:"1",sm:"2",lg:"4"}} gap="4">
              <TextField.Root>
                <TextField.Input
                  placeholder="Search by email or name..."
                  value={filters.search}
                  onChange={(e) => handleFilterChange('search', e.target.value)}
                />
              </TextField.Root>
              
              <Select.Root 
                value={filters.status} 
                onValueChange={(value) => handleFilterChange('status', value)}
              >
                <Select.Trigger placeholder="Status" />
                <Select.Content>
                  <Select.Item value="all">All Status</Select.Item>
                  <Select.Item value="active">Has valid sessions</Select.Item>
                  <Select.Item value="inactive">No valid sessions</Select.Item>
                  <Select.Item value="blocked">Blocked</Select.Item>
                </Select.Content>
              </Select.Root>

              <Select.Root 
                value={filters.subscriberStatus} 
                onValueChange={(value) => handleFilterChange('subscriberStatus', value)}
              >
                <Select.Trigger placeholder="Subscriber Status" />
                <Select.Content>
                  <Select.Item value="all">All Users</Select.Item>
                  <Select.Item value="subscribers">Subscribers Only</Select.Item>
                  <Select.Item value="non-subscribers">Non-Subscribers Only</Select.Item>
                </Select.Content>
              </Select.Root>

              <Select.Root 
                value={filters.signedInStatus} 
                onValueChange={(value) => handleFilterChange('signedInStatus', value)}
              >
                <Select.Trigger placeholder="Sign-in History" />
                <Select.Content>
                  <Select.Item value="all">All Users</Select.Item>
                  <Select.Item value="signed-in">Ever signed in</Select.Item>
                  <Select.Item value="never-signed-in">Never Signed In</Select.Item>
                </Select.Content>
              </Select.Root>
            </Grid>
        </Box>
      </Card>

      {/* Users Table */}
      <Card>
        <Box p="4">
          {isLoading ? (
            <Flex justify="center" py="6">
              <Text>Loading users...</Text>
            </Flex>
          ) : users.length === 0 ? (
            <Flex direction="column" align="center" py="6" gap="3">
              <Text size="4" weight="bold" color="gray">No Users Found</Text>
              <Text color="gray" align="center">
                {filters.status !== 'all' || filters.subscriberStatus !== 'all' || filters.search 
                  ? 'No users match the current filters. Try adjusting your search criteria.'
                  : 'No users found in the system.'
                }
              </Text>
            </Flex>
          ) : (
            <>
              <div role="region" aria-label="User list" tabIndex={0} style={{overflowX:"auto"}}>
              <Table.Root>
                <Table.Header>
                  <Table.Row>
                    <Table.ColumnHeaderCell>
                      <Button 
                        variant="ghost" 
                        onClick={() => handleSort('email')}
                        style={{ display: 'flex', alignItems: 'center', gap: '4px' }}
                      >
                        Email {getSortIcon('email')}
                      </Button>
                    </Table.ColumnHeaderCell>
                    <Table.ColumnHeaderCell>
                      <Button 
                        variant="ghost" 
                        onClick={() => handleSort('name')}
                        style={{ display: 'flex', alignItems: 'center', gap: '4px' }}
                      >
                        Name {getSortIcon('name')}
                      </Button>
                    </Table.ColumnHeaderCell>
                    <Table.ColumnHeaderCell>
                      <Button 
                        variant="ghost" 
                        onClick={() => handleSort('provider')}
                        style={{ display: 'flex', alignItems: 'center', gap: '4px' }}
                      >
                        Provider {getSortIcon('provider')}
                      </Button>
                    </Table.ColumnHeaderCell>
                                         <Table.ColumnHeaderCell>Subscriber</Table.ColumnHeaderCell>
                     <Table.ColumnHeaderCell>
                       <Button variant="ghost" onClick={() => handleSort('sessionCount')} style={{display:'flex',alignItems:'center',gap:'4px'}}>
                         Valid sessions {getSortIcon('sessionCount')}
                       </Button>
                     </Table.ColumnHeaderCell>
                     <Table.ColumnHeaderCell>
                       <Button variant="ghost" onClick={() => handleSort('lastActivity')} style={{display:'flex',alignItems:'center',gap:'4px'}}>
                         Last activity {getSortIcon('lastActivity')}
                       </Button>
                     </Table.ColumnHeaderCell>
                     <Table.ColumnHeaderCell>Tenants</Table.ColumnHeaderCell>
                     <Table.ColumnHeaderCell>Roles</Table.ColumnHeaderCell>
                     <Table.ColumnHeaderCell>Account status</Table.ColumnHeaderCell>
                    <Table.ColumnHeaderCell>
                      <Button 
                        variant="ghost" 
                        onClick={() => handleSort('lastLogin')}
                        style={{ display: 'flex', alignItems: 'center', gap: '4px' }}
                      >
                        Last Login {getSortIcon('lastLogin')}
                      </Button>
                    </Table.ColumnHeaderCell>
                    <Table.ColumnHeaderCell>Actions</Table.ColumnHeaderCell>
                  </Table.Row>
                </Table.Header>

                <Table.Body>
                  {users.map((user) => (
                    <Table.Row key={user.email}>
                      <Table.Cell>
                        <Text weight="bold">{user.email}</Text>
                      </Table.Cell>
                      <Table.Cell>
                        <Text>{user.name || 'N/A'}</Text>
                      </Table.Cell>
                      <Table.Cell>
                        <Badge variant="soft">{user.provider}</Badge>
                      </Table.Cell>
                                             <Table.Cell>
                         {getSubscriberStatus(user)}
                       </Table.Cell>
                       <Table.Cell>
                         <ValidSessionSummary user={user} includeMobile={false} />
                       </Table.Cell>
                       <Table.Cell><LastLoggedActivity user={user} /></Table.Cell>
                       <Table.Cell>
                         <Flex direction="column" gap="1">
                           {user.tenants.map((tenant, index) => (
                             <Badge key={index} variant="outline" size="1">
                               {tenant.name}
                             </Badge>
                           ))}
                         </Flex>
                       </Table.Cell>
                      <Table.Cell>
                        <Flex direction="column" gap="1">
                          {user.roles.map((role, index) => (
                            <Badge key={index} variant="soft" size="1">
                              {role}
                            </Badge>
                          ))}
                        </Flex>
                      </Table.Cell>
                      <Table.Cell>
                        {getStatusBadge(user)}
                      </Table.Cell>
                      <Table.Cell>
                        <Text size="2">{formatLastLogin(user.lastLogin)}</Text>
                      </Table.Cell>
                      <Table.Cell>
                        <Flex gap="2">
                          {user.hasActiveSession && (
                            <Button
                              size="1"
                              variant="soft"
                              color="red"
                              onClick={() => openConfirmDialog('logout', user)}
                              disabled={isActionLoading === `logout-${user.email}`}
                            >
                              <LogOut size={14} />
                            </Button>
                          )}
                          {user.isSubscriber && !user.isBlocked && (
                            <Button
                              size="1"
                              variant="soft"
                              color="red"
                              onClick={() => openConfirmDialog('block', user)}
                              disabled={isActionLoading === `block-${user.email}`}
                            >
                              <Shield size={14} />
                            </Button>
                          )}
                          {user.isSubscriber && user.isBlocked && (
                            <Button
                              size="1"
                              variant="soft"
                              color="green"
                              onClick={() => openConfirmDialog('unblock', user)}
                              disabled={isActionLoading === `unblock-${user.email}`}
                            >
                              <ShieldOff size={14} />
                            </Button>
                          )}
                          {/* Only show delete button for non-Credentials provider users */}
                          {canDeleteAccounts && user.provider !== 'Credentials' && (
                            <Button
                              size="1"
                              variant="soft"
                              color="red"
                              onClick={() => openConfirmDialog('delete', user)}
                              disabled={isActionLoading === `delete-${user.email}`}
                            >
                              <Trash2 size={14} />
                            </Button>
                          )}
                        </Flex>
                      </Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table.Root>
              </div>

              {/* Pagination */}
              {pagination.totalPages > 1 && (
                <Flex justify="center" mt="4" gap="2">
                  <Button
                    variant="soft"
                    disabled={pagination.page === 1}
                    onClick={() => setPagination(prev => ({ ...prev, page: prev.page - 1 }))}
                  >
                    Previous
                  </Button>
                  <Text>
                    Page {pagination.page} of {pagination.totalPages}
                  </Text>
                  <Button
                    variant="soft"
                    disabled={pagination.page === pagination.totalPages}
                    onClick={() => setPagination(prev => ({ ...prev, page: prev.page + 1 }))}
                  >
                    Next
                  </Button>
                </Flex>
              )}
            </>
          )}
        </Box>
      </Card>

      {/* Confirmation Dialog */}
      <AlertDialog.Root open={confirmDialog.isOpen} onOpenChange={(open) => {
        if (!open) setConfirmDialog({ isOpen: false, action: 'logout', user: null });
      }}>
        <AlertDialog.Content>
          <AlertDialog.Title>
            {confirmDialog.action === 'logout' && 'Logout User'}
            {confirmDialog.action === 'block' && 'Block User'}
            {confirmDialog.action === 'unblock' && 'Unblock User'}
            {confirmDialog.action === 'delete' && 'Delete User'}
          </AlertDialog.Title>
          <AlertDialog.Description>
            {confirmDialog.action === 'logout' && `Are you sure you want to logout ${confirmDialog.user?.email}?`}
            {confirmDialog.action === 'block' && `Are you sure you want to block ${confirmDialog.user?.email}? They will not be able to sign in.`}
            {confirmDialog.action === 'unblock' && `Are you sure you want to unblock ${confirmDialog.user?.email}? They will be able to sign in again.`}
            {confirmDialog.action === 'delete' && (
              <>
                <Text>
                  Are you sure you want to delete {confirmDialog.user?.email}? This action cannot be undone and will permanently remove all user data.
                </Text>
                {confirmDialog.hasPublishedContent && (
                  <Box mt="3" p="3" style={{ backgroundColor: '#fef3c7', border: '1px solid #f59e0b', borderRadius: '6px' }}>
                    <Text weight="bold" color="amber">⚠️ Warning: Published Content Found</Text>
                    <Text size="2" color="gray" mt="1">
                      This user has {confirmDialog.publishedContent?.length || 0} published content item(s) that will also be deleted:
                    </Text>
                    <Box mt="2">
                      {confirmDialog.publishedContent?.map((content, index) => (
                        <Text key={index} size="2" color="gray">
                          • {content.FileName || `Media ID: ${content.MediaId}`} ({content.ContentType || content.MediaType || 'Unknown type'})
                        </Text>
                      ))}
                    </Box>
                    <Text size="2" color="gray" mt="2">
                      Consider unpublishing this content first if you want to preserve it.
                    </Text>
                  </Box>
                )}
              </>
            )}
          </AlertDialog.Description>
          <Flex gap="3" mt="4" justify="end">
            <AlertDialog.Cancel>
              <Button variant="soft" color="gray">Cancel</Button>
            </AlertDialog.Cancel>
            <AlertDialog.Action>
              <Button 
                color={confirmDialog.action === 'logout' ? 'red' : confirmDialog.action === 'block' ? 'red' : confirmDialog.action === 'delete' ? 'red' : 'green'}
                onClick={() => confirmDialog.user && handleAction(confirmDialog.action, confirmDialog.user)}
              >
                {confirmDialog.action === 'logout' && 'Logout'}
                {confirmDialog.action === 'block' && 'Block'}
                {confirmDialog.action === 'unblock' && 'Unblock'}
                {confirmDialog.action === 'delete' && 'Delete'}
              </Button>
            </AlertDialog.Action>
          </Flex>
        </AlertDialog.Content>
      </AlertDialog.Root>
    </Box>
  );
} 