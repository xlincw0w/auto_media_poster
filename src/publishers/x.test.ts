import { describe, expect, it } from 'vitest';
import type { AppConfig } from '../config.js';
import type { Draft, State } from '../types.js';
import { emptyState } from '../state.js';
import { xLength } from '../formatters/xThread.js';
import {
  createXClient,
  explainXError,
  isDuplicateTweetError,
  isRetryable,
  publishThreadToX,
  retryDelayMs,
  type XClientLike,
} from './x.js';
import type { XTokenStore } from '../xTokens.js';

function makeConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    llmBaseUrl: 'https://api.cheaperinference.com/v1',
    llmModel: 'deepseek-v4.1-flash',
    validatorModel: 'deepseek-v4.1-flash',
    llmTimeoutMs: 1000,
    maxRevisions: 2,
    validationThreshold: 85,
    strictValidation: false,
    stateFile: 'unused.json',
    runsDir: 'unused-runs',
    logLevel: 'error',
    dryRun: false,
    xMaxChars: 280,
    xMaxThread: 6,
    xTokenFile: 'unused-tokens.json',
    xCallbackUrl: 'http://127.0.0.1:8765/callback',
    ...overrides,
  };
}

function makeDraft(overrides: Partial<Draft> = {}): Draft {
  return {
    runId: '2026-12-17-a1',
    dateKey: '2026-12-17',
    theme: 'react',
    attempt: 1,
    createdAt: '2026-12-17T09:00:00.000Z',
    tweets: ['Tweet un avec du contexte.', 'Tweet deux avec un lien https://example.com/a', 'Tweet trois.'],
    items: [
      {
        id: 'item-1',
        sourceId: 'src-1',
        sourceName: 'Source 1',
        title: 'Titre',
        url: 'https://example.com/a',
        summary: 'Résumé.',
        publishedAt: '2026-12-17T08:00:00.000Z',
        topics: ['Software Engineering'],
        stack: ['react'],
      },
    ],
    copy: {
      hook: 'hook',
      tip: { title: 't', body: 'b' },
      news: [{ sourceId: 'item-1', title: 'Nouveauté React', whyItMatters: 'w' }],
      hashtags: ['React'],
    },
    generator: 'llm',
    ...overrides,
  };
}

function fakeClient(options: { failFirst?: unknown[] } = {}) {
  const calls: Array<{ text: string; replyId?: string }> = [];
  const failures = [...(options.failFirst ?? [])];
  let n = 0;
  const client: XClientLike = {
    async tweet(text, opts) {
      calls.push({ text, replyId: opts?.reply?.in_reply_to_tweet_id });
      if (failures.length > 0) throw failures.shift();
      n += 1;
      return { data: { id: `tweet-${n}`, text } };
    },
  };
  return { client, calls };
}

describe('publishThreadToX', () => {
  it('posts the thread as a reply chain and persists the state', async () => {
    const { client, calls } = fakeClient();
    const saved: State[] = [];
    const result = await publishThreadToX({
      draft: makeDraft(),
      state: emptyState(),
      config: makeConfig(),
      clientFactory: () => client,
      save: (s) => saved.push(s),
      sleep: async () => {},
    });

    expect(calls).toHaveLength(3);
    expect(calls[0]!.replyId).toBeUndefined();
    expect(calls[1]!.replyId).toBe('tweet-1');
    expect(calls[2]!.replyId).toBe('tweet-2');
    expect(result.tweetIds).toEqual(['tweet-1', 'tweet-2', 'tweet-3']);
    expect(result.thread.status).toBe('published');
    expect(result.thread.rootId).toBe('tweet-1');
    expect(result.state.lastPublishedDateKey).toBe('2026-12-17');
    expect(result.state.postedUrls['https://example.com/a']).toBe('2026-12-17');
    expect(saved.length).toBeGreaterThanOrEqual(4);
    expect(result.skipped).toBe(false);
  });

  it('resumes an interrupted thread without reposting already-posted tweets', async () => {
    const draft = makeDraft();
    const state = emptyState();
    state.threads.push({
      dateKey: '2026-12-17',
      runId: '2026-12-17-a1',
      status: 'publishing',
      tweets: [
        { index: 0, id: 'existing-0', text: draft.tweets[0]! },
        { index: 1, text: draft.tweets[1]! },
        { index: 2, text: draft.tweets[2]! },
      ],
      rootId: 'existing-0',
      updatedAt: '2026-12-17T09:00:00.000Z',
    });
    const { client, calls } = fakeClient();
    const result = await publishThreadToX({
      draft,
      state,
      config: makeConfig(),
      clientFactory: () => client,
      save: () => {},
      sleep: async () => {},
    });
    expect(calls).toHaveLength(2);
    expect(calls[0]!.replyId).toBe('existing-0');
    expect(calls[1]!.replyId).toBe('tweet-1');
    expect(result.tweetIds).toEqual(['existing-0', 'tweet-1', 'tweet-2']);
    expect(result.thread.status).toBe('published');
  });

  it('skips when a thread is already published for the date (unless force)', async () => {
    const state = emptyState();
    state.lastPublishedDateKey = '2026-12-17';
    state.threads.push({
      dateKey: '2026-12-17',
      runId: 'r1',
      status: 'published',
      tweets: [{ index: 0, id: 'x1', text: 't' }],
      rootId: 'x1',
      updatedAt: '2026-12-17T09:00:00.000Z',
    });
    const { client, calls } = fakeClient();
    const result = await publishThreadToX({
      draft: makeDraft(),
      state,
      config: makeConfig(),
      clientFactory: () => client,
      save: () => {},
      sleep: async () => {},
    });
    expect(result.skipped).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it('retries on 429 / 5xx then succeeds', async () => {
    const rateLimitError = { code: 429, rateLimit: { reset: Math.floor(Date.now() / 1000) } };
    const serverError = { code: 503 };
    const { client, calls } = fakeClient({ failFirst: [rateLimitError, serverError] });
    const delays: number[] = [];
    const result = await publishThreadToX({
      draft: makeDraft({ tweets: ['Un seul tweet français.'] }),
      state: emptyState(),
      config: makeConfig(),
      clientFactory: () => client,
      save: () => {},
      sleep: async (ms) => {
        delays.push(ms);
      },
    });
    expect(calls).toHaveLength(3);
    expect(delays).toHaveLength(2);
    expect(delays[0]).toBeGreaterThanOrEqual(1000);
    expect(result.tweetIds).toEqual(['tweet-1']);
  });

  it('does not retry non-retryable errors (e.g. 403 duplicate)', async () => {
    const duplicateError = { code: 403, data: { detail: 'Status is a duplicate', title: 'Forbidden' } };
    const { client, calls } = fakeClient({ failFirst: [duplicateError] });
    await expect(
      publishThreadToX({
        draft: makeDraft({ tweets: ['Un seul tweet français.'] }),
        state: emptyState(),
        config: makeConfig(),
        clientFactory: () => client,
        save: () => {},
        sleep: async () => {},
      }),
    ).rejects.toMatchObject({ code: 403 });
    expect(calls).toHaveLength(1);
  });

  it('refuses to publish a thread that contains English text', async () => {
    const { client, calls } = fakeClient();
    await expect(
      publishThreadToX({
        draft: makeDraft({
          tweets: [
            '📰 Token Pass now starts at $5 for up to $100 in tokens\nUn point clé pour votre stack.\nhttps://example.com/a',
          ],
        }),
        state: emptyState(),
        config: makeConfig(),
        clientFactory: () => client,
        save: () => {},
        sleep: async () => {},
      }),
    ).rejects.toThrow(/français/);
    expect(calls).toHaveLength(0);
  });

  it('clamps a tweet that exceeds the account limit before posting it', async () => {
    const long = "Gardez l'interface réactive pendant les mutations async. ".repeat(10);
    expect(xLength(long)).toBeGreaterThan(280);
    const { client, calls } = fakeClient();
    const result = await publishThreadToX({
      draft: makeDraft({ tweets: [long] }),
      state: emptyState(),
      config: makeConfig(),
      clientFactory: () => client,
      save: () => {},
      sleep: async () => {},
    });
    expect(calls).toHaveLength(1);
    expect(xLength(calls[0]!.text)).toBeLessThanOrEqual(280);
    expect(calls[0]!.text).toContain('…');
    expect(result.thread.tweets[0]!.text).toBe(calls[0]!.text);
    expect(result.tweetIds).toEqual(['tweet-1']);
  });

  it('dry-run previews the clamped text that would actually be posted', async () => {
    const long = "Gardez l'interface réactive pendant les mutations async. ".repeat(10);
    const lines: string[] = [];
    await publishThreadToX({
      draft: makeDraft({ tweets: [long] }),
      state: emptyState(),
      config: makeConfig(),
      dryRun: true,
      clientFactory: () => fakeClient().client,
      save: () => {},
      print: (line) => lines.push(line),
    });
    const body = lines.filter((line) => line && !line.startsWith('[') && !line.startsWith('──'));
    expect(body).toHaveLength(1);
    expect(xLength(body[0]!)).toBeLessThanOrEqual(280);
    expect(body[0]).toContain('…');
  });

  it('dry-run previews the thread without calling the API or mutating state', async () => {
    const { client, calls } = fakeClient();
    const lines: string[] = [];
    const result = await publishThreadToX({
      draft: makeDraft(),
      state: emptyState(),
      config: makeConfig(),
      dryRun: true,
      clientFactory: () => client,
      save: () => {
        throw new Error('save must not be called in dry-run');
      },
      print: (line) => lines.push(line),
    });
    expect(calls).toHaveLength(0);
    expect(result.dryRun).toBe(true);
    expect(result.state.threads).toHaveLength(0);
    expect(lines.join('\n')).toContain('DRY RUN');
    expect(lines.join('\n')).toContain('[1/3]');
  });
});

describe('createXClient (OAuth 2.0 user context)', () => {
  const base = () => makeConfig({ xClientId: 'cid', xClientSecret: 'csecret' });

  it('refuses to build a client without client id/secret', async () => {
    await expect(createXClient(makeConfig(), { loadTokens: () => ({}), saveTokens: () => {} })).rejects.toThrow(
      /X_CLIENT_ID et X_CLIENT_SECRET/,
    );
  });

  it('asks for npm run auth when no refresh token is stored', async () => {
    await expect(createXClient(base(), { loadTokens: () => ({}), saveTokens: () => {} })).rejects.toThrow(
      /npm run auth/,
    );
  });

  it('reuses a fresh access token without refreshing', async () => {
    let refreshed = false;
    const client = await createXClient(base(), {
      loadTokens: () => ({ accessToken: 'at-fresh', expiresAt: 10_000_000 }),
      saveTokens: () => {},
      now: () => 1_000,
      refresh: async () => {
        refreshed = true;
        throw new Error('must not refresh');
      },
    });
    expect(refreshed).toBe(false);
    expect(typeof client.tweet).toBe('function');
  });

  it('refreshes, persists the rotated tokens and returns a working client', async () => {
    const saved: XTokenStore[] = [];
    const posted: string[] = [];
    const client = await createXClient(base(), {
      loadTokens: () => ({ refreshToken: 'rt-old' }),
      saveTokens: (file, tokens) => {
        expect(file).toBe('unused-tokens.json');
        saved.push(tokens);
      },
      now: () => 1_000,
      refresh: async (clientId, clientSecret, refreshToken) => {
        expect([clientId, clientSecret, refreshToken]).toEqual(['cid', 'csecret', 'rt-old']);
        return {
          accessToken: 'at-new',
          refreshToken: 'rt-new',
          expiresIn: 7200,
          client: {
            async tweet(text) {
              posted.push(text);
              return { data: { id: 'tw-1', text } };
            },
          },
        };
      },
    });
    const res = await client.tweet('Bonjour');
    expect(res.data.id).toBe('tw-1');
    expect(posted).toEqual(['Bonjour']);
    expect(saved).toEqual([{ accessToken: 'at-new', refreshToken: 'rt-new', expiresAt: 1_000 + 7_200_000 }]);
  });

  it('uses the X_REFRESH_TOKEN seed when the token file is empty', async () => {
    let used: string | undefined;
    await createXClient(makeConfig({ xClientId: 'cid', xClientSecret: 'csecret', xRefreshToken: 'rt-env' }), {
      loadTokens: () => ({}),
      saveTokens: () => {},
      refresh: async (_clientId, _clientSecret, refreshToken) => {
        used = refreshToken;
        return {
          accessToken: 'at',
          expiresIn: 60,
          client: {
            async tweet(text) {
              return { data: { id: 'x', text } };
            },
          },
        };
      },
    });
    expect(used).toBe('rt-env');
  });

  it('falls back to the X_REFRESH_TOKEN seed when the stored token is rejected', async () => {
    const tried: string[] = [];
    const saved: XTokenStore[] = [];
    const client = await createXClient(
      makeConfig({ xClientId: 'cid', xClientSecret: 'csecret', xRefreshToken: 'rt-seed' }),
      {
        loadTokens: () => ({ refreshToken: 'rt-stale' }),
        saveTokens: (_file, tokens) => saved.push(tokens),
        now: () => 2_000,
        refresh: async (_clientId, _clientSecret, refreshToken) => {
          tried.push(refreshToken);
          if (refreshToken === 'rt-stale') throw new Error('Value passed for the token was invalid.');
          return {
            accessToken: 'at-seed',
            refreshToken: 'rt-rotated',
            expiresIn: 7200,
            client: {
              async tweet(text) {
                return { data: { id: 'tw-seed', text } };
              },
            },
          };
        },
      },
    );
    expect(tried).toEqual(['rt-stale', 'rt-seed']);
    expect(saved).toEqual([{ accessToken: 'at-seed', refreshToken: 'rt-rotated', expiresAt: 2_000 + 7_200_000 }]);
    await expect(client.tweet('ok')).resolves.toMatchObject({ data: { id: 'tw-seed' } });
  });

  it('explains how to recover when X rejects the refresh token', async () => {
    await expect(
      createXClient(base(), {
        loadTokens: () => ({ refreshToken: 'rt-old' }),
        saveTokens: () => {},
        refresh: async () => {
          throw new Error('Value passed for the token was invalid.');
        },
      }),
    ).rejects.toThrow(/révoqué.*npm run auth/s);
  });
});

describe('retry helpers', () => {
  it('classifies retryable errors', () => {
    expect(isRetryable({ code: 429 })).toBe(true);
    expect(isRetryable({ code: 503 })).toBe(true);
    expect(isRetryable({ code: 403 })).toBe(false);
    expect(isRetryable({ code: 401 })).toBe(false);
  });

  it('computes exponential backoff and honors rate-limit reset', () => {
    expect(retryDelayMs({ code: 503 }, 1)).toBe(1000);
    expect(retryDelayMs({ code: 503 }, 3)).toBe(4000);
    expect(retryDelayMs({ code: 503 }, 10)).toBe(30000);
    const future = Math.floor((Date.now() + 5000) / 1000);
    expect(retryDelayMs({ code: 429, rateLimit: { reset: future } }, 1)).toBeGreaterThanOrEqual(4000);
  });

  it('detects duplicate tweet errors', () => {
    expect(isDuplicateTweetError({ code: 403, data: { detail: 'Status is a duplicate.' } })).toBe(true);
    expect(isDuplicateTweetError({ code: 403, data: { errors: [{ code: 187 }] } })).toBe(true);
    expect(isDuplicateTweetError({ code: 403, data: { detail: 'Forbidden' } })).toBe(false);
  });
});
describe('explainXError', () => {
  it('explains depleted X API credits', () => {
    const err = explainXError({
      code: 402,
      data: { status: 402, detail: 'credits depleted', title: 'Payment Required' },
    });
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toMatch(/Crédits X API épuisés.*console\.x\.com/);
  });

  it('explains a rejected token', () => {
    expect((explainXError({ code: 401 }) as Error).message).toMatch(/npm run auth/);
  });

  it('explains the 280-character limit of an account without X Premium', () => {
    const err = explainXError({
      code: 403,
      data: {
        status: 403,
        title: 'Forbidden',
        detail:
          'This account cannot create Posts longer than 280 characters. Shorten the text, or subscribe to X Premium to create longer Posts. A link counts as 23 characters and an emoji as 2.',
      },
    });
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toMatch(/280 caractères pondérés/);
    expect((err as Error).message).toMatch(/X_MAX_CHARS/);
  });

  it('returns other errors untouched', () => {
    const err = { code: 503 };
    expect(explainXError(err)).toBe(err);
  });
});