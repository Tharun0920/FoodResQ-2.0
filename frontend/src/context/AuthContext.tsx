import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import i18n from '../i18n';
import { apiRequest, type AuthStatus, type AuthUser, getAuthToken, setAuthToken } from '../lib/api';

interface AuthContextValue {
  user: AuthUser | null;
  authStatus: AuthStatus | null;
  loadingStatus: boolean;
  loadingUser: boolean;
  setSession: (token: string, user: AuthUser) => void;
  refreshProfile: () => Promise<void>;
  refreshAuthStatus: () => Promise<void>;
  logout: () => Promise<void>;
  changeLanguage: (lang: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [loadingUser, setLoadingUser] = useState<boolean>(() => Boolean(getAuthToken()));

  const refreshAuthStatus = useCallback(async () => {
    try {
      const status = await apiRequest<AuthStatus>('/api/auth/status');
      setAuthStatus(status);
    } catch {
      // keep previous status if transient error
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  useEffect(() => {
    refreshAuthStatus();
  }, [refreshAuthStatus]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const oauthToken = params.get('oauth_token');
    if (oauthToken) {
      setAuthToken(oauthToken);
      window.history.replaceState({}, document.title, window.location.pathname);
    }
    const activeToken = oauthToken || getAuthToken();
    if (!activeToken) {
      setLoadingUser(false);
      return;
    }
    setLoadingUser(true);
    apiRequest<AuthUser>('/api/profiles/me')
      .then((profile) => {
        setUser(profile);
        if (profile.language) {
          i18n.changeLanguage(profile.language);
        }
        if (oauthToken && window.location.pathname === '/') {
          window.history.replaceState({}, document.title, `/dashboard/${profile.role}`);
          window.dispatchEvent(new PopStateEvent('popstate'));
        }
      })
      .catch(() => {
        setAuthToken(null); try { Object.keys(window.sessionStorage).filter((k) => k.startsWith('frq_')).forEach((k) => window.sessionStorage.removeItem(k)); } catch {}
        setUser(null);
      })
      .finally(() => {
        setLoadingUser(false);
      });
  }, []);

  const setSession = useCallback((token: string, nextUser: AuthUser) => {
    setAuthToken(token);
    setUser(nextUser);
    if (nextUser.language) {
      i18n.changeLanguage(nextUser.language);
    }
  }, []);

  const refreshProfile = useCallback(async () => {
    try {
      const profile = await apiRequest<AuthUser>('/api/profiles/me');
      setUser(profile);
      if (profile.language) {
        i18n.changeLanguage(profile.language);
      }
    } catch {
      setAuthToken(null); try { Object.keys(window.sessionStorage).filter((k) => k.startsWith('frq_')).forEach((k) => window.sessionStorage.removeItem(k)); } catch {}
      setUser(null);
    }
  }, []);

  const logout = useCallback(async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore if token already expired
    } finally {
      setAuthToken(null); try { Object.keys(window.sessionStorage).filter((k) => k.startsWith('frq_')).forEach((k) => window.sessionStorage.removeItem(k)); } catch {}
      setUser(null);
      refreshAuthStatus();
    }
  }, [refreshAuthStatus]);

  const changeLanguage = useCallback(
    async (lang: string) => {
      await i18n.changeLanguage(lang);
      if (user) {
        try {
          await apiRequest('/api/profiles/preferences', {
            method: 'PUT',
            body: { language: lang },
          });
          setUser((prev) => (prev ? { ...prev, language: lang } : prev));
        } catch {
          // keep local language active
        }
      }
    },
    [user],
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        authStatus,
        loadingStatus,
        loadingUser,
        setSession,
        refreshProfile,
        refreshAuthStatus,
        logout,
        changeLanguage,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
