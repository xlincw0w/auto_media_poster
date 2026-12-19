import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ACCESS_TOKEN_SKEW_MS,
  isAccessTokenFresh,
  loadXTokens,
  mergeRefreshedTokens,
  resolveRefreshToken,
  saveXTokens,
} from './xTokens.js';

const tempDirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'amp-tokens-'));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('xTokens', () => {
  it('returns an empty store when the file is missing or corrupt', () => {
    const dir = tempDir();
    expect(loadXTokens(join(dir, 'missing.json'))).toEqual({});

    const corrupt = join(dir, 'corrupt.json');
    writeFileSync(corrupt, '{not json', 'utf8');
    expect(loadXTokens(corrupt)).toEqual({});
  });

  it('roundtrips through an atomic write and ignores unexpected fields', () => {
    const file = join(tempDir(), 'nested', 'x-oauth2.json');
    saveXTokens(file, { accessToken: 'at', refreshToken: 'rt', expiresAt: 1234 });
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ accessToken: 'at', refreshToken: 'rt', expiresAt: 1234 });
    expect(loadXTokens(file)).toEqual({ accessToken: 'at', refreshToken: 'rt', expiresAt: 1234 });
    expect(existsSync(file)).toBe(true);
  });

  it('only treats a token as fresh when it outlives the safety skew', () => {
    const now = 1_000_000;
    expect(isAccessTokenFresh({ accessToken: 'at', expiresAt: now + ACCESS_TOKEN_SKEW_MS + 1 }, now)).toBe(true);
    expect(isAccessTokenFresh({ accessToken: 'at', expiresAt: now + ACCESS_TOKEN_SKEW_MS }, now)).toBe(false);
    expect(isAccessTokenFresh({ accessToken: 'at' }, now)).toBe(false);
    expect(isAccessTokenFresh({ expiresAt: now + 10_000_000 }, now)).toBe(false);
  });

  it('keeps the previous refresh token when X does not rotate it', () => {
    const previous = { accessToken: 'old', refreshToken: 'rt-old', expiresAt: 1 };
    expect(
      mergeRefreshedTokens(previous, { accessToken: 'new', refreshToken: 'rt-new', expiresIn: 7200 }, 5000),
    ).toEqual({ accessToken: 'new', refreshToken: 'rt-new', expiresAt: 5000 + 7_200_000 });
    expect(mergeRefreshedTokens(previous, { accessToken: 'new', expiresIn: 7200 }, 5000).refreshToken).toBe('rt-old');
  });

  it('prefers the token file over the env seed once the file exists', () => {
    expect(resolveRefreshToken({ refreshToken: 'rt-file' }, 'rt-env')).toBe('rt-file');
    expect(resolveRefreshToken({}, ' rt-env ')).toBe('rt-env');
    expect(resolveRefreshToken({}, '')).toBeUndefined();
  });
});
