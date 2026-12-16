import { GoogleGenAI } from '@google/genai';
import {
  assertModelAllowedForMode,
  FREE_TIER_ELIGIBLE_MODELS,
} from '../providers/geminiProvider.ts';
import type { AIUsageMode } from '../types.ts';
import type { IndicatorSeriesResult, SyncAuditReport } from './types.ts';

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY is not configured on the server. Add a free Google AI Studio key in Secrets.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      timeout: 120_000,
      headers: { 'User-Agent': 'aistudio-build' },
    },
  });
}

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil((text || '').length / 4));
}

export async function askGroundedResearchAssistant(params: {
  model: string;
  aiUsageMode: AIUsageMode;
  symbol: string;
  timeframe: string;
  datasetName: string;
  dataSourceName: string;
  question: string;
  indicators: IndicatorSeriesResult;
  syncAudit: SyncAuditReport;
  patternSummary?: Array<{ patternName: string; occurrencesTotal: number; horizon1UpRate: number | null }>;
}): Promise<{
  answerMarkdown: string;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
}> {
  const safeModel = FREE_TIER_ELIGIBLE_MODELS.has(params.model)
    ? params.model
    : 'gemini-3.5-flash-lite';
  assertModelAllowedForMode(safeModel, params.aiUsageMode);

  const started = Date.now();
  const ai = getGeminiClient();

  const snapshot = {
    symbol: params.symbol,
    timeframe: params.timeframe,
    datasetName: params.datasetName,
    dataSourceName: params.dataSourceName,
    candleCount: params.indicators.candleCount,
    firstTimestampUtc: params.syncAudit.firstTs,
    latestTimestampUtc: params.syncAudit.lastTs,
    syncStatus: params.syncAudit.syncStatus,
    missingIntervalsCount: params.syncAudit.missingIntervalsCount,
    latestIndicators: params.indicators.latest,
    supportLevels: params.indicators.supportLevels,
    resistanceLevels: params.indicators.resistanceLevels,
    insufficientDataWarnings: params.indicators.insufficientDataWarnings,
    syncWarnings: params.syncAudit.warnings,
    topHistoricalPatterns: (params.patternSummary || []).slice(0, 5),
  };

  const prompt = `Ground your educational analysis STRICTLY on the following verified database metrics and indicator snapshot:

\`\`\`json
${JSON.stringify(snapshot, null, 2)}
\`\`\`

Researcher's Question:
${params.question.trim()}

Instructions:
1. Reference the exact numbers, timestamps, and warnings above (do NOT invent prices, candles, or statistics).
2. If any indicator is null or candleCount is insufficient, explain why it cannot be interpreted yet.
3. Explicitly note data-source limitations (external reference vs Quotex OTC/live) and statistical uncertainty.
4. NEVER issue actionable BUY/SELL/CALL/PUT instructions or claim the next candle is predictable.`;

  const systemInstruction =
    'You are an educational quantitative market research analyst inside Quotex Research Lab (OSBD AI Agent). You interpret historical datasets, indicators, regimes, and data-quality constraints objectively. Strictly prohibit live trade signals, BUY/SELL advice, or next-candle guarantees.';

  const interaction = await ai.interactions.create({
    model: safeModel,
    input: prompt,
    system_instruction: systemInstruction,
    ...(safeModel === 'gemini-4-hydrogen'
      ? { generation_config: { thinking_level: 'low' as const } }
      : {}),
    store: false,
  });

  const answerMarkdown = interaction.output_text?.trim() || 'No research explanation returned.';
  const rec = interaction as {
    usage?: { total_input_tokens?: number; total_output_tokens?: number; input_tokens?: number; output_tokens?: number };
  };
  const inputTokens = rec.usage?.total_input_tokens ?? rec.usage?.input_tokens ?? estimateTokens(prompt);
  const outputTokens =
    rec.usage?.total_output_tokens ?? rec.usage?.output_tokens ?? estimateTokens(answerMarkdown);

  return {
    answerMarkdown,
    inputTokens,
    outputTokens,
    latencyMs: Date.now() - started,
  };
}

export interface ChartVisionStructuredResult {
  visibleElements: string[];
  inferredContext: string[];
  unverifiedOrMissing: string[];
  detectedIndicators: string[];
  detectedPatterns: string[];
  supportResistanceNotes: string[];
  educationalSummary: string;
  limitationsNote: string;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
}

export async function analyzeQuotexChartScreenshot(params: {
  model: string;
  aiUsageMode: AIUsageMode;
  symbolHint: string;
  timeframeHint: string;
  question: string;
  imageBase64: string;
  imageMimeType: string;
  comparisonImageBase64?: string;
  comparisonImageMimeType?: string;
}): Promise<ChartVisionStructuredResult> {
  const safeModel = FREE_TIER_ELIGIBLE_MODELS.has(params.model)
    ? params.model
    : 'gemini-4-hydrogen';
  assertModelAllowedForMode(safeModel, params.aiUsageMode);

  const started = Date.now();
  const ai = getGeminiClient();

  const isComparison = Boolean(params.comparisonImageBase64 && params.comparisonImageMimeType);
  const promptText = `Analyze ${isComparison ? 'these two chart screenshots side-by-side' : 'this uploaded financial chart screenshot'} for strictly educational technical research.
Context hints supplied by researcher: Pair=${params.symbolHint || 'Unspecified'}, Timeframe=${params.timeframeHint || 'Unspecified'}.
Researcher Question: ${params.question.trim() || 'Analyze visible structure, indicators, support/resistance, and chart limitations.'}

STRICT RULES:
- Separate facts cleanly into:
  1) "visibleElements": ONLY elements, labels, price ticks, indicator overlays, or candle colors directly readable in the image. Never invent obscured numbers or timestamps.
  2) "inferredContext": Educational technical structure observations (trend slope, range compression, indicator alignment, visual comparison diffs if 2 images).
  3) "unverifiedOrMissing": Exact items that cannot be verified from a static screenshot (exact OHLC digits if cropped, bid/ask spread, OTC vs interbank feed, missing history left of screen).
- Do NOT output BUY/SELL signals, entry triggers, or next-candle predictions.
Return strict JSON matching the schema.`;

  const inputParts: Array<
    | { type: 'image'; data: string; mime_type: string }
    | { type: 'text'; text: string }
  > = [
    { type: 'image', data: params.imageBase64, mime_type: params.imageMimeType },
  ];
  if (isComparison && params.comparisonImageBase64 && params.comparisonImageMimeType) {
    inputParts.push({
      type: 'image',
      data: params.comparisonImageBase64,
      mime_type: params.comparisonImageMimeType,
    });
  }
  inputParts.push({ type: 'text', text: promptText });

  const interaction = await ai.interactions.create({
    model: safeModel,
    input: inputParts,
    system_instruction:
      'You are an educational Chart Structure & Visual Verification Analyst. Never fabricate prices/timestamps not legible in the screenshot, and never issue trading signals.',
    ...(safeModel === 'gemini-4-hydrogen'
      ? { generation_config: { thinking_level: 'low' as const } }
      : {}),
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          visibleElements: { type: 'array', items: { type: 'string' } },
          inferredContext: { type: 'array', items: { type: 'string' } },
          unverifiedOrMissing: { type: 'array', items: { type: 'string' } },
          detectedIndicators: { type: 'array', items: { type: 'string' } },
          detectedPatterns: { type: 'array', items: { type: 'string' } },
          supportResistanceNotes: { type: 'array', items: { type: 'string' } },
          educationalSummary: { type: 'string' },
          limitationsNote: { type: 'string' },
        },
        required: [
          'visibleElements',
          'inferredContext',
          'unverifiedOrMissing',
          'detectedIndicators',
          'detectedPatterns',
          'supportResistanceNotes',
          'educationalSummary',
          'limitationsNote',
        ],
      },
    },
  });

  const raw = interaction.output_text?.trim() || '{}';
  let parsed: Partial<ChartVisionStructuredResult> = {};
  try {
    parsed = JSON.parse(raw) as Partial<ChartVisionStructuredResult>;
  } catch {
    parsed = {
      visibleElements: ['Visual response returned unstructured text; see educationalSummary.'],
      inferredContext: [],
      unverifiedOrMissing: ['Structured JSON parsing failed; exact chart coordinates unverified.'],
      detectedIndicators: [],
      detectedPatterns: [],
      supportResistanceNotes: [],
      educationalSummary: raw,
      limitationsNote: 'Static screenshot analysis is observational and cannot predict future candles.',
    };
  }

  const rec = interaction as {
    usage?: { total_input_tokens?: number; total_output_tokens?: number; input_tokens?: number; output_tokens?: number };
  };
  const inputTokens = rec.usage?.total_input_tokens ?? rec.usage?.input_tokens ?? estimateTokens(promptText);
  const outputTokens = rec.usage?.total_output_tokens ?? rec.usage?.output_tokens ?? estimateTokens(raw);

  return {
    visibleElements: Array.isArray(parsed.visibleElements) ? parsed.visibleElements : [],
    inferredContext: Array.isArray(parsed.inferredContext) ? parsed.inferredContext : [],
    unverifiedOrMissing: Array.isArray(parsed.unverifiedOrMissing) ? parsed.unverifiedOrMissing : [],
    detectedIndicators: Array.isArray(parsed.detectedIndicators) ? parsed.detectedIndicators : [],
    detectedPatterns: Array.isArray(parsed.detectedPatterns) ? parsed.detectedPatterns : [],
    supportResistanceNotes: Array.isArray(parsed.supportResistanceNotes) ? parsed.supportResistanceNotes : [],
    educationalSummary:
      parsed.educationalSummary || 'Completed educational visual inspection of uploaded chart screenshot.',
    limitationsNote:
      parsed.limitationsNote ||
      'Educational visual inspection only — a static screenshot cannot validate tick-level execution, spread, or future price action.',
    inputTokens,
    outputTokens,
    latencyMs: Date.now() - started,
  };
}
