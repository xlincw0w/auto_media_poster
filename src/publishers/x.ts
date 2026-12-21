import { TwitterApi } from 'twitter-api-v2';
import type { AppConfig } from '../config.js';
import type { Draft, State, ThreadRecord, ThreadTweet } from '../types.js';
import type { PublishResult } from './interface.js';
import { logger } from '../logger.js';
import { saveState, pruneState, withPostedItems } from '../state.js';
import { normalizeUrl } from '../pipeline/normalize.js';
import { clampTweetText, xLength } from '../formatters/xThread.js';
import { isFrenchText, newsHeadlineOf } from '../text/language.js';
import {
  isAccessTokenFresh,
  loadXTokens,
  mergeRefreshedTokens,
  resolveRefreshToken,
  saveXTokens,
  type XTokenStore,
} from '../xTokens.js';

export interface XClientLike {
  tweet(
    text: string,
    options?: { reply?: { in_reply_to_tweet_id: string } },
  ): Promise<{ data: { id: string; text: string } }>;
}

/** OAuth 2.0 user-context factory (OAuth 1.0a is disabled for newly created X apps). */
export type XClientFactory = (config: AppConfig) => XClientLike | Promise<XClientLike>;

export interface RefreshedXTokens {
  accessToken: string;
  refreshToken?: string;
  expiresIn: number;
  client: XClientLike;
}

export type XTokenRefresher = (
  clientId: string,
  clientSecret: string,
  refreshToken: string,
) => Promise<RefreshedXTokens>;

/** Injectable side effects (tests use fakes; production uses the token file and the X API). */
export interface XClientDeps {
  loadTokens?: (filePath: string) => XTokenStore;
  saveTokens?: (filePath: string, tokens: XTokenStore) => void;
  refresh?: XTokenRefresher;
  now?: () => number;
}

/** Wraps a twitter-api-v2 client so the rest of the publisher only sees `tweet()`. */
export function toXClient(api: TwitterApi): XClientLike {
  const v2 = api.readWrite.v2;
  return {
    async tweet(text, options) {
      const res = await v2.tweet(text, options?.reply ? { reply: options.reply } : undefined);
      return { data: { id: res.data.id, text: res.data.text ?? text } };
    },
  };
}

const refreshWithTwitterApi: XTokenRefresher = async (clientId, clientSecret, refreshToken) => {
  const bootstrap = new TwitterApi({ clientId, clientSecret });
  const refreshed = await bootstrap.refreshOAuth2Token(refreshToken);
  return {
    accessToken: refreshed.accessToken,
    refreshToken: refreshed.refreshToken,
    expiresIn: refreshed.expiresIn,
    client: toXClient(refreshed.client),
  };
};

/**
 * Builds an OAuth 2.0 user-context client for the account that publishes.
 * Reuses the stored access token while it is fresh (2 h lifetime), otherwise refreshes
 * it with the stored refresh token and persists the rotated pair (X rotates on every use).
 */
export async function createXClient(config: AppConfig, deps: XClientDeps = {}): Promise<XClientLike> {
  const clientId = config.xClientId;
  const clientSecret = config.xClientSecret;
  if (!clientId || !clientSecret) {
    throw new Error(
      'Identifiants X manquants : renseignez X_CLIENT_ID et X_CLIENT_SECRET dans .env (OAuth 2.0). ' +
        'Les clés OAuth 1.0a (X_APP_KEY/X_APP_SECRET) ne sont plus proposées aux nouvelles apps X.',
    );
  }
  const loadTokens = deps.loadTokens ?? loadXTokens;
  const saveTokens = deps.saveTokens ?? saveXTokens;
  const now = deps.now ?? Date.now;
  const tokens = loadTokens(config.xTokenFile);

  if (isAccessTokenFresh(tokens, now())) {
    return toXClient(new TwitterApi(tokens.accessToken!));
  }

  const refreshToken = resolveRefreshToken(tokens, config.xRefreshToken);
  if (!refreshToken) {
    throw new Error(
      'Aucun token utilisateur X : lancez « npm run auth » pour autoriser le compte qui publie ' +
        '(ou renseignez X_REFRESH_TOKEN).',
    );
  }

  const refresh = deps.refresh ?? refreshWithTwitterApi;
  // The token file wins, but a stale file (restored cache/volume) must not block a fresh
  // X_REFRESH_TOKEN seed: retry once with the seed when X rejects the stored token.
  const seed = resolveRefreshToken({}, config.xRefreshToken);
  const candidates = seed && seed !== refreshToken ? [refreshToken, seed] : [refreshToken];
  let lastError: unknown;
  for (const candidate of candidates) {
    try {
      const refreshed = await refresh(clientId, clientSecret, candidate);
      saveTokens(config.xTokenFile, mergeRefreshedTokens({ refreshToken: candidate }, refreshed, now()));
      logger.info('Token OAuth 2.0 X rafraîchi', { file: config.xTokenFile, expiresIn: refreshed.expiresIn });
      return refreshed.client;
    } catch (err) {
      lastError = err;
      if (candidate !== candidates[candidates.length - 1]) {
        logger.warn('Refresh token du fichier refusé — nouvel essai avec X_REFRESH_TOKEN');
      }
    }
  }
  const detail = lastError instanceof Error ? lastError.message : String(lastError);
  throw new Error(
    `Rafraîchissement du token X refusé (${detail}). Le refresh token est probablement révoqué : ` +
      'relancez « npm run auth ».',
  );
}

export function isRetryable(err: unknown): boolean {
  const e = err as { code?: number; status?: number; data?: { status?: number } } | null;
  const status = e?.data?.status ?? e?.status;
  const code = e?.code;
  if (code === 429 || status === 429) return true;
  if (typeof status === 'number' && status >= 500) return true;
  if (typeof code === 'number' && code >= 500) return true;
  return false;
}

export function retryDelayMs(err: unknown, attempt: number): number {
  const e = err as
    | { code?: number; rateLimit?: { reset?: number }; headers?: Record<string, string> }
    | null;
  const reset = e?.rateLimit?.reset ?? Number(e?.headers?.['x-rate-limit-reset']);
  if ((e?.code === 429 || e?.rateLimit) && Number.isFinite(reset) && (reset ?? 0) > 0) {
    return Math.max(1000, (reset as number) * 1000 - Date.now());
  }
  return Math.min(30_000, 1000 * 2 ** Math.max(0, attempt - 1));
}

export function isDuplicateTweetError(err: unknown): boolean {
  const e = err as
    | { code?: number; data?: { detail?: string; title?: string; errors?: Array<{ code?: number }> } }
    | null;
  if (e?.code !== 403) return false;
  const detail = `${e.data?.detail ?? ''} ${e.data?.title ?? ''}`.toLowerCase();
  if (detail.includes('duplicate')) return true;
  return Array.isArray(e.data?.errors) && e.data.errors.some((x) => x.code === 187);
}

/** Turns a raw X API error into an actionable message for the common failures. */
export function explainXError(err: unknown): unknown {
  const e = err as { code?: number; data?: { status?: number; detail?: string; title?: string } } | null;
  const status = e?.data?.status ?? e?.code;
  const text = `${e?.data?.detail ?? ''} ${e?.data?.title ?? ''}`.toLowerCase();
  if (status === 402 || text.includes('credits depleted')) {
    return new Error(
      'Crédits X API épuisés (HTTP 402 « credits depleted ») : rechargez le compte sur ' +
        'https://console.x.com (Billing), puis relancez la publication.',
    );
  }
  if (status === 401) {
    return new Error('Token X refusé (HTTP 401) : relancez « npm run auth » pour réautoriser le compte.');
  }
  if (text.includes('longer than') && text.includes('character')) {
    return new Error(
      'X refuse le tweet : la limite du compte est de 280 caractères pondérés (compte sans X Premium). ' +
        'Un lien compte 23 caractères et un emoji 2. Réduisez X_MAX_CHARS (par ex. 270) ou passez le compte ' +
        'à X Premium, puis relancez « npm run publish ».',
    );
  }
  return err;
}

async function withRetry<T>(
  fn: () => Promise<T>,
  options: {
    maxAttempts: number;
    sleep: (ms: number) => Promise<void>;
    onRetry?: (err: unknown, attempt: number, delayMs: number) => void;
  },
): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= options.maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (!isRetryable(err) || attempt === options.maxAttempts) throw explainXError(err);
      const delay = retryDelayMs(err, attempt);
      options.onRetry?.(err, attempt, delay);
      await options.sleep(delay);
    }
  }
  throw lastErr;
}

export interface PublishXOptions {
  draft: Draft;
  state: State;
  config: AppConfig;
  dryRun?: boolean;
  force?: boolean;
  clientFactory?: XClientFactory;
  save?: (state: State) => void;
  sleep?: (ms: number) => Promise<void>;
  now?: () => string;
  print?: (line: string) => void;
  maxAttempts?: number;
}

const defaultPrint = (line: string) => console.log(line);
const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Publishes the draft as an X thread (self-reply chain), persisting state after
 * each tweet so a crashed run resumes without duplicating tweets.
 */
export async function publishThreadToX(options: PublishXOptions): Promise<PublishResult> {
  const { draft, config } = options;
  const dryRun = options.dryRun ?? config.dryRun;
  const force = options.force ?? false;
  const save = options.save ?? ((s: State) => saveState(config.stateFile, s));
  const sleep = options.sleep ?? defaultSleep;
  const now = options.now ?? (() => new Date().toISOString());
  const print = options.print ?? defaultPrint;
  const maxAttempts = options.maxAttempts ?? 3;
  const texts = draft.tweets;

  // ── Dry run: preview only, no state change, no API call ──────────────────
  if (dryRun) {
    // Preview exactly what would be posted (including the length guard below).
    const previewTexts = texts.map((text) =>
      xLength(text) > config.xMaxChars ? clampTweetText(text, config.xMaxChars) : text,
    );
    print(`── DRY RUN — fil de ${previewTexts.length} tweet(s) pour ${draft.dateKey} (${draft.theme}) ──`);
    previewTexts.forEach((text, index) => {
      print(`[${index + 1}/${previewTexts.length}] (${xLength(text)}/${config.xMaxChars})`);
      print(text);
      print('');
    });
    const preview: ThreadRecord = {
      dateKey: draft.dateKey,
      runId: draft.runId,
      status: 'published',
      tweets: previewTexts.map((text, index) => ({ index, text })),
      updatedAt: now(),
    };
    return { thread: preview, tweetIds: [], dryRun: true, skipped: false, state: options.state };
  }

  // ── French-only guard: never publish English text, even from a stale draft ──
  const nonFrenchIndex = texts.findIndex((text) => {
    const headline = newsHeadlineOf(text);
    return (headline !== undefined && !isFrenchText(headline)) || !isFrenchText(text);
  });
  if (nonFrenchIndex >= 0) {
    throw new Error(
      `Publication bloquée : le tweet ${nonFrenchIndex + 1} n'est pas en français. ` +
        'Le fil doit être exclusivement en français — relancez « npm run generate » (ou « npm run post »).',
    );
  }

  let state: State = {
    ...options.state,
    postedUrls: { ...options.state.postedUrls },
    threads: options.state.threads.map((t) => ({ ...t, tweets: t.tweets.map((tw) => ({ ...tw })) })),
  };

  let record = state.threads.find((t) => t.dateKey === draft.dateKey && t.status === 'publishing');

  if (!record) {
    const alreadyPublished = state.threads.some((t) => t.dateKey === draft.dateKey && t.status === 'published');
    if (alreadyPublished && !force) {
      logger.info('Fil déjà publié pour cette date — publication ignorée.', { dateKey: draft.dateKey });
      const existing = state.threads.filter((t) => t.dateKey === draft.dateKey).at(-1)!;
      return {
        thread: existing,
        tweetIds: existing.tweets.map((t) => t.id).filter((id): id is string => Boolean(id)),
        dryRun: false,
        skipped: true,
        state,
      };
    }
    record = {
      dateKey: draft.dateKey,
      runId: draft.runId,
      status: 'publishing',
      tweets: texts.map((text, index) => ({ index, text })),
      updatedAt: now(),
    };
    state.threads.push(record);
  } else {
    // Resume: keep posted tweets, refresh texts of the not-yet-posted ones.
    const merged: ThreadTweet[] = [];
    for (let i = 0; i < texts.length; i++) {
      const existing = record.tweets[i];
      if (existing?.id) merged.push(existing);
      else merged.push({ index: i, text: texts[i]! });
    }
    for (let i = texts.length; i < record.tweets.length; i++) {
      const existing = record.tweets[i];
      if (existing?.id) merged.push(existing);
    }
    record.tweets = merged;
    record.updatedAt = now();
    logger.info('Reprise du fil interrompu', {
      dateKey: draft.dateKey,
      alreadyPosted: record.tweets.filter((t) => t.id).length,
      total: record.tweets.length,
    });
  }

  // ── Hard length guard: X rejects any tweet over the account limit (280 without Premium) ──
  // Drafts are assembled within X_MAX_CHARS, but a draft written before the counter matched
  // X's weighting (or restored from cache) must never fail the whole thread mid-way.
  let clampedTweets = 0;
  record.tweets = record.tweets.map((tweet) => {
    if (tweet.id || xLength(tweet.text) <= config.xMaxChars) return tweet;
    clampedTweets += 1;
    return { ...tweet, text: clampTweetText(tweet.text, config.xMaxChars) };
  });
  if (clampedTweets > 0) {
    logger.warn('Tweets trop longs pour X — tronqués avant publication', {
      tweets: clampedTweets,
      maxChars: config.xMaxChars,
    });
  }
  save(state);

  const client = await (options.clientFactory ?? createXClient)(config);
  let lastId: string | undefined = [...record.tweets].reverse().find((t) => t.id)?.id;

  for (const tweet of record.tweets) {
    if (tweet.id) continue;
    const reply = lastId ? { reply: { in_reply_to_tweet_id: lastId } } : undefined;
    const res = await withRetry(() => client.tweet(tweet.text, reply), {
      maxAttempts,
      sleep,
      onRetry: (err, attempt, delay) =>
        logger.warn('Publication du tweet échouée — nouvel essai', {
          tweetIndex: tweet.index,
          attempt,
          delayMs: delay,
          error: err instanceof Error ? err.message : String(err),
        }),
    });
    tweet.id = res.data.id;
    lastId = res.data.id;
    record.rootId ??= res.data.id;
    record.updatedAt = now();
    state.threads = state.threads.map((t) => (t === record ? record : t));
    save(state); // persist after each tweet → resumable
  }

  record.status = 'published';
  record.updatedAt = now();
  state.threads = state.threads.map((t) => (t === record ? record : t));
  state = withPostedItems(state, draft.dateKey, draft.items.map((item) => normalizeUrl(item.url)));
  state = pruneState(state, draft.dateKey);
  save(state);

  const tweetIds = record.tweets.map((t) => t.id).filter((id): id is string => Boolean(id));
  logger.info('Fil publié sur X', { dateKey: draft.dateKey, tweets: tweetIds.length, rootId: record.rootId });
  return { thread: record, tweetIds, dryRun: false, skipped: false, state };
}
