'use client';

import React, { createContext, useContext, useEffect, useState, useRef } from 'react';
import { authClient } from '@/lib/auth-client';
import { useRouter } from 'next/navigation';
import i18n from '@/translation';
import { languagePath } from './language-preference';
import { SupportedLanguageCode, isValidLanguageCode, DEFAULT_LANGUAGE } from './languages';

type Theme = 'light' | 'dark';

interface PreferencesResponse {
  theme: Theme;
  language: SupportedLanguageCode;
  isPersistent: boolean;
  email: string;
  provider: string | null;
}

interface ThemeContextType {
  theme: Theme;
  setTheme: (theme: Theme) => void;
  language: SupportedLanguageCode;
  setLanguage: (language: SupportedLanguageCode) => void;
  isAuthenticated: boolean;
  isPersistent: boolean;
  isLoading: boolean;
  userEmail: string | null;
  userProvider: string | null;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

const THEME_STORAGE_KEY = 'logosophe-theme';

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const preferenceRevision = useRef(0);
  const { data: session, isPending: status_isPending } = authClient.useSession();
  const status = status_isPending ? 'loading' : session ? 'authenticated' : 'unauthenticated';
  const [theme, setThemeState] = useState<Theme>('light');
  const [language, setLanguageState] = useState<SupportedLanguageCode>(DEFAULT_LANGUAGE);
  const [isLoading, setIsLoading] = useState(true);
  const [isPersistent, setIsPersistentState] = useState(false);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [userProvider, setUserProvider] = useState<string | null>(null);

  const isAuthenticated = !!session?.user?.email;

  // Restore preferences without writing browser defaults over an account's saved choice.
  useEffect(() => {
    if (status === 'loading') return;
    let active = true;
    const revision = preferenceRevision.current;
    setIsLoading(true);
    const applyLanguage = (value: string | null) => {
      if (!value || !isValidLanguageCode(value)) return;
      setLanguageState(value);
      void i18n.changeLanguage(value);
      document.documentElement.lang = value;
      const current = window.location.pathname + window.location.search + window.location.hash;
      // Verification links are one-use: restoring preferences must not remount them.
      const target = /^\/[^/]+\/verify-email(?:\/|$)/.test(current) ? current : languagePath(current, value);
      if (target !== current) router.replace(target);
    };
    const applyBrowserPreferences = () => {
      const storedTheme = localStorage.getItem(THEME_STORAGE_KEY);
      if (storedTheme === 'light' || storedTheme === 'dark') setThemeState(storedTheme);
      const routeLanguage = window.location.pathname.split('/')[1];
      applyLanguage(isValidLanguageCode(routeLanguage) ? routeLanguage : localStorage.getItem('logosophe-language'));
      setIsPersistentState(false);
      setUserEmail(session?.user?.email || null);
      setUserProvider(null);
    };
    const loadPreferences = async () => {
      try {
        if (isAuthenticated) {
          const response = await fetch('/api/user/preferences', {cache: 'no-store'});
          if (!active || revision !== preferenceRevision.current) return;
          if (response.ok) {
            const data = await response.json() as PreferencesResponse;
            if (!active || revision !== preferenceRevision.current) return;
            setThemeState(data.theme === 'dark' ? 'dark' : 'light');
            applyLanguage(data.language);
            setIsPersistentState(data.isPersistent);
            setUserEmail(data.email);
            setUserProvider(data.provider);
          } else applyBrowserPreferences();
        } else applyBrowserPreferences();
      } catch (error) {
        if (active && revision === preferenceRevision.current) applyBrowserPreferences();
      } finally {
        if (active) setIsLoading(false);
      }
    };
    void loadPreferences();
    return () => { active = false; };
  }, [isAuthenticated, status, session?.user?.email, router]);

  // Update theme function
  const setTheme = async (newTheme: Theme) => {
    preferenceRevision.current++;
    setThemeState(newTheme);
    
    // Store in localStorage for all users
    localStorage.setItem(THEME_STORAGE_KEY, newTheme);
    
    // Update database for authenticated users only if session is loaded and user is authenticated
    if (status === 'authenticated' && isAuthenticated) {
      try {
        const response = await fetch('/api/user/preferences', {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ theme: newTheme }),
        });
        if (!response.ok) {
          console.error('Failed to update theme in database:', response.status);
        }
      } catch (error) {
        console.error('Error updating theme in database:', error);
      }
    }
  };

  // Update language function
  const setLanguage = async (newLanguage: SupportedLanguageCode) => {
    preferenceRevision.current++;
    setLanguageState(newLanguage);
    void i18n.changeLanguage(newLanguage);
    document.documentElement.lang = newLanguage;
    const current = window.location.pathname + window.location.search + window.location.hash;
    const target = languagePath(current, newLanguage);
    if (target !== current) router.replace(target);
    
    // Store in localStorage for all users
    localStorage.setItem('logosophe-language', newLanguage);
    
    // Update database for authenticated users only if session is loaded and user is authenticated
    if (status === 'authenticated' && isAuthenticated) {
      try {
        const response = await fetch('/api/user/preferences', {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ theme, language: newLanguage }),
        });
        if (!response.ok) {
          console.error('Failed to update language in database:', response.status);
        }
      } catch (error) {
        console.error('Error updating language in database:', error);
      }
    }
  };

  const value: ThemeContextType = {
    theme,
    setTheme,
    language,
    setLanguage,
    isAuthenticated,
    isPersistent,
    isLoading,
    userEmail,
    userProvider,
  };

  return (
    <ThemeContext.Provider value={value}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (context === undefined) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return context;
} 