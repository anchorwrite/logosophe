"use client";
import {useEffect,useState} from 'react';

import Link from "next/link";
import { SvgIcon } from "@/common/SvgIcon";
import { Button, Flex, Box } from "@radix-ui/themes";
import { useTranslation } from 'react-i18next';
import { authClient } from '@/lib/auth-client';
import { PreferencesButton } from "@/components/PreferencesButton";
import type { Locale } from '@/types/i18n';

interface SubscriberPagesAppBarProps {
  lang: Locale;
}

export default function SubscriberPagesAppBar({ lang }: SubscriberPagesAppBarProps) {
  const { t } = useTranslation('translations');
  const { data: session } = authClient.useSession();
  const [capabilities,setCapabilities]=useState({dashboard:false,harbor:false});
  useEffect(()=>{let active=true;setCapabilities({dashboard:false,harbor:false});if(session?.user?.email){void fetch('/api/dashboard/access',{cache:'no-store'}).then(r=>r.ok?r.json():null).then(value=>{if(active&&value){const data=value as {dashboard?:unknown;harbor?:unknown};setCapabilities({dashboard:data.dashboard===true,harbor:data.harbor===true});}}).catch(()=>{});}return()=>{active=false;};},[session?.user?.email]);


  return (
    <Flex justify="between" align="center" style={{ width: '100%' }}>
      <Link href={`/${lang}`} aria-label="homepage">
        <Box style={{ display: 'flex', alignItems: 'center', position: 'relative', marginBottom: '-8px', zIndex: 10 }}>
          <SvgIcon src="/img/svg/logo.svg" width="101px" height="64px" />
        </Box>
      </Link>
      
      <Flex gap="4" align="center" p="2">
        {session?.user ? (
          <>
            <Button variant="ghost" asChild>
              <Link href={`/${lang}/harbor`}>
                {t('harbor.nav.harbor')}
              </Link>
            </Button>
            <Button variant="ghost" asChild>
              <Link href={`/${lang}/harbor/profile`}>
                {t('harbor.nav.profile')}
              </Link>
            </Button>
            {capabilities.dashboard&&<Button variant="ghost" asChild><Link href="/dashboard">Dashboard</Link></Button>}
            <PreferencesButton />
            <Button variant="ghost" asChild>
              <Link href={`/${lang}/signout`}>
                {t('auth.signOut')}
              </Link>
            </Button>
          </>
        ) : (
          <>
            <PreferencesButton />
            <Button variant="ghost" asChild>
              <Link href="/signin">
                {t('auth.signIn')}
              </Link>
            </Button>
          </>
        )}
      </Flex>
    </Flex>
  );
}
