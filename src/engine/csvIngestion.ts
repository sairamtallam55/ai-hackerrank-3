import crypto from 'node:crypto';
import { parse } from 'csv-parse/sync';
import {
  REQUIRED_CSV_COLUMNS,
  type DatasetNamespace,
  type IngestionReport,
  type MarketingRequest,
} from '../shared/types.ts';
import { parseMarketingRequestText } from './requestParser.ts';

function parseOptionalNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  const cleaned = trimmed.replace(/[$,%]/g, '').replace(/,/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

export interface CsvIngestionResult {
  requests: MarketingRequest[];
  report: IngestionReport;
}

export function ingestMarketingRequestsCsv(
  rawCsv: string,
  fileName: string,
  namespace: DatasetNamespace
): CsvIngestionResult {
  const sha256 = crypto.createHash('sha256').update(rawCsv, 'utf8').digest('hex');

  // Parse header first to validate exact column structure
  const rawMatrix = parse(rawCsv, {
    bom: true,
    skip_empty_lines: true,
    relax_quotes: false,
    relax_column_count: true,
  }) as string[][];

  if (rawMatrix.length === 0) {
    throw new Error('CSV file is empty. No header or data rows were found.');
  }

  const headerRow = rawMatrix[0].map((col) => col.trim());
  const missingColumns = REQUIRED_CSV_COLUMNS.filter((c) => !headerRow.includes(c));
  const extraColumns = headerRow.filter(
    (c) => !(REQUIRED_CSV_COLUMNS as readonly string[]).includes(c)
  );

  if (missingColumns.length > 0) {
    throw new Error(
      `CSV schema validation failed. Missing required columns: ${missingColumns.join(', ')}`
    );
  }

  const colIndex = new Map<string, number>();
  headerRow.forEach((name, idx) => colIndex.set(name, idx));

  const getCell = (row: string[], col: string): string => {
    const idx = colIndex.get(col);
    if (idx === undefined || idx >= row.length) return '';
    return row[idx] ?? '';
  };

  const requests: MarketingRequest[] = [];
  const seenCaseIds = new Set<string>();
  const duplicateCaseIds: string[] = [];
  const campaignSet = new Set<string>();
  const successEventSet = new Set<string>();
  const secondaryMetricSet = new Set<string>();
  const objectiveDistribution: Record<string, number> = {};
  const secondaryOperatorDistribution: Record<string, number> = {};
  const invalidDateRows: string[] = [];
  const warnings: string[] = [];

  const blankCounts = {
    budget_usd: 0,
    outcome_value_usd: 0,
    incentive_cost_usd: 0,
    secondary_limit_pct: 0,
    as_of: 0,
    decision_deadline: 0,
  };

  let truncatedQuestionCheckPassed = true;

  for (let i = 1; i < rawMatrix.length; i++) {
    const row = rawMatrix[i];
    if (row.every((cell) => cell.trim() === '')) {
      continue;
    }

    const case_id = getCell(row, 'case_id').trim();
    const campaign_id = getCell(row, 'campaign_id').trim();
    const question = getCell(row, 'question'); // Preserve verbatim without truncation
    const as_of = getCell(row, 'as_of').trim();
    const decision_deadline = getCell(row, 'decision_deadline').trim();
    const budget_raw = getCell(row, 'budget_usd').trim();
    const objective = getCell(row, 'objective').trim();
    const success_event = getCell(row, 'success_event').trim();
    const outcome_value_raw = getCell(row, 'outcome_value_usd').trim();
    const incentive_cost_raw = getCell(row, 'incentive_cost_usd').trim();
    const secondary_metric = getCell(row, 'secondary_metric').trim();
    const secondary_operator = getCell(row, 'secondary_operator').trim();
    const secondary_limit_raw = getCell(row, 'secondary_limit_pct').trim();

    if (!case_id) {
      warnings.push(`Row ${i + 1} has a blank case_id.`);
    } else if (seenCaseIds.has(case_id)) {
      duplicateCaseIds.push(case_id);
    } else {
      seenCaseIds.add(case_id);
    }

    if (question.trim().length < 5) {
      truncatedQuestionCheckPassed = false;
      warnings.push(`Row ${i + 1} (${case_id}) has an unexpectedly short or empty question.`);
    }

    if (campaign_id) campaignSet.add(campaign_id);
    if (success_event) successEventSet.add(success_event);
    if (secondary_metric) secondaryMetricSet.add(secondary_metric);

    if (objective) {
      objectiveDistribution[objective] = (objectiveDistribution[objective] ?? 0) + 1;
    }
    if (secondary_operator) {
      secondaryOperatorDistribution[secondary_operator] =
        (secondaryOperatorDistribution[secondary_operator] ?? 0) + 1;
    }

    // Preserve blanks strictly as null — NEVER coerce blank financial inputs to 0
    const budget_usd = parseOptionalNumber(budget_raw);
    const outcome_value_usd = parseOptionalNumber(outcome_value_raw);
    const incentive_cost_usd = parseOptionalNumber(incentive_cost_raw);
    const secondary_limit_pct = parseOptionalNumber(secondary_limit_raw);

    if (budget_raw === '') blankCounts.budget_usd++;
    if (outcome_value_raw === '') blankCounts.outcome_value_usd++;
    if (incentive_cost_raw === '') blankCounts.incentive_cost_usd++;
    if (secondary_limit_raw === '') blankCounts.secondary_limit_pct++;
    if (as_of === '') blankCounts.as_of++;
    if (decision_deadline === '') blankCounts.decision_deadline++;

    const parsed = parseMarketingRequestText({
      question,
      as_of,
      decision_deadline,
      success_event,
      objective,
    });

    if ((as_of !== '' && !parsed.asOfIso) || (decision_deadline !== '' && !parsed.deadlineIso)) {
      invalidDateRows.push(case_id || `row_${i + 1}`);
    }

    requests.push({
      case_id,
      row_index: i,
      dataset_namespace: namespace,
      campaign_id,
      question,
      as_of,
      decision_deadline,
      budget_usd,
      budget_raw,
      objective,
      success_event,
      outcome_value_usd,
      outcome_value_raw,
      incentive_cost_usd,
      incentive_cost_raw,
      secondary_metric,
      secondary_operator,
      secondary_limit_pct,
      secondary_limit_raw,
      parsed,
    });
  }

  if (duplicateCaseIds.length > 0) {
    warnings.push(`Detected ${duplicateCaseIds.length} duplicate case_id entries.`);
  }
  if (invalidDateRows.length > 0) {
    warnings.push(`Detected ${invalidDateRows.length} rows with unparseable dates.`);
  }
  if (blankCounts.outcome_value_usd > 0) {
    warnings.push(
      `outcome_value_usd is blank in ${blankCounts.outcome_value_usd} rows (preserved as null; not coerced to 0).`
    );
  }
  if (blankCounts.incentive_cost_usd > 0) {
    warnings.push(
      `incentive_cost_usd is blank in ${blankCounts.incentive_cost_usd} rows (preserved as null; not coerced to 0).`
    );
  }

  const rows500 = requests.length === 500;
  const uniqueCases500 = seenCaseIds.size === 500 && duplicateCaseIds.length === 0;
  const campaigns30 = campaignSet.size === 30;
  const columns13 = headerRow.length === 13 && missingColumns.length === 0;
  const successEvents30 = successEventSet.size === 30;
  const secondaryMetrics33 = secondaryMetricSet.size === 33;

  const report: IngestionReport = {
    datasetNamespace: namespace,
    fileName,
    ingestedAt: new Date().toISOString(),
    sha256,
    totalRowsRead: requests.length,
    uniqueCaseIds: seenCaseIds.size,
    duplicateCaseIds,
    uniqueCampaigns: campaignSet.size,
    campaignIds: Array.from(campaignSet).sort(),
    columnCount: headerRow.length,
    columnsFound: headerRow,
    missingColumns,
    extraColumns,
    distinctSuccessEvents: Array.from(successEventSet).sort(),
    distinctSecondaryMetrics: Array.from(secondaryMetricSet).sort(),
    objectiveDistribution,
    secondaryOperatorDistribution,
    blankCounts,
    invalidDateRows,
    truncatedQuestionCheckPassed,
    matchesOfficialProfile: {
      rows500,
      uniqueCases500,
      campaigns30,
      columns13,
      successEvents30,
      secondaryMetrics33,
      allVerified:
        rows500 &&
        uniqueCases500 &&
        campaigns30 &&
        columns13 &&
        successEvents30 &&
        secondaryMetrics33,
    },
    warnings,
  };

  return { requests, report };
}
