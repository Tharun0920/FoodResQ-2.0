import React from 'react';
import { Moon, Sun } from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
export function ThemeToggle({ className = '' }: { className?: string }) {
  const { isDark, toggleTheme } = useTheme();
  return (
    <button type="button" onClick={toggleTheme} aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
      className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-semibold transition-all duration-200 cursor-pointer select-none ${
        isDark ? 'border-slate-700 bg-slate-800/90 text-slate-100 hover:border-emerald-500/60 shadow-sm shadow-black/30' : 'border-slate-200 bg-white/95 text-slate-700 hover:border-emerald-600/40 shadow-xs'
      } ${className}`}>
      <span className={`flex h-5 w-5 items-center justify-center rounded-full ${isDark ? 'bg-emerald-500/20 text-amber-300' : 'bg-amber-500/15 text-amber-600'}`}>
        {isDark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
      </span>
      <span>{isDark ? 'Light' : 'Dark'}</span>
    </button>
  );
}
