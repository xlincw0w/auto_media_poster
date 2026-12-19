import { createServer } from 'node:http';
import { TwitterApi } from 'twitter-api-v2';
import type { AppConfig } from '../config.js';
import { logger } from '../logger.js';
import { loadXTokens, mergeRefreshedTokens, resolveRefreshToken, saveXTokens } from '../xTokens.js';

/** Scopes needed to publish a thread and refresh the access token without user interaction. */
export const X_OAUTH2_SCOPES = ['tweet.read', 'tweet.write', 'users.read', 'offline.access'] as const;

export interface CallbackQuery {
  code?: string;
  state?: string;
  error?: string;
  errorDescription?: string;
}

/** Extracts the OAuth 2.0 callback parameters from a redirect URL or a bare query string. */
export function parseCallbackQuery(rawUrl: string): CallbackQuery {
  const url = new URL(rawUrl, 'http://127.0.0.1');
  return {
    code: url.searchParams.get('code') ?? undefined,
    state: url.searchParams.get('state') ?? undefined,
    error: url.searchParams.get('error') ?? undefined,
    errorDescription: url.searchParams.get('error_description') ?? undefined,
  };
}

export interface CallbackEndpoint {
  host: string;
  port: number;
  pathname: string;
}

/**
 * Validates X_CALLBACK_URL for the local one-time authorization.
 * X requires `127.0.0.1` (not `localhost`) for loopback redirects.
 */
export function parseCallbackEndpoint(callbackUrl: string): CallbackEndpoint {
  const url = new URL(callbackUrl);
  if (url.protocol !== 'http:') {
    throw new Error(
      `X_CALLBACK_URL doit être http://127.0.0.1:<port>/<chemin> pour « npm run auth » (reçu : ${callbackUrl}).`,
    );
  }
  const port = Number(url.port || '80');
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`Port invalide dans X_CALLBACK_URL : ${callbackUrl}`);
  }
  return { host: url.hostname === 'localhost' ? '127.0.0.1' : url.hostname, port, pathname: url.pathname || '/' };
}

export interface CallbackServer {
  query: Promise<CallbackQuery>;
  close: () => Promise<void>;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

export function startCallbackServer(
  callbackUrl: string,
  timeoutMs: number,
  print: (line: string) => void,
): CallbackServer {
  const { host, port, pathname } = parseCallbackEndpoint(callbackUrl);
  let resolveQuery!: (query: CallbackQuery) => void;
  let rejectQuery!: (err: Error) => void;
  const query = new Promise<CallbackQuery>((resolve, reject) => {
    resolveQuery = resolve;
    rejectQuery = reject;
  });

  const server = createServer((req, res) => {
    const reqUrl = new URL(req.url ?? '/', `http://${host}:${port}`);
    if (reqUrl.pathname !== pathname) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    const parsed = parseCallbackQuery(reqUrl.toString());
    const body = parsed.error
      ? `<h1>Autorisation refusée</h1><p>${escapeHtml(parsed.error)}${
          parsed.errorDescription ? ` — ${escapeHtml(parsed.errorDescription)}` : ''
        }</p>`
      : '<h1>Autorisation reçue ✅</h1><p>Vous pouvez fermer cet onglet et revenir au terminal.</p>';
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(body);
    resolveQuery(parsed);
  });

  const timer = setTimeout(
    () => rejectQuery(new Error(`Aucun callback reçu en ${Math.round(timeoutMs / 1000)} s — relancez « npm run auth ».`)),
    timeoutMs,
  );
  timer.unref();
  server.on('error', (err) => rejectQuery(err instanceof Error ? err : new Error(String(err))));
  server.listen(port, host, () => print(`En attente du callback sur ${callbackUrl} …`));

  return {
    query,
    close: () =>
      new Promise<void>((resolve) => {
        clearTimeout(timer);
        server.close(() => resolve());
      }),
  };
}

export interface XAuthOptions {
  /** Refreshes the stored token and calls /2/users/me — never publishes. */
  check?: boolean;
  /** Prints `X_REFRESH_TOKEN=...` so it can be pasted into .env / a Secret. */
  printToken?: boolean;
  print?: (line: string) => void;
  timeoutMs?: number;
}

/** Line to paste into `.env` (the refresh token is a secret: never commit or share it). */
export function refreshTokenEnvLine(refreshToken: string): string {
  return `X_REFRESH_TOKEN=${refreshToken}`;
}

/**
 * One-time OAuth 2.0 Authorization Code flow with PKCE (scope `offline.access`),
 * storing the access + refresh tokens so scheduled runs can publish unattended.
 */
export async function runXAuthorization(config: AppConfig, options: XAuthOptions = {}): Promise<number> {
  const print = options.print ?? ((line: string) => console.log(line));
  const clientId = config.xClientId;
  const clientSecret = config.xClientSecret;
  if (!clientId || !clientSecret) {
    throw new Error(
      'Renseignez X_CLIENT_ID et X_CLIENT_SECRET dans .env avant « npm run auth » ' +
        '(console.x.com → votre app → Keys and tokens).',
    );
  }

  if (options.check) {
    return checkStoredToken(config, {
      clientId,
      clientSecret,
      print,
      printToken: options.printToken ?? false,
    });
  }

  const bootstrap = new TwitterApi({ clientId, clientSecret });
  const { url, codeVerifier, state } = bootstrap.generateOAuth2AuthLink(config.xCallbackUrl, {
    scope: [...X_OAUTH2_SCOPES],
  });

  print('1. Ouvrez cette URL dans un navigateur et autorisez l’app :');
  print('');
  print(url);
  print('');
  print(`2. Vous serez redirigé vers ${config.xCallbackUrl} (page locale servie par cette commande).`);

  const server = startCallbackServer(config.xCallbackUrl, options.timeoutMs ?? 180_000, print);
  try {
    const callback = await server.query;
    if (callback.error) {
      throw new Error(
        `Autorisation refusée par X : ${callback.error}${
          callback.errorDescription ? ` — ${callback.errorDescription}` : ''
        }`,
      );
    }
    if (!callback.code) throw new Error('Callback X sans paramètre « code » — relancez « npm run auth ».');
    if (callback.state !== state) {
      throw new Error('Paramètre « state » invalide (protection CSRF) — relancez « npm run auth ».');
    }

    const logged = await bootstrap.loginWithOAuth2({
      code: callback.code,
      codeVerifier,
      redirectUri: config.xCallbackUrl,
    });
    if (!logged.refreshToken) {
      throw new Error(
        'X n’a pas renvoyé de refresh token : ajoutez le scope « offline.access » dans les ' +
          'User authentication settings de l’app, puis relancez « npm run auth ».',
      );
    }

    saveXTokens(config.xTokenFile, mergeRefreshedTokens({}, logged));
    const me = await logged.client.v2.me();
    print('');
    print(`✅ Autorisation enregistrée pour @${me.data.username} (${me.data.name}).`);
    print(`   Tokens écrits dans ${config.xTokenFile} — fichier gitignoré, ne le partagez pas.`);
    if (options.printToken) {
      print('');
      print('Refresh token à coller dans .env ou dans un Secret (secret : ne pas partager) :');
      print(refreshTokenEnvLine(logged.refreshToken));
    }
    print('   Vérification sans publier : npm run auth -- --check');
    logger.info('Autorisation OAuth 2.0 X enregistrée', { username: me.data.username, file: config.xTokenFile });
    return 0;
  } finally {
    await server.close();
  }
}

async function checkStoredToken(
  config: AppConfig,
  ctx: { clientId: string; clientSecret: string; print: (line: string) => void; printToken: boolean },
): Promise<number> {
  const tokens = loadXTokens(config.xTokenFile);
  const refreshToken = resolveRefreshToken(tokens, config.xRefreshToken);
  if (!refreshToken) {
    throw new Error('Aucun refresh token stocké — lancez « npm run auth » (sans --check) pour autoriser le compte.');
  }
  const bootstrap = new TwitterApi({ clientId: ctx.clientId, clientSecret: ctx.clientSecret });
  const refreshed = await bootstrap.refreshOAuth2Token(refreshToken);
  const merged = mergeRefreshedTokens(tokens, refreshed);
  saveXTokens(config.xTokenFile, merged);
  const me = await refreshed.client.v2.me();
  ctx.print(`✅ Token X valide — connecté en tant que @${me.data.username} (${me.data.name}).`);
  ctx.print(
    `   Access token valable ${Math.round(refreshed.expiresIn / 60)} min ; tokens persistés dans ${config.xTokenFile}.`,
  );
  if (ctx.printToken && merged.refreshToken) {
    ctx.print('');
    ctx.print('Refresh token courant (secret : ne pas partager) :');
    ctx.print(refreshTokenEnvLine(merged.refreshToken));
  }
  logger.info('Vérification OAuth 2.0 X réussie', { username: me.data.username });
  return 0;
}
