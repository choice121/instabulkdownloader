import { Moon, Palette, Sun } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ColorMode, ThemeId } from '../types/instagram';

export const THEME_OPTIONS: Array<{ id: ThemeId; label: string; color: string }> = [
  { id: 'indigo', label: 'Indigo', color: '#4f46e5' },
  { id: 'sunset', label: 'Sunset', color: '#e1306c' },
  { id: 'ocean', label: 'Ocean', color: '#0284c7' },
  { id: 'emerald', label: 'Emerald', color: '#059669' },
  { id: 'violet', label: 'Violet', color: '#7c3aed' },
  { id: 'amber', label: 'Amber', color: '#d97706' },
];

export function useThemeState() {
  const [theme, setTheme] = useState<ThemeId>(() => {
    try {
      return (localStorage.getItem('ibd-theme') as ThemeId) || 'indigo';
    } catch {
      return 'indigo';
    }
  });

  const [mode, setMode] = useState<ColorMode>(() => {
    try {
      return (localStorage.getItem('ibd-mode') as ColorMode) || 'light';
    } catch {
      return 'light';
    }
  });

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'indigo') {
      root.removeAttribute('data-theme');
    } else {
      root.setAttribute('data-theme', theme);
    }
    try {
      localStorage.setItem('ibd-theme', theme);
    } catch {
      // ignore storage errors
    }

    const active = THEME_OPTIONS.find((t) => t.id === theme) || THEME_OPTIONS[0];
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', active.color);
  }, [theme]);

  useEffect(() => {
    const root = document.documentElement;
    if (mode === 'dark') {
      root.setAttribute('data-mode', 'dark');
    } else {
      root.removeAttribute('data-mode');
    }
    try {
      localStorage.setItem('ibd-mode', mode);
    } catch {
      // ignore storage errors
    }
  }, [mode]);

  return { theme, setTheme, mode, setMode };
}

interface ThemeControlsProps {
  theme: ThemeId;
  mode: ColorMode;
  onThemeChange: (t: ThemeId) => void;
  onModeToggle: () => void;
  compact?: boolean;
}

export function ThemeControls({ theme, mode, onThemeChange, onModeToggle, compact = false }: ThemeControlsProps) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5">
        {!compact && <Palette className="h-3.5 w-3.5 text-[var(--text-muted)]" />}
        <div className="flex items-center gap-1.5" role="radiogroup" aria-label="Accent color theme">
          {THEME_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              role="radio"
              aria-checked={theme === opt.id}
              aria-label={`${opt.label} theme`}
              title={opt.label}
              onClick={() => onThemeChange(opt.id)}
              className={`h-4 w-4 rounded-full transition-transform ${
                theme === opt.id ? 'scale-110 ring-2 ring-[var(--text-primary)] ring-offset-2 ring-offset-[var(--bg-surface)]' : 'opacity-75 hover:opacity-100'
              }`}
              style={{ backgroundColor: opt.color }}
            />
          ))}
        </div>
      </div>

      <button
        type="button"
        onClick={onModeToggle}
        aria-label={mode === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
        className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
      >
        {mode === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
        <span className="whitespace-nowrap">{mode === 'dark' ? 'Light' : 'Dark'}</span>
      </button>
    </div>
  );
}
