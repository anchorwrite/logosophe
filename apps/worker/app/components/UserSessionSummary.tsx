'use client';

import {Badge,Flex,Text} from '@radix-ui/themes';

type SessionSummary = {
  webSessionCount: number;
  mobileSessionCount: number;
  sessionCount: number;
  hasSignedIn: boolean;
};
type ActivitySummary = {
  lastActivity: string | null;
  lastActivityType: string | null;
  hasRecentActivity: boolean;
};

export function ValidSessionSummary({user,includeMobile}:{user:SessionSummary;includeMobile:boolean}) {
  return <Flex direction="column" gap="1">
    <Text size="2" weight="bold">{user.sessionCount} valid</Text>
    <Text size="1" color="gray">Browser: {user.webSessionCount}</Text>
    {includeMobile && <Text size="1" color="gray">Mobile: {user.mobileSessionCount}</Text>}
    {!user.hasSignedIn && <Text size="1" color="gray">Never signed in</Text>}
  </Flex>;
}

export function LastLoggedActivity({user}:{user:ActivitySummary}) {
  return <Flex direction="column" gap="1">
    <Text size="2">{user.lastActivity
      ? <time dateTime={user.lastActivity}>{new Date(user.lastActivity).toLocaleString()}</time>
      : 'No logged activity'}</Text>
    {user.hasRecentActivity && <Badge color="green">Within 15 minutes</Badge>}
    {user.lastActivityType && <Text size="1" color="gray">{user.lastActivityType === 'signin' ? 'Sign in' : user.lastActivityType === 'signout' ? 'Sign out' : user.lastActivityType.replace(/_/g, ' ')}</Text>}
  </Flex>;
}
