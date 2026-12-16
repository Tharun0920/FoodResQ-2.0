import React, { createContext, useContext, useEffect, useState } from 'react';
export type ThemeMode = 'light' | 'dark';
interface ThemeCtx { theme: ThemeMode; isDark: boolean; setTheme: (m: ThemeMode) => void; toggleTheme: () => void; }
const ThemeContext = createContext<ThemeCtx | undefined>(undefined);
const initTheme = (): ThemeMode => {
  try { const s = localStorage.getItem('frq_theme'); if (s === 'dark' || s === 'light') return s; } catch {}
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
};
export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setTheme] = useState<ThemeMode>(initTheme);
  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    document.documentElement.setAttribute('data-theme', theme);
    try { localStorage.setItem('frq_theme', theme); } catch {}
  }, [theme]);
  return (
    <ThemeContext.Provider value={{ theme, isDark: theme === 'dark', setTheme, toggleTheme: () => setTheme(p => p === 'dark' ? 'light' : 'dark') }}>
      {children}
    </ThemeContext.Provider>
  );
}
export const useTheme = () => { const c = useContext(ThemeContext); if (!c) throw new Error('useTheme requires ThemeProvider'); return c; };
