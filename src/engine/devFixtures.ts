import crypto from 'node:crypto';
import type { EvidenceRecord } from '../shared/types.ts';

/**
 * STRICTLY QUARANTINED DEVELOPMENT TEST FIXTURE (NON-OFFICIAL).
 * Never loaded automatically into the 'official' namespace.
 * Used exclusively when an engineer/reviewer clicks "Load Development Fixture (Non-Official)"
 * or during automated integration testing when official marketing_requests.csv has not yet been uploaded.
 */
export const DEV_FIXTURE_CSV_FILENAME = 'dev_fixture_marketing_requests.csv';

export const DEV_FIXTURE_CSV = [
  'case_id,campaign_id,question,as_of,decision_deadline,budget_usd,objective,success_event,outcome_value_usd,incentive_cost_usd,secondary_metric,secondary_operator,secondary_limit_pct',
  'DEV-901,CMP-ALPHA,Should we approve US Q4 paid search expansion using full booking blocks of $10000 for new customers under a 14-day attribution window?,2026-10-01,2026-10-15,55000,cost_per_outcome,verified_purchases,,,return_rate_pct,<=,8.5',
  'DEV-902,CMP-ALPHA,Allocate remaining EMEA retargeting spend across paid orders while excluding canceled orders and enforcing one per household.,2026-10-02,2026-10-18,32000,net_value,paid_orders,145.00,18.50,cancellation_rate_pct,<=,5.0',
  'DEV-903,CMP-BETA,Maximize confirmed B2B attended demos for enterprise accounts in North America before the October deadline.,2026-10-03,2026-10-20,40000,max_confirmed_outcomes,attended_demos,,,no_show_rate_pct,<=,22.0',
  'DEV-904,CMP-BETA,Evaluate Variant B creative edit vs Variant A control for fulfilled orders with signed agreement verification.,2026-10-04,2026-10-19,28000,cost_per_outcome,fulfilled_orders,,,late_fulfillment_pct,<=,4.0',
  'DEV-905,CMP-GAMMA,Determine net value of mobile app loyalty campaign counting retained orders past the 30-day return window.,2026-10-05,2026-10-25,60000,net_value,retained_orders,210.00,,refund_rate_pct,<=,6.0',
  'DEV-906,CMP-GAMMA,Should we scale influencer referral cohort given minimum verified retention share >= 72% across delivered orders?,2026-10-06,2026-10-22,25000,cost_per_outcome,delivered_orders,,,retention_share_pct,>=,72.0',
  'DEV-907,CMP-DELTA,Assess first app opens on Android launch in APAC with unresolved fraud-check records preserved without zeroing.,2026-10-07,2026-10-24,18000,cost_per_outcome,first_app_opens,,,invalid_install_pct,<=,10.0',
  'DEV-908,CMP-DELTA,Compare SMB onboarding incentive tiers for submitted reviews under a shared budget cap and no negative net value.,2026-10-08,2026-10-26,45000,net_value,submitted_reviews,85.00,12.00,dispute_rate_pct,<=,3.5',
  'DEV-909,CMP-EPSILON,Select channel mix for confirmed claims in UK and Germany maintaining verified share >= 80%.,2026-10-09,2026-10-28,50000,max_confirmed_outcomes,confirmed_claims,,,verified_claim_share_pct,>=,80.0',
  'DEV-910,CMP-EPSILON,Evaluate unverified regional podcast sponsorship where evidence logs have not yet been uploaded.,2026-10-10,2026-10-30,22000,cost_per_outcome,verified_purchases,,,refund_rate_pct,<=,7.0',
].join('\n');

export const DEV_FIXTURE_PROBLEM_STATEMENT = `# Development Validation Specification (Non-Official Fixture)

- Missing outcome_value_usd values must remain null unless supplied by an audited financial ledger.
- Full booking block campaigns allocate floor(budget_usd / full_block_size_usd) blocks with zero partial blocks.
- Unknown secondary metric records must never be coerced to zero; compute observed, best-case, and worst-case bounds.
- Causal attribution requires a randomized A/B experiment passing Sample Ratio Mismatch audit and p < 0.05.
`;

export function createDevFixtureEvidence(): EvidenceRecord[] {
  const now = new Date().toISOString();
  const hash = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

  return [
    {
      id: 'ev-dev-alpha-1',
      dataset_namespace: 'dev_fixture',
      title: 'CMP-ALPHA Q4 Paid Search Ledger & Block Agreement',
      fileName: 'dev_cmp_alpha_ledger.json',
      fileType: 'json',
      mimeType: 'application/json',
      byteSize: 1840,
      sha256: hash('ev-dev-alpha-1'),
      locationRef: 'records[0..12]',
      relatedCampaignIds: ['CMP-ALPHA'],
      relatedCaseIds: ['DEV-901'],
      effectiveDate: '2026-09-28',
      version: '1.2',
      confidence: 'high',
      conflictFlag: false,
      summary: 'Signed $10,000 discrete full-block booking agreement for US paid search with 612 verified purchases and 41 returns across 612 orders.',
      structuredData: {
        eligible_spend_usd: 50000,
        full_block_size_usd: 10000,
        signed_agreement_present: true,
        raw_events_count: 648,
        eligible_confirmed_outcomes: 612,
        deduplicated_excluded: 19,
        unverified_excluded: 17,
        secondary_numerator: 41,
        secondary_denominator: 612,
        secondary_unknown_records: 0,
        secondary_denominator_basis: 'total_qualifying_orders',
      },
      uploadedAt: now,
    },
    {
      id: 'ev-dev-alpha-2',
      dataset_namespace: 'dev_fixture',
      title: 'CMP-ALPHA EMEA Retargeting Paid Orders Audit',
      fileName: 'dev_cmp_alpha_emea.json',
      fileType: 'json',
      mimeType: 'application/json',
      byteSize: 1620,
      sha256: hash('ev-dev-alpha-2'),
      locationRef: 'sheet:EMEA_Q4!A1:H40',
      relatedCampaignIds: ['CMP-ALPHA'],
      relatedCaseIds: ['DEV-902'],
      effectiveDate: '2026-09-30',
      version: '1.0',
      confidence: 'high',
      conflictFlag: false,
      summary: 'Household-deduplicated EMEA retargeting audit showing 340 paid orders, $29,500 eligible spend, and 12 cancellations out of 352 orders.',
      structuredData: {
        eligible_spend_usd: 29500,
        raw_events_count: 374,
        eligible_confirmed_outcomes: 340,
        deduplicated_excluded: 14,
        limit_excluded: 8,
        unverified_excluded: 12,
        cancellations_deduction_usd: 1100,
        secondary_numerator: 12,
        secondary_denominator: 352,
        secondary_unknown_records: 0,
        secondary_denominator_basis: 'total_qualifying_orders',
      },
      uploadedAt: now,
    },
    {
      id: 'ev-dev-beta-1',
      dataset_namespace: 'dev_fixture',
      title: 'CMP-BETA Enterprise Demo Attendance & A/B Experiment Log',
      fileName: 'dev_cmp_beta_ab_experiment.json',
      fileType: 'json',
      mimeType: 'application/json',
      byteSize: 2150,
      sha256: hash('ev-dev-beta-1'),
      locationRef: 'experiment_id:EXP-BETA-44',
      relatedCampaignIds: ['CMP-BETA'],
      relatedCaseIds: ['DEV-903', 'DEV-904'],
      effectiveDate: '2026-10-01',
      version: '2.0',
      confidence: 'high',
      conflictFlag: false,
      summary: 'Randomized 50/50 enterprise creative experiment (n=8,000) with 285 attended demos and 18.2% no-show rate.',
      structuredData: {
        eligible_spend_usd: 38400,
        raw_events_count: 348,
        eligible_confirmed_outcomes: 285,
        unverified_excluded: 63,
        secondary_metrics: {
          no_show_rate_pct: {
            numerator: 63,
            denominator: 348,
            unknownRecords: 0,
            denominatorBasis: 'scheduled_demos',
          },
          late_fulfillment_pct: {
            numerator: 9,
            denominator: 285,
            unknownRecords: 0,
            denominatorBasis: 'total_qualifying_orders',
          },
        },
        experiment: {
          variantAName: 'Control Creative A',
          exposedA: 4010,
          outcomesA: 118,
          variantBName: 'Interactive Demo Creative B',
          exposedB: 3990,
          outcomesB: 167,
          expectedSplitRatio: 0.5,
          randomized: true,
        },
      },
      uploadedAt: now,
    },
    {
      id: 'ev-dev-gamma-1',
      dataset_namespace: 'dev_fixture',
      title: 'CMP-GAMMA Loyalty & Influencer Cohort Retention Report',
      fileName: 'dev_cmp_gamma_retention.csv',
      fileType: 'csv',
      mimeType: 'text/csv',
      byteSize: 1990,
      sha256: hash('ev-dev-gamma-1'),
      locationRef: 'rows 1-420',
      relatedCampaignIds: ['CMP-GAMMA'],
      relatedCaseIds: ['DEV-905', 'DEV-906'],
      effectiveDate: '2026-10-02',
      version: '1.1',
      confidence: 'medium',
      conflictFlag: false,
      summary: '30-day retained orders report showing 410 retained orders, $52,000 eligible spend, 4.4% refund rate, and 76.5% retention share (>= 72%).',
      structuredData: {
        eligible_spend_usd: 52000,
        raw_events_count: 455,
        eligible_confirmed_outcomes: 410,
        window_excluded: 25,
        unverified_excluded: 20,
        secondary_metrics: {
          refund_rate_pct: {
            numerator: 18,
            denominator: 410,
            unknownRecords: 0,
            denominatorBasis: 'total_qualifying_orders',
          },
          retention_share_pct: {
            numerator: 314,
            denominator: 410,
            unknownRecords: 0,
            denominatorBasis: 'delivered_orders',
          },
        },
      },
      uploadedAt: now,
    },
    {
      id: 'ev-dev-delta-1',
      dataset_namespace: 'dev_fixture',
      title: 'CMP-DELTA APAC Android Install & Fraud Audit (Contains Unknown Records)',
      fileName: 'dev_cmp_delta_fraud_audit.json',
      fileType: 'json',
      mimeType: 'application/json',
      byteSize: 1450,
      sha256: hash('ev-dev-delta-1'),
      locationRef: 'audit_batch:APAC-19',
      relatedCampaignIds: ['CMP-DELTA'],
      relatedCaseIds: ['DEV-907', 'DEV-908'],
      effectiveDate: '2026-10-05',
      version: '1.0',
      confidence: 'medium',
      conflictFlag: true,
      conflictNotes: '45 install records remain pending anti-fraud attestation and cannot be treated as zero failures.',
      summary: 'APAC launch telemetry with 810 verified installs, 62 flagged invalid installs, and 45 unresolved records straddling the 10% guardrail.',
      structuredData: {
        eligible_spend_usd: 17200,
        raw_events_count: 917,
        eligible_confirmed_outcomes: 810,
        unverified_excluded: 107,
        secondary_metrics: {
          invalid_install_pct: {
            numerator: 62,
            denominator: 810,
            unknownRecords: 45,
            denominatorBasis: 'verified_installs',
          },
          dispute_rate_pct: {
            numerator: 11,
            denominator: 480,
            unknownRecords: 0,
            denominatorBasis: 'submitted_reviews',
          },
        },
      },
      uploadedAt: now,
    },
    {
      id: 'ev-dev-epsilon-1',
      dataset_namespace: 'dev_fixture',
      title: 'CMP-EPSILON UK & Germany Confirmed Claims Ledger',
      fileName: 'dev_cmp_epsilon_claims.json',
      fileType: 'json',
      mimeType: 'application/json',
      byteSize: 1520,
      sha256: hash('ev-dev-epsilon-1'),
      locationRef: 'claims_ledger:EU-2026',
      relatedCampaignIds: ['CMP-EPSILON'],
      relatedCaseIds: ['DEV-909'],
      effectiveDate: '2026-10-06',
      version: '1.0',
      confidence: 'high',
      conflictFlag: false,
      summary: 'Verified EU claims ledger with 520 confirmed claims out of 620 total submissions (83.87% verified share >= 80%).',
      structuredData: {
        eligible_spend_usd: 47500,
        raw_events_count: 620,
        eligible_confirmed_outcomes: 520,
        unverified_excluded: 100,
        secondary_metrics: {
          verified_claim_share_pct: {
            numerator: 520,
            denominator: 620,
            unknownRecords: 0,
            denominatorBasis: 'submitted_claims',
          },
        },
      },
      uploadedAt: now,
    },
  ];
}
