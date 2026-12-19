#!/usr/bin/env node
// Minimal OpenAI-compatible mock server to exercise the full two-process pipeline
// (generator + judge + revision loop) without a real API key or spending wallet credit.
//
// Usage:
//   node tools/mock-llm.mjs            # listens on http://127.0.0.1:4010/v1
//   MOCK_JUDGE_SCORES=70,92 node tools/mock-llm.mjs
//   LLM_BASE_URL=http://127.0.0.1:4010/v1 LLM_API_KEY=test npm run post -- --dry-run
//
// Env: PORT (default 4010), MOCK_JUDGE_SCORES (comma list, default "92").
import { createServer } from 'node:http';

const port = Number(process.env.PORT || 4010);
const judgeScores = (process.env.MOCK_JUDGE_SCORES || '92')
  .split(',')
  .map((s) => Number(s.trim()))
  .filter((n) => Number.isFinite(n));
let judgeCalls = 0;
let requestCounter = 0;

function respond(res, content) {
  requestCounter += 1;
  const body = JSON.stringify({
    id: `chatcmpl-mock-${requestCounter}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: 'deepseek-v4.1-flash-mock',
    choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 120, completion_tokens: 60, total_tokens: 180 },
  });
  res.writeHead(200, {
    'content-type': 'application/json',
    'x-ci-request-id': `mock-req-${requestCounter}`,
  });
  res.end(body);
}

function generatorReply(userContent) {
  const sourceIds = [...userContent.matchAll(/^sourceId:\s*(\S+)/gm)].map((m) => m[1]);
  return JSON.stringify({
    hook: "L'actu dev du jour, condensée pour vous.",
    tip: {
      title: 'Idempotence des écritures',
      body: "Rendez chaque écriture idempotente avec une clé de requête : les retries réseau deviennent sans risque et les doublons disparaissent.",
    },
    news: sourceIds.map((sourceId, index) => ({
      sourceId,
      title: `Nouveauté tech du jour ${index + 1}`,
      whyItMatters:
        'Un point clé pour votre stack React ou Node : à lire pour garder une longueur d’avance sur les pratiques du moment.',
    })),
    hashtags: ['Dev', 'React'],
  });
}

function judgeReply() {
  const score = judgeScores[Math.min(judgeCalls, judgeScores.length - 1)] ?? 92;
  judgeCalls += 1;
  const issues =
    score >= 85
      ? []
      : [{ code: 'style_dry', severity: 'minor', field: 'tweets[0]', message: 'Le ton du premier tweet peut être plus concret.' }];
  return JSON.stringify({
    score,
    issues,
    summary:
      score >= 85
        ? 'Fil fidèle aux sources, français correct, prêt à publier.'
        : 'Fil correct mais perfectible ; demande une révision du ton.',
  });
}

const server = createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/v1/models') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ object: 'list', data: [{ id: 'deepseek-v4.1-flash', object: 'model' }] }));
    return;
  }
  if (req.method !== 'POST' || !req.url?.startsWith('/v1/chat/completions')) {
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: { message: 'Not found' } }));
    return;
  }
  let raw = '';
  req.on('data', (chunk) => (raw += chunk));
  req.on('end', () => {
    try {
      const payload = JSON.parse(raw);
      const messages = payload.messages ?? [];
      const system = String(messages.find((m) => m.role === 'system')?.content ?? '');
      const user = String(messages.find((m) => m.role === 'user')?.content ?? '');
      const isJudge = system.includes('réviseur') || system.includes('Réviseur');
      const content = isJudge ? judgeReply() : generatorReply(user);
      console.error(`[mock-llm] ${isJudge ? 'judge' : 'generator'} call #${requestCounter + 1} (model=${payload.model})`);
      respond(res, content);
    } catch (err) {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: String(err) } }));
    }
  });
});

server.listen(port, '127.0.0.1', () => {
  console.error(`[mock-llm] listening on http://127.0.0.1:${port}/v1 (judge scores: ${judgeScores.join(', ')})`);
});
