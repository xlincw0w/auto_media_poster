import { describe, expect, it } from 'vitest';
import { createServer } from 'node:net';
import { parseCallbackEndpoint, parseCallbackQuery, refreshTokenEnvLine, startCallbackServer } from './xAuth.js';

/** Asks the OS for a free loopback port, then releases it for the callback server. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.on('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      probe.close(() => (port ? resolve(port) : reject(new Error('no free port'))));
    });
  });
}

describe('X OAuth 2.0 callback parsing', () => {
  it('extracts code and state from a full redirect URL', () => {
    expect(parseCallbackQuery('http://127.0.0.1:8765/callback?state=st-1&code=abc123')).toEqual({
      code: 'abc123',
      state: 'st-1',
      error: undefined,
      errorDescription: undefined,
    });
  });

  it('extracts denial errors from a bare query string', () => {
    const parsed = parseCallbackQuery('/callback?error=access_denied&error_description=User%20denied');
    expect(parsed.error).toBe('access_denied');
    expect(parsed.errorDescription).toBe('User denied');
    expect(parsed.code).toBeUndefined();
  });

  it('normalises localhost callbacks to the loopback address X accepts', () => {
    expect(parseCallbackEndpoint('http://localhost:8765/callback')).toEqual({
      host: '127.0.0.1',
      port: 8765,
      pathname: '/callback',
    });
  });

  it('rejects non-http callbacks for the local auth command', () => {
    expect(() => parseCallbackEndpoint('https://example.com/callback')).toThrow(/X_CALLBACK_URL/);
  });

  it('serves the loopback callback, resolves the query and 404s other paths', async () => {
    const port = await freePort();
    const callbackUrl = `http://127.0.0.1:${port}/callback`;
    const lines: string[] = [];
    const server = startCallbackServer(callbackUrl, 5_000, (line) => lines.push(line));
    try {
      const ok = await fetch(`${callbackUrl}?code=abc123&state=st-1`);
      expect(ok.status).toBe(200);
      expect(await ok.text()).toContain('Autorisation reçue');
      await expect(server.query).resolves.toMatchObject({ code: 'abc123', state: 'st-1' });

      const missing = await fetch(`http://127.0.0.1:${port}/other`);
      expect(missing.status).toBe(404);
      expect(lines.join('\n')).toContain('En attente du callback');
    } finally {
      await server.close();
    }
  });
});
describe('refreshTokenEnvLine', () => {
  it('formats the .env line for the refresh token', () => {
    expect(refreshTokenEnvLine('rt-123')).toBe('X_REFRESH_TOKEN=rt-123');
  });
});