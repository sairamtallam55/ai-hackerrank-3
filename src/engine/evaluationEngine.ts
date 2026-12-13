import type {
  CaseDecision,
  EvaluationResult,
  MarketingRequest,
} from '../shared/types.ts';

/**
 * Independent deterministic evaluation engine.
 * Never awards 100% pass merely because output rows exist; separates
 * passed, failed, partially_passed, unresolved, and not_testable_missing_evidence.
 */
export function evaluateDecisionIndependent(
  request: MarketingRequest,
  decision: CaseDecision | undefined
): EvaluationResult {
  const evaluatedAt = new Date().toISOString();

  if (!decision) {
    return {
      case_id: request.case_id,
      dataset_namespace: request.dataset_namespace,
      status: 'unresolved',
      checks: {
        objectiveMatched: false,
        metricMatched: false,
        outcomeDefinitionMatched: false,
        denominatorValid: false,
        constraintDirectionValid: false,
        budgetWithinCap: false,
        financialMathDeterministic: false,
        evidenceLinked: false,
        dateHandlingValid: Boolean(request.parsed.asOfIso && request.parsed.deadlineIso),
        decisionSchemaValid: false,
      },
      scorePct: 0,
      notes: ['No decision has been executed yet for this case_id.'],
      evaluatedAt,
    };
  }

  const notes: string[] = [];

  const objectiveMatched = decision.financialCalculation.objective === request.objective;
  if (!objectiveMatched) notes.push(`Objective mismatch: expected ${request.objective}.`);

  const metricMatched = decision.secondaryEvaluation.metric === request.secondary_metric;
  if (!metricMatched) notes.push(`Secondary metric mismatch: expected ${request.secondary_metric}.`);

  const outcomeDefinitionMatched =
    decision.outcomeVerification.successEvent === request.success_event;
  if (!outcomeDefinitionMatched) {
    notes.push(`Success event mismatch: expected "${request.success_event}".`);
  }

  const denominatorValid =
    decision.secondaryEvaluation.denominator !== null &&
    decision.secondaryEvaluation.denominator > 0;
  if (!denominatorValid) {
    notes.push('Secondary metric denominator missing from verified evidence.');
  }

  const constraintDirectionValid =
    decision.secondaryEvaluation.operator === request.secondary_operator;
  if (!constraintDirectionValid) {
    notes.push(
      `Constraint operator mismatch: expected "${request.secondary_operator}", got "${decision.secondaryEvaluation.operator}".`
    );
  }

  const budgetWithinCap =
    request.budget_usd === null ||
    decision.allocatedBudgetUsd === null ||
    decision.allocatedBudgetUsd <= request.budget_usd + 0.01;
  if (!budgetWithinCap) {
    notes.push(
      `Allocated budget ($${decision.allocatedBudgetUsd}) exceeds budget_usd cap ($${request.budget_usd}).`
    );
  }

  const financialMathDeterministic =
    decision.financialCalculation.deterministicStatus === 'computed';
  if (!financialMathDeterministic) {
    notes.push(`Financial calculation status: ${decision.financialCalculation.deterministicStatus}.`);
  }

  const evidenceLinked =
    decision.citations.length > 0 && decision.outcomeVerification.evidenceBacked;
  if (!evidenceLinked) {
    notes.push('No linked evidence confirms outcomes or spend for this case.');
  }

  const dateHandlingValid = Boolean(request.parsed.asOfIso && request.parsed.deadlineIso);
  if (!dateHandlingValid) {
    notes.push('as_of or decision_deadline could not be parsed cleanly as ISO dates.');
  }

  const decisionSchemaValid =
    Boolean(decision.case_id) &&
    Boolean(decision.campaign_id) &&
    Boolean(decision.recommendation) &&
    Boolean(decision.rationale);

  const checks = {
    objectiveMatched,
    metricMatched,
    outcomeDefinitionMatched,
    denominatorValid,
    constraintDirectionValid,
    budgetWithinCap,
    financialMathDeterministic,
    evidenceLinked,
    dateHandlingValid,
    decisionSchemaValid,
  };

  const passedChecks = Object.values(checks).filter(Boolean).length;
  const scorePct = Math.round((passedChecks / Object.keys(checks).length) * 100);

  let status: EvaluationResult['status'];
  if (!evidenceLinked) {
    status = 'not_testable_missing_evidence';
  } else if (!objectiveMatched || !metricMatched || !constraintDirectionValid || !budgetWithinCap) {
    status = 'failed';
  } else if (
    decision.secondaryEvaluation.status === 'uncertain_unknown_records' ||
    decision.financialCalculation.deterministicStatus === 'incomplete_missing_financial_inputs'
  ) {
    status = 'unresolved';
  } else if (passedChecks === 10) {
    status = 'passed';
  } else {
    status = 'partially_passed';
  }

  return {
    case_id: request.case_id,
    dataset_namespace: request.dataset_namespace,
    status,
    checks,
    scorePct,
    notes: notes.length > 0 ? notes : ['All 10 independent verification checks passed deterministically.'],
    evaluatedAt,
  };
}
