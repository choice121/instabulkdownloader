import { Download, Menu, PanelLeft, X } from 'lucide-react';
import type { StudioView } from '../types/instagram';

interface TopBarProps {
  activeView: StudioView;
  onSelectView: (view: StudioView) => void;
  selectedCount: number;
  activeJobCount: number;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  onAutoExport: () => void;
}

export function TopBar({
  activeView,
  onSelectView,
  selectedCount,
  activeJobCount,
  sidebarOpen,
  onToggleSidebar,
  onAutoExport,
}: TopBarProps) {
  const navItems: Array<{ id: StudioView; label: string }> = [
    { id: 'studio', label: 'Studio' },
    { id: 'vault', label: 'Cloud Vault' },
    { id: 'queue', label: activeJobCount > 0 ? `Queue (${activeJobCount})` : 'Queue' },
    { id: 'history', label: 'History' },
    { id: 'settings', label: 'Settings' },
  ];

  return (
    <header className="sticky top-0 z-40 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]/95 backdrop-blur-md">
      <div className="mx-auto flex h-14 max-w-[1600px] items-center justify-between gap-8 px-4 sm:px-6">
        {/* Zone 1: Single-line Brand Wordmark */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={onToggleSidebar}
            aria-label={sidebarOpen ? 'Hide sidebar' : 'Show sidebar'}
            title={sidebarOpen ? 'Hide sidebar' : 'Show sidebar'}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border-hairline)] text-[var(--text-secondary)] transition hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
          >
            {sidebarOpen ? <PanelLeft className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={() => onSelectView('studio')}
            className="whitespace-nowrap shrink-0 font-display text-base font-bold tracking-tight text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
          >
            Media<span className="accent-text">Bulk</span>Archiver
          </button>
        </div>

        {/* Zone 2: Concise single-line nav links */}
        <nav className="hidden items-center gap-6 md:flex" aria-label="Studio sections">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectView(item.id)}
              className={`whitespace-nowrap shrink-0 border-b-2 py-4 text-sm font-medium transition-colors ${
                activeView === item.id
                  ? 'border-[var(--accent)] text-[var(--text-primary)]'
                  : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>

        {/* Zone 3: Single primary action */}
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={selectedCount > 0 ? onAutoExport : () => onSelectView('queue')}
            className="accent-btn inline-flex items-center gap-2 whitespace-nowrap shrink-0 rounded-lg px-4 py-2 text-xs font-semibold"
          >
            <Download className="h-3.5 w-3.5" />
            <span>{selectedCount > 0 ? `Auto-Save ZIP (${selectedCount})` : 'Open Queue'}</span>
          </button>
        </div>
      </div>

      {/* Mobile compact view switcher */}
      <div className="flex items-center justify-around border-t border-[var(--border-hairline)] px-2 py-1 md:hidden">
        {navItems.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => onSelectView(item.id)}
            className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium ${
              activeView === item.id ? 'accent-soft-bg accent-text' : 'text-[var(--text-secondary)]'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>
    </header>
  );
}

export { X };
