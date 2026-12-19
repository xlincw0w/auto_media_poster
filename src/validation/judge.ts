import { z } from 'zod';
import type { LlmClient, LlmUsage } from '../llm/client.js';
import { chatJson } from '../llm/json.js';
import { buildValidatorMessages } from '../llm/prompts.js';
import type { Draft, VerdictIssue } from '../types.js';

export const judgeResponseSchema = z.object({
  score: z.coerce.number().min(0).max(100),
  issues: z
    .array(
      z.object({
        code: z.string().min(1),
        severity: z.enum(['critical', 'major', 'minor']),
        field: z.string().optional(),
        message: z.string().min(1),
      }),
    )
    .default([]),
  summary: z.string().default(''),
});

export type JudgeResponse = z.infer<typeof judgeResponseSchema>;

export interface JudgeResult {
  score: number;
  issues: VerdictIssue[];
  summary: string;
  model: string;
  repaired: boolean;
  usage?: LlmUsage;
  requestId?: string;
}

/** Process B — independent LLM judge (temperature 0) over the assembled thread + its sources. */
export async function judgeDraft(options: {
  client: LlmClient;
  model: string;
  draft: Draft;
}): Promise<JudgeResult> {
  const messages = buildValidatorMessages({ draft: options.draft });
  const result = await chatJson({
    client: options.client,
    schema: judgeResponseSchema,
    system: messages.system,
    user: messages.user,
    model: options.model,
    temperature: 0,
  });
  const data = result.data;
  return {
    score: Math.round(Math.min(100, Math.max(0, data.score))),
    issues: data.issues.map((issue) => ({
      code: issue.code,
      severity: issue.severity,
      field: issue.field,
      message: issue.message,
    })),
    summary: data.summary,
    model: result.model,
    repaired: result.repaired,
    usage: result.usage,
    requestId: result.requestId,
  };
}
