'use client';

import React, { useState } from 'react';
import { Button, Dialog, Flex, Text, Switch, Box, Select, AlertDialog } from '@radix-ui/themes';
import { useTheme } from '@/lib/theme-context';
import { Moon, Sun, Info, Globe } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { SUPPORTED_LANGUAGES, SupportedLanguageCode } from '@/lib/languages';

interface PreferencesModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function PreferencesModal({ open, onOpenChange }: PreferencesModalProps) {
  const { theme, setTheme, language, setLanguage, isAuthenticated, isPersistent, isLoading, userEmail, userProvider } = useTheme();
  const { t, i18n } = useTranslation('translations');

  const handleThemeToggle = () => {
    const newTheme = theme === 'light' ? 'dark' : 'light';
    setTheme(newTheme);
  };

  const handleLanguageChange = (newLanguage: string) => {
    const languageCode = newLanguage as SupportedLanguageCode;
    
    setLanguage(languageCode);
  };



  if (isLoading) {
    return null;
  }

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Content style={{ 
        maxWidth: '90vw',
        width: '400px',
        position: 'fixed',
        top: '20%',
        left: '50%',
        transform: 'translate(-50%, 0)',
        maxHeight: '70vh',
        overflow: 'auto',
        zIndex: 100000,
        backgroundColor: 'var(--color-panel-solid)',
        border: '1px solid var(--gray-6)',
        borderRadius: 'var(--radius-3)',
        boxShadow: 'var(--shadow-4)'
      }}>
        <Dialog.Title>{t('preferences.title')}</Dialog.Title>
        <Dialog.Description>
          {t('preferences.description')}
        </Dialog.Description>
        
        <Box style={{ marginTop: '1rem' }}>
          <Flex direction="column" gap="4">
            {/* Theme Toggle */}
            <Box>
              <Flex justify="between" align="center">
                <Flex align="center" gap="2">
                  {theme === 'light' ? (
                    <Sun size={16} />
                  ) : (
                    <Moon size={16} />
                  )}
                  <Text size="3" weight="medium">
                    {theme === 'light' ? t('preferences.theme.light') : t('preferences.theme.dark')}
                  </Text>
                </Flex>
                <Switch 
                  checked={theme === 'dark'}
                  onCheckedChange={handleThemeToggle}
                />
              </Flex>
              
              {/* Persistence Indicator */}
              {!isPersistent && (
                <Flex align="center" gap="1" style={{ marginTop: '0.5rem' }}>
                  <Info size={12} color="var(--gray-9)" />
                  <Text size="1" color="gray">
                    {t('preferences.persistence.notPersistent')}
                  </Text>
                </Flex>
              )}
            </Box>

            {/* Language Selection */}
            <Box>
              <Flex justify="between" align="center">
                <Flex align="center" gap="2">
                  <Globe size={16} />
                  <Text size="3" weight="medium">
                    {t('Language')}
                  </Text>
                </Flex>
                <Select.Root value={language} onValueChange={handleLanguageChange}>
                  <Select.Trigger />
                  <Select.Content>
                    {Object.values(SUPPORTED_LANGUAGES).map(lang => (
                      <Select.Item key={lang.code} value={lang.code}>
                        {lang.nativeName}
                      </Select.Item>
                    ))}
                  </Select.Content>
                </Select.Root>
              </Flex>
            </Box>

            {/* Account Information - Only show for authenticated users */}
            {isAuthenticated && userEmail && (
              <Box>
                <Flex direction="column" gap="2">
                  <Text size="3" weight="medium" color="gray">
                    {t('preferences.account.email')}
                  </Text>
                  <Text size="2" color="gray">
                    {userEmail}
                  </Text>
                  
                  {userProvider && (
                    <>
                      <Text size="3" weight="medium" color="gray" style={{ marginTop: '0.5rem' }}>
                        {t('preferences.account.provider')}
                      </Text>
                      <Text size="2" color="gray">
                        {t('preferences.account.signedInWith')} {userProvider}
                      </Text>
                    </>
                  )}
                </Flex>
              </Box>
            )}

            {/* Authentication Status */}
            <Box style={{ 
              padding: '0.75rem', 
              backgroundColor: 'var(--gray-2)', 
              borderRadius: 'var(--radius-2)' 
            }}>
              <Flex align="center" gap="2">
                <Info size={14} />
                <Text size="2" color="gray">
                  {isAuthenticated 
                    ? t('preferences.persistence.authenticated')
                    : t('preferences.persistence.anonymous')
                  }
                </Text>
              </Flex>
            </Box>
          </Flex>
        </Box>

        <Flex gap="3" mt="4" justify="end">
          <Dialog.Close>
            <Button variant="soft" color="gray">
              {t('preferences.close')}
            </Button>
          </Dialog.Close>
        </Flex>
      </Dialog.Content>
    </Dialog.Root>
  );
} 