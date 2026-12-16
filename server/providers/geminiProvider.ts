import { GoogleGenAI } from '@google/genai';
import type {
  ActivityCategory,
  AIModelConfig,
  AIUsageMode,
  ChatAttachment,
  ResearchSource,
} from '../types.ts';

export const FREE_TIER_ELIGIBLE_MODELS = new Set<string>([
  'gemini-4-hydrogen',
  'gemini-3.5-flash-lite',
]);

export const PAID_ONLY_MODELS = new Set<string>([
  'gemini-4-neon',
  'gemini-4-carbon',
  'gemini-4-argon',
  'gemini-3-pro-image',
  'gemini-3.1-flash-lite-image',
  'gemini-nano-banana-3',
  'gemini-omni-1.2-flash',
  'genie-4',
  'lyria-3-clip-preview',
  'lyria-3-pro-preview',
]);

export class PaidModelBlockedError extends Error {
  readonly statusCode = 403;
  constructor(message: string) {
    super(message);
    this.name = 'PaidModelBlockedError';
  }
}

export function assertModelAllowedForMode(
  modelId: string,
  aiUsageMode: AIUsageMode = 'FREE_ONLY'
) {
  if (aiUsageMode === 'FREE_ONLY') {
    if (PAID_ONLY_MODELS.has(modelId) || !FREE_TIER_ELIGIBLE_MODELS.has(modelId)) {
      throw new PaidModelBlockedError(
        `Blocked by FREE_ONLY Cost Protection: "${modelId}" is a paid-tier or unverified model. Only verified free-tier models (gemini-4-hydrogen, gemini-3.5-flash-lite) are allowed.`
      );
    }
  }
}

export interface ProviderHealth {
  providerId: string;
  name: string;
  configured: boolean;
  status: 'Active' | 'Setup Required';
  message: string;
}

export interface FreeConnectionTestResult {
  ok: boolean;
  apiStatus: 'Connected' | 'Setup Required' | 'Rate Limited' | 'Quota Exhausted' | 'Error';
  freeTierStatus: 'Verified Free' | 'Paid Only (Blocked)' | 'Unverified';
  rateLimitStatus: 'Healthy' | 'Rate Limited' | 'Quota Exhausted' | 'Blocked';
  latencyMs: number;
  message: string;
  testedAt: string;
}

export interface StreamChatParams {
  model: string;
  prompt: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  attachments?: ChatAttachment[];
  systemInstruction?: string;
  signal?: AbortSignal;
  onDelta: (chunk: string) => void;
}

export interface StreamChatResult {
  fullText: string;
  inputTokens: number;
  outputTokens: number;
  citations: Array<{ title: string; url: string }>;
  latencyMs: number;
  usedModel?: string;
}

export interface CodingAssistParams {
  model: string;
  action: 'generate' | 'debug' | 'refactor' | 'explain';
  prompt: string;
  projectName: string;
  activeFilePath: string;
  files: Array<{ path: string; language: string; content: string }>;
}

export interface CodingAssistResult {
  explanation: string;
  suggestedFiles: Array<{ path: string; language: string; content: string }>;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
}

export interface ResearchParams {
  model: string;
  topic: string;
  depth: 'quick' | 'standard' | 'deep';
}

export interface ResearchResult {
  summary: string;
  keyFindings: string[];
  fullReportMarkdown: string;
  sources: ResearchSource[];
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
}

export interface ImageGenParams {
  model: string;
  prompt: string;
  stylePrompt?: string;
  aspectRatio: string;
  referenceImage?: { data: string; mimeType: string };
}

export interface ImageGenResult {
  mimeType: string;
  base64Data: string;
  latencyMs: number;
}

export interface VideoGenParams {
  model: string;
  prompt: string;
  aspectRatio: '16:9' | '9:16';
  duration: string;
  resolution: string;
}

export interface VideoGenResult {
  mimeType: string;
  base64Data: string;
  latencyMs: number;
}

export interface MasterAgentPlanResult {
  category: ActivityCategory;
  summary: string;
  steps: Array<{
    title: string;
    tool: string;
    detail: string;
    requiresApproval: boolean;
    consequence?: string;
  }>;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
}

export interface ImageAnalyzeParams {
  model: string;
  prompt: string;
  imageData: string;
  mimeType: string;
  aiUsageMode?: AIUsageMode;
}

export interface ImageAnalyzeResult {
  analysisMarkdown: string;
  suggestedPrompt: string;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
}

export interface AIProviderAdapter {
  readonly id: string;
  readonly name: string;
  isConfigured(): boolean;
  getHealth(): ProviderHealth;
  verifyFreeConnection(modelId?: string): Promise<FreeConnectionTestResult>;
  streamChat(params: StreamChatParams & { aiUsageMode?: AIUsageMode }): Promise<StreamChatResult>;
  codingAssist(params: CodingAssistParams & { aiUsageMode?: AIUsageMode }): Promise<CodingAssistResult>;
  runResearch(params: ResearchParams & { aiUsageMode?: AIUsageMode }): Promise<ResearchResult>;
  analyzeImageFree(params: ImageAnalyzeParams): Promise<ImageAnalyzeResult>;
  generateImage(params: ImageGenParams & { aiUsageMode?: AIUsageMode }): Promise<ImageGenResult>;
  generateVideo(params: VideoGenParams & { aiUsageMode?: AIUsageMode }): Promise<VideoGenResult>;
  planMasterAgent(
    prompt: string,
    model: string,
    aiUsageMode?: AIUsageMode
  ): Promise<MasterAgentPlanResult>;
}

function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

function extractUsageTokens(
  interaction: unknown,
  fallbackInputText: string,
  fallbackOutputText: string
): { inputTokens: number; outputTokens: number } {
  const rec = interaction as {
    usage?: {
      total_input_tokens?: number;
      total_output_tokens?: number;
      input_tokens?: number;
      output_tokens?: number;
    };
  } | null;
  const inputTokens =
    rec?.usage?.total_input_tokens ??
    rec?.usage?.input_tokens ??
    estimateTokens(fallbackInputText);
  const outputTokens =
    rec?.usage?.total_output_tokens ??
    rec?.usage?.output_tokens ??
    estimateTokens(fallbackOutputText);
  return { inputTokens, outputTokens };
}

export function formatGeminiError(err: unknown): { statusCode: number; message: string } {
  if (err instanceof PaidModelBlockedError) {
    return {
      statusCode: 403,
      message: err.message,
    };
  }

  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();

  if (lower.includes('api_key_invalid') || lower.includes('permission_denied') || lower.includes('403')) {
    return {
      statusCode: 403,
      message:
        'Google Gemini rejected the configured API key or model access. Verify your free-tier GEMINI_API_KEY in Settings > Secrets.',
    };
  }
  if (lower.includes('resource_exhausted') || lower.includes('429') || lower.includes('quota')) {
    return {
      statusCode: 429,
      message:
        'Free-tier Gemini API rate limit or daily quota reached. Request halted safely by FREE_ONLY protection (no paid fallback will run). Wait briefly or try Gemini 3.5 Flash Lite.',
    };
  }
  if (lower.includes('503') || lower.includes('high demand') || lower.includes('unavailable')) {
    return {
      statusCode: 503,
      message:
        'Google Gemini free-tier is temporarily experiencing high demand (503). Please tap Retry in a moment.',
    };
  }
  if (lower.includes('timeout') || lower.includes('timed out') || lower.includes('aborted')) {
    return {
      statusCode: 504,
      message:
        'The AI model took too long to respond and timed out safely. Please tap Retry or switch model.',
    };
  }
  if (lower.includes('not_found') || lower.includes('404')) {
    return {
      statusCode: 404,
      message:
        'The selected model is unavailable for the current API key configuration. Switch to Flash Lite (Fast) in the model selector.',
    };
  }
  return {
    statusCode: 502,
    message: raw.length > 260 ? `${raw.slice(0, 260)}…` : raw || 'Gemini API request failed.',
  };
}

export function computeCostUsd(
  modelConfig: AIModelConfig | undefined,
  inputTokens: number,
  outputTokens: number,
  imagesGenerated = 0,
  videosGenerated = 0
): number {
  if (!modelConfig) return 0;
  const tokenCost =
    (inputTokens / 1_000_000) * modelConfig.inputCostPer1M +
    (outputTokens / 1_000_000) * modelConfig.outputCostPer1M;
  const imageCost = imagesGenerated * (modelConfig.perImageCost ?? 0);
  const videoCost = videosGenerated * (modelConfig.perVideoCost ?? 0);
  return Number((tokenCost + imageCost + videoCost).toFixed(6));
}

function sanitizeHttpUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function thinkingConfigForModel(
  modelId: string,
  level: 'minimal' | 'low' | 'medium' | 'high' = 'low'
): { generation_config: { thinking_level: 'minimal' | 'low' | 'medium' | 'high' } } | Record<string, never> {
  if (modelId === 'gemini-3.5-flash-lite') {
    return { generation_config: { thinking_level: 'minimal' } };
  }
  if (modelId === 'gemini-4-hydrogen' || modelId === 'gemini-4-neon') {
    const safeLevel = level === 'minimal' ? 'low' : level;
    return { generation_config: { thinking_level: safeLevel } };
  }
  return {};
}

function alternateFreeModel(modelId: string): string | null {
  if (modelId === 'gemini-3.5-flash-lite') return 'gemini-4-hydrogen';
  if (modelId === 'gemini-4-hydrogen') return 'gemini-3.5-flash-lite';
  return null;
}

function isTransientUpstreamFailure(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('503') ||
    msg.includes('high demand') ||
    msg.includes('unavailable') ||
    msg.includes('timeout') ||
    msg.includes('timed out') ||
    msg.includes('econnreset')
  );
}

export class GoogleGeminiProvider implements AIProviderAdapter {
  readonly id = 'google-gemini';
  readonly name = 'Google Gemini';

  private getApiKey(): string | null {
    const key = process.env.GEMINI_API_KEY?.trim();
    if (!key || key === 'MY_GEMINI_API_KEY') return null;
    return key;
  }

  isConfigured(): boolean {
    return this.getApiKey() !== null;
  }

  getHealth(): ProviderHealth {
    const configured = this.isConfigured();
    return {
      providerId: this.id,
      name: this.name,
      configured,
      status: configured ? 'Active' : 'Setup Required',
      message: configured
        ? 'Server-side Google Gemini Free Tier proxy is ready (FREE_ONLY mode active).'
        : 'GEMINI_API_KEY is not configured on the server. Add a free Google AI Studio key in Settings > Secrets.',
    };
  }

  async verifyFreeConnection(modelId = 'gemini-4-hydrogen'): Promise<FreeConnectionTestResult> {
    const testedAt = new Date().toISOString();
    const started = Date.now();

    if (PAID_ONLY_MODELS.has(modelId) || !FREE_TIER_ELIGIBLE_MODELS.has(modelId)) {
      return {
        ok: false,
        apiStatus: 'Error',
        freeTierStatus: 'Paid Only (Blocked)',
        rateLimitStatus: 'Blocked',
        latencyMs: 0,
        message: `Model "${modelId}" is blocked in FREE_ONLY mode because it requires paid billing.`,
        testedAt,
      };
    }

    if (!this.isConfigured()) {
      return {
        ok: false,
        apiStatus: 'Setup Required',
        freeTierStatus: 'Unverified',
        rateLimitStatus: 'Healthy',
        latencyMs: 0,
        message: 'GEMINI_API_KEY is missing in server secrets. Configure a free key in Settings > Secrets.',
        testedAt,
      };
    }

    try {
      const ai = this.createClient();
      await ai.interactions.create({
        model: modelId,
        input: 'Reply with OK',
        ...(modelId === 'gemini-4-hydrogen'
          ? { generation_config: { thinking_level: 'low' as const } }
          : {}),
        store: false,
      });

      return {
        ok: true,
        apiStatus: 'Connected',
        freeTierStatus: 'Verified Free',
        rateLimitStatus: 'Healthy',
        latencyMs: Date.now() - started,
        message: `Verified live response from free-tier model "${modelId}" (${Date.now() - started}ms).`,
        testedAt,
      };
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      const lower = raw.toLowerCase();
      if (lower.includes('resource_exhausted') || lower.includes('429') || lower.includes('quota')) {
        return {
          ok: false,
          apiStatus: 'Quota Exhausted',
          freeTierStatus: 'Verified Free',
          rateLimitStatus: 'Quota Exhausted',
          latencyMs: Date.now() - started,
          message: 'Free-tier quota or RPM limit reached on Google Gemini. Request halted safely.',
          testedAt,
        };
      }
      return {
        ok: false,
        apiStatus: 'Error',
        freeTierStatus: 'Unverified',
        rateLimitStatus: 'Healthy',
        latencyMs: Date.now() - started,
        message: formatGeminiError(err).message,
        testedAt,
      };
    }
  }

  private createClient(
    apiVersion?: 'v1beta',
    opts?: { timeoutMs?: number; retryAttempts?: number }
  ): GoogleGenAI {
    const apiKey = this.getApiKey();
    if (!apiKey) {
      throw new Error(
        'GEMINI_API_KEY is missing on the server. Configure a free key in Settings > Secrets to run Gemini models.'
      );
    }
    return new GoogleGenAI({
      apiKey,
      ...(apiVersion ? { apiVersion } : {}),
      httpOptions: {
        timeout: opts?.timeoutMs ?? (apiVersion === 'v1beta' ? 300_000 : 35_000),
        retryOptions: {
          attempts: opts?.retryAttempts ?? 2,
          initialDelay: 0.4,
          maxDelay: 1.5,
        },
        headers: { 'User-Agent': 'aistudio-build' },
      },
    });
  }

  async streamChat(params: StreamChatParams & { aiUsageMode?: AIUsageMode }): Promise<StreamChatResult> {
    const mode = params.aiUsageMode ?? 'FREE_ONLY';
    assertModelAllowedForMode(params.model, mode);
    const started = Date.now();

    const conversationContext = params.history
      .slice(-12)
      .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`)
      .join('\n\n');

    const textAttachmentBlocks = (params.attachments || [])
      .filter((a) => a.isText)
      .map((a) => `\n--- Attached File: ${a.name} (${a.mimeType}) ---\n${a.data.slice(0, 24_000)}\n--- End File ---`)
      .join('\n');

    const fullUserPrompt = [
      conversationContext ? `Previous conversation context:\n${conversationContext}\n\nCurrent request:` : '',
      params.prompt,
      textAttachmentBlocks,
    ]
      .filter(Boolean)
      .join('\n\n');

    const imageAttachments = (params.attachments || []).filter(
      (a) => !a.isText && a.mimeType.startsWith('image/')
    );

    const inputPayload =
      imageAttachments.length > 0
        ? [
            ...imageAttachments.map((img) => ({
              type: 'image' as const,
              mime_type: img.mimeType,
              data: img.data,
            })),
            { type: 'text' as const, text: fullUserPrompt },
          ]
        : fullUserPrompt;

    const systemInstruction =
      params.systemInstruction ||
      'You are OSBD AI Agent, the private engineering, strategy, and creative assistant for OSBD Digital Agency. Be direct, thorough, technically accurate, and structured. Format code in fenced markdown blocks with language tags.';

    const runAttempt = async (targetModel: string, timeoutMs: number): Promise<StreamChatResult> => {
      assertModelAllowedForMode(targetModel, mode);
      const ai = this.createClient(undefined, { timeoutMs, retryAttempts: 1 });
      const attemptController = new AbortController();
      const onCallerAbort = () => {
        attemptController.abort(new Error('Request cancelled by user.'));
      };
      if (params.signal) {
        if (params.signal.aborted) {
          throw new Error('Request cancelled by user.');
        }
        params.signal.addEventListener('abort', onCallerAbort, { once: true });
      }

      let gotFirstText = false;
      const firstChunkTimer = setTimeout(() => {
        if (!gotFirstText) {
          attemptController.abort(new Error(`Model ${targetModel} timed out waiting for response.`));
        }
      }, timeoutMs);

      let fullText = '';
      let completedInteraction: unknown = null;

      try {
        const stream = await ai.interactions.create(
          {
            model: targetModel,
            input: inputPayload,
            system_instruction: systemInstruction,
            ...thinkingConfigForModel(targetModel, targetModel === 'gemini-3.5-flash-lite' ? 'minimal' : 'low'),
            stream: true,
            store: false,
          },
          { signal: attemptController.signal, timeout: timeoutMs }
        );

        for await (const event of stream) {
          if (params.signal?.aborted) {
            break;
          }
          if (event.event_type === 'step.delta' && event.delta?.type === 'text' && event.delta.text) {
            if (!gotFirstText) {
              gotFirstText = true;
              clearTimeout(firstChunkTimer);
            }
            fullText += event.delta.text;
            params.onDelta(event.delta.text);
          } else if (event.event_type === 'interaction.completed') {
            completedInteraction = event.interaction;
          } else if (event.event_type === 'error') {
            const errObj = (event as { error?: { message?: string; code?: number } }).error;
            throw new Error(
              errObj?.message || `Upstream Gemini stream error (${errObj?.code ?? 'unknown'}).`
            );
          }
        }
      } finally {
        clearTimeout(firstChunkTimer);
        params.signal?.removeEventListener('abort', onCallerAbort);
      }

      if (!fullText && !params.signal?.aborted) {
        const maybeText = (completedInteraction as { output_text?: string } | null)?.output_text;
        if (maybeText) {
          fullText = maybeText;
          params.onDelta(maybeText);
        } else {
          throw new Error(`Model ${targetModel} returned an empty response.`);
        }
      }

      const { inputTokens, outputTokens } = extractUsageTokens(
        completedInteraction,
        fullUserPrompt,
        fullText
      );

      return {
        fullText,
        inputTokens,
        outputTokens,
        citations: [],
        latencyMs: Date.now() - started,
        usedModel: targetModel,
      };
    };

    try {
      return await runAttempt(params.model, 16_000);
    } catch (err) {
      if (params.signal?.aborted) {
        throw err;
      }
      const fallback = alternateFreeModel(params.model);
      if (fallback && isTransientUpstreamFailure(err)) {
        return await runAttempt(fallback, 18_000);
      }
      throw err;
    }
  }

  async codingAssist(
    params: CodingAssistParams & { aiUsageMode?: AIUsageMode }
  ): Promise<CodingAssistResult> {
    assertModelAllowedForMode(params.model, params.aiUsageMode ?? 'FREE_ONLY');
    const started = Date.now();
    const ai = this.createClient();

    const filesSnapshot = params.files
      .map((f) => `FILE: ${f.path} (${f.language})\n\`\`\`${f.language}\n${f.content}\n\`\`\``)
      .join('\n\n');

    const actionVerb: Record<CodingAssistParams['action'], string> = {
      generate: 'Generate clean, production-grade code or new files for this project.',
      debug: 'Identify root causes, fix bugs, and return corrected file contents.',
      refactor: 'Refactor for clarity, modularity, performance, and type safety.',
      explain: 'Explain the architecture, data flow, and key implementation details clearly (leave suggestedFiles empty unless edits are requested).',
    };

    const promptText = `Project: ${params.projectName}
Active File: ${params.activeFilePath}
Action: ${params.action.toUpperCase()} — ${actionVerb[params.action]}

Developer Request:
${params.prompt}

Current Workspace Files:
${filesSnapshot}`;

    const interaction = await ai.interactions.create({
      model: params.model,
      input: promptText,
      system_instruction:
        'You are a Principal Software Engineer inside OSBD Coding Studio. Return strict JSON matching the schema. When modifying or creating files, return the COMPLETE updated file contents in suggestedFiles so they can be applied safely.',
      ...thinkingConfigForModel(params.model, 'low'),
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            explanation: {
              type: 'string',
              description: 'Clear technical summary, root cause, or explanation of changes.',
            },
            suggestedFiles: {
              type: 'array',
              description: 'Complete file contents to create or update in the workspace.',
              items: {
                type: 'object',
                properties: {
                  path: { type: 'string' },
                  language: { type: 'string' },
                  content: { type: 'string' },
                },
                required: ['path', 'language', 'content'],
              },
            },
          },
          required: ['explanation', 'suggestedFiles'],
        },
      },
    });

    const rawJson = interaction.output_text?.trim() || '{}';
    let parsed: {
      explanation?: string;
      suggestedFiles?: Array<{ path: string; language: string; content: string }>;
    } = {};

    try {
      parsed = JSON.parse(rawJson);
    } catch {
      parsed = { explanation: rawJson, suggestedFiles: [] };
    }

    const { inputTokens, outputTokens } = extractUsageTokens(interaction, promptText, rawJson);

    return {
      explanation: parsed.explanation || 'Completed code analysis.',
      suggestedFiles: Array.isArray(parsed.suggestedFiles) ? parsed.suggestedFiles : [],
      inputTokens,
      outputTokens,
      latencyMs: Date.now() - started,
    };
  }

  async runResearch(
    params: ResearchParams & { aiUsageMode?: AIUsageMode }
  ): Promise<ResearchResult> {
    assertModelAllowedForMode(params.model, params.aiUsageMode ?? 'FREE_ONLY');
    const started = Date.now();
    const ai = this.createClient();

    const depthInstructions: Record<ResearchParams['depth'], string> = {
      quick: 'Deliver a crisp executive brief (approx 300-450 words) with 3-4 key findings.',
      standard: 'Deliver a structured agency research brief (approx 600-900 words) with 5 key findings, market context, and actionable recommendations.',
      deep: 'Deliver a comprehensive strategic intelligence report (approx 1100-1500 words) with 6-8 quantified findings, competitive analysis, risks, and implementation roadmap.',
    };

    const promptText = `Research Topic: ${params.topic}

Instructions:
${depthInstructions[params.depth]}

Format your response using these exact Markdown headings:
## Executive Summary
(2-4 sentences summarizing the core answer)

## Key Findings
- Bullet 1
- Bullet 2
- Bullet 3
(etc.)

## Detailed Analysis
(Thorough, source-grounded analysis with clear subsections)

## Strategic Recommendations for OSBD Digital Agency
(Actionable next steps)

CRITICAL: Only state facts supported by your grounded web search results. Do not invent URLs, dates, or citations.`;

    const interaction = await ai.interactions.create({
      model: params.model,
      input: promptText,
      system_instruction:
        'You are a Senior Research Analyst for OSBD Digital Agency. Use Google Search grounding to gather current, verified information. Never fabricate references.',
      ...thinkingConfigForModel(params.model, params.depth === 'deep' ? 'medium' : 'low'),
      tools: [{ type: 'google_search' }],
      store: false,
    });

    const fullReportMarkdown = interaction.output_text?.trim() || 'No research content returned.';

    // Extract ONLY authentic grounded web citations returned by Google Search tool
    const sourceMap = new Map<string, ResearchSource>();
    for (const step of interaction.steps ?? []) {
      if (step.type === 'model_output') {
        for (const block of step.content ?? []) {
          if (block.type === 'text') {
            for (const ann of block.annotations ?? []) {
              if (ann.type === 'url_citation' && ann.url) {
                const safeUrl = sanitizeHttpUrl(ann.url);
                if (safeUrl && !sourceMap.has(safeUrl)) {
                  let domain = '';
                  try {
                    domain = new URL(safeUrl).hostname.replace(/^www\./, '');
                  } catch {
                    domain = safeUrl;
                  }
                  sourceMap.set(safeUrl, {
                    url: safeUrl,
                    title: ann.title?.trim() || domain,
                    domain,
                  });
                }
              }
            }
          }
        }
      }
    }

    // Parse Executive Summary and Key Findings from Markdown
    const summaryMatch = fullReportMarkdown.match(
      /##\s*Executive Summary\s*\n([\s\S]*?)(?=\n##\s|$)/i
    );
    const summary = summaryMatch
      ? summaryMatch[1].trim()
      : fullReportMarkdown.split('\n\n')[0]?.trim() || fullReportMarkdown.slice(0, 320);

    const findingsMatch = fullReportMarkdown.match(
      /##\s*Key Findings\s*\n([\s\S]*?)(?=\n##\s|$)/i
    );
    const keyFindings = findingsMatch
      ? findingsMatch[1]
          .split('\n')
          .map((l) => l.replace(/^[-*•\d.)\s]+/, '').trim())
          .filter((l) => l.length > 6)
          .slice(0, 8)
      : [];

    const { inputTokens, outputTokens } = extractUsageTokens(
      interaction,
      promptText,
      fullReportMarkdown
    );

    return {
      summary,
      keyFindings,
      fullReportMarkdown,
      sources: Array.from(sourceMap.values()),
      inputTokens,
      outputTokens,
      latencyMs: Date.now() - started,
    };
  }

  async analyzeImageFree(params: ImageAnalyzeParams): Promise<ImageAnalyzeResult> {
    assertModelAllowedForMode(params.model, params.aiUsageMode ?? 'FREE_ONLY');
    const started = Date.now();
    const ai = this.createClient();

    const promptText = `Analyze this image for OSBD Digital Agency.
User request: ${params.prompt.trim()}

Return strict JSON with:
1. "analysisMarkdown": clear markdown critique covering visual composition, color palette, typography/layout hierarchy, accessibility/contrast, and brand recommendations.
2. "suggestedPrompt": a polished, production-ready image generation prompt someone could reuse later if image rendering is enabled.`;

    const interaction = await ai.interactions.create({
      model: params.model,
      input: [
        {
          type: 'image',
          data: params.imageData,
          mime_type: params.mimeType,
        },
        {
          type: 'text',
          text: promptText,
        },
      ],
      system_instruction:
        'You are a Senior Brand Art Director at OSBD Digital Agency. Analyze uploaded images thoroughly and return strict JSON.',
      ...thinkingConfigForModel(params.model, 'low'),
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            analysisMarkdown: { type: 'string' },
            suggestedPrompt: { type: 'string' },
          },
          required: ['analysisMarkdown', 'suggestedPrompt'],
        },
      },
    });

    const raw = interaction.output_text?.trim() || '{}';
    let parsed: { analysisMarkdown?: string; suggestedPrompt?: string } = {};
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = { analysisMarkdown: raw, suggestedPrompt: params.prompt.trim() };
    }

    const { inputTokens, outputTokens } = extractUsageTokens(interaction, promptText, raw);

    return {
      analysisMarkdown: parsed.analysisMarkdown || 'Completed image analysis.',
      suggestedPrompt: parsed.suggestedPrompt || params.prompt.trim(),
      inputTokens,
      outputTokens,
      latencyMs: Date.now() - started,
    };
  }

  async generateImage(
    params: ImageGenParams & { aiUsageMode?: AIUsageMode }
  ): Promise<ImageGenResult> {
    assertModelAllowedForMode(params.model, params.aiUsageMode ?? 'FREE_ONLY');
    const started = Date.now();
    const ai = this.createClient();

    const combinedPrompt = params.stylePrompt?.trim()
      ? `${params.prompt.trim()}. Visual direction & style: ${params.stylePrompt.trim()}`
      : params.prompt.trim();

    const inputPayload = params.referenceImage
      ? [
          {
            type: 'image' as const,
            data: params.referenceImage.data,
            mime_type: params.referenceImage.mimeType,
          },
          {
            type: 'text' as const,
            text: combinedPrompt,
          },
        ]
      : combinedPrompt;

    const responseFormat =
      params.model === 'gemini-nano-banana-3'
        ? {
            type: 'image' as const,
            aspect_ratio: params.aspectRatio,
            image_size: '1K' as const,
          }
        : {
            type: 'image' as const,
            aspect_ratio: params.aspectRatio,
          };

    const interaction = await ai.interactions.create({
      model: params.model,
      input: inputPayload,
      response_format: responseFormat,
      store: false,
    });

    const img = interaction.output_image;
    if (!img?.data) {
      throw new Error('The image model did not return image data. Try refining your prompt.');
    }

    return {
      mimeType: img.mime_type || 'image/png',
      base64Data: img.data,
      latencyMs: Date.now() - started,
    };
  }

  async generateVideo(
    params: VideoGenParams & { aiUsageMode?: AIUsageMode }
  ): Promise<VideoGenResult> {
    assertModelAllowedForMode(params.model, params.aiUsageMode ?? 'FREE_ONLY');
    const started = Date.now();
    const mediaBetaAi = this.createClient('v1beta');

    const interaction = await mediaBetaAi.interactions.create(
      {
        model: params.model,
        input: params.prompt.trim(),
        background: false,
        store: false,
        stream: false,
        response_format: {
          type: 'video',
          aspect_ratio: params.aspectRatio,
          duration: params.duration,
          resolution: params.resolution,
        },
      },
      { timeout: 300_000 }
    );

    const videoPart = interaction.output_video;
    let videoBuffer: Buffer;
    let mimeType = videoPart?.mime_type || 'video/mp4';

    if (videoPart?.data) {
      videoBuffer = Buffer.from(videoPart.data, 'base64');
    } else if (videoPart?.uri) {
      const parsedUri = new URL(videoPart.uri);
      if (
        parsedUri.protocol !== 'https:' ||
        parsedUri.hostname !== 'generativelanguage.googleapis.com'
      ) {
        throw new Error(`Unexpected video output host: ${parsedUri.origin}`);
      }
      const upstream = await fetch(parsedUri, {
        headers: { 'x-goog-api-key': this.getApiKey() ?? '' },
      });
      if (!upstream.ok) {
        throw new Error(`Video download failed with status ${upstream.status}`);
      }
      mimeType = upstream.headers.get('content-type') || mimeType;
      videoBuffer = Buffer.from(await upstream.arrayBuffer());
    } else {
      throw new Error(`No video output returned (status: ${interaction.status ?? 'unknown'})`);
    }

    return {
      mimeType,
      base64Data: videoBuffer.toString('base64'),
      latencyMs: Date.now() - started,
    };
  }

  async planMasterAgent(
    prompt: string,
    model: string,
    aiUsageMode: AIUsageMode = 'FREE_ONLY'
  ): Promise<MasterAgentPlanResult> {
    assertModelAllowedForMode(model, aiUsageMode);
    const started = Date.now();
    const ai = this.createClient();

    const planningPrompt = `Analyze this user task for OSBD Master Agent and create a concise execution plan:
"${prompt}"

Available internal tools:
- "ai_chat": General reasoning, research, strategy, writing, debugging explanations, or analyzing uploaded content.
- "coding_studio": Generating or modifying project code files in Coding Studio.
- "image_studio": Generating or editing visual assets via Gemini image models (blocked in FREE_ONLY).
- "destructive_action": Any request to delete files/projects, publish externally, send external emails/messages, or modify team permissions (MUST set requiresApproval: true).

Rules:
- Select 2 to 4 crisp steps.
- Only mark requiresApproval: true if the user asks to delete, overwrite/publish externally, send messages, or alter admin/team settings.`;

    const interaction = await ai.interactions.create({
      model,
      input: planningPrompt,
      system_instruction:
        'You are the OSBD Master Agent Orchestrator. Produce strict JSON planning data.',
      ...thinkingConfigForModel(model, 'low'),
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            category: {
              type: 'string',
              description: 'One of: chat, coding, research, image, video, agent',
            },
            summary: {
              type: 'string',
              description: 'One sentence summarizing the execution strategy.',
            },
            steps: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  title: { type: 'string' },
                  tool: { type: 'string' },
                  detail: { type: 'string' },
                  requiresApproval: { type: 'boolean' },
                  consequence: { type: 'string' },
                },
                required: ['title', 'tool', 'detail', 'requiresApproval'],
              },
            },
          },
          required: ['category', 'summary', 'steps'],
        },
      },
    });

    const raw = interaction.output_text?.trim() || '{}';
    let parsed: {
      category?: string;
      summary?: string;
      steps?: Array<{
        title: string;
        tool: string;
        detail: string;
        requiresApproval: boolean;
        consequence?: string;
      }>;
    } = {};

    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = {
        category: 'chat',
        summary: 'Respond directly via OSBD AI Chat.',
        steps: [
          {
            title: 'Analyze task & generate answer',
            tool: 'ai_chat',
            detail: 'Process request with Gemini.',
            requiresApproval: false,
          },
        ],
      };
    }

    const validCategories: ActivityCategory[] = [
      'chat',
      'coding',
      'research',
      'image',
      'video',
      'agent',
    ];
    const category = validCategories.includes(parsed.category as ActivityCategory)
      ? (parsed.category as ActivityCategory)
      : 'chat';

    const { inputTokens, outputTokens } = extractUsageTokens(interaction, planningPrompt, raw);

    return {
      category,
      summary: parsed.summary || 'Task analyzed by OSBD Master Agent.',
      steps:
        Array.isArray(parsed.steps) && parsed.steps.length > 0
          ? parsed.steps.slice(0, 4)
          : [
              {
                title: 'Execute primary tool',
                tool: 'ai_chat',
                detail: 'Complete request via Gemini.',
                requiresApproval: false,
              },
            ],
      inputTokens,
      outputTokens,
      latencyMs: Date.now() - started,
    };
  }
}

// Provider Registry — allows adding future providers without rebuilding the app
export class ProviderRegistry {
  private adapters = new Map<string, AIProviderAdapter>();

  constructor() {
    this.register(new GoogleGeminiProvider());
  }

  register(adapter: AIProviderAdapter) {
    this.adapters.set(adapter.id, adapter);
  }

  get(providerId = 'google-gemini'): AIProviderAdapter {
    const adapter = this.adapters.get(providerId);
    if (!adapter) {
      throw new Error(`AI provider "${providerId}" is not registered.`);
    }
    return adapter;
  }

  listHealth(): ProviderHealth[] {
    return Array.from(this.adapters.values()).map((a) => a.getHealth());
  }
}

export const providerRegistry = new ProviderRegistry();
