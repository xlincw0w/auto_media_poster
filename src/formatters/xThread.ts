import type { ContentItem, DraftCopy, ThemeId } from '../types.js';
import { THEMES } from '../themes.js';
import { clampText } from '../pipeline/normalize.js';

const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"']+/gi;
const URL_WEIGHT = 23; // twitter-text `transformedURLLength` (t.co)
const EMOJI_WEIGHT = 2; // twitter-text `defaultWeight` (200/100) per emoji sequence

/**
 * twitter-text v3 weights (config/v3.json: `scale: 100`, `defaultWeight: 200`).
 * Code points inside these ranges weigh 1; every other code point weighs 2.
 */
const LIGHT_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x0000, 0x10ff], // 0..4351 — Latin, Greek, Cyrillic, Hebrew, Arabic…
  [0x2000, 0x200d], // 8192..8205 — spaces, ZWJ
  [0x2010, 0x201f], // 8208..8223 — dashes, quotes
  [0x2032, 0x2037], // 8242..8247 — primes
];

/**
 * One emoji sequence (variation selector, ZWJ, keycap, flag) is a single emoji for X,
 * exactly like `twemoji-parser` does in twitter-text when `emojiParsingEnabled` is set.
 */
const EMOJI_RE =
  /\p{Regional_Indicator}{1,2}|[0-9#*]\uFE0F?\u20E3|\p{Extended_Pictographic}(?:\uFE0F|\uFE0E)?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\uFE0E)?)*/gu;

function codePointWeight(cp: number): number {
  for (const [start, end] of LIGHT_RANGES) {
    if (cp >= start && cp <= end) return 1;
  }
  return 2;
}

function countPlainWeight(text: string): number {
  let count = 0;
  let lastIndex = 0;
  for (const match of text.matchAll(EMOJI_RE)) {
    const start = match.index ?? 0;
    for (const ch of text.slice(lastIndex, start)) count += codePointWeight(ch.codePointAt(0)!);
    count += EMOJI_WEIGHT;
    lastIndex = start + match[0].length;
  }
  for (const ch of text.slice(lastIndex)) count += codePointWeight(ch.codePointAt(0)!);
  return count;
}

/**
 * X weighted character count, mirroring twitter-text v3 `parseTweet`: the text is
 * NFC-normalized, each URL weighs 23, one emoji sequence weighs 2 and every other
 * code point weighs 1 or 2 depending on the config ranges (so `…`, `→`, `€` and
 * CJK/emoji text weigh 2 — undercounting them is what X rejects as "too long").
 */
export function xLength(text: string): number {
  const normalized = text.normalize();
  let count = 0;
  let lastIndex = 0;
  for (const match of normalized.matchAll(URL_RE)) {
    const start = match.index ?? 0;
    count += countPlainWeight(normalized.slice(lastIndex, start));
    count += URL_WEIGHT;
    lastIndex = start + match[0].length;
  }
  count += countPlainWeight(normalized.slice(lastIndex));
  return count;
}

export function extractUrls(text: string): string[] {
  return (text.match(URL_RE) ?? []).map((u) => u.replace(/[).,;!?]+$/, ''));
}

/** Drops a dangling high surrogate left behind by a code-unit cut (e.g. inside an emoji). */
function stripLoneSurrogate(text: string): string {
  return text.replace(/[\uD800-\uDBFF]$/, '');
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
  return stripLoneSurrogate(clampText(t, lo)).trim();
}

/**
 * Last-resort clamp applied right before publishing: keeps the trailing source link
 * intact (a truncated URL is useless) and shortens the text above it instead.
 */
export function clampTweetText(text: string, limit: number): string {
  const t = text.normalize();
  if (limit <= 0) return '';
  if (xLength(t) <= limit) return t;
  const urls = [...t.matchAll(URL_RE)];
  const lastUrl = urls.at(-1);
  if (!lastUrl || lastUrl.index === undefined) return clampToXLength(t, limit);
  const tail = t.slice(lastUrl.index);
  const head = t.slice(0, lastUrl.index);
  const separator = head.trimEnd() ? 1 : 0; // newline between the text and the link
  const headBudget = limit - xLength(tail) - separator;
  if (headBudget <= 0) return tail.trim();
  const headOut = clampToXLength(head.trimEnd(), headBudget);
  return `${headOut}\n${tail}`.trim();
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
