import React from 'react';
import {
  Activity,
  BarChart3,
  Bot,
  Briefcase,
  CheckCircle2,
  ClipboardCheck,
  Database,
  FileSearch,
  FolderUp,
  Layers,
  MessageSquare,
  PackageCheck,
  ShieldAlert,
  Sliders,
  Sparkles,
  X,
} from 'lucide-react';
import type { DatasetNamespace } from '../shared/types';

export type ModuleId =
  | 'dashboard'
  | 'requests'
  | 'campaigns'
  | 'budget'
  | 'creative'
  | 'evidence'
  | 'agents'
  | 'evaluation'
  | 'conditions'
  | 'case_coverage'
  | 'upload'
  | 'submission'
  | 'interview'
  | 'health'
  | 'interruption';

export interface NavModuleItem {
  id: ModuleId;
  label: string;
  section: string;
  icon: React.ComponentType<{ className?: string }>;
}

export const NAV_MODULES: NavModuleItem[] = [
  { id: 'dashboard', label: 'Executive Dashboard', section: 'Overview & Data', icon: BarChart3 },
  { id: 'upload', label: 'Data Upload Center', section: 'Overview & Data', icon: FolderUp },
  { id: 'requests', label: 'Marketing Requests', section: 'Overview & Data', icon: Database },
  { id: 'campaigns', label: 'Campaign Intelligence', section: 'Intelligence Engines', icon: Briefcase },
  { id: 'budget', label: 'Budget Optimizer', section: 'Intelligence Engines', icon: Sliders },
  { id: 'creative', label: 'Creative Studio', section: 'Intelligence Engines', icon: Sparkles },
  { id: 'evidence', label: 'Evidence Explorer', section: 'Intelligence Engines', icon: FileSearch },
  { id: 'agents', label: 'AI Agent Workspace', section: 'Agents & Evaluation', icon: Bot },
  { id: 'evaluation', label: 'Evaluation Center', section: 'Agents & Evaluation', icon: CheckCircle2 },
  { id: 'conditions', label: 'Condition Coverage', section: 'Agents & Evaluation', icon: ClipboardCheck },
  { id: 'case_coverage', label: 'Case Coverage', section: 'Agents & Evaluation', icon: Layers },
  { id: 'submission', label: 'Submission Center', section: 'Operations & Resilience', icon: PackageCheck },
  { id: 'interview', label: 'AI Interview Prep', section: 'Operations & Resilience', icon: MessageSquare },
  { id: 'health', label: 'System Health', section: 'Operations & Resilience', icon: Activity },
  { id: 'interruption', label: 'Interruption Testing', section: 'Operations & Resilience', icon: ShieldAlert },
];

interface SidebarNavProps {
  activeModule: ModuleId;
  onSelect: (id: ModuleId) => void;
  namespace: DatasetNamespace;
  onChangeNamespace: (ns: DatasetNamespace) => void;
  officialCount: number;
  devCount: number;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export function SidebarNav({
  activeModule,
  onSelect,
  namespace,
  onChangeNamespace,
  officialCount,
  devCount,
  mobileOpen,
  onCloseMobile,
}: SidebarNavProps) {
  const sections = Array.from(new Set(NAV_MODULES.map((m) => m.section)));

  const content = (
    <div className="flex h-full flex-col bg-white border-r border-slate-200">
      <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
        <span className="font-display text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
          CampaignIQ AI
        </span>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation menu"
          className="lg:hidden p-2 rounded-md text-slate-600 hover:bg-slate-100"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Namespace switcher: strictly isolates Official CSV vs Dev Validation Fixture */}
      <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70">
        <p className="text-xs font-medium text-slate-600 mb-2">Active Dataset Workspace</p>
        <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-200/70 p-1" role="group" aria-label="Dataset namespace selector">
          <button
            type="button"
            onClick={() => onChangeNamespace('official')}
            className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              namespace === 'official'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Official ({officialCount})
          </button>
          <button
            type="button"
            onClick={() => onChangeNamespace('dev_fixture')}
            className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              namespace === 'dev_fixture'
                ? 'bg-white text-amber-800 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Dev Fixture ({devCount})
          </button>
        </div>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5" aria-label="Primary modules">
        {sections.map((section) => (
          <div key={section}>
            <p className="px-2.5 mb-1.5 text-xs font-medium text-slate-500">{section}</p>
            <ul className="space-y-0.5">
              {NAV_MODULES.filter((m) => m.section === section).map((item) => {
                const Icon = item.icon;
                const active = activeModule === item.id;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => {
                        onSelect(item.id);
                        onCloseMobile();
                      }}
                      aria-current={active ? 'page' : undefined}
                      className={`w-full flex items-center gap-2.5 px-2.5 py-2 text-sm rounded-lg transition-colors text-left whitespace-nowrap ${
                        active
                          ? 'bg-blue-50 text-blue-700 font-semibold'
                          : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900 font-medium'
                      }`}
                    >
                      <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-blue-700' : 'text-slate-400'}`} />
                      <span className="truncate">{item.label}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block w-64 shrink-0 h-screen sticky top-0">{content}</aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-72 max-w-[85vw] h-full shadow-xl">{content}</div>
          <button
            type="button"
            aria-label="Close navigation backdrop"
            className="flex-1 bg-slate-900/40"
            onClick={onCloseMobile}
          />
        </div>
      )}
    </>
  );
}
