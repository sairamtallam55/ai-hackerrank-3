import React, { Component, useCallback, useEffect, useState } from 'react';
import type {
  CampaignSummary,
  ConditionEntry,
  DatasetNamespace,
  EvidenceRecord,
  HealthResponse,
  IngestionReport,
} from './shared/types';
import { AuthModal } from './components/AuthModal';
import { SidebarNav, type ModuleId } from './components/SidebarNav';
import { TopBar } from './components/TopBar';
import { AgentWorkspace } from './components/modules/AgentWorkspace';
import { BudgetOptimizer } from './components/modules/BudgetOptimizer';
import { CampaignIntelligence } from './components/modules/CampaignIntelligence';
import { CaseCoverage } from './components/modules/CaseCoverage';
import { ConditionCoverage } from './components/modules/ConditionCoverage';
import { CreativeStudio } from './components/modules/CreativeStudio';
import { DataUploadCenter } from './components/modules/DataUploadCenter';
import { EvaluationCenter } from './components/modules/EvaluationCenter';
import { EvidenceExplorer } from './components/modules/EvidenceExplorer';
import { ExecutiveDashboard } from './components/modules/ExecutiveDashboard';
import { InterruptionTesting } from './components/modules/InterruptionTesting';
import { InterviewPrep } from './components/modules/InterviewPrep';
import { RequestCenter } from './components/modules/RequestCenter';
import { SubmissionCenter } from './components/modules/SubmissionCenter';
import { SystemHealth } from './components/modules/SystemHealth';
import { apiJson } from './lib/apiClient';
import {
  checkStaleReturn,
  loadAtomicDraft,
  saveAtomicDraft,
  touchLastActive,
} from './lib/resilience';

const VIEW_STATE_KEY = 'campaigniq_workspace_nav_state';

class AppErrorBoundary extends Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error.message || 'Unexpected application error.' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-slate-50 p-6">
          <div className="max-w-md rounded-xl bg-white border border-red-200 p-6 space-y-3">
            <h1 className="text-lg font-bold text-slate-900">Application Recovery Notice</h1>
            <p className="text-sm text-slate-700">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-slate-900 text-white"
            >
              Reload Workspace
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  role: string;
  expiresAt: string;
}

export default function App() {
  const savedNav = loadAtomicDraft<{ activeModule: ModuleId; namespace: DatasetNamespace }>(
    VIEW_STATE_KEY
  ).data;

  const [activeModule, setActiveModule] = useState<ModuleId>(savedNav?.activeModule ?? 'dashboard');
  const [namespace, setNamespace] = useState<DatasetNamespace>(savedNav?.namespace ?? 'official');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const [user, setUser] = useState<AuthUser | null>(null);
  const [adminConfigured, setAdminConfigured] = useState(false);
  const [lowPowerMode, setLowPowerMode] = useState(false);
  const [staleInfo, setStaleInfo] = useState<{ isStale: boolean; daysAway: number }>({
    isStale: false,
    daysAway: 0,
  });

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [report, setReport] = useState<IngestionReport | null>(null);
  const [campaigns, setCampaigns] = useState<CampaignSummary[]>([]);
  const [evidence, setEvidence] = useState<EvidenceRecord[]>([]);
  const [conditions, setConditions] = useState<ConditionEntry[]>([]);
  const [counts, setCounts] = useState({
    evidenceCount: 0,
    conditionCount: 0,
    decidedCount: 0,
    evaluatedCount: 0,
    problemStatementLoaded: false,
    problemStatementFileName: null as string | null,
  });
  const [loadingFixture, setLoadingFixture] = useState(false);
  const [globalError, setGlobalError] = useState<string | null>(null);

  // Persist last active screen & namespace atomically (Scenario 7 & 13)
  useEffect(() => {
    saveAtomicDraft(VIEW_STATE_KEY, { activeModule, namespace });
  }, [activeModule, namespace]);

  // Check 3-day stale return + Battery API low-power hint (Scenarios 11 & 13)
  useEffect(() => {
    const stale = checkStaleReturn();
    if (stale.isStale) {
      setStaleInfo(stale);
    } else {
      touchLastActive();
    }

    const navWithBattery = navigator as Navigator & {
      getBattery?: () => Promise<{ level: number; charging: boolean }>;
    };
    if (typeof navWithBattery.getBattery === 'function') {
      navWithBattery
        .getBattery()
        .then((bat) => {
          if (!bat.charging && bat.level <= 0.2) {
            setLowPowerMode(true);
          }
        })
        .catch(() => {});
    }
  }, []);

  const refreshHealth = useCallback(async () => {
    try {
      const h = await apiJson<HealthResponse>('/api/v1/health');
      setHealth(h);
      setGlobalError(null);
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Unable to reach backend API.');
    }
  }, []);

  const refreshAuth = useCallback(async () => {
    try {
      const res = await apiJson<{
        adminConfigured: boolean;
        authenticated: boolean;
        user: AuthUser | null;
      }>('/api/v1/auth/status');
      setAdminConfigured(res.adminConfigured);
      setUser(res.user);
    } catch {
      // handled by health
    }
  }, []);

  const refreshWorkspaceData = useCallback(async () => {
    try {
      const [repRes, cmpRes, evRes, condRes] = await Promise.all([
        apiJson<{
          report: IngestionReport | null;
          problemStatementLoaded: boolean;
          problemStatementFileName: string | null;
          evidenceCount: number;
          conditionCount: number;
          decidedCount: number;
          evaluatedCount: number;
        }>(`/api/v1/datasets/report?namespace=${namespace}`),
        apiJson<{ campaigns: CampaignSummary[] }>(`/api/v1/campaigns?namespace=${namespace}`),
        apiJson<{ evidence: EvidenceRecord[] }>(`/api/v1/evidence?namespace=${namespace}`),
        apiJson<{ conditions: ConditionEntry[] }>(`/api/v1/conditions?namespace=${namespace}`),
      ]);

      setReport(repRes.report);
      setCounts({
        evidenceCount: repRes.evidenceCount,
        conditionCount: repRes.conditionCount,
        decidedCount: repRes.decidedCount,
        evaluatedCount: repRes.evaluatedCount,
        problemStatementLoaded: repRes.problemStatementLoaded,
        problemStatementFileName: repRes.problemStatementFileName,
      });
      setCampaigns(cmpRes.campaigns);
      setEvidence(evRes.evidence);
      setConditions(condRes.conditions);
      setGlobalError(null);
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Failed to synchronize workspace data.');
    }
  }, [namespace]);

  const refreshAll = useCallback(async () => {
    await Promise.all([refreshHealth(), refreshWorkspaceData()]);
  }, [refreshHealth, refreshWorkspaceData]);

  useEffect(() => {
    void refreshAuth();
  }, [refreshAuth]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  const handleLoadDevFixture = async () => {
    setLoadingFixture(true);
    try {
      await apiJson('/api/v1/datasets/load-dev-fixture', { method: 'POST' });
      setNamespace('dev_fixture');
      await refreshHealth();
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Failed to load development fixture.');
    } finally {
      setLoadingFixture(false);
    }
  };

  const handleConfirmFreshSession = async () => {
    touchLastActive();
    setStaleInfo({ isStale: false, daysAway: 0 });
    await refreshAuth();
    await refreshAll();
  };

  return (
    <AppErrorBoundary>
      <div className="min-h-screen flex bg-slate-50 text-slate-900">
        <SidebarNav
          activeModule={activeModule}
          onSelect={setActiveModule}
          namespace={namespace}
          onChangeNamespace={setNamespace}
          officialCount={health?.dependencies.storage.officialRows ?? 0}
          devCount={health?.dependencies.storage.devFixtureRows ?? 0}
          mobileOpen={mobileNavOpen}
          onCloseMobile={() => setMobileNavOpen(false)}
        />

        <div className="flex-1 min-w-0 flex flex-col">
          <TopBar
            activeModule={activeModule}
            namespace={namespace}
            user={user}
            onOpenMobileNav={() => setMobileNavOpen(true)}
            onSelectModule={setActiveModule}
            onOpenAuth={() => setAuthModalOpen(true)}
          />

          <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1380px] w-full mx-auto space-y-6">
            {/* Scenario 13: 3-Day Return Revalidation Banner */}
            {staleInfo.isStale && (
              <div
                role="alert"
                className="rounded-xl border border-amber-300 bg-amber-50 px-5 py-4 flex flex-wrap items-center justify-between gap-4"
              >
                <div className="text-xs text-amber-950 space-y-0.5">
                  <p className="font-bold">
                    Session Returned After {staleInfo.daysAway} Days — Revalidation Recommended
                  </p>
                  <p>
                    Your last valid screen was restored. Please refresh server datasets and re-confirm authentication before running sensitive batch or submission actions.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleConfirmFreshSession()}
                  className="px-4 py-2 text-xs font-semibold rounded-lg bg-amber-900 text-white hover:bg-amber-800 whitespace-nowrap"
                >
                  Refresh & Revalidate
                </button>
              </div>
            )}

            {globalError && (
              <div
                role="alert"
                className="rounded-xl border border-red-200 bg-red-50 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-sm text-red-900"
              >
                <span>{globalError}</span>
                <button
                  type="button"
                  onClick={() => void refreshAll()}
                  className="px-3 py-1.5 text-xs font-semibold rounded-md bg-white border border-red-300 text-red-800 hover:bg-red-100"
                >
                  Retry
                </button>
              </div>
            )}

            {activeModule === 'dashboard' && (
              <ExecutiveDashboard
                namespace={namespace}
                report={report}
                campaigns={campaigns}
                health={health}
                counts={counts}
                lowPowerMode={lowPowerMode}
                onNavigate={setActiveModule}
                onLoadDevFixture={handleLoadDevFixture}
                loadingFixture={loadingFixture}
              />
            )}

            {activeModule === 'upload' && (
              <DataUploadCenter
                namespace={namespace}
                report={report}
                problemStatementFileName={counts.problemStatementFileName}
                evidenceCount={counts.evidenceCount}
                onRefreshAll={refreshAll}
                onSwitchNamespace={setNamespace}
              />
            )}

            {activeModule === 'requests' && (
              <RequestCenter
                namespace={namespace}
                campaignIds={campaigns.map((c) => c.campaign_id)}
                onDataUpdated={refreshAll}
              />
            )}

            {activeModule === 'campaigns' && <CampaignIntelligence campaigns={campaigns} />}

            {activeModule === 'budget' && <BudgetOptimizer />}

            {activeModule === 'creative' && (
              <CreativeStudio
                namespace={namespace}
                evidence={evidence}
                onRefresh={refreshAll}
              />
            )}

            {activeModule === 'evidence' && <EvidenceExplorer evidence={evidence} />}

            {activeModule === 'agents' && (
              <AgentWorkspace
                namespace={namespace}
                totalRequests={report?.totalRowsRead ?? 0}
                lowPowerMode={lowPowerMode}
                onRefreshAll={refreshAll}
              />
            )}

            {activeModule === 'evaluation' && (
              <EvaluationCenter namespace={namespace} onRefreshAll={refreshAll} />
            )}

            {activeModule === 'conditions' && <ConditionCoverage conditions={conditions} />}

            {activeModule === 'case_coverage' && <CaseCoverage namespace={namespace} />}

            {activeModule === 'submission' && <SubmissionCenter namespace={namespace} />}

            {activeModule === 'interview' && (
              <InterviewPrep
                report={report}
                conditions={conditions}
                decidedCount={counts.decidedCount}
                evidenceCount={counts.evidenceCount}
              />
            )}

            {activeModule === 'health' && (
              <SystemHealth
                namespace={namespace}
                health={health}
                onRefreshHealth={refreshHealth}
              />
            )}

            {activeModule === 'interruption' && (
              <InterruptionTesting
                lowPowerMode={lowPowerMode}
                onToggleLowPower={setLowPowerMode}
                onTriggerStaleBanner={() => setStaleInfo({ isStale: true, daysAway: 4 })}
              />
            )}
          </main>
        </div>

        <AuthModal
          open={authModalOpen}
          onClose={() => setAuthModalOpen(false)}
          user={user}
          adminConfigured={adminConfigured}
          onAuthChange={(nextUser, nextAdminConfigured) => {
            setUser(nextUser);
            setAdminConfigured(nextAdminConfigured);
          }}
        />
      </div>
    </AppErrorBoundary>
  );
}
