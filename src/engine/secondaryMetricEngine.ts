import type {
  ConstraintOperator,
  EvidenceRecord,
  MarketingRequest,
  SecondaryMetricEvaluation,
} from '../shared/types.ts';
import { roundMetric } from './financialEngine.ts';

export interface MetricRegistryDefinition {
  metric: string;
  defaultDenominatorBasis: string;
  isFailureRateMetric: boolean;
}

export function describeSecondaryMetric(metric: string): MetricRegistryDefinition {
  const lower = metric.toLowerCase();
  const isFailure =
    lower.includes('return') ||
    lower.includes('cancel') ||
    lower.includes('refund') ||
    lower.includes('fraud') ||
    lower.includes('complaint') ||
    lower.includes('churn') ||
    lower.includes('bounce') ||
    lower.includes('error') ||
    lower.includes('unsub') ||
    lower.includes('dispute') ||
    lower.includes('invalid') ||
    lower.includes('late') ||
    lower.includes('reject');

  let defaultDenominatorBasis = 'eligible_campaign_cohort';
  if (lower.includes('order') || lower.includes('return') || lower.includes('cancel') || lower.includes('refund')) {
    defaultDenominatorBasis = 'total_qualifying_orders';
  } else if (lower.includes('click') || lower.includes('bounce')) {
    defaultDenominatorBasis = 'total_clicks_or_sessions';
  } else if (lower.includes('email') || lower.includes('unsub')) {
    defaultDenominatorBasis = 'delivered_messages';
  } else if (lower.includes('install') || lower.includes('app')) {
    defaultDenominatorBasis = 'verified_installs';
  } else if (lower.includes('share') || lower.includes('mix') || lower.includes('pct')) {
    defaultDenominatorBasis = 'total_attributed_outcomes';
  }

  return {
    metric,
    defaultDenominatorBasis,
    isFailureRateMetric: isFailure,
  };
}

export function compareConstraint(
  value: number,
  operator: ConstraintOperator,
  limit: number
): boolean {
  const op = operator.trim();
  switch (op) {
    case '<=':
      return value <= limit + 1e-9;
    case '>=':
      return value >= limit - 1e-9;
    case '<':
      return value < limit;
    case '>':
      return value > limit;
    case '=':
    case '==':
      return Math.abs(value - limit) < 1e-6;
    default:
      throw new Error(`Unsupported constraint operator: ${operator}`);
  }
}

export interface SecondaryMetricRawObservation {
  numerator: number;
  denominator: number;
  unknownRecords?: number;
  denominatorBasis?: string;
}

/**
 * Evaluates ANY secondary metric dynamically without inverting operators
 * or treating unknown records as zero. Computes observed, best-case,
 * worst-case rates and additional tolerable failures.
 */
export function evaluateSecondaryMetricDeterministic(params: {
  metric: string;
  operator: ConstraintOperator;
  limitPct: number | null;
  observation: SecondaryMetricRawObservation | null;
}): SecondaryMetricEvaluation {
  const { metric, operator, limitPct, observation } = params;
  const def = describeSecondaryMetric(metric);

  if (limitPct === null) {
    return {
      metric,
      operator,
      limitPct: null,
      numerator: observation?.numerator ?? null,
      denominator: observation?.denominator ?? null,
      denominatorBasis: observation?.denominatorBasis ?? def.defaultDenominatorBasis,
      unknownRecords: observation?.unknownRecords ?? 0,
      observedPct: null,
      bestCasePct: null,
      worstCasePct: null,
      additionalTolerableFailures: null,
      passed: null,
      status: 'missing_evidence',
      explanation: `Secondary threshold (secondary_limit_pct) is blank for metric "${metric}".`,
    };
  }

  if (!observation || observation.denominator <= 0) {
    return {
      metric,
      operator,
      limitPct,
      numerator: observation?.numerator ?? null,
      denominator: observation?.denominator ?? null,
      denominatorBasis: observation?.denominatorBasis ?? def.defaultDenominatorBasis,
      unknownRecords: observation?.unknownRecords ?? 0,
      observedPct: null,
      bestCasePct: null,
      worstCasePct: null,
      additionalTolerableFailures: null,
      passed: null,
      status: 'missing_evidence',
      explanation: `No verified numerator/denominator evidence available for "${metric}" (${operator} ${limitPct}%).`,
    };
  }

  const unknown = Math.max(0, observation.unknownRecords ?? 0);
  const totalDenominator = observation.denominator + unknown;
  const observedPct = roundMetric((observation.numerator / observation.denominator) * 100, 4);

  // Best-case and worst-case bounds explicitly preserve unknown records (never assume unknown = 0)
  const lowPct = roundMetric((observation.numerator / totalDenominator) * 100, 4);
  const highPct = roundMetric(((observation.numerator + unknown) / totalDenominator) * 100, 4);

  const isUpperBounded = operator.trim() === '<=' || operator.trim() === '<';
  const bestCasePct = isUpperBounded ? lowPct : highPct;
  const worstCasePct = isUpperBounded ? highPct : lowPct;

  const bestPasses = compareConstraint(bestCasePct, operator, limitPct);
  const worstPasses = compareConstraint(worstCasePct, operator, limitPct);
  const observedPasses = compareConstraint(observedPct, operator, limitPct);

  let additionalTolerableFailures: number | null = null;
  if (isUpperBounded) {
    const maxAllowedNumerator = Math.floor((limitPct / 100) * totalDenominator + 1e-9);
    additionalTolerableFailures = maxAllowedNumerator - observation.numerator;
  } else {
    const minRequiredNumerator = Math.ceil((limitPct / 100) * totalDenominator - 1e-9);
    additionalTolerableFailures = observation.numerator - minRequiredNumerator;
  }

  let status: SecondaryMetricEvaluation['status'];
  let passed: boolean | null;
  let explanation: string;

  if (unknown === 0) {
    passed = observedPasses;
    status = observedPasses ? 'pass' : 'fail';
    explanation = `${metric} is ${observedPct}% (${observation.numerator}/${observation.denominator} ${observation.denominatorBasis ?? def.defaultDenominatorBasis}), which ${observedPasses ? 'satisfies' : 'violates'} ${operator} ${limitPct}%.`;
  } else if (bestPasses && worstPasses) {
    passed = true;
    status = 'pass';
    explanation = `Even across ${unknown} unknown records, ${metric} stays within [${bestCasePct}%, ${worstCasePct}%], satisfying ${operator} ${limitPct}%.`;
  } else if (!bestPasses && !worstPasses) {
    passed = false;
    status = 'fail';
    explanation = `Across all possible resolutions of ${unknown} unknown records ([${bestCasePct}%, ${worstCasePct}%]), ${metric} violates ${operator} ${limitPct}%.`;
  } else {
    passed = null;
    status = 'uncertain_unknown_records';
    explanation = `Observed ${metric} is ${observedPct}%, but ${unknown} unknown records create bounds [${bestCasePct}%, ${worstCasePct}%] straddling threshold ${operator} ${limitPct}%. Cannot treat unknown records as zero.`;
  }

  return {
    metric,
    operator,
    limitPct,
    numerator: observation.numerator,
    denominator: observation.denominator,
    denominatorBasis: observation.denominatorBasis ?? def.defaultDenominatorBasis,
    unknownRecords: unknown,
    observedPct,
    bestCasePct,
    worstCasePct,
    additionalTolerableFailures,
    passed,
    status,
    explanation,
  };
}

export function evaluateSecondaryFromEvidence(
  request: MarketingRequest,
  evidenceList: EvidenceRecord[]
): SecondaryMetricEvaluation {
  for (const ev of evidenceList) {
    const data = ev.structuredData as Record<string, unknown> | undefined;
    if (!data) continue;
    const metricsMap = data.secondary_metrics as Record<string, SecondaryMetricRawObservation> | undefined;
    if (metricsMap && metricsMap[request.secondary_metric]) {
      return evaluateSecondaryMetricDeterministic({
        metric: request.secondary_metric,
        operator: request.secondary_operator,
        limitPct: request.secondary_limit_pct,
        observation: metricsMap[request.secondary_metric],
      });
    }
    if (
      typeof data.secondary_numerator === 'number' &&
      typeof data.secondary_denominator === 'number'
    ) {
      return evaluateSecondaryMetricDeterministic({
        metric: request.secondary_metric,
        operator: request.secondary_operator,
        limitPct: request.secondary_limit_pct,
        observation: {
          numerator: data.secondary_numerator,
          denominator: data.secondary_denominator,
          unknownRecords:
            typeof data.secondary_unknown_records === 'number'
              ? data.secondary_unknown_records
              : 0,
          denominatorBasis:
            typeof data.secondary_denominator_basis === 'string'
              ? data.secondary_denominator_basis
              : undefined,
        },
      });
    }
  }

  return evaluateSecondaryMetricDeterministic({
    metric: request.secondary_metric,
    operator: request.secondary_operator,
    limitPct: request.secondary_limit_pct,
    observation: null,
  });
}
