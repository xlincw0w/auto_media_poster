import { z } from 'zod';
import type { VerdictIssue } from '../types.js';
import { extractUrls, xLength } from '../formatters/xThread.js';
import { normalizeUrl } from '../pipeline/normalize.js';
import { isFrenchText, newsHeadlineOf } from '../text/language.js';

export const draftSchema = z.object({
  runId: z.string().min(1),
  dateKey: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  theme: z.enum(['react', 'node', 'agentic-ai', 'system-design', 'devops', 'recap']),
  attempt: z.number().int().min(1),
  createdAt: z.string(),
  tweets: z.array(z.string().min(1)).min(1),
  items: z.array(
    z.object({
      id: z.string().min(1),
      sourceId: z.string().min(1),
      sourceName: z.string().min(1),
      title: z.string().min(1),
      url: z.string().url(),
      summary: z.string(),
      publishedAt: z.string(),
      topics: z.array(z.string()),
      stack: z.array(z.string()),
    }),
  ),
  copy: z.object({
    hook: z.string(),
    tip: z.object({ title: z.string(), body: z.string() }),
    news: z.array(
      z.object({
        sourceId: z.string().min(1),
        title: z.string().min(1).max(200),
        whyItMatters: z.string(),
      }),
    ),
    hashtags: z.array(z.string()),
  }),
  generator: z.enum(['llm', 'template']),
});

export interface RuleOptions {
  maxChars: number;
  maxThread: number;
}

const HASHTAG_RE = /#[\p{L}\p{N}_]+/gu;

/**
 * Deterministic validation of an assembled draft (runs before the LLM judge).
 * Critical issues reject the draft; major issues require a revision.
 */
export function validateRules(rawDraft: unknown, options: RuleOptions): VerdictIssue[] {
  const issues: VerdictIssue[] = [];
  const parsed = draftSchema.safeParse(rawDraft);
  if (!parsed.success) {
    const detail = parsed.error.issues
      .map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('; ');
    return [{ code: 'draft_schema', severity: 'critical', message: `Schéma du brouillon invalide: ${detail}` }];
  }
  const draft = parsed.data;
  const { maxChars, maxThread } = options;

  // ── Thread shape ─────────────────────────────────────────────────────────
  if (draft.tweets.length > maxThread) {
    issues.push({
      code: 'thread_too_long',
      severity: 'critical',
      field: 'tweets',
      message: `Le fil contient ${draft.tweets.length} tweets (maximum ${maxThread}).`,
    });
  }

  const allowedUrls = new Set<string>();
  for (const item of draft.items) {
    allowedUrls.add(item.url);
    allowedUrls.add(normalizeUrl(item.url));
  }

  const seenUrls = new Set<string>();
  draft.tweets.forEach((tweet, index) => {
    const field = `tweets[${index}]`;
    if (tweet !== tweet.trim() || tweet.trim().length === 0) {
      issues.push({
        code: 'empty_tweet',
        severity: 'critical',
        field,
        message: `Le tweet ${index + 1} est vide ou contient des espaces superflus.`,
      });
    }
    const weight = xLength(tweet);
    if (weight > maxChars) {
      issues.push({
        code: 'tweet_too_long',
        severity: 'critical',
        field,
        message: `Le tweet ${index + 1} fait ${weight} caractères pondérés X (maximum ${maxChars}).`,
      });
    }
    const urls = extractUrls(tweet);
    if (urls.length > 1) {
      issues.push({
        code: 'multiple_urls',
        severity: 'major',
        field,
        message: `Le tweet ${index + 1} contient ${urls.length} liens : un seul lien par tweet.`,
      });
    }
    for (const url of urls) {
      const norm = normalizeUrl(url);
      if (!allowedUrls.has(url) && !allowedUrls.has(norm)) {
        issues.push({
          code: 'unknown_url',
          severity: 'critical',
          field,
          message: `Le tweet ${index + 1} cite un lien absent des sources : ${url}`,
        });
      }
      if (seenUrls.has(norm)) {
        issues.push({
          code: 'duplicate_url',
          severity: 'major',
          field,
          message: `Le lien ${norm} apparaît plusieurs fois dans le fil.`,
        });
      }
      seenUrls.add(norm);
    }
  });

  // ── Hashtags ─────────────────────────────────────────────────────────────
  const extractedTags = draft.tweets.flatMap((tweet) => tweet.match(HASHTAG_RE) ?? []);
  if (extractedTags.length > 2) {
    issues.push({
      code: 'too_many_hashtags',
      severity: 'major',
      field: 'tweets',
      message: `Le fil contient ${extractedTags.length} hashtags (maximum 2).`,
    });
  }
  if (draft.copy.hashtags.length > 2) {
    issues.push({
      code: 'too_many_hashtags',
      severity: 'major',
      field: 'copy.hashtags',
      message: `copy.hashtags contient ${draft.copy.hashtags.length} entrées (maximum 2).`,
    });
  }

  // ── Items / copy coherence ───────────────────────────────────────────────
  const itemIds = new Set<string>();
  for (const item of draft.items) {
    if (itemIds.has(item.id)) {
      issues.push({
        code: 'duplicate_item',
        severity: 'major',
        field: 'items',
        message: `L'item ${item.id} apparaît plusieurs fois.`,
      });
    }
    itemIds.add(item.id);
  }

  if (draft.generator === 'llm') {
    if (draft.items.length < 3) {
      issues.push({
        code: 'too_few_items',
        severity: 'major',
        field: 'items',
        message: `Seulement ${draft.items.length} item(s) retenus pour un brouillon LLM (minimum 3).`,
      });
    }
    if (draft.copy.news.length < 3) {
      issues.push({
        code: 'too_few_news',
        severity: 'major',
        field: 'copy.news',
        message: `Seulement ${draft.copy.news.length} actualité(s) rédigée(s) (minimum 3).`,
      });
    }
    for (const entry of draft.copy.news) {
      if (!itemIds.has(entry.sourceId)) {
        issues.push({
          code: 'unknown_source_id',
          severity: 'critical',
          field: 'copy.news',
          message: `sourceId inconnu dans copy.news : ${entry.sourceId}`,
        });
      }
    }
    const covered = new Set(draft.copy.news.map((n) => n.sourceId));
    for (const item of draft.items) {
      if (!covered.has(item.id)) {
        issues.push({
          code: 'uncovered_item',
          severity: 'major',
          field: 'copy.news',
          message: `L'item ${item.id} (${item.title}) n'a pas de "whyItMatters" associé.`,
        });
      }
    }
  }

  // ── French only (everything that will be published) ──────────────────────
  draft.tweets.forEach((tweet, index) => {
    const headline = newsHeadlineOf(tweet);
    const englishHeadline = headline !== undefined && !isFrenchText(headline);
    if (englishHeadline || !isFrenchText(tweet)) {
      issues.push({
        code: 'not_french',
        severity: 'major',
        field: `tweets[${index}]`,
        message: englishHeadline
          ? `Le titre du tweet ${index + 1} est en anglais : le fil doit être exclusivement en français (noms propres et marques exceptés).`
          : `Le tweet ${index + 1} contient du texte anglais : le fil doit être exclusivement en français (noms propres et marques exceptés).`,
      });
    }
  });
  draft.copy.news.forEach((entry, index) => {
    if (!isFrenchText(entry.title)) {
      issues.push({
        code: 'non_french_title',
        severity: 'major',
        field: `copy.news[${index}].title`,
        message: `Le titre « ${entry.title} » n'est pas en français : traduisez-le (noms propres et marques exceptés).`,
      });
    }
  });

  // ── Shouting heuristic ───────────────────────────────────────────────────
  draft.tweets.forEach((tweet, index) => {
    const letters = tweet.replace(/[^\p{L}]/gu, '');
    if (letters.length > 20) {
      const upper = letters.replace(/[^\p{Lu}]/gu, '').length;
      if (upper / letters.length > 0.6) {
        issues.push({
          code: 'shouting',
          severity: 'minor',
          field: `tweets[${index}]`,
          message: `Le tweet ${index + 1} est majoritairement en majuscules.`,
        });
      }
    }
  });

  return issues;
}
