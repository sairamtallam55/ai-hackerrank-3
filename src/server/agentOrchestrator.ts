import crypto from 'node:crypto';
import type {
  AgentEvent,
  BatchJob,
  CaseDecision,
  DatasetNamespace,
  EvidenceRecord,
  MarketingRequest,
} from '../shared/types.ts';
import { analyzeAttributionFromEvidence } from '../engine/attributionEngine.ts';
import { evaluateDecisionIndependent } from '../engine/evaluationEngine.ts';
import {
  computeFinancialsDeterministic,
  extractFinancialInputsFromEvidence,
} from '../engine/financialEngine.ts';
import { verifyOutcomesFromEvidence } from '../engine/outcomeVerification.ts';
import { evaluateSecondaryFromEvidence } from '../engine/secondaryMetricEngine.ts';
import {
  GEMINI_MODEL,
  isGeminiConfigured,
  synthesizeCaseDecisionWithGemini,
} from './geminiService.ts';
import { store } from './store.ts';

const activeBatchControllers = new Map<string, { paused: boolean; cancelled: boolean }>();

function makeEvent(
  runId: string,
  stepIndex: number,
  agentName: AgentEvent['agentName'],
  status: AgentEvent['status'],
  durationMs: number,
  toolInput: Record<string, unknown>,
  toolOutput: Record<string, unknown>,
  evidenceRefs: string[],
  summary: string
): AgentEvent {
  return {
    eventId: `evt-${crypto.randomUUID().slice(0, 12)}`,
    runId,
    stepIndex,
    agentName,
    status,
    durationMs,
    toolInput,
    toolOutput,
    evidenceRefs,
    summary,
    timestamp: new Date().toISOString(),
  };
}

function buildDeterministicRecommendation(params: {
  request: MarketingRequest;
  evidence: EvidenceRecord[];
  outcomeCount: number | null;
  cpo: number | null;
  netValue: number | null;
  secondaryPassed: boolean | null;
  secondaryStatus: string;
  allocatedBudget: number | null;
}): {
  recommendation: string;
  decisionStatus: CaseDecision['decisionStatus'];
  confidenceLevel: CaseDecision['confidenceLevel'];
  rationale: string;
} {
  const {
    request,
    evidence,
    outcomeCount,
    cpo,
    netValue,
    secondaryPassed,
    secondaryStatus,
    allocatedBudget,
  } = params;

  if (evidence.length === 0 || outcomeCount === null) {
    return {
      recommendation: `HOLD / UNRESOLVED (${request.case_id}): Required campaign evidence for "${request.success_event}" is missing. Upload supporting records before finalizing budget allocation.`,
      decisionStatus: 'uncertain_missing_evidence',
      confidenceLevel: 'uncertain',
      rationale: `Deterministic engines verified request schema (${request.objective}, ${request.secondary_metric} ${request.secondary_operator} ${request.secondary_limit_pct}%), but zero uploaded evidence records substantiate confirmed outcomes or eligible spend for ${request.campaign_id}.`,
    };
  }

  if (secondaryPassed === false) {
    return {
      recommendation: `DO NOT SCALE / REJECT (${request.case_id}): Secondary guardrail ${request.secondary_metric} ${request.secondary_operator} ${request.secondary_limit_pct}% is violated.`,
      decisionStatus: 'constraint_violated',
      confidenceLevel: 'high',
      rationale: `Deterministic evaluation found secondary constraint failure despite ${outcomeCount} confirmed outcomes. Campaign requires remediation before additional spend.`,
    };
  }

  if (secondaryStatus === 'uncertain_unknown_records') {
    return {
      recommendation: `CONDITIONAL HOLD (${request.case_id}): Unknown records in ${request.secondary_metric} create bounds straddling ${request.secondary_operator} ${request.secondary_limit_pct}%. Resolve pending audit records before committing full budget.`,
      decisionStatus: 'uncertain_missing_evidence',
      confidenceLevel: 'low',
      rationale: `Unknown records are preserved rather than zeroed; worst-case bound breaches ${request.secondary_limit_pct}%.`,
    };
  }

  if (request.objective === 'net_value' && netValue === null) {
    return {
      recommendation: `HOLD FOR FINANCIAL TERMS (${request.case_id}): Missing outcome_value_usd or incentive_cost_usd prevents deterministic net_value confirmation.`,
      decisionStatus: 'uncertain_missing_evidence',
      confidenceLevel: 'low',
      rationale: `Blank financial cells were preserved as null per data-integrity rules and were not supplied by linked agreements.`,
    };
  }

  if (request.objective === 'net_value' && netValue !== null && netValue <= 0) {
    return {
      recommendation: `REJECT / PAUSE (${request.case_id}): Deterministic net value is non-positive ($${netValue.toFixed(2)}).`,
      decisionStatus: 'blocked',
      confidenceLevel: 'high',
      rationale: `Computed net value of $${netValue.toFixed(2)} on $${allocatedBudget ?? 0} spend fails positive net-value requirement.`,
    };
  }

  const metricDetail =
    request.objective === 'cost_per_outcome' && cpo !== null
      ? `CPO $${cpo.toFixed(2)} across ${outcomeCount} confirmed outcomes`
      : request.objective === 'net_value' && netValue !== null
        ? `Net Value $${netValue.toFixed(2)} across ${outcomeCount} confirmed outcomes`
        : `${outcomeCount} confirmed ${request.success_event}`;

  return {
    recommendation: `APPROVE ALLOCATION (${request.case_id}): Allocate $${(allocatedBudget ?? request.budget_usd ?? 0).toLocaleString()} for ${request.campaign_id} — ${metricDetail}; secondary constraint passed.`,
    decisionStatus: 'verified',
    confidenceLevel: evidence.some((e) => e.conflictFlag) ? 'medium' : 'high',
    rationale: `Deterministic verification confirmed ${metricDetail}, satisfied ${request.secondary_metric} ${request.secondary_operator} ${request.secondary_limit_pct}%, and linked ${evidence.length} source evidence record(s).`,
  };
}

/**
 * Executes the full 12-agent modular decision pipeline for a single case_id.
 * All financial and constraint math is executed deterministically in TypeScript;
 * Gemini ('gemini-4-hydrogen') optionally enriches structured synthesis without overriding numbers.
 */
export async function executeAgentPipelineForCase(params: {
  namespace: DatasetNamespace;
  caseId: string;
  useGemini: boolean;
  actor: string;
}): Promise<{ decision: CaseDecision; events: AgentEvent[]; geminiError?: string }> {
  const { namespace, caseId, useGemini, actor } = params;
  const nsData = store.getNamespace(namespace);
  const request = nsData.requests.find((r) => r.case_id === caseId);
  if (!request) {
    throw new Error(`Case ${caseId} not found in namespace "${namespace}".`);
  }

  const runId = `run-${crypto.randomUUID().slice(0, 12)}`;
  const events: AgentEvent[] = [];

  // 1. Data Ingestion Agent
  const t1 = Date.now();
  events.push(
    makeEvent(
      runId,
      1,
      'Data Ingestion Agent',
      'completed',
      Date.now() - t1,
      { case_id: request.case_id, row_index: request.row_index },
      {
        budget_raw: request.budget_raw,
        outcome_value_raw: request.outcome_value_raw || '(blank -> null)',
        incentive_cost_raw: request.incentive_cost_raw || '(blank -> null)',
      },
      [nsData.ingestionReport?.fileName ?? 'uploaded_csv'],
      `Validated source row #${request.row_index} for ${request.case_id} preserving blank cells.`
    )
  );

  // 2. Request Understanding Agent
  const t2 = Date.now();
  events.push(
    makeEvent(
      runId,
      2,
      'Request Understanding Agent',
      'completed',
      Date.now() - t2,
      { questionLength: request.question.length, objective: request.objective },
      {
        requiredDecisionFormat: request.parsed.requiredDecisionFormat,
        outcomeCategory: request.parsed.outcomeCategory,
        requiresFullBlocks: request.parsed.requiresFullBlocks,
        daysUntilDeadline: request.parsed.daysUntilDeadline,
        restrictions: request.parsed.restrictions,
      },
      [],
      `Extracted structured intent: ${request.objective} (${request.parsed.requiredDecisionFormat}), deadline delta ${request.parsed.daysUntilDeadline ?? 'N/A'}d.`
    )
  );

  // 3. Evidence Retrieval Agent
  const t3 = Date.now();
  const linkedEvidence = nsData.evidence.filter(
    (ev) =>
      ev.relatedCaseIds.includes(request.case_id) ||
      ev.relatedCampaignIds.includes(request.campaign_id)
  );
  const evidenceRefs = linkedEvidence.map((e) => `${e.fileName}#${e.locationRef}`);
  events.push(
    makeEvent(
      runId,
      3,
      'Evidence Retrieval Agent',
      linkedEvidence.length > 0 ? 'completed' : 'warning',
      Date.now() - t3,
      { case_id: request.case_id, campaign_id: request.campaign_id },
      {
        matchedRecords: linkedEvidence.length,
        conflictsDetected: linkedEvidence.filter((e) => e.conflictFlag).length,
      },
      evidenceRefs,
      linkedEvidence.length > 0
        ? `Retrieved ${linkedEvidence.length} supporting evidence record(s) for ${request.campaign_id}.`
        : `No evidence records matched ${request.case_id} or ${request.campaign_id}.`
    )
  );

  // 4. Historical Analysis Agent
  const t4 = Date.now();
  const siblingCases = nsData.requests.filter(
    (r) => r.campaign_id === request.campaign_id && r.case_id !== request.case_id
  );
  const avgCampaignBudget =
    siblingCases.length > 0
      ? Math.round(
          (siblingCases.reduce((s, r) => s + (r.budget_usd ?? 0), 0) / siblingCases.length) * 100
        ) / 100
      : request.budget_usd;
  events.push(
    makeEvent(
      runId,
      4,
      'Historical Analysis Agent',
      'completed',
      Date.now() - t4,
      { campaign_id: request.campaign_id },
      { siblingCaseCount: siblingCases.length, avgCampaignBudgetUsd: avgCampaignBudget },
      [],
      `Benchmarked against ${siblingCases.length} sibling request(s) in ${request.campaign_id}.`
    )
  );

  // 5. Outcome Verification Agent
  const t5 = Date.now();
  const outcomeVerification = verifyOutcomesFromEvidence(request, linkedEvidence);
  events.push(
    makeEvent(
      runId,
      5,
      'Outcome Verification Agent',
      outcomeVerification.evidenceBacked ? 'completed' : 'warning',
      Date.now() - t5,
      { success_event: request.success_event },
      {
        normalizedClass: outcomeVerification.normalizedEventClass,
        eligibleConfirmedOutcomes: outcomeVerification.eligibleConfirmedOutcomes,
        excludedTotal:
          outcomeVerification.deduplicatedExcluded +
          outcomeVerification.limitExcluded +
          outcomeVerification.windowExcluded +
          outcomeVerification.unverifiedExcluded,
      },
      evidenceRefs,
      outcomeVerification.notes[0]
    )
  );

  // 6. Financial Analysis Agent (Deterministic)
  const t6 = Date.now();
  const finInputs = extractFinancialInputsFromEvidence(linkedEvidence);
  const financialCalculation = computeFinancialsDeterministic(
    request,
    outcomeVerification,
    finInputs
  );
  events.push(
    makeEvent(
      runId,
      6,
      'Financial Analysis Agent',
      financialCalculation.deterministicStatus === 'computed' ? 'completed' : 'warning',
      Date.now() - t6,
      { objective: request.objective, budget_usd: request.budget_usd },
      {
        deterministicStatus: financialCalculation.deterministicStatus,
        costPerOutcomeUsd: financialCalculation.costPerOutcomeUsd,
        netValueUsd: financialCalculation.netValueUsd,
        eligibleSpendUsd: financialCalculation.eligibleSpendUsd,
      },
      evidenceRefs,
      financialCalculation.formulaTrace[0] ?? financialCalculation.missingValueSemanticsNote
    )
  );

  // 7. Budget Optimization Agent
  const t7 = Date.now();
  const allocatedBudgetUsd =
    financialCalculation.eligibleSpendUsd ??
    (request.budget_usd !== null && financialCalculation.fullBlockSizeUsd
      ? Math.floor(request.budget_usd / financialCalculation.fullBlockSizeUsd) *
        financialCalculation.fullBlockSizeUsd
      : request.budget_usd);
  events.push(
    makeEvent(
      runId,
      7,
      'Budget Optimization Agent',
      'completed',
      Date.now() - t7,
      { budgetCapUsd: request.budget_usd, requiresFullBlocks: request.parsed.requiresFullBlocks },
      {
        allocatedBudgetUsd,
        unallocatedBudgetUsd: financialCalculation.unallocatedBudgetUsd,
        allocatedBlocks: financialCalculation.allocatedBlocks,
      },
      [],
      `Computed cap-compliant allocation: $${allocatedBudgetUsd ?? 'N/A'} (unallocated: $${financialCalculation.unallocatedBudgetUsd ?? 0}).`
    )
  );

  // 8. Creative Intelligence Agent
  const t8 = Date.now();
  const mediaEvidence = linkedEvidence.filter(
    (e) => e.fileType === 'image' || e.fileType === 'video'
  );
  events.push(
    makeEvent(
      runId,
      8,
      'Creative Intelligence Agent',
      mediaEvidence.length > 0 ? 'completed' : 'skipped',
      Date.now() - t8,
      { mediaAssetsFound: mediaEvidence.length },
      {
        assets: mediaEvidence.map((m) => ({
          fileName: m.fileName,
          hasGeminiAnalysis: Boolean(m.mediaMetadata?.geminiVisualAnalysis),
        })),
      },
      mediaEvidence.map((m) => m.fileName),
      mediaEvidence.length > 0
        ? `Inspected ${mediaEvidence.length} media creative asset(s).`
        : 'No image/video assets uploaded for this campaign; no creative claims fabricated.'
    )
  );

  // 9. Attribution Analysis Agent
  const t9 = Date.now();
  const attributionAnalysis = analyzeAttributionFromEvidence(request, linkedEvidence);
  events.push(
    makeEvent(
      runId,
      9,
      'Attribution Analysis Agent',
      attributionAnalysis.experimentFound ? 'completed' : 'warning',
      Date.now() - t9,
      { attributionRules: request.parsed.attributionRules },
      {
        causalClaimLevel: attributionAnalysis.causalClaimLevel,
        liftPct: attributionAnalysis.liftPct,
        pValue: attributionAnalysis.pValue,
        assignmentAuditPassed: attributionAnalysis.assignmentAuditPassed,
      },
      evidenceRefs,
      attributionAnalysis.summary
    )
  );

  // 10. Constraint Validation Agent
  const t10 = Date.now();
  const secondaryEvaluation = evaluateSecondaryFromEvidence(request, linkedEvidence);
  events.push(
    makeEvent(
      runId,
      10,
      'Constraint Validation Agent',
      secondaryEvaluation.status === 'pass'
        ? 'completed'
        : secondaryEvaluation.status === 'fail'
          ? 'failed'
          : 'warning',
      Date.now() - t10,
      {
        metric: request.secondary_metric,
        operator: request.secondary_operator,
        limitPct: request.secondary_limit_pct,
      },
      {
        observedPct: secondaryEvaluation.observedPct,
        bestCasePct: secondaryEvaluation.bestCasePct,
        worstCasePct: secondaryEvaluation.worstCasePct,
        passed: secondaryEvaluation.passed,
        status: secondaryEvaluation.status,
      },
      evidenceRefs,
      secondaryEvaluation.explanation
    )
  );

  // 11. Decision Agent (Deterministic baseline + optional Gemini synthesis)
  const t11 = Date.now();
  const deterministicBase = buildDeterministicRecommendation({
    request,
    evidence: linkedEvidence,
    outcomeCount: outcomeVerification.eligibleConfirmedOutcomes,
    cpo: financialCalculation.costPerOutcomeUsd,
    netValue: financialCalculation.netValueUsd,
    secondaryPassed: secondaryEvaluation.passed,
    secondaryStatus: secondaryEvaluation.status,
    allocatedBudget: allocatedBudgetUsd,
  });

  let finalRecommendation = deterministicBase.recommendation;
  let finalRationale = deterministicBase.rationale;
  let finalConfidence = deterministicBase.confidenceLevel;
  let geminiAssisted = false;
  let modelUsed: string | null = null;
  let geminiError: string | undefined;

  if (useGemini && isGeminiConfigured()) {
    try {
      const synth = await synthesizeCaseDecisionWithGemini({
        request,
        outcome: outcomeVerification,
        financial: financialCalculation,
        secondary: secondaryEvaluation,
        attribution: attributionAnalysis,
        evidence: linkedEvidence,
      });
      finalRecommendation = synth.recommendation;
      finalRationale = synth.rationale;
      finalConfidence = synth.confidenceLevel;
      geminiAssisted = true;
      modelUsed = GEMINI_MODEL;
    } catch (err) {
      geminiError = err instanceof Error ? err.message : String(err);
    }
  } else if (useGemini && !isGeminiConfigured()) {
    geminiError = 'GEMINI_API_KEY not configured on server; deterministic decision generated.';
  }

  events.push(
    makeEvent(
      runId,
      11,
      'Decision Agent',
      geminiError ? 'warning' : 'completed',
      Date.now() - t11,
      { useGemini, deterministicStatus: deterministicBase.decisionStatus },
      {
        geminiAssisted,
        modelUsed,
        decisionStatus: deterministicBase.decisionStatus,
        confidenceLevel: finalConfidence,
        geminiError,
      },
      evidenceRefs,
      geminiAssisted
        ? `Synthesized evidence-grounded decision with ${GEMINI_MODEL} over deterministic math.`
        : `Produced deterministic decision (${geminiError ?? 'Gemini synthesis disabled'}).`
    )
  );

  const decision: CaseDecision = {
    decisionId: `dec-${crypto.randomUUID().slice(0, 12)}`,
    case_id: request.case_id,
    campaign_id: request.campaign_id,
    runId,
    dataset_namespace: namespace,
    recommendation: finalRecommendation,
    decisionStatus: deterministicBase.decisionStatus,
    allocatedBudgetUsd,
    expectedOutcomes: outcomeVerification.eligibleConfirmedOutcomes,
    computedCpoUsd: financialCalculation.costPerOutcomeUsd,
    computedNetValueUsd: financialCalculation.netValueUsd,
    secondaryMetricValuePct: secondaryEvaluation.observedPct,
    secondaryConstraintPassed: secondaryEvaluation.passed,
    confidenceLevel: finalConfidence,
    citations: linkedEvidence.map((e) => ({
      evidenceId: e.id,
      fileName: e.fileName,
      locationRef: e.locationRef,
      confidence: e.confidence,
    })),
    outcomeVerification,
    financialCalculation,
    secondaryEvaluation,
    attributionAnalysis,
    rationale: finalRationale,
    geminiAssisted,
    modelUsed,
    updatedAt: new Date().toISOString(),
  };

  // 12. Independent Evaluation Agent
  const t12 = Date.now();
  const evalResult = evaluateDecisionIndependent(request, decision);
  events.push(
    makeEvent(
      runId,
      12,
      'Independent Evaluation Agent',
      evalResult.status === 'passed' ? 'completed' : 'warning',
      Date.now() - t12,
      { case_id: request.case_id },
      {
        status: evalResult.status,
        scorePct: evalResult.scorePct,
        notes: evalResult.notes,
      },
      [],
      `Independent audit verdict: ${evalResult.status} (${evalResult.scorePct}% checks verified).`
    )
  );

  // Atomic persist
  nsData.decisions[request.case_id] = decision;
  nsData.agentEvents[request.case_id] = events;
  nsData.evaluations[request.case_id] = evalResult;
  store.addAudit({
    actor,
    action: 'CASE_EXECUTED',
    resourceType: 'marketing_request',
    resourceId: request.case_id,
    details: `12-agent pipeline finished (${decision.decisionStatus}, eval=${evalResult.status}, gemini=${geminiAssisted}).`,
  });

  return { decision, events, geminiError };
}

/**
 * Starts or resumes a persistent checkpointed batch job across all requests in a namespace.
 * Never processes 500 cases in one uncontrolled request; paces concurrency and checkpoints after each case.
 */
export function startResumableBatchJob(params: {
  namespace: DatasetNamespace;
  concurrency: number;
  useGemini: boolean;
  actor: string;
  resumeJobId?: string;
}): BatchJob {
  const { namespace, concurrency, useGemini, actor, resumeJobId } = params;
  const nsData = store.getNamespace(namespace);
  if (nsData.requests.length === 0) {
    throw new Error(`No marketing requests loaded in namespace "${namespace}".`);
  }

  let job: BatchJob | undefined;
  if (resumeJobId) {
    job = nsData.batchJobs.find((j) => j.jobId === resumeJobId);
    if (!job) throw new Error(`Batch job ${resumeJobId} not found.`);
    job.status = 'running';
    job.updatedAt = new Date().toISOString();
  } else {
    job = {
      jobId: `job-${crypto.randomUUID().slice(0, 10)}`,
      dataset_namespace: namespace,
      status: 'running',
      totalCases: nsData.requests.length,
      processedCases: 0,
      succeededCases: 0,
      failedCases: 0,
      checkpointIndex: 0,
      checkpointCaseId: null,
      concurrency: Math.max(1, Math.min(4, concurrency)),
      useGemini,
      startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      completedAt: null,
      errors: [],
    };
    nsData.batchJobs.unshift(job);
  }

  store.persistAtomic();

  const controller = { paused: false, cancelled: false };
  activeBatchControllers.set(job.jobId, controller);

  const targetJob = job;
  const requests = [...nsData.requests];

  // Background asynchronous worker with controlled concurrency and atomic checkpoints
  void (async () => {
    let cursor = targetJob.checkpointIndex;
    const workerCount = targetJob.concurrency;

    const runWorker = async () => {
      while (cursor < requests.length) {
        if (controller.cancelled || controller.paused) return;
        const myIndex = cursor++;
        const reqItem = requests[myIndex];
        if (!reqItem) break;

        try {
          await executeAgentPipelineForCase({
            namespace,
            caseId: reqItem.case_id,
            useGemini: targetJob.useGemini,
            actor,
          });
          targetJob.succeededCases++;
        } catch (err) {
          targetJob.failedCases++;
          targetJob.errors.push({
            case_id: reqItem.case_id,
            message: err instanceof Error ? err.message : String(err),
            timestamp: new Date().toISOString(),
          });
        }

        targetJob.processedCases++;
        targetJob.checkpointIndex = Math.max(targetJob.checkpointIndex, myIndex + 1);
        targetJob.checkpointCaseId = reqItem.case_id;
        targetJob.updatedAt = new Date().toISOString();
        store.persistAtomic();
      }
    };

    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

    if (controller.cancelled) {
      targetJob.status = 'cancelled';
    } else if (controller.paused) {
      targetJob.status = 'paused';
    } else {
      targetJob.status = 'completed';
      targetJob.completedAt = new Date().toISOString();
    }
    targetJob.updatedAt = new Date().toISOString();
    store.persistAtomic();
    activeBatchControllers.delete(targetJob.jobId);
  })();

  return targetJob;
}

export function controlBatchJob(
  namespace: DatasetNamespace,
  jobId: string,
  action: 'pause' | 'cancel' | 'resume',
  actor: string
): BatchJob {
  const nsData = store.getNamespace(namespace);
  const job = nsData.batchJobs.find((j) => j.jobId === jobId);
  if (!job) throw new Error(`Batch job ${jobId} not found.`);

  if (action === 'resume') {
    return startResumableBatchJob({
      namespace,
      concurrency: job.concurrency,
      useGemini: job.useGemini,
      actor,
      resumeJobId: job.jobId,
    });
  }

  const ctrl = activeBatchControllers.get(jobId);
  if (ctrl) {
    if (action === 'pause') ctrl.paused = true;
    if (action === 'cancel') ctrl.cancelled = true;
  } else {
    job.status = action === 'pause' ? 'paused' : 'cancelled';
    job.updatedAt = new Date().toISOString();
    store.persistAtomic();
  }
  return job;
}
