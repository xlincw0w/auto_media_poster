import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { chatJson, extractJson } from './json.js';
import type { LlmCallOptions, LlmClient } from './client.js';

const schema = z.object({ hook: z.string().min(1), count: z.number().int() });

function fakeClient(responses: string[]): LlmClient & { calls: LlmCallOptions[] } {
  const calls: LlmCallOptions[] = [];
  let index = 0;
  return {
    calls,
    async chat(options) {
      calls.push(options);
      const text = responses[Math.min(index, responses.length - 1)]!;
      index += 1;
      return { text, model: 'deepseek-v4.1-flash', usage: { promptTokens: 10, completionTokens: 5 } };
    },
  };
}

describe('extractJson', () => {
  it('parses plain JSON', () => {
    expect(extractJson('{"a":1}')).toEqual({ a: 1 });
  });

  it('parses fenced JSON blocks', () => {
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
  });

  it('extracts the first JSON object surrounded by prose', () => {
    expect(extractJson('Voici le résultat : {"a":1} — bonne journée')).toEqual({ a: 1 });
  });

  it('throws when no JSON object is present', () => {
    expect(() => extractJson('pas de json ici')).toThrow(/No JSON object/);
  });
});

describe('chatJson', () => {
  const system = 'system';
  const user = 'user';

  it('returns the validated data on first try', async () => {
    const client = fakeClient(['{"hook":"Salut","count":2}']);
    const result = await chatJson({ client, schema, system, user });
    expect(result.data).toEqual({ hook: 'Salut', count: 2 });
    expect(result.repaired).toBe(false);
    expect(client.calls).toHaveLength(1);
    expect(client.calls[0]!.temperature).toBeUndefined();
  });

  it('repairs once with a stateless single-turn call', async () => {
    const client = fakeClient(['pas du json', '{"hook":"Salut","count":3}']);
    const result = await chatJson({ client, schema, system, user });
    expect(result.repaired).toBe(true);
    expect(result.data).toEqual({ hook: 'Salut', count: 3 });
    expect(client.calls).toHaveLength(2);
    // repair call is a fresh user message (never an assistant-history replay)
    expect(client.calls[1]!.temperature).toBe(0);
    expect(client.calls[1]!.user).toContain('Réponse précédente');
  });

  it('throws when the output is still invalid after repair', async () => {
    const client = fakeClient(['{"hook":"","count":1}', '{"hook":"","count":1}']);
    await expect(chatJson({ client, schema, system, user })).rejects.toThrow(/failed validation after repair/);
  });

  it('skips the repair call when repair=false', async () => {
    const client = fakeClient(['{"hook":"","count":1}']);
    await expect(chatJson({ client, schema, system, user, repair: false })).rejects.toThrow(
      /failed validation/,
    );
    expect(client.calls).toHaveLength(1);
  });
});
