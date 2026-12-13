import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type {
  AttributionAnalysisResult,
  EvidenceRecord,
  FinancialCalculationResult,
  MarketingRequest,
  OutcomeVerificationResult,
  SecondaryMetricEvaluation,
} from '../shared/types.ts';

export const GEMINI_MODEL = 'gemini-4-hydrogen';

let cachedClient: GoogleGenAI | null = null;

export function isGeminiConfigured(): boolean {
  const key = (process.env.GEMINI_API_KEY ?? '').trim();
  return key.length > 10 && key !== 'MY_GEMINI_API_KEY';
}

function getClient(): GoogleGenAI {
  if (!isGeminiConfigured()) {
    throw new Error(
      'GEMINI_API_KEY is not configured on the server. Add your key in Settings > Secrets to enable Gemini synthesis.'
    );
  }
  if (!cachedClient) {
    cachedClient = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedClient;
}

async function withTimeoutAndRetry<T>(
  fn: () => Promise<T>,
  timeoutMs = 25000,
  maxRetries = 2
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const result = await Promise.race([
        fn(),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error(`Gemini request timed out after ${timeoutMs}ms`)), timeoutMs)
        ),
      ]);
      return result;
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      // Do not retry auth or invalid argument errors
      if (msg.includes('403') || msg.includes('400') || msg.includes('API_KEY_INVALID')) {
        throw err;
      }
      if (attempt < maxRetries) {
        const delayMs = 600 * Math.pow(2, attempt);
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }
  }
  throw lastError;
}

export interface GeminiDecisionSynthesis {
  recommendation: string;
  rationale: string;
  confidenceLevel: 'high' | 'medium' | 'low' | 'uncertain';
  keyRisks: string[];
  nextEvidenceNeeded: string[];
}

/**
 * Uses server-side Gemini ('gemini-4-hydrogen') with structured JSON output
 * strictly grounded on deterministic financial/secondary/outcome calculations.
 * Gemini is explicitly forbidden from altering or inventing financial figures.
 */
export async function synthesizeCaseDecisionWithGemini(params: {
  request: MarketingRequest;
  outcome: OutcomeVerificationResult;
  financial: FinancialCalculationResult;
  secondary: SecondaryMetricEvaluation;
  attribution: AttributionAnalysisResult;
  evidence: EvidenceRecord[];
}): Promise<GeminiDecisionSynthesis> {
  const ai = getClient();
  const { request, outcome, financial, secondary, attribution, evidence } = params;

  const prompt = JSON.stringify({
    instructions:
      'Produce an evidence-grounded marketing campaign decision. Never alter deterministic numbers or invent missing evidence. If evidence is missing or uncertain, explicitly state uncertainty.',
    case: {
      case_id: request.case_id,
      campaign_id: request.campaign_id,
      question: request.question,
      as_of: request.as_of,
      decision_deadline: request.decision_deadline,
      objective: request.objective,
      budget_usd: request.budget_usd,
      success_event: request.success_event,
      secondary_constraint: `${request.secondary_metric} ${request.secondary_operator} ${request.secondary_limit_pct}%`,
    },
    deterministic_outcome: outcome,
    deterministic_financial: financial,
    deterministic_secondary: secondary,
    deterministic_attribution: attribution,
    linked_evidence: evidence.map((e) => ({
      fileName: e.fileName,
      locationRef: e.locationRef,
      confidence: e.confidence,
      conflictFlag: e.conflictFlag,
      summary: e.summary,
    })),
  });

  return withTimeoutAndRetry(async () => {
    const response = await ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: prompt,
      config: {
        systemInstruction:
          'You are CampaignIQ AI Decision Agent. Output concise, factual enterprise marketing decisions strictly grounded in the provided deterministic calculations and cited evidence. Never fabricate numbers, agreements, or timestamps.',
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            recommendation: {
              type: Type.STRING,
              description: 'Concise actionable decision (1-2 sentences).',
            },
            rationale: {
              type: Type.STRING,
              description: 'Factual explanation citing exact deterministic figures and evidence files.',
            },
            confidenceLevel: {
              type: Type.STRING,
              description: 'One of: high, medium, low, uncertain',
            },
            keyRisks: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            nextEvidenceNeeded: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
          },
          required: ['recommendation', 'rationale', 'confidenceLevel', 'keyRisks', 'nextEvidenceNeeded'],
        },
      },
    });

    const parsed = JSON.parse((response.text ?? '{}').trim()) as GeminiDecisionSynthesis;
    const validConf = ['high', 'medium', 'low', 'uncertain'].includes(parsed.confidenceLevel)
      ? parsed.confidenceLevel
      : 'uncertain';
    return {
      recommendation: parsed.recommendation || 'Decision requires additional evidence.',
      rationale: parsed.rationale || 'Unable to produce rationale.',
      confidenceLevel: validConf,
      keyRisks: Array.isArray(parsed.keyRisks) ? parsed.keyRisks : [],
      nextEvidenceNeeded: Array.isArray(parsed.nextEvidenceNeeded) ? parsed.nextEvidenceNeeded : [],
    };
  });
}

export interface MultimodalCreativeAnalysis {
  summary: string;
  detectedElements: string[];
  messagingClarity: string;
  complianceObservations: string[];
  causalAttributionWarning: string;
}

/**
 * Multimodal creative & evidence analysis using Gemini inlineData (images/PDFs).
 * Never invents video timestamps or unproven causal claims.
 */
export async function analyzeMediaEvidenceWithGemini(params: {
  fileName: string;
  mimeType: string;
  base64Data: string;
  campaignContext: string;
}): Promise<MultimodalCreativeAnalysis> {
  const ai = getClient();

  return withTimeoutAndRetry(async () => {
    const response = await ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: params.mimeType,
              data: params.base64Data,
            },
          },
          {
            text: `Analyze this uploaded marketing creative/evidence asset (${params.fileName}) in context: ${params.campaignContext}. Describe only what is directly visible or present in the file. Explicitly note that visual inspection alone cannot establish causal conversion lift without a randomized A/B experiment.`,
          },
        ],
      },
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            summary: { type: Type.STRING },
            detectedElements: { type: Type.ARRAY, items: { type: Type.STRING } },
            messagingClarity: { type: Type.STRING },
            complianceObservations: { type: Type.ARRAY, items: { type: Type.STRING } },
            causalAttributionWarning: { type: Type.STRING },
          },
          required: [
            'summary',
            'detectedElements',
            'messagingClarity',
            'complianceObservations',
            'causalAttributionWarning',
          ],
        },
      },
    });

    return JSON.parse((response.text ?? '{}').trim()) as MultimodalCreativeAnalysis;
  }, 30000, 1);
}
