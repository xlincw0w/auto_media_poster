import type { z } from 'zod';
import type { LlmCallResult, LlmClient } from './client.js';

/** Extracts a JSON value from raw LLM text (plain JSON, fenced block, or JSON surrounded by prose). */
export function extractJson(text: string): unknown {
  let t = text.trim();
  const fence = t.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fence?.[1]) t = fence[1].trim();
  try {
    return JSON.parse(t);
  } catch {
    // fall through to brace extraction
  }
  const start = t.indexOf('{');
  const end = t.lastIndexOf('}');
  if (start >= 0 && end > start) {
    return JSON.parse(t.slice(start, end + 1));
  }
  throw new Error('No JSON object found in LLM response');
}

function tryParse<T>(text: string, schema: z.ZodType<T>): { ok: true; data: T } | { ok: false; error: string } {
  let obj: unknown;
  try {
    obj = extractJson(text);
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
  const res = schema.safeParse(obj);
  if (res.success) return { ok: true, data: res.data };
  return {
    ok: false,
    error: res.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; '),
  };
}

export interface ChatJsonOptions<T> {
  client: LlmClient;
  schema: z.ZodType<T>;
  system: string;
  user: string;
  model?: string;
  temperature?: number;
  /** When false, a validation failure throws immediately (no repair call). Default true. */
  repair?: boolean;
}

export interface ChatJsonResult<T> {
  data: T;
  raw: string;
  repaired: boolean;
  model: string;
  usage?: LlmCallResult['usage'];
  requestId?: string;
}

/**
 * Calls the LLM and validates the JSON output against a zod schema.
 * Every call is stateless/single-turn: the repair attempt includes the invalid
 * output in fresh user text (never as assistant history), which avoids the
 * DeepSeek `reasoning_content` replay requirement.
 */
export async function chatJson<T>(options: ChatJsonOptions<T>): Promise<ChatJsonResult<T>> {
  const first = await options.client.chat({
    model: options.model,
    system: options.system,
    user: options.user,
    temperature: options.temperature,
  });
  const parsed = tryParse(first.text, options.schema);
  if (parsed.ok) {
    return {
      data: parsed.data,
      raw: first.text,
      repaired: false,
      model: first.model,
      usage: first.usage,
      requestId: first.requestId,
    };
  }
  if (options.repair === false) {
    throw new Error(`LLM output failed validation: ${parsed.error}`);
  }

  const repairUser = [
    options.user,
    '',
    '---',
    `Ta réponse précédente était invalide (${parsed.error}).`,
    'Réponse précédente :',
    first.text,
    '',
    'Renvoie UNIQUEMENT un objet JSON valide conforme au schéma demandé, sans texte autour ni balises de code.',
  ].join('\n');

  const second = await options.client.chat({
    model: options.model,
    system: options.system,
    user: repairUser,
    temperature: 0,
  });
  const parsed2 = tryParse(second.text, options.schema);
  if (!parsed2.ok) {
    throw new Error(`LLM output failed validation after repair: ${parsed2.error}`);
  }
  return {
    data: parsed2.data,
    raw: second.text,
    repaired: true,
    model: second.model,
    usage: second.usage,
    requestId: second.requestId,
  };
}
