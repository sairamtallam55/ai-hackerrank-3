export type DatasetNamespace = 'official' | 'dev_fixture';

export type UserRole = 'admin' | 'analyst' | 'reviewer' | 'viewer';

export type ObjectiveType =
  | 'cost_per_outcome'
  | 'net_value'
  | 'max_confirmed_outcomes'
  | string;

export type ConstraintOperator = '<=' | '>=' | '<' | '>' | '=' | string;

export const REQUIRED_CSV_COLUMNS = [
  'case_id',
  'campaign_id',
  'question',
  'as_of',
  'decision_deadline',
  'budget_usd',
  'objective',
  'success_event',
  'outcome_value_usd',
  'incentive_cost_usd',
  'secondary_metric',
  'secondary_operator',
  'secondary_limit_pct',
] as const;

export interface ParsedRequestStructure {
  geography: string[];
  audience: string[];
  attributionRules: string[];
  evidenceRequirements: string[];
  restrictions: string[];
  exceptions: string[];
  uncertaintyFlags: string[];
  requiredDecisionFormat: string;
  outcomeCategory: string;
  requiresFullBlocks: boolean;
  hasSharedBudgetCap: boolean;
  windowDays: number | null;
  asOfIso: string | null;
  deadlineIso: string | null;
  daysUntilDeadline: number | null;
}

export interface MarketingRequest {
  case_id: string;
  row_index: number;
  dataset_namespace: DatasetNamespace;
  campaign_id: string;
  question: string;
  as_of: string;
  decision_deadline: string;
  budget_usd: number | null;
  budget_raw: string;
  objective: ObjectiveType;
  success_event: string;
  outcome_value_usd: number | null;
  outcome_value_raw: string;
  incentive_cost_usd: number | null;
  incentive_cost_raw: string;
  secondary_metric: string;
  secondary_operator: ConstraintOperator;
  secondary_limit_pct: number | null;
  secondary_limit_raw: string;
  parsed: ParsedRequestStructure;
}

export interface IngestionReport {
  datasetNamespace: DatasetNamespace;
  fileName: string;
  ingestedAt: string;
  sha256: string;
  totalRowsRead: number;
  uniqueCaseIds: number;
  duplicateCaseIds: string[];
  uniqueCampaigns: number;
  campaignIds: string[];
  columnCount: number;
  columnsFound: string[];
  missingColumns: string[];
  extraColumns: string[];
  distinctSuccessEvents: string[];
  distinctSecondaryMetrics: string[];
  objectiveDistribution: Record<string, number>;
  secondaryOperatorDistribution: Record<string, number>;
  blankCounts: {
    budget_usd: number;
    outcome_value_usd: number;
    incentive_cost_usd: number;
    secondary_limit_pct: number;
    as_of: number;
    decision_deadline: number;
  };
  invalidDateRows: string[];
  truncatedQuestionCheckPassed: boolean;
  matchesOfficialProfile: {
    rows500: boolean;
    uniqueCases500: boolean;
    campaigns30: boolean;
    columns13: boolean;
    successEvents30: boolean;
    secondaryMetrics33: boolean;
    allVerified: boolean;
  };
  warnings: string[];
}

export interface CampaignSummary {
  campaign_id: string;
  dataset_namespace: DatasetNamespace;
  requestCount: number;
  totalBudgetUsd: number;
  avgBudgetUsd: number;
  objectives: Record<string, number>;
  successEvents: string[];
  secondaryMetrics: string[];
  earliestAsOf: string | null;
  latestDeadline: string | null;
  evidenceCount: number;
  decidedCount: number;
}

export interface EvidenceRecord {
  id: string;
  dataset_namespace: DatasetNamespace;
  title: string;
  fileName: string;
  fileType: 'csv' | 'json' | 'pdf' | 'markdown' | 'spreadsheet' | 'image' | 'video' | 'zip' | 'other';
  mimeType: string;
  byteSize: number;
  sha256: string;
  locationRef: string;
  relatedCampaignIds: string[];
  relatedCaseIds: string[];
  effectiveDate: string | null;
  version: string;
  confidence: 'high' | 'medium' | 'low' | 'unverified';
  conflictFlag: boolean;
  conflictNotes?: string;
  summary: string;
  rawTextExcerpt?: string;
  structuredData?: Record<string, unknown>;
  mediaMetadata?: {
    width?: number;
    height?: number;
    durationSec?: number;
    mimeType: string;
    geminiVisualAnalysis?: string;
  };
  uploadedAt: string;
}

export interface ConditionEntry {
  condition_id: string;
  dataset_namespace: DatasetNamespace;
  category:
    | 'objective'
    | 'secondary_metric'
    | 'success_event'
    | 'financial_rule'
    | 'missing_value_policy'
    | 'deadline_rule'
    | 'attribution_rule'
    | 'evidence_rule';
  description: string;
  source_file: string;
  source_location: string;
  related_case_ids: string[];
  relevant_metric: string;
  required_rule: string;
  implementation_status: 'implemented' | 'partial' | 'pending_specification';
  test_status: 'passed' | 'failed' | 'not_run' | 'blocked_missing_evidence';
  evidence_status: 'verified' | 'partial' | 'missing';
  unresolved_status: 'resolved' | 'requires_official_spec' | 'requires_evidence';
}

export interface OutcomeVerificationResult {
  successEvent: string;
  normalizedEventClass: string;
  rawEventsCount: number | null;
  eligibleConfirmedOutcomes: number | null;
  deduplicatedExcluded: number;
  limitExcluded: number;
  windowExcluded: number;
  unverifiedExcluded: number;
  rulesApplied: string[];
  evidenceBacked: boolean;
  notes: string[];
}

export interface FinancialCalculationResult {
  objective: ObjectiveType;
  budgetUsd: number | null;
  eligibleSpendUsd: number | null;
  unallocatedBudgetUsd: number | null;
  eligibleOutcomes: number | null;
  outcomeValueUsd: number | null;
  outcomeValueMissing: boolean;
  incentiveCostUsd: number | null;
  incentiveCostMissing: boolean;
  costPerOutcomeUsd: number | null;
  grossValueUsd: number | null;
  totalIncentiveCostUsd: number | null;
  netValueUsd: number | null;
  fullBlockSizeUsd: number | null;
  allocatedBlocks: number | null;
  missingValueSemanticsNote: string;
  formulaTrace: string[];
  deterministicStatus: 'computed' | 'incomplete_missing_financial_inputs' | 'incomplete_missing_evidence';
}

export interface SecondaryMetricEvaluation {
  metric: string;
  operator: ConstraintOperator;
  limitPct: number | null;
  numerator: number | null;
  denominator: number | null;
  denominatorBasis: string;
  unknownRecords: number;
  observedPct: number | null;
  bestCasePct: number | null;
  worstCasePct: number | null;
  additionalTolerableFailures: number | null;
  passed: boolean | null;
  status: 'pass' | 'fail' | 'uncertain_unknown_records' | 'missing_evidence';
  explanation: string;
}

export interface AttributionAnalysisResult {
  experimentFound: boolean;
  attributionModel: 'first_touch' | 'last_touch' | 'multi_touch' | 'ab_randomized' | 'observational_unknown';
  variantA?: { name: string; exposed: number; outcomes: number; ratePct: number };
  variantB?: { name: string; exposed: number; outcomes: number; ratePct: number };
  liftPct: number | null;
  pValue: number | null;
  statisticallySignificant: boolean | null;
  assignmentAuditPassed: boolean | null;
  confoundingFactors: string[];
  causalClaimLevel: 'demonstrated_causal' | 'reported_attribution' | 'correlation_only' | 'insufficient_data';
  summary: string;
}

export interface AgentEvent {
  eventId: string;
  runId: string;
  stepIndex: number;
  agentName:
    | 'Data Ingestion Agent'
    | 'Request Understanding Agent'
    | 'Evidence Retrieval Agent'
    | 'Historical Analysis Agent'
    | 'Outcome Verification Agent'
    | 'Financial Analysis Agent'
    | 'Budget Optimization Agent'
    | 'Creative Intelligence Agent'
    | 'Attribution Analysis Agent'
    | 'Constraint Validation Agent'
    | 'Decision Agent'
    | 'Independent Evaluation Agent';
  status: 'completed' | 'warning' | 'failed' | 'skipped';
  durationMs: number;
  toolInput: Record<string, unknown>;
  toolOutput: Record<string, unknown>;
  evidenceRefs: string[];
  summary: string;
  timestamp: string;
}

export interface CaseDecision {
  decisionId: string;
  case_id: string;
  campaign_id: string;
  runId: string;
  dataset_namespace: DatasetNamespace;
  recommendation: string;
  decisionStatus: 'verified' | 'uncertain_missing_evidence' | 'constraint_violated' | 'blocked';
  allocatedBudgetUsd: number | null;
  expectedOutcomes: number | null;
  computedCpoUsd: number | null;
  computedNetValueUsd: number | null;
  secondaryMetricValuePct: number | null;
  secondaryConstraintPassed: boolean | null;
  confidenceLevel: 'high' | 'medium' | 'low' | 'uncertain';
  citations: Array<{
    evidenceId: string;
    fileName: string;
    locationRef: string;
    confidence: string;
  }>;
  outcomeVerification: OutcomeVerificationResult;
  financialCalculation: FinancialCalculationResult;
  secondaryEvaluation: SecondaryMetricEvaluation;
  attributionAnalysis: AttributionAnalysisResult;
  rationale: string;
  geminiAssisted: boolean;
  modelUsed: string | null;
  updatedAt: string;
}

export interface EvaluationResult {
  case_id: string;
  dataset_namespace: DatasetNamespace;
  status:
    | 'passed'
    | 'failed'
    | 'partially_passed'
    | 'unresolved'
    | 'not_testable_missing_evidence';
  checks: {
    objectiveMatched: boolean;
    metricMatched: boolean;
    outcomeDefinitionMatched: boolean;
    denominatorValid: boolean;
    constraintDirectionValid: boolean;
    budgetWithinCap: boolean;
    financialMathDeterministic: boolean;
    evidenceLinked: boolean;
    dateHandlingValid: boolean;
    decisionSchemaValid: boolean;
  };
  scorePct: number;
  notes: string[];
  evaluatedAt: string;
}

export interface BatchJob {
  jobId: string;
  dataset_namespace: DatasetNamespace;
  status: 'queued' | 'running' | 'paused' | 'completed' | 'failed' | 'cancelled';
  totalCases: number;
  processedCases: number;
  succeededCases: number;
  failedCases: number;
  checkpointIndex: number;
  checkpointCaseId: string | null;
  concurrency: number;
  useGemini: boolean;
  startedAt: string;
  updatedAt: string;
  completedAt: string | null;
  errors: Array<{ case_id: string; message: string; timestamp: string }>;
}

export interface AuditRecord {
  id: string;
  actor: string;
  action: string;
  resourceType: string;
  resourceId: string;
  details: string;
  timestamp: string;
}

export interface InterruptionScenarioReport {
  id: number;
  title: string;
  category: 'browser_supported' | 'hybrid_partial' | 'native_ios_required';
  existingBehaviorBeforeFix: string;
  actualLimitation: string;
  rootCause: string;
  codeChanges: string;
  expectedBehaviorAfterFix: string;
  automatedTestResult: 'passed' | 'not_run' | 'not_applicable_documented' | 'native_device_required';
  physicalDeviceTestingRequired: string;
  canRunInBrowser: boolean;
}

export interface HealthResponse {
  status: 'healthy' | 'degraded';
  timestamp: string;
  uptimeSec: number;
  version: string;
  dependencies: {
    storage: { ok: boolean; engine: string; filePath: string; officialRows: number; devFixtureRows: number };
    gemini: { ok: boolean; configured: boolean; model: string };
    auth: { ok: boolean; adminConfigured: boolean; activeSessions: number };
  };
  officialMaterialsStatus: {
    marketingRequestsCsvLoaded: boolean;
    officialRowCount: number;
    problemStatementLoaded: boolean;
    evidenceFileCount: number;
  };
}
