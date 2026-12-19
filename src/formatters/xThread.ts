import type { ContentItem, DraftCopy, ThemeId } from '../types.js';
import { THEMES } from '../themes.js';
import { clampText } from '../pipeline/normalize.js';

const URL_RE = /https?:\/\/[^\s]+/g;
const URL_WEIGHT = 23; // t.co link length counted by X

function isWideCodePoint(cp: number): boolean {
  return (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2600 && cp <= 0x27bf) ||
    (cp >= 0x2e80 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe4f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f000 && cp <= 0x1faff)
  );
}

function countPlainWeight(text: string): number {
  let count = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (cp === 0xfe0f || cp === 0x200d) continue; // variation selectors / ZWJ are free
    count += isWideCodePoint(cp) ? 2 : 1;
  }
  return count;
}

/** X weighted character count: URLs count as 23, wide chars/emoji as 2, others as 1. */
export function xLength(text: string): number {
  let count = 0;
  let lastIndex = 0;
  for (const match of text.matchAll(URL_RE)) {
    const start = match.index ?? 0;
    count += countPlainWeight(text.slice(lastIndex, start));
    count += URL_WEIGHT;
    lastIndex = start + match[0].length;
  }
  count += countPlainWeight(text.slice(lastIndex));
  return count;
}

export function extractUrls(text: string): string[] {
  return (text.match(URL_RE) ?? []).map((u) => u.replace(/[).,;!?]+$/, ''));
}

/** Clamps a text so its X weighted length fits `budget` (word-boundary ellipsis). */
export function clampToXLength(text: string, budget: number): string {
  const t = text.trim();
  if (budget <= 0) return '';
  if (xLength(t) <= budget) return t;
  if (budget <= 1) return '';
  let lo = 0;
  let hi = t.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (xLength(clampText(t, mid)) <= budget) lo = mid;
    else hi = mid - 1;
  }
  return clampText(t, lo).trim();
}

export function sanitizeHashtags(tags: string[], themeId: ThemeId): string[] {
  const cleaned = tags
    .map((t) => t.replace(/^#+/, '').replace(/[^\p{L}\p{N}_]/gu, ''))
    .filter((t) => t.length > 0 && t.length <= 24);
  const unique = [...new Set(cleaned)];
  const picked = unique.slice(0, 2);
  if (picked.length > 0) return picked;
  return THEMES[themeId].defaultHashtags.slice(0, 2);
}

export interface AssembleThreadOptions {
  dateLabel: string;
  themeId: ThemeId;
  copy: DraftCopy;
  items: ContentItem[];
  maxChars: number;
  maxThread: number;
}

export interface AssembleResult {
  tweets: string[];
  /** Items actually included in the thread (in tweet order). */
  items: ContentItem[];
}

function fitNewsTweet(title: string, why: string, url: string, maxChars: number): string {
  const t = title.trim();
  const w = why.trim();
  const fixed = xLength(`📰 \n\n${url}`); // emoji + spaces/newlines + URL weight
  const budget = Math.max(0, maxChars - fixed);
  const tBudget = Math.floor(budget * 0.45);
  const wBudget = budget - tBudget;
  const tOut = clampToXLength(t, tBudget);
  const wOut = clampToXLength(w, Math.max(0, budget - xLength(tOut)));
  void wBudget;
  return `📰 ${tOut}\n${wOut}\n${url}`.trim();
}

/**
 * Deterministic assembly of the final thread from the LLM copy (or template copy):
 * tweet 1 = header + hook + tip, one tweet per news item, final tweet = hashtags
 * (or hashtags appended to the last tweet when the budget is exhausted).
 */
export function assembleThread(options: AssembleThreadOptions): AssembleResult {
  const { dateLabel, themeId, copy, items, maxChars, maxThread } = options;
  const theme = THEMES[themeId];
  const hashtags = sanitizeHashtags(copy.hashtags, themeId);
  const hashtagLine = hashtags.map((h) => `#${h}`).join(' ');

  const tweets: string[] = [];

  // ── Tweet 1: header + hook + tip ─────────────────────────────────────────
  const header = `${theme.emoji} ${theme.label} — ${dateLabel}`;
  const hook = clampToXLength(copy.hook.trim(), Math.max(0, maxChars - xLength(header) - 8));
  const tipTitle = clampToXLength(`💡 ${copy.tip.title.trim()}`, Math.max(0, maxChars - xLength(header) - xLength(hook) - 4));
  const base = `${header}\n\n${hook}\n${tipTitle}\n`;
  const bodyBudget = Math.max(0, maxChars - xLength(base));
  const tipBody = clampToXLength(copy.tip.body.trim(), bodyBudget);
  tweets.push(`${base}${tipBody}`.trim());

  // ── News tweets (French headline from the copy — never the raw source title) ──
  const newsBySource = new Map(copy.news.map((n) => [n.sourceId, n]));
  const newsCap = Math.max(0, maxThread - 1);
  const candidates = items.slice(0, newsCap);
  const fallbackTitle = themeId === 'recap' ? 'Actu tech de la semaine' : `Nouveauté ${theme.label}`;

  const usedItems: ContentItem[] = [];
  let lastNewsTweetIndex = -1;
  for (const item of candidates) {
    const entry = newsBySource.get(item.id);
    const title = entry?.title?.trim() || fallbackTitle;
    const why = entry?.whyItMatters?.trim() || 'Un point à connaître pour votre stack.';
    const tweet = fitNewsTweet(title, why, item.url, maxChars);
    tweets.push(tweet);
    usedItems.push(item);
    lastNewsTweetIndex = tweets.length - 1;
  }

  // ── Hashtags tweet (or appended to the last news tweet) ──────────────────
  if (tweets.length + 1 <= maxThread) {
    tweets.push(hashtagLine);
  } else if (lastNewsTweetIndex >= 0 && xLength(tweets[lastNewsTweetIndex]!) + 1 + xLength(hashtagLine) <= maxChars) {
    tweets[lastNewsTweetIndex] = `${tweets[lastNewsTweetIndex]}\n${hashtagLine}`;
  }

  return { tweets, items: usedItems };
}
