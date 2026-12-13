import type { ParsedRequestStructure } from '../shared/types.ts';

const GEO_PATTERNS = [
  /\b(US|USA|United States|UK|United Kingdom|EU|EMEA|APAC|LATAM|North America|Canada|Germany|France|India|Australia|Japan|California|Texas|New York|Texas|Florida|London)\b/gi,
];

const AUDIENCE_PATTERNS = [
  /\b(new customers?|returning customers?|enterprise|SMB|mid-market|students?|households?|first-time buyers?|subscribers?|loyalty members?|B2B|B2C|high-intent|lapsed users?|mobile users?)\b/gi,
];

const ATTRIBUTION_PATTERNS = [
  /\b(first[- ]touch|last[- ]touch|multi[- ]touch|incrementality|holdout|A\/B test|randomized experiment|click[- ]through|view[- ]through|\d+[- ]day attribution|\d+[- ]day window)\b/gi,
];

const EVIDENCE_PATTERNS = [
  /\b(signed agreement|contract|audit|invoice|fulfillment log|delivery confirmation|CRM|payment ledger|creative|video|screenshot|experiment log|cohort report|return ledger|cancellation log)\b/gi,
];

const RESTRICTION_PATTERNS = [
  /\b(full booking blocks?|no partial blocks?|shared budget cap|one per household|one per company|per-campaign limit|minimum outcomes?|must not exceed|cannot exceed|at least|no negative net value|exclude canceled|exclude returned|verified only)\b/gi,
];

const EXCEPTION_PATTERNS = [
  /\b(except|unless|excluding|waived|override|grandfather|exempt|carve[- ]out)\b/gi,
];

const UNCERTAINTY_PATTERNS = [
  /\b(pending|unresolved|unverified|missing|incomplete|conflicting|estimated|provisional|disputed|unknown)\b/gi,
];

function uniqueMatches(text: string, patterns: RegExp[]): string[] {
  const found = new Set<string>();
  for (const regex of patterns) {
    const matches = text.match(regex);
    if (matches) {
      for (const m of matches) {
        found.add(m.trim());
      }
    }
  }
  return Array.from(found);
}

export function parseIsoDateStrict(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString();
}

export function classifyOutcomeEvent(successEvent: string): string {
  const s = successEvent.toLowerCase();
  if (s.includes('return')) return 'returned_orders';
  if (s.includes('cancel')) return 'canceled_orders';
  if (s.includes('retain') || s.includes('retention')) return 'retained_orders';
  if (s.includes('deliver')) return 'delivered_orders';
  if (s.includes('fulfill')) return 'fulfilled_orders';
  if (s.includes('paid') && s.includes('order')) return 'paid_orders';
  if (s.includes('verified') && (s.includes('purchase') || s.includes('order'))) return 'verified_purchases';
  if (s.includes('order') || s.includes('purchase')) return 'orders';
  if (s.includes('demo') && s.includes('attend')) return 'attended_demos';
  if (s.includes('review')) return 'submitted_reviews';
  if (s.includes('claim')) return 'confirmed_claims';
  if (s.includes('first') && s.includes('open')) return 'first_app_opens';
  if (s.includes('install')) return 'installs';
  if (s.includes('click')) return 'clicks';
  if (s.includes('impression')) return 'impressions';
  return 'eligible_events';
}

export function parseMarketingRequestText(params: {
  question: string;
  as_of: string;
  decision_deadline: string;
  success_event: string;
  objective: string;
}): ParsedRequestStructure {
  const { question, as_of, decision_deadline, success_event, objective } = params;
  const combined = `${question} ${success_event}`;

  const asOfIso = parseIsoDateStrict(as_of);
  const deadlineIso = parseIsoDateStrict(decision_deadline);
  let daysUntilDeadline: number | null = null;
  if (asOfIso && deadlineIso) {
    const diffMs = new Date(deadlineIso).getTime() - new Date(asOfIso).getTime();
    daysUntilDeadline = Math.round((diffMs / (1000 * 60 * 60 * 24)) * 100) / 100;
  }

  const windowMatch = combined.match(/(\d+)[- ]day/i);
  const windowDays = windowMatch ? Number(windowMatch[1]) : null;

  const lower = combined.toLowerCase();
  const requiresFullBlocks =
    lower.includes('full block') ||
    lower.includes('no partial block') ||
    lower.includes('full booking block') ||
    lower.includes('discrete block');
  const hasSharedBudgetCap =
    lower.includes('shared budget') ||
    lower.includes('shared cap') ||
    lower.includes('combined budget');

  let requiredDecisionFormat = 'structured_recommendation_with_metrics';
  if (lower.includes('allocate') || lower.includes('budget split')) {
    requiredDecisionFormat = 'budget_allocation_plan';
  } else if (lower.includes('approve') || lower.includes('launch') || lower.includes('pause') || lower.includes('scale')) {
    requiredDecisionFormat = 'go_no_go_campaign_decision';
  } else if (lower.includes('which variant') || lower.includes('which channel') || lower.includes('select')) {
    requiredDecisionFormat = 'ranked_option_selection';
  } else if (objective === 'net_value') {
    requiredDecisionFormat = 'net_value_optimization_decision';
  }

  return {
    geography: uniqueMatches(question, GEO_PATTERNS),
    audience: uniqueMatches(question, AUDIENCE_PATTERNS),
    attributionRules: uniqueMatches(combined, ATTRIBUTION_PATTERNS),
    evidenceRequirements: uniqueMatches(combined, EVIDENCE_PATTERNS),
    restrictions: uniqueMatches(combined, RESTRICTION_PATTERNS),
    exceptions: uniqueMatches(question, EXCEPTION_PATTERNS),
    uncertaintyFlags: uniqueMatches(question, UNCERTAINTY_PATTERNS),
    requiredDecisionFormat,
    outcomeCategory: classifyOutcomeEvent(success_event),
    requiresFullBlocks,
    hasSharedBudgetCap,
    windowDays,
    asOfIso,
    deadlineIso,
    daysUntilDeadline,
  };
}
