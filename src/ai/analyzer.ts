import { redactUrl } from '../reports/serializers.js';
import type { ReportData } from '../reports/types.js';

export interface AiProviderConfig {
  endpointUrl: string;
  apiKey?: string;
  model: string;
  timeoutMs?: number;
}

export interface AiAnalysisResult {
  enabled: boolean;
  provider?: string;
  summary: string;
  evidence: string[];
  hypotheses: string[];
  recommendations: string[];
}

/**
 * Builds a strictly redacted, compact report payload safe to send to an optional AI provider.
 */
export function buildSafeAiPayload(report: ReportData): Record<string, unknown> {
  return {
    target: {
      url: redactUrl(report.target.url),
      method: report.target.method,
    },
    summary: report.summary,
    latency: report.latency,
    statusCodes: report.statusCodes,
    errors: report.errors,
    insights: report.insights,
    breakingPoint: report.breakingPoint,
    termination: report.termination,
  };
}

/**
 * Generates an optional AI-powered report analysis using an OpenAI-compatible HTTP endpoint.
 * Falls back cleanly without making network calls when no API key is configured.
 */
export async function analyzeReportWithAi(
  report: ReportData,
  config?: Partial<AiProviderConfig>,
): Promise<AiAnalysisResult> {
  const apiKey = config?.apiKey ?? process.env['CROWDLY_AI_API_KEY'];
  if (!apiKey) {
    return {
      enabled: false,
      summary:
        'AI analysis is disabled because no API key is configured (set CROWDLY_AI_API_KEY to enable).',
      evidence: [
        `Total requests: ${report.summary.totalRequests}, failed: ${report.summary.failedRequests} (${report.summary.errorRatePercent.toFixed(1)}%).`,
        `Latency P50: ${report.latency.p50Ms.toFixed(1)}ms, P95: ${report.latency.p95Ms.toFixed(1)}ms, P99: ${report.latency.p99Ms.toFixed(1)}ms.`,
      ],
      hypotheses: report.insights.map((i) => i.hypothesis).filter((h): h is string => Boolean(h)),
      recommendations: [
        'Inspect server logs and error categories for any non-zero failures.',
        'Enable optional DB instrumentation if tail latency spikes correlate with data access.',
      ],
    };
  }

  const endpointUrl =
    config?.endpointUrl ??
    process.env['CROWDLY_AI_ENDPOINT'] ??
    'https://api.openai.com/v1/chat/completions';
  const model = config?.model ?? process.env['CROWDLY_AI_MODEL'] ?? 'gpt-4o-mini';
  const timeoutMs = config?.timeoutMs ?? 20_000;
  const safePayload = buildSafeAiPayload(report);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(endpointUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.1,
        messages: [
          {
            role: 'system',
            content:
              'You are a performance engineer. Analyze only the measured data provided. Never invent metrics. Separate confirmed evidence from hypotheses.',
          },
          { role: 'user', content: JSON.stringify(safePayload) },
        ],
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`AI provider returned HTTP ${response.status}`);
    }

    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data.choices?.[0]?.message?.content?.trim() ?? '';

    return {
      enabled: true,
      provider: endpointUrl,
      summary: content || 'AI provider returned an empty response.',
      evidence: [
        `Analyzed ${report.summary.totalRequests} measured requests at ${report.summary.requestsPerSecond.toFixed(1)} RPS.`,
      ],
      hypotheses: [],
      recommendations: [],
    };
  } finally {
    clearTimeout(timer);
  }
}
