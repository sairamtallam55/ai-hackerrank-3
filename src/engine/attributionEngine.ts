import type { AttributionAnalysisResult, EvidenceRecord, MarketingRequest } from '../shared/types.ts';
import { roundMetric } from './financialEngine.ts';

// Abramowitz & Stegun normal CDF approximation for deterministic two-tailed p-value
function normalCdf(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989423 * Math.exp((-z * z) / 2);
  const prob =
    d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - prob : prob;
}

export interface ExperimentInput {
  variantAName: string;
  exposedA: number;
  outcomesA: number;
  variantBName: string;
  exposedB: number;
  outcomesB: number;
  expectedSplitRatio?: number; // e.g. 0.5
  randomized?: boolean;
  confoundingFactors?: string[];
}

export function analyzeAbExperimentDeterministic(
  exp: ExperimentInput
): AttributionAnalysisResult {
  if (exp.exposedA <= 0 || exp.exposedB <= 0) {
    return {
      experimentFound: true,
      attributionModel: 'observational_unknown',
      liftPct: null,
      pValue: null,
      statisticallySignificant: null,
      assignmentAuditPassed: false,
      confoundingFactors: ['Zero exposed users in one or both variants'],
      causalClaimLevel: 'insufficient_data',
      summary: 'Experiment data has zero exposed units in at least one arm; causal inference is invalid.',
    };
  }

  const pA = exp.outcomesA / exp.exposedA;
  const pB = exp.outcomesB / exp.exposedB;
  const liftPct = pA > 0 ? roundMetric(((pB - pA) / pA) * 100, 2) : null;

  // Pooled two-proportion z-test
  const pooled = (exp.outcomesA + exp.outcomesB) / (exp.exposedA + exp.exposedB);
  const se = Math.sqrt(pooled * (1 - pooled) * (1 / exp.exposedA + 1 / exp.exposedB));
  const z = se > 0 ? (pB - pA) / se : 0;
  const pValue = roundMetric(2 * (1 - normalCdf(Math.abs(z))), 5);
  const significant = pValue < 0.05;

  // Sample Ratio Mismatch (SRM) assignment audit
  const total = exp.exposedA + exp.exposedB;
  const expectedA = total * (exp.expectedSplitRatio ?? 0.5);
  const expectedB = total - expectedA;
  const chiSq =
    Math.pow(exp.exposedA - expectedA, 2) / expectedA +
    Math.pow(exp.exposedB - expectedB, 2) / expectedB;
  const assignmentAuditPassed = chiSq < 6.635; // p > 0.01 threshold for SRM

  const confoundingFactors = [...(exp.confoundingFactors ?? [])];
  if (!assignmentAuditPassed) {
    confoundingFactors.push(
      `Sample Ratio Mismatch detected (chi-square=${roundMetric(chiSq, 2)}); randomization integrity compromised.`
    );
  }
  if (exp.randomized === false) {
    confoundingFactors.push('Non-randomized observational split; selection bias cannot be ruled out.');
  }

  let causalClaimLevel: AttributionAnalysisResult['causalClaimLevel'];
  if (exp.randomized !== false && assignmentAuditPassed && confoundingFactors.length === 0 && significant) {
    causalClaimLevel = 'demonstrated_causal';
  } else if (exp.randomized !== false && assignmentAuditPassed && !significant) {
    causalClaimLevel = 'insufficient_data';
  } else {
    causalClaimLevel = 'correlation_only';
  }

  return {
    experimentFound: true,
    attributionModel: exp.randomized !== false ? 'ab_randomized' : 'observational_unknown',
    variantA: {
      name: exp.variantAName,
      exposed: exp.exposedA,
      outcomes: exp.outcomesA,
      ratePct: roundMetric(pA * 100, 3),
    },
    variantB: {
      name: exp.variantBName,
      exposed: exp.exposedB,
      outcomes: exp.outcomesB,
      ratePct: roundMetric(pB * 100, 3),
    },
    liftPct,
    pValue,
    statisticallySignificant: significant,
    assignmentAuditPassed,
    confoundingFactors,
    causalClaimLevel,
    summary:
      causalClaimLevel === 'demonstrated_causal'
        ? `Randomized A/B test passed assignment audit (p=${pValue}, lift=${liftPct}%). Causal effect supported.`
        : `Observed lift=${liftPct}% (p=${pValue}), classified as ${causalClaimLevel.replace(/_/g, ' ')} due to ${confoundingFactors.length > 0 ? confoundingFactors.join('; ') : 'statistical uncertainty'}.`,
  };
}

export function analyzeAttributionFromEvidence(
  request: MarketingRequest,
  evidenceList: EvidenceRecord[]
): AttributionAnalysisResult {
  for (const ev of evidenceList) {
    const data = ev.structuredData as Record<string, unknown> | undefined;
    if (!data || !data.experiment) continue;
    const exp = data.experiment as ExperimentInput;
    if (typeof exp.exposedA === 'number' && typeof exp.exposedB === 'number') {
      return analyzeAbExperimentDeterministic(exp);
    }
  }

  const rules = request.parsed.attributionRules.map((r) => r.toLowerCase());
  const model: AttributionAnalysisResult['attributionModel'] = rules.some((r) =>
    r.includes('first')
  )
    ? 'first_touch'
    : rules.some((r) => r.includes('last'))
      ? 'last_touch'
      : rules.some((r) => r.includes('multi'))
        ? 'multi_touch'
        : 'observational_unknown';

  return {
    experimentFound: false,
    attributionModel: model,
    liftPct: null,
    pValue: null,
    statisticallySignificant: null,
    assignmentAuditPassed: null,
    confoundingFactors: ['No randomized experiment telemetry uploaded for this campaign.'],
    causalClaimLevel: model === 'observational_unknown' ? 'insufficient_data' : 'reported_attribution',
    summary:
      'No randomized experiment log found in evidence corpus; creative or channel causality must not be claimed.',
  };
}
