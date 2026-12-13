import type {
  EvidenceRecord,
  MarketingRequest,
  OutcomeVerificationResult,
} from '../shared/types.ts';
import { classifyOutcomeEvent } from './requestParser.ts';

export interface RawEventRecord {
  event_id: string;
  event_type: string;
  household_id?: string;
  company_id?: string;
  user_id?: string;
  campaign_id?: string;
  occurred_at?: string;
  paid?: boolean;
  fulfilled?: boolean;
  delivered?: boolean;
  returned?: boolean;
  canceled?: boolean;
  verified?: boolean;
  within_attribution_window?: boolean;
  within_return_window?: boolean;
  is_first_event?: boolean;
  excluded?: boolean;
}

export interface OutcomeVerificationOptions {
  householdLimit?: number;
  companyLimit?: number;
  campaignLimit?: number;
  requireFirstEventOnly?: boolean;
}

export function verifyEventsDeterministic(
  successEvent: string,
  events: RawEventRecord[],
  options: OutcomeVerificationOptions = {}
): OutcomeVerificationResult {
  const normalizedClass = classifyOutcomeEvent(successEvent);
  const seenEventIds = new Set<string>();
  const householdCounts = new Map<string, number>();
  const companyCounts = new Map<string, number>();
  const campaignCounts = new Map<string, number>();

  let deduplicatedExcluded = 0;
  let limitExcluded = 0;
  let windowExcluded = 0;
  let unverifiedExcluded = 0;
  let eligibleConfirmed = 0;

  const rulesApplied: string[] = [
    `success_event_class=${normalizedClass}`,
    'event_id_deduplication',
  ];
  if (options.householdLimit) rulesApplied.push(`household_limit=${options.householdLimit}`);
  if (options.companyLimit) rulesApplied.push(`company_limit=${options.companyLimit}`);
  if (options.campaignLimit) rulesApplied.push(`campaign_limit=${options.campaignLimit}`);
  if (options.requireFirstEventOnly) rulesApplied.push('first_event_only');

  for (const ev of events) {
    if (seenEventIds.has(ev.event_id)) {
      deduplicatedExcluded++;
      continue;
    }
    seenEventIds.add(ev.event_id);

    if (ev.excluded) {
      unverifiedExcluded++;
      continue;
    }

    if (ev.within_attribution_window === false) {
      windowExcluded++;
      continue;
    }

    if (options.requireFirstEventOnly && ev.is_first_event === false) {
      unverifiedExcluded++;
      continue;
    }

    // Strict event definition compliance
    const evClass = classifyOutcomeEvent(ev.event_type);
    if (evClass !== normalizedClass && ev.event_type.toLowerCase() !== successEvent.toLowerCase()) {
      unverifiedExcluded++;
      continue;
    }

    if (normalizedClass === 'paid_orders' && (ev.paid !== true || ev.canceled === true)) {
      unverifiedExcluded++;
      continue;
    }
    if (normalizedClass === 'fulfilled_orders' && (ev.fulfilled !== true || ev.canceled === true)) {
      unverifiedExcluded++;
      continue;
    }
    if (normalizedClass === 'delivered_orders' && (ev.delivered !== true || ev.canceled === true)) {
      unverifiedExcluded++;
      continue;
    }
    if (
      normalizedClass === 'retained_orders' &&
      (ev.returned === true || ev.canceled === true || ev.within_return_window === true)
    ) {
      windowExcluded++;
      continue;
    }
    if (
      (normalizedClass === 'verified_purchases' ||
        normalizedClass === 'confirmed_claims' ||
        normalizedClass === 'attended_demos' ||
        normalizedClass === 'submitted_reviews') &&
      ev.verified !== true
    ) {
      unverifiedExcluded++;
      continue;
    }

    // Household, company, and campaign caps
    if (options.householdLimit && ev.household_id) {
      const count = householdCounts.get(ev.household_id) ?? 0;
      if (count >= options.householdLimit) {
        limitExcluded++;
        continue;
      }
      householdCounts.set(ev.household_id, count + 1);
    }
    if (options.companyLimit && ev.company_id) {
      const count = companyCounts.get(ev.company_id) ?? 0;
      if (count >= options.companyLimit) {
        limitExcluded++;
        continue;
      }
      companyCounts.set(ev.company_id, count + 1);
    }
    if (options.campaignLimit && ev.campaign_id) {
      const count = campaignCounts.get(ev.campaign_id) ?? 0;
      if (count >= options.campaignLimit) {
        limitExcluded++;
        continue;
      }
      campaignCounts.set(ev.campaign_id, count + 1);
    }

    eligibleConfirmed++;
  }

  return {
    successEvent,
    normalizedEventClass: normalizedClass,
    rawEventsCount: events.length,
    eligibleConfirmedOutcomes: eligibleConfirmed,
    deduplicatedExcluded,
    limitExcluded,
    windowExcluded,
    unverifiedExcluded,
    rulesApplied,
    evidenceBacked: true,
    notes: [
      `Verified ${eligibleConfirmed} of ${events.length} raw events against exact definition "${successEvent}".`,
    ],
  };
}

export function verifyOutcomesFromEvidence(
  request: MarketingRequest,
  evidenceList: EvidenceRecord[]
): OutcomeVerificationResult {
  const normalizedClass = classifyOutcomeEvent(request.success_event);

  // Check if any linked evidence provides raw event records or verified outcome counts
  for (const ev of evidenceList) {
    const payload = ev.structuredData as Record<string, unknown> | undefined;
    if (!payload) continue;

    if (Array.isArray(payload.events)) {
      const qLower = request.question.toLowerCase();
      return verifyEventsDeterministic(request.success_event, payload.events as RawEventRecord[], {
        householdLimit: qLower.includes('household') ? 1 : undefined,
        companyLimit: qLower.includes('company') ? 1 : undefined,
        requireFirstEventOnly: qLower.includes('first-time') || qLower.includes('first event'),
      });
    }

    if (typeof payload.eligible_confirmed_outcomes === 'number') {
      const rawCount =
        typeof payload.raw_events_count === 'number'
          ? payload.raw_events_count
          : payload.eligible_confirmed_outcomes;
      const dedup = typeof payload.deduplicated_excluded === 'number' ? payload.deduplicated_excluded : 0;
      const limits = typeof payload.limit_excluded === 'number' ? payload.limit_excluded : 0;
      const win = typeof payload.window_excluded === 'number' ? payload.window_excluded : 0;
      const unv = typeof payload.unverified_excluded === 'number' ? payload.unverified_excluded : 0;

      return {
        successEvent: request.success_event,
        normalizedEventClass: normalizedClass,
        rawEventsCount: rawCount,
        eligibleConfirmedOutcomes: payload.eligible_confirmed_outcomes,
        deduplicatedExcluded: dedup,
        limitExcluded: limits,
        windowExcluded: win,
        unverifiedExcluded: unv,
        rulesApplied: [
          `success_event_class=${normalizedClass}`,
          `source_evidence=${ev.fileName}`,
          ...(Array.isArray(payload.rules_applied) ? (payload.rules_applied as string[]) : []),
        ],
        evidenceBacked: true,
        notes: [
          `Verified from ${ev.fileName} (${ev.locationRef}): ${payload.eligible_confirmed_outcomes} eligible confirmed outcomes.`,
        ],
      };
    }
  }

  return {
    successEvent: request.success_event,
    normalizedEventClass: normalizedClass,
    rawEventsCount: null,
    eligibleConfirmedOutcomes: null,
    deduplicatedExcluded: 0,
    limitExcluded: 0,
    windowExcluded: 0,
    unverifiedExcluded: 0,
    rulesApplied: [`success_event_class=${normalizedClass}`],
    evidenceBacked: false,
    notes: [
      `No uploaded evidence record confirms "${request.success_event}" counts for ${request.case_id} (${request.campaign_id}). Outcome count cannot be fabricated.`,
    ],
  };
}
