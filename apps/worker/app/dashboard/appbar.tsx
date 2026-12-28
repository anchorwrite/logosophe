import {isValidLanguageCode} from '@/lib/languages';
import { auth } from "@/auth";
import Link from "next/link";
import React from "react";
import { SvgIcon } from "@/common/SvgIcon";
import { Button, Flex, Box } from "@radix-ui/themes";
import { PreferencesButton } from "@/components/PreferencesButton";
import { isSystemAdmin } from '@/lib/access';
import { getCloudflareContext } from '@opennextjs/cloudflare';

export default async function DashboardAppBar() {
  const session = await auth();
  const {env}=await getCloudflareContext({async:true});
  const subscriber=session?.user?.email?await env.DB.prepare("SELECT 1 FROM Subscribers WHERE Email=? AND Active=1 AND EmailVerified IS NOT NULL AND COALESCE(Banned,0)=0").bind(session.user.email).first():null;
  const preference=session?.user?.email?await env.DB.prepare('SELECT Language FROM Preferences WHERE Email=?').bind(session.user.email).first<{Language:string}>():null;
  const language=preference&&isValidLanguageCode(preference.Language)?preference.Language:'en';

  
  // Check if user is a system admin
  let isGlobalAdmin = false;
  if (session?.user?.email) {
    try {
      const { env } = await getCloudflareContext({async: true});
      isGlobalAdmin = await isSystemAdmin(session.user.email, env.DB);
    } catch (error) {
      console.error('Error checking admin status:', error);
    }
  }

  return (
    <Flex justify="between" align="center" style={{ width: '100%' }}>
      <Link href="/" aria-label="homepage">
        <Box style={{ display: 'flex', alignItems: 'center', position: 'relative', marginBottom: '-8px', zIndex: 10 }}>
          <SvgIcon src="/img/svg/logo.svg" width="101px" height="64px" />
        </Box>
      </Link>
      {session?.user ? (
        <Flex gap="4" align="center" p="2">
          <Button variant="ghost" asChild>
            <Link href="/dashboard">
              Dashboard
            </Link>
          </Button>
          <Button variant="ghost" asChild>
            <Link href="/dashboard/profile">
              Profile
            </Link>
          </Button>
          {subscriber&&<Button variant="ghost" asChild><Link href={`/${language}/harbor`}>Harbor</Link></Button>}
          <PreferencesButton />
          <Button variant="ghost" asChild>
            <Link href="/signout">
              Sign Out
            </Link>
          </Button>
        </Flex>
      ) : null}
    </Flex>
  );
} 