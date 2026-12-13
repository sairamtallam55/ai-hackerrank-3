import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeAbExperimentDeterministic } from './attributionEngine.ts';
import { buildDynamicConditionRegistry } from './conditionRegistry.ts';
import { ingestMarketingRequestsCsv } from './csvIngestion.ts';
import { DEV_FIXTURE_CSV, DEV_FIXTURE_PROBLEM_STATEMENT, createDevFixtureEvidence } from './devFixtures.ts';
import { evaluateDecisionIndependent } from './evaluationEngine.ts';
import {
  computeFinancialsDeterministic,
  extractFinancialInputsFromEvidence,
  optimizeBudgetDeterministic,
} from './financialEngine.ts';
import { verifyEventsDeterministic, verifyOutcomesFromEvidence } from './outcomeVerification.ts';
import { evaluateSecondaryMetricDeterministic } from './secondaryMetricEngine.ts';

test('CSV ingestion preserves exact case IDs, blank financial nulls, and full 13-column validation', () => {
  const { requests, report } = ingestMarketingRequestsCsv(
    DEV_FIXTURE_CSV,
    'dev_fixture.csv',
    'dev_fixture'
  );

  assert.equal(report.totalRowsRead, 10);
  assert.equal(report.uniqueCaseIds, 10);
  assert.equal(report.columnCount, 13);
  assert.equal(report.duplicateCaseIds.length, 0);
  assert.equal(requests[0].case_id, 'DEV-901');
  // Blank outcome_value_usd and incentive_cost_usd MUST remain null, never 0
  assert.equal(requests[0].outcome_value_usd, null);
  assert.equal(requests[0].incentive_cost_usd, null);
  assert.equal(requests[1].outcome_value_usd, 145);
  assert.equal(requests[1].incentive_cost_usd, 18.5);
  assert.equal(report.blankCounts.outcome_value_usd, 7);
  assert.equal(report.blankCounts.incentive_cost_usd, 8);
});

test('CSV ingestion scales cleanly to 500 synthetic rows matching official 500/30/30/33 profile', () => {
  const header =
    'case_id,campaign_id,question,as_of,decision_deadline,budget_usd,objective,success_event,outcome_value_usd,incentive_cost_usd,secondary_metric,secondary_operator,secondary_limit_pct';
  const rows: string[] = [header];
  for (let i = 0; i < 500; i++) {
    const obj = i < 418 ? 'cost_per_outcome' : i < 470 ? 'net_value' : 'max_confirmed_outcomes';
    const op = i < 490 ? '<=' : '>=';
    const outVal = i >= 464 ? '120' : '';
    const incVal = i >= 490 ? '15' : '';
    rows.push(
      `REQ-${1000 + i},CMP-${String((i % 30) + 1).padStart(2, '0')},"Evaluate Q4 allocation for case ${1000 + i}",2026-10-01,2026-10-20,50000,${obj},success_event_${(i % 30) + 1},${outVal},${incVal},metric_${(i % 33) + 1},${op},10.0`
    );
  }
  const { report } = ingestMarketingRequestsCsv(rows.join('\n'), 'official_500_test.csv', 'official');
  assert.equal(report.matchesOfficialProfile.allVerified, true);
  assert.equal(report.objectiveDistribution.cost_per_outcome, 418);
  assert.equal(report.objectiveDistribution.net_value, 52);
  assert.equal(report.objectiveDistribution.max_confirmed_outcomes, 30);
  assert.equal(report.secondaryOperatorDistribution['<='], 490);
  assert.equal(report.secondaryOperatorDistribution['>='], 10);
  assert.equal(report.blankCounts.outcome_value_usd, 464);
  assert.equal(report.blankCounts.incentive_cost_usd, 490);
});

test('Outcome verification enforces deduplication, household caps, and exact event definitions', () => {
  const res = verifyEventsDeterministic(
    'paid_orders',
    [
      { event_id: 'e1', event_type: 'paid_orders', household_id: 'h1', paid: true },
      { event_id: 'e1', event_type: 'paid_orders', household_id: 'h1', paid: true }, // duplicate
      { event_id: 'e2', event_type: 'paid_orders', household_id: 'h1', paid: true }, // exceeds household cap
      { event_id: 'e3', event_type: 'paid_orders', household_id: 'h2', paid: true, canceled: true }, // canceled
      { event_id: 'e4', event_type: 'clicks', household_id: 'h3', paid: true }, // wrong event type
      { event_id: 'e5', event_type: 'paid_orders', household_id: 'h4', paid: true }, // valid
    ],
    { householdLimit: 1 }
  );

  assert.equal(res.eligibleConfirmedOutcomes, 2);
  assert.equal(res.deduplicatedExcluded, 1);
  assert.equal(res.limitExcluded, 1);
  assert.equal(res.unverifiedExcluded, 2);
});

test('Financial engine computes full booking blocks, CPO, net value, and blocks missing net_value inputs', () => {
  const { requests } = ingestMarketingRequestsCsv(DEV_FIXTURE_CSV, 'dev.csv', 'dev_fixture');
  const evidence = createDevFixtureEvidence();

  // Case DEV-901: $55,000 budget, $10,000 full blocks -> 5 blocks = $50,000 spend, $5,000 unallocated
  const ev901 = evidence.filter((e) => e.relatedCaseIds.includes('DEV-901'));
  const out901 = verifyOutcomesFromEvidence(requests[0], ev901);
  const fin901 = computeFinancialsDeterministic(
    requests[0],
    out901,
    extractFinancialInputsFromEvidence(ev901)
  );
  assert.equal(fin901.allocatedBlocks, 5);
  assert.equal(fin901.eligibleSpendUsd, 50000);
  assert.equal(fin901.unallocatedBudgetUsd, 5000);
  assert.equal(fin901.costPerOutcomeUsd, 81.6993);

  // Case DEV-905: net_value with blank incentive_cost_usd must NOT coerce incentive to 0
  const req905 = requests.find((r) => r.case_id === 'DEV-905')!;
  const ev905 = evidence.filter((e) => e.relatedCaseIds.includes('DEV-905'));
  const out905 = verifyOutcomesFromEvidence(req905, ev905);
  const fin905 = computeFinancialsDeterministic(
    req905,
    out905,
    extractFinancialInputsFromEvidence(ev905)
  );
  assert.equal(fin905.incentiveCostMissing, true);
  assert.equal(fin905.deterministicStatus, 'incomplete_missing_financial_inputs');
});

test('Secondary metric engine respects <= vs >= directions and never zeroes unknown records', () => {
  // <= with unknown records straddling threshold (62/810 = 7.65%, but 45 unknown => worst = 107/855 = 12.51% > 10%)
  const uncertain = evaluateSecondaryMetricDeterministic({
    metric: 'invalid_install_pct',
    operator: '<=',
    limitPct: 10,
    observation: { numerator: 62, denominator: 810, unknownRecords: 45 },
  });
  assert.equal(uncertain.status, 'uncertain_unknown_records');
  assert.equal(uncertain.passed, null);
  assert.ok((uncertain.worstCasePct ?? 0) > 10);

  // >= operator must NOT invert direction
  const floorPass = evaluateSecondaryMetricDeterministic({
    metric: 'retention_share_pct',
    operator: '>=',
    limitPct: 72,
    observation: { numerator: 314, denominator: 410, unknownRecords: 0 },
  });
  assert.equal(floorPass.passed, true);
  assert.equal(floorPass.status, 'pass');

  const floorFail = evaluateSecondaryMetricDeterministic({
    metric: 'retention_share_pct',
    operator: '>=',
    limitPct: 80,
    observation: { numerator: 314, denominator: 410, unknownRecords: 0 },
  });
  assert.equal(floorFail.passed, false);
  assert.equal(floorFail.status, 'fail');
});

test('Budget optimizer enforces full blocks and excludes channels violating secondary limits', () => {
  const opt = optimizeBudgetDeterministic({
    totalBudgetUsd: 55000,
    objective: 'net_value',
    secondaryOperator: '<=',
    secondaryLimitPct: 8.5,
    options: [
      {
        id: 'a',
        name: 'Paid Search',
        blockCostUsd: 10000,
        maxBlocks: 4,
        expectedOutcomesPerBlock: 130,
        outcomeValueUsd: 160,
        incentiveCostUsd: 10,
        secondaryMetricPct: 5.2,
        requireFullBlocks: true,
      },
      {
        id: 'b',
        name: 'Social',
        blockCostUsd: 8000,
        maxBlocks: 4,
        expectedOutcomesPerBlock: 112,
        outcomeValueUsd: 160,
        incentiveCostUsd: 15,
        secondaryMetricPct: 7.4,
        requireFullBlocks: true,
      },
      {
        id: 'c',
        name: 'Affiliate',
        blockCostUsd: 6000,
        maxBlocks: 5,
        expectedOutcomesPerBlock: 95,
        outcomeValueUsd: 160,
        incentiveCostUsd: 20,
        secondaryMetricPct: 11.8, // Violates <= 8.5%
        requireFullBlocks: true,
      },
    ],
  });

  assert.equal(opt.allocatedSpendUsd, 48000); // 4x$10k + 1x$8k = $48k (full blocks only, $7k unallocated)
  assert.equal(opt.unallocatedBudgetUsd, 7000);
  assert.equal(opt.allocations.find((x) => x.optionId === 'c')?.allocatedBlocks, 0);
});

test('Attribution engine distinguishes valid randomized causality from SRM-broken correlation', () => {
  const causal = analyzeAbExperimentDeterministic({
    variantAName: 'Control',
    exposedA: 4010,
    outcomesA: 118,
    variantBName: 'Treatment',
    exposedB: 3990,
    outcomesB: 167,
    randomized: true,
  });
  assert.equal(causal.assignmentAuditPassed, true);
  assert.equal(causal.statisticallySignificant, true);
  assert.equal(causal.causalClaimLevel, 'demonstrated_causal');

  const brokenSrm = analyzeAbExperimentDeterministic({
    variantAName: 'Control',
    exposedA: 4500,
    outcomesA: 118,
    variantBName: 'Treatment',
    exposedB: 3500,
    outcomesB: 167,
    randomized: true,
  });
  assert.equal(brokenSrm.assignmentAuditPassed, false);
  assert.equal(brokenSrm.causalClaimLevel, 'correlation_only');
});

test('Condition registry counts actual discovered conditions and evaluator marks missing-evidence cases accurately', () => {
  const { requests } = ingestMarketingRequestsCsv(DEV_FIXTURE_CSV, 'dev.csv', 'dev_fixture');
  const evidence = createDevFixtureEvidence();
  const conditions = buildDynamicConditionRegistry({
    namespace: 'dev_fixture',
    requests,
    evidence,
    problemStatementText: DEV_FIXTURE_PROBLEM_STATEMENT,
    sourceFileName: 'dev.csv',
  });
  assert.ok(conditions.length > 10);

  const req910 = requests.find((r) => r.case_id === 'DEV-910')!;
  const evalUnexec = evaluateDecisionIndependent(req910, undefined);
  assert.equal(evalUnexec.status, 'unresolved');
});
