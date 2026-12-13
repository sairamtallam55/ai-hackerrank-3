import type {
  EvidenceRecord,
  FinancialCalculationResult,
  MarketingRequest,
  OutcomeVerificationResult,
} from '../shared/types.ts';

export function roundCurrency(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function roundMetric(value: number, decimals = 4): number {
  const factor = Math.pow(10, decimals);
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

export interface FinancialEvidenceInputs {
  eligibleSpendUsd?: number;
  outcomeValueOverrideUsd?: number;
  incentiveCostOverrideUsd?: number;
  contributionMarginPct?: number;
  returnsDeductionUsd?: number;
  creditsUsd?: number;
  cancellationsDeductionUsd?: number;
  fullBlockSizeUsd?: number;
  sharedBudgetCapUsd?: number;
  minOutcomesRequired?: number;
  signedAgreementPresent?: boolean;
  missingIncentiveMeansZeroPerSpec?: boolean;
}

export function extractFinancialInputsFromEvidence(
  evidenceList: EvidenceRecord[]
): FinancialEvidenceInputs {
  const merged: FinancialEvidenceInputs = {};
  for (const ev of evidenceList) {
    const data = ev.structuredData as Record<string, unknown> | undefined;
    if (!data) continue;
    if (typeof data.eligible_spend_usd === 'number') merged.eligibleSpendUsd = data.eligible_spend_usd;
    if (typeof data.outcome_value_usd === 'number') merged.outcomeValueOverrideUsd = data.outcome_value_usd;
    if (typeof data.incentive_cost_usd === 'number') merged.incentiveCostOverrideUsd = data.incentive_cost_usd;
    if (typeof data.contribution_margin_pct === 'number') merged.contributionMarginPct = data.contribution_margin_pct;
    if (typeof data.returns_deduction_usd === 'number') merged.returnsDeductionUsd = data.returns_deduction_usd;
    if (typeof data.credits_usd === 'number') merged.creditsUsd = data.credits_usd;
    if (typeof data.cancellations_deduction_usd === 'number') merged.cancellationsDeductionUsd = data.cancellations_deduction_usd;
    if (typeof data.full_block_size_usd === 'number') merged.fullBlockSizeUsd = data.full_block_size_usd;
    if (typeof data.shared_budget_cap_usd === 'number') merged.sharedBudgetCapUsd = data.shared_budget_cap_usd;
    if (typeof data.min_outcomes_required === 'number') merged.minOutcomesRequired = data.min_outcomes_required;
    if (typeof data.signed_agreement_present === 'boolean') merged.signedAgreementPresent = data.signed_agreement_present;
    if (typeof data.missing_incentive_means_zero_per_spec === 'boolean') {
      merged.missingIncentiveMeansZeroPerSpec = data.missing_incentive_means_zero_per_spec;
    }
  }
  return merged;
}

export function computeFinancialsDeterministic(
  request: MarketingRequest,
  outcomeResult: OutcomeVerificationResult,
  evidenceInputs: FinancialEvidenceInputs
): FinancialCalculationResult {
  const formulaTrace: string[] = [];
  const budgetUsd = request.budget_usd;
  const effectiveCapUsd =
    budgetUsd !== null && evidenceInputs.sharedBudgetCapUsd !== undefined
      ? Math.min(budgetUsd, evidenceInputs.sharedBudgetCapUsd)
      : budgetUsd;

  let eligibleSpendUsd: number | null =
    evidenceInputs.eligibleSpendUsd !== undefined ? roundCurrency(evidenceInputs.eligibleSpendUsd) : null;
  let fullBlockSizeUsd: number | null = evidenceInputs.fullBlockSizeUsd ?? null;
  let allocatedBlocks: number | null = null;
  let unallocatedBudgetUsd: number | null = null;

  if (effectiveCapUsd !== null && fullBlockSizeUsd !== null && fullBlockSizeUsd > 0) {
    allocatedBlocks = Math.floor(effectiveCapUsd / fullBlockSizeUsd);
    const blockSpend = roundCurrency(allocatedBlocks * fullBlockSizeUsd);
    if (eligibleSpendUsd === null) {
      eligibleSpendUsd = blockSpend;
    } else {
      eligibleSpendUsd = Math.min(eligibleSpendUsd, blockSpend);
    }
    unallocatedBudgetUsd = roundCurrency(effectiveCapUsd - eligibleSpendUsd);
    formulaTrace.push(
      `Full-block allocation: floor($${effectiveCapUsd} / $${fullBlockSizeUsd}) = ${allocatedBlocks} blocks => $${eligibleSpendUsd} spent, $${unallocatedBudgetUsd} unallocated.`
    );
  } else if (effectiveCapUsd !== null && eligibleSpendUsd !== null) {
    unallocatedBudgetUsd = roundCurrency(Math.max(0, effectiveCapUsd - eligibleSpendUsd));
    formulaTrace.push(
      `Spend reconciliation: eligible spend $${eligibleSpendUsd} vs budget cap $${effectiveCapUsd} (unallocated: $${unallocatedBudgetUsd}).`
    );
  }

  const eligibleOutcomes = outcomeResult.eligibleConfirmedOutcomes;
  const outcomeValueUsd = request.outcome_value_usd ?? evidenceInputs.outcomeValueOverrideUsd ?? null;
  const outcomeValueMissing = outcomeValueUsd === null;

  const incentiveCostUsd =
    request.incentive_cost_usd ??
    evidenceInputs.incentiveCostOverrideUsd ??
    (evidenceInputs.missingIncentiveMeansZeroPerSpec ? 0 : null);
  const incentiveCostMissing = incentiveCostUsd === null;

  const missingNotes: string[] = [];
  if (request.outcome_value_usd === null) {
    if (evidenceInputs.outcomeValueOverrideUsd !== undefined) {
      missingNotes.push(
        `outcome_value_usd was blank in CSV and resolved to $${evidenceInputs.outcomeValueOverrideUsd} from linked evidence.`
      );
    } else {
      missingNotes.push(
        'outcome_value_usd is blank in CSV and not supplied by evidence; preserved as null (not coerced to 0).'
      );
    }
  }
  if (request.incentive_cost_usd === null) {
    if (evidenceInputs.incentiveCostOverrideUsd !== undefined) {
      missingNotes.push(
        `incentive_cost_usd was blank in CSV and resolved to $${evidenceInputs.incentiveCostOverrideUsd} from linked evidence.`
      );
    } else if (evidenceInputs.missingIncentiveMeansZeroPerSpec) {
      missingNotes.push(
        'incentive_cost_usd was blank in CSV and explicitly treated as $0 per verified official rule.'
      );
    } else {
      missingNotes.push(
        'incentive_cost_usd is blank in CSV and not specified in official rules; preserved as null (not coerced to 0).'
      );
    }
  }

  let costPerOutcomeUsd: number | null = null;
  if (eligibleSpendUsd !== null && eligibleOutcomes !== null && eligibleOutcomes > 0) {
    costPerOutcomeUsd = roundMetric(eligibleSpendUsd / eligibleOutcomes, 4);
    formulaTrace.push(
      `CPO = $${eligibleSpendUsd} / ${eligibleOutcomes} confirmed outcomes = $${costPerOutcomeUsd}/outcome.`
    );
  }

  let grossValueUsd: number | null = null;
  let totalIncentiveCostUsd: number | null = null;
  let netValueUsd: number | null = null;

  if (eligibleOutcomes !== null && outcomeValueUsd !== null) {
    const marginMultiplier =
      evidenceInputs.contributionMarginPct !== undefined
        ? evidenceInputs.contributionMarginPct / 100
        : 1;
    grossValueUsd = roundCurrency(eligibleOutcomes * outcomeValueUsd * marginMultiplier);
    formulaTrace.push(
      `Gross Value = ${eligibleOutcomes} * $${outcomeValueUsd} * ${marginMultiplier} margin = $${grossValueUsd}.`
    );

    const returnsDed = evidenceInputs.returnsDeductionUsd ?? 0;
    const cancelDed = evidenceInputs.cancellationsDeductionUsd ?? 0;
    const credits = evidenceInputs.creditsUsd ?? 0;

    if (incentiveCostUsd !== null) {
      totalIncentiveCostUsd = roundCurrency(eligibleOutcomes * incentiveCostUsd);
    }

    if (eligibleSpendUsd !== null && (!incentiveCostMissing || request.objective !== 'net_value')) {
      const incCost = totalIncentiveCostUsd ?? 0;
      netValueUsd = roundCurrency(
        grossValueUsd - eligibleSpendUsd - incCost - returnsDed - cancelDed + credits
      );
      formulaTrace.push(
        `Net Value = $${grossValueUsd} - $${eligibleSpendUsd} spend - $${incCost} incentives - $${returnsDed} returns - $${cancelDed} cancellations + $${credits} credits = $${netValueUsd}.`
      );
    }
  }

  let deterministicStatus: FinancialCalculationResult['deterministicStatus'] = 'computed';
  if (eligibleOutcomes === null || eligibleSpendUsd === null) {
    deterministicStatus = 'incomplete_missing_evidence';
  } else if (request.objective === 'net_value' && (outcomeValueMissing || netValueUsd === null)) {
    deterministicStatus = 'incomplete_missing_financial_inputs';
  }

  return {
    objective: request.objective,
    budgetUsd,
    eligibleSpendUsd,
    unallocatedBudgetUsd,
    eligibleOutcomes,
    outcomeValueUsd,
    outcomeValueMissing,
    incentiveCostUsd,
    incentiveCostMissing,
    costPerOutcomeUsd,
    grossValueUsd,
    totalIncentiveCostUsd,
    netValueUsd,
    fullBlockSizeUsd,
    allocatedBlocks,
    missingValueSemanticsNote:
      missingNotes.join(' ') || 'All required financial values explicitly present in CSV.',
    formulaTrace,
    deterministicStatus,
  };
}

export interface BudgetChannelOption {
  id: string;
  name: string;
  blockCostUsd: number;
  maxBlocks: number;
  expectedOutcomesPerBlock: number;
  outcomeValueUsd: number | null;
  incentiveCostUsd: number;
  secondaryMetricPct: number;
  requireFullBlocks: boolean;
}

export interface BudgetOptimizationInput {
  totalBudgetUsd: number;
  objective: 'cost_per_outcome' | 'net_value' | 'max_confirmed_outcomes';
  secondaryOperator: '<=' | '>=';
  secondaryLimitPct: number;
  options: BudgetChannelOption[];
}

export interface BudgetAllocationLine {
  optionId: string;
  name: string;
  allocatedBlocks: number;
  allocatedSpendUsd: number;
  expectedOutcomes: number;
  expectedNetValueUsd: number | null;
  expectedCpoUsd: number | null;
  secondaryMetricPct: number;
  eligibleUnderSecondary: boolean;
}

export interface BudgetOptimizationOutput {
  objective: string;
  totalBudgetUsd: number;
  allocatedSpendUsd: number;
  unallocatedBudgetUsd: number;
  totalExpectedOutcomes: number;
  blendedCpoUsd: number | null;
  totalNetValueUsd: number | null;
  allocations: BudgetAllocationLine[];
  notes: string[];
}

/**
 * Deterministic discrete-block & constrained budget optimizer.
 * Respects full booking blocks (no partial blocks), secondary metric guardrails,
 * and negative net value protection.
 */
export function optimizeBudgetDeterministic(
  input: BudgetOptimizationInput
): BudgetOptimizationOutput {
  const notes: string[] = [];
  const eligibleOptions = input.options.map((opt) => {
    const eligible =
      input.secondaryOperator === '<='
        ? opt.secondaryMetricPct <= input.secondaryLimitPct
        : opt.secondaryMetricPct >= input.secondaryLimitPct;
    return { ...opt, eligible };
  });

  // Sort channels by objective score (deterministic)
  const scored = eligibleOptions
    .filter((o) => o.eligible && o.blockCostUsd > 0 && o.expectedOutcomesPerBlock > 0)
    .map((o) => {
      const cpo = o.blockCostUsd / o.expectedOutcomesPerBlock;
      const netValPerBlock =
        o.outcomeValueUsd !== null
          ? o.expectedOutcomesPerBlock * (o.outcomeValueUsd - o.incentiveCostUsd) - o.blockCostUsd
          : null;
      const outcomesPerDollar = o.expectedOutcomesPerBlock / o.blockCostUsd;
      return { ...o, cpo, netValPerBlock, outcomesPerDollar };
    });

  if (input.objective === 'cost_per_outcome') {
    scored.sort((a, b) => a.cpo - b.cpo);
  } else if (input.objective === 'net_value') {
    scored.sort((a, b) => (b.netValPerBlock ?? -Infinity) - (a.netValPerBlock ?? -Infinity));
  } else {
    scored.sort((a, b) => b.outcomesPerDollar - a.outcomesPerDollar);
  }

  let remaining = roundCurrency(input.totalBudgetUsd);
  const allocationMap = new Map<string, number>();

  for (const opt of scored) {
    if (input.objective === 'net_value' && (opt.netValPerBlock === null || opt.netValPerBlock <= 0)) {
      notes.push(
        `Skipped ${opt.name}: non-positive or undefined net value per block (${opt.netValPerBlock ?? 'missing outcome_value_usd'}).`
      );
      continue;
    }

    const maxAffordableBlocks = opt.requireFullBlocks
      ? Math.floor(remaining / opt.blockCostUsd)
      : Math.floor((remaining / opt.blockCostUsd) * 100) / 100;

    const blocksToTake = Math.min(opt.maxBlocks, Math.max(0, maxAffordableBlocks));
    if (blocksToTake > 0) {
      allocationMap.set(opt.id, blocksToTake);
      remaining = roundCurrency(remaining - blocksToTake * opt.blockCostUsd);
    }
  }

  const allocations: BudgetAllocationLine[] = eligibleOptions.map((opt) => {
    const blocks = allocationMap.get(opt.id) ?? 0;
    const spend = roundCurrency(blocks * opt.blockCostUsd);
    const outcomes = roundMetric(blocks * opt.expectedOutcomesPerBlock, 2);
    const netVal =
      opt.outcomeValueUsd !== null
        ? roundCurrency(outcomes * (opt.outcomeValueUsd - opt.incentiveCostUsd) - spend)
        : null;
    const cpo = outcomes > 0 ? roundMetric(spend / outcomes, 4) : null;
    return {
      optionId: opt.id,
      name: opt.name,
      allocatedBlocks: blocks,
      allocatedSpendUsd: spend,
      expectedOutcomes: outcomes,
      expectedNetValueUsd: netVal,
      expectedCpoUsd: cpo,
      secondaryMetricPct: opt.secondaryMetricPct,
      eligibleUnderSecondary: opt.eligible,
    };
  });

  const allocatedSpendUsd = roundCurrency(
    allocations.reduce((sum, a) => sum + a.allocatedSpendUsd, 0)
  );
  const totalExpectedOutcomes = roundMetric(
    allocations.reduce((sum, a) => sum + a.expectedOutcomes, 0),
    2
  );
  const blendedCpoUsd =
    totalExpectedOutcomes > 0 ? roundMetric(allocatedSpendUsd / totalExpectedOutcomes, 4) : null;
  const allHaveNetVal = allocations
    .filter((a) => a.allocatedBlocks > 0)
    .every((a) => a.expectedNetValueUsd !== null);
  const totalNetValueUsd =
    allHaveNetVal && allocations.some((a) => a.allocatedBlocks > 0)
      ? roundCurrency(allocations.reduce((sum, a) => sum + (a.expectedNetValueUsd ?? 0), 0))
      : null;

  return {
    objective: input.objective,
    totalBudgetUsd: roundCurrency(input.totalBudgetUsd),
    allocatedSpendUsd,
    unallocatedBudgetUsd: roundCurrency(input.totalBudgetUsd - allocatedSpendUsd),
    totalExpectedOutcomes,
    blendedCpoUsd,
    totalNetValueUsd,
    allocations,
    notes,
  };
}
