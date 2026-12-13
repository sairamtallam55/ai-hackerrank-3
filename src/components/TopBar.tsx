import React from 'react';
import { Menu } from 'lucide-react';
import type { DatasetNamespace } from '../shared/types';
import { NAV_MODULES, type ModuleId } from './SidebarNav';

interface TopBarProps {
  activeModule: ModuleId;
  namespace: DatasetNamespace;
  user: { email: string; displayName: string; role: string } | null;
  onOpenMobileNav: () => void;
  onSelectModule: (id: ModuleId) => void;
  onOpenAuth: () => void;
}

export function TopBar({
  activeModule,
  namespace,
  user,
  onOpenMobileNav,
  onSelectModule,
  onOpenAuth,
}: TopBarProps) {
  const current = NAV_MODULES.find((m) => m.id === activeModule);

  return (
    <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-xs border-b border-slate-200 px-4 sm:px-6 py-3">
      <div className="flex items-center justify-between gap-3 sm:gap-6">
        {/* Zone 1: Mobile toggle + Contextual Breadcrumb */}
        <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1 overflow-hidden">
          <button
            type="button"
            onClick={onOpenMobileNav}
            aria-label="Open navigation menu"
            className="lg:hidden p-2 -ml-2 rounded-md text-slate-700 hover:bg-slate-100 shrink-0"
          >
            <Menu className="h-5 w-5" />
          </button>
          <div className="flex items-center gap-2 text-sm min-w-0 overflow-hidden">
            <span className="hidden sm:inline font-semibold text-slate-900 whitespace-nowrap shrink-0">
              {current?.section ?? 'Workspace'}
            </span>
            <span aria-hidden="true" className="hidden sm:inline text-slate-400 shrink-0">/</span>
            <span className="font-semibold sm:font-normal text-slate-900 sm:text-slate-600 truncate">
              {current?.label ?? 'Dashboard'}
            </span>
            {namespace === 'dev_fixture' && (
              <>
                <span aria-hidden="true" className="hidden sm:inline text-slate-400 shrink-0">·</span>
                <span className="hidden sm:inline text-xs font-medium text-amber-700 whitespace-nowrap shrink-0">
                  Non-Official Dev Fixture
                </span>
              </>
            )}
          </div>
        </div>

        {/* Zone 2: Concise single-line quick navigation */}
        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 shrink-0" aria-label="Quick navigation">
          <button
            type="button"
            onClick={() => onSelectModule('upload')}
            className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
          >
            Upload Data
          </button>
          <button
            type="button"
            onClick={() => onSelectModule('agents')}
            className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
          >
            Agent Pipeline
          </button>
          <button
            type="button"
            onClick={() => onSelectModule('evaluation')}
            className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
          >
            Evaluation
          </button>
          <button
            type="button"
            onClick={() => onSelectModule('submission')}
            className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
          >
            Submission
          </button>
        </nav>

        {/* Zone 3: Single primary action */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={onOpenAuth}
            className="px-3.5 sm:px-4 py-2 text-xs font-semibold rounded-lg bg-slate-900 text-white hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 max-w-[140px] sm:max-w-none truncate"
          >
            {user ? `${user.displayName} (${user.role})` : 'Sign In'}
          </button>
        </div>
      </div>
    </header>
  );
}
