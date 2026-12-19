import OpenAI from 'openai';
import type { AppConfig } from '../config.js';
import { logger } from '../logger.js';

export interface LlmUsage {
  promptTokens: number;
  completionTokens: number;
}

export interface LlmCallOptions {
  model?: string;
  system: string;
  user: string;
  temperature?: number;
}

export interface LlmCallResult {
  text: string;
  model: string;
  usage?: LlmUsage;
  requestId?: string;
}

export interface LlmClient {
  chat(options: LlmCallOptions): Promise<LlmCallResult>;
}

function isUnsupportedResponseFormat(err: unknown): boolean {
  const msg = JSON.stringify(err ?? '').toLowerCase();
  if (!msg.includes('response_format') && !msg.includes('json_object')) return false;
  return (
    msg.includes('unsupported') ||
    msg.includes('not supported') ||
    msg.includes('invalid') ||
    msg.includes('unrecognized') ||
    msg.includes('response_format')
  );
}

/**
 * OpenAI-compatible client pointed at Cheaper Inference
 * (`https://api.cheaperinference.com/v1`), model `deepseek-v4.1-flash` by default.
 */
export function createOpenAiClient(
  config: AppConfig,
  overrides: { apiKey?: string; baseURL?: string } = {},
): LlmClient {
  const apiKey = overrides.apiKey ?? config.llmApiKey;
  if (!apiKey) {
    throw new Error('LLM API key missing: set LLM_API_KEY (or CHEAPER_INFERENCE_API_KEY) in .env');
  }
  const baseURL = overrides.baseURL ?? config.llmBaseUrl;
  const client = new OpenAI({
    apiKey,
    baseURL,
    timeout: config.llmTimeoutMs,
    maxRetries: 2,
  });

  return {
    async chat(call: LlmCallOptions): Promise<LlmCallResult> {
      const model = call.model ?? config.llmModel;
      const baseParams = {
        model,
        temperature: call.temperature ?? 0.4,
        messages: [
          { role: 'system' as const, content: call.system },
          { role: 'user' as const, content: call.user },
        ],
      };

      let response;
      try {
        response = await client.chat.completions.create({
          ...baseParams,
          response_format: { type: 'json_object' },
        });
      } catch (err) {
        if (isUnsupportedResponseFormat(err)) {
          logger.warn('response_format=json_object refusé par le endpoint — nouvel essai sans', {
            detail: err instanceof Error ? err.message : String(err),
          });
          response = await client.chat.completions.create(baseParams);
        } else {
          throw err;
        }
      }

      const text = response.choices[0]?.message?.content ?? '';
      const requestId = (response as unknown as { _request_id?: string })._request_id;
      const usage = response.usage
        ? {
            promptTokens: response.usage.prompt_tokens ?? 0,
            completionTokens: response.usage.completion_tokens ?? 0,
          }
        : undefined;
      return { text, model, usage, requestId };
    },
  };
}

export function createLlmClient(config: AppConfig): LlmClient {
  return createOpenAiClient(config);
}
