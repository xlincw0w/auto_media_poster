import { existsSync, readFileSync } from 'node:fs';
import { atomicWriteJson } from './fsutil.js';

/**
 * OAuth 2.0 user-context tokens for the account that publishes.
 * X access tokens live 2 h; the refresh token (scope `offline.access`) is rotated
 * on every refresh, so this store must be persisted between runs.
 */
export interface XTokenStore {
  accessToken?: string;
  refreshToken?: string;
  /** Epoch milliseconds at which `accessToken` expires. */
  expiresAt?: number;
}

/** Refresh a bit early so a token cannot expire between the check and the HTTP call. */
export const ACCESS_TOKEN_SKEW_MS = 5 * 60 * 1000;

export function loadXTokens(filePath: string): XTokenStore {
  if (!existsSync(filePath)) return {};
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as Partial<XTokenStore>;
    return {
      accessToken: nonEmptyString(parsed.accessToken),
      refreshToken: nonEmptyString(parsed.refreshToken),
      expiresAt:
        typeof parsed.expiresAt === 'number' && Number.isFinite(parsed.expiresAt) ? parsed.expiresAt : undefined,
    };
  } catch {
    // Corrupt token file: ignore it — the X_REFRESH_TOKEN seed can still recover the bot.
    return {};
  }
}

export function saveXTokens(filePath: string, tokens: XTokenStore): void {
  atomicWriteJson(filePath, tokens);
}

/** True when the stored access token can be reused for at least `skewMs` more. */
export function isAccessTokenFresh(tokens: XTokenStore, now = Date.now(), skewMs = ACCESS_TOKEN_SKEW_MS): boolean {
  if (!tokens.accessToken || typeof tokens.expiresAt !== 'number') return false;
  return tokens.expiresAt - now > skewMs;
}

/** Applies a refresh result, keeping the previous refresh token when X does not rotate it. */
export function mergeRefreshedTokens(
  previous: XTokenStore,
  refreshed: { accessToken: string; refreshToken?: string; expiresIn: number },
  now = Date.now(),
): XTokenStore {
  return {
    accessToken: refreshed.accessToken,
    refreshToken: refreshed.refreshToken ?? previous.refreshToken,
    expiresAt: now + refreshed.expiresIn * 1000,
  };
}

/**
 * Picks the refresh token to use: the token file wins (it holds the latest rotated
 * token), the env seed only bootstraps a cold start (CI, fresh volume).
 */
export function resolveRefreshToken(tokens: XTokenStore, envRefreshToken?: string): string | undefined {
  return tokens.refreshToken ?? nonEmptyString(envRefreshToken);
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}
